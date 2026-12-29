"""One bounded request per isolated Linux container. No agent or CLI imports."""
import hashlib
import json
import re
import shutil
import sys

import rtlgym
from rtlgym import checks, evaluator, tools

TASK = "popcount16"
LIMIT = 320000
STAGES = ("static", "compile", "lint", "simulation", "synthesis", "formal")
DETAIL_LIMIT = 2000
RESOURCE = re.compile(r"timeout after|timed out|time limit|budget exhausted|out of memory|"
                      r"cannot allocate|segmentation fault|killed by|tool not found|"
                      r"no space left|internal error|malformed synthesis", re.I)


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def check(status, detail):
    text = str(detail).strip()[:DETAIL_LIMIT]
    # The TypeScript receiver counts UTF-16 units, including surrogate pairs.
    text = text.encode("utf-16-le")[:2200 * 2].decode("utf-16-le", errors="ignore")
    return {"status": status, "detail": text}


def decision(ok, detail, *, trouble=False, diagnostic=True):
    if trouble or (not ok and (not diagnostic or RESOURCE.search(detail))):
        return check("inconclusive", detail or "No reliable tool result")
    return check("passed" if ok else "failed", detail)


def summarize(result):
    """Only public diagnostics cross the boundary. Never forward raw simulation logs."""
    d = result.to_dict()
    out = {k: check("skipped", "Earlier check did not pass") for k in STAGES}
    out["static"] = decision(d["static_ok"], ", ".join(d["violations"]) or "Policy checks")
    if not d["static_ok"]:
        return out
    log = d["compile_log"]
    compile_detail = "Icarus · " + (d["sim_frontend"] or log or "no result")
    if not d["compile_ok"] and log and len("Icarus · " + log) > DETAIL_LIMIT:
        compile_detail = log[-DETAIL_LIMIT:]
    out["compile"] = decision(d["compile_ok"], compile_detail,
                              diagnostic=bool(log.strip()))
    if not d["compile_ok"]:
        return out
    warnings = ", ".join(d["lint_warnings"]) or "none"
    lint = d["lint_log"]
    out["lint"] = decision(d["lint_ok"], "Verilator · warnings " + warnings +
                           ("\n" + lint if lint and (d["lint_warnings"] or not d["lint_ok"]) else ""),
                           diagnostic="%Error" in lint)
    total, passed = d["tests_total"], d["tests_passed"]
    failures = [f"{name} · {value}" for name, value in d["test_failures"].items()]
    sim = f"cocotb / Icarus · {passed}/{total} tests passed"
    if d["sim_timed_out"]:
        sim += " · timed out"
    elif not d["sim_complete"]:
        sim += " · incomplete run"
    out["simulation"] = decision(total == passed, "\n".join([sim, *failures]),
                                 trouble=not d["sim_complete"] or d["sim_timed_out"] or total <= 0
                                 or any(s.endswith("· skipped") for s in failures),
                                 diagnostic=bool(failures))
    resources = d["resource_failures"]
    synth_ok = bool(d["synth_ok"] and not d["latches"] and not d["interface_errors"])
    metrics = ", ".join(f"{key} {d[key] if d[key] is not None else 'n/a'}"
                        for key in ("cells", "depth", "flops", "latches"))
    notes = [metrics, *d["interface_errors"], resources.get("synthesis"), d["ppa_unavailable"]]
    if not d["synth_ok"]:
        notes.append(d["synth_log"])
    out["synthesis"] = decision(synth_ok, "Yosys · " + "\n".join(filter(None, notes)),
                                trouble="synthesis" in resources or bool(d["ppa_unavailable"]),
                                diagnostic=bool(d["synth_log"] or d["latches"] or d["interface_errors"]))
    status = d["formal_status"]
    scope = "exhaustive" if d["formal_complete"] else f"bounded to {d['formal_depth']} cycles"
    detail = "Yosys SAT · " + (scope if status in ("pass", "fail") else status)
    if d["formal_params"]:
        detail += " · " + json.dumps(d["formal_params"], sort_keys=True)
    if d["formal_first_mismatch"] is not None:
        detail += f" · first mismatch {d['formal_first_mismatch']}"
    for info in (d["formal_counterexample"], d["formal_message"], resources.get("formal")):
        if info:
            detail += "\n" + info
    verdict = {"pass": "passed", "fail": "failed", "disabled": "skipped", "skipped": "skipped"}.get(
        status, "inconclusive")
    if "formal" in resources:
        verdict = "inconclusive"
    out["formal"] = check(verdict, detail)
    if result.inconclusive and not any(s["status"] == "inconclusive" for s in out.values()):
        out["formal"] = check("inconclusive", "Evaluator could not decide")
    return out


def grade(reply, task, engine, evaluate=rtlgym.evaluate, bench_reply=None):
    from benches import source_block, source_problem, exercise, custom_checks, synthesis_hint
    name = task.id if task else "custom"
    top = task.top if task else "project_top"
    submitted = checks.extract_code(reply, top) if name == TASK else source_block(reply)
    # Keep the public artifact intact. Every project tool, including the
    # Tester's simulator, must see the same design without comment directives.
    code = submitted if name == TASK else checks.repair_source(submitted)
    hint = synthesis_hint(submitted, code, name == "custom") if name != TASK else None
    policy = checks.static_check(code, top)
    problem = "; ".join(policy.violations)
    if hint:
        problem = f"Unsupported synthesis hint '{hint}'. Write the full logic instead."
    elif name != TASK:
        problem = problem or source_problem(code, top)
    elif not problem and not checks.has_complete_module(code, top):
        problem = f"Return one complete module {top} in one systemverilog fence."
    data = dict(task=name, replyHash=digest(reply), code=submitted, codeHash=digest(submitted),
                engine=engine, graderVersion=evaluator.GRADER_VERSION,
                accepted=False, testEscape=False, scope="none")
    if problem or not policy.ok:
        stages = {k: check("skipped", "Static rejection") for k in STAGES}
        stages["static"] = check("failed", problem or "Static policy failed.")
    elif not task:
        stages = custom_checks(code, top, check, decision)
    else:
        r = evaluate(task, code, use_cache=False, use_formal=True)
        if r.task_id != name or r.code_sha != digest(code)[:12]:
            raise ValueError("Uncorrelated evaluator result")
        stages = summarize(r)
        scope = ("exhaustive" if r.formal_complete else "bounded") if r.formal_status in ("pass", "fail") else "none"
        data.update(accepted=r.accepted, testEscape=r.test_escape, scope=scope)
        if name == "led_blinker" and scope == "bounded":
            if r.formal_depth != 16 or r.formal_params != {"HALF_PERIOD": 4}:
                raise ValueError("Unexpected sequential proof")
            data["depth"] = r.formal_depth
    if name != TASK:
        bench = source_block(bench_reply)
        required = STAGES if task else ("static", "compile", "lint", "synthesis")
        result, repair = check("skipped", "Fix the design first"), None
        if all(stages[k]["status"] == "passed" for k in required):
            result, repair = exercise(code, bench, top, task)
            result = check(result["status"], result["detail"])
            if not task:
                stages["simulation"] = result
                data["accepted"] = result["status"] == "passed"
        data["bench"] = dict(replyHash=digest(bench_reply), code=bench, codeHash=digest(bench), check=result)
        if repair:
            data["bench"]["repair"] = repair
        data["accepted"] = data["accepted"] and result["status"] == "passed"
    return dict(**data, checks=stages)


def handle(request):
    name = request.get("task")
    if name not in (TASK, "led_blinker", "custom") or request.get("op") not in ("probe", "grade"):
        raise ValueError()
    task = None if name == "custom" else rtlgym.load_task(name)
    if rtlgym.__version__ != "0.3.0" or (task and (task.id != name or task.top != name or not task.has_formal)):
        return {"error": "incompatible"}
    tools.require_tools()
    versions = tools.tool_versions()
    if not shutil.which("vvp") or "missing" in versions.values():
        return {"error": "unavailable"}
    key = task.fingerprint() if task else "custom simulation"
    engine = f"RTLGym {rtlgym.__version__} / task {key} / " + " / ".join(
        f"{tool} {value[:70]}" for tool, value in versions.items())
    if request["op"] == "probe":
        return {"ready": True, "task": name, "version": 1 if name == TASK else 2}
    reply = request["reply"]
    if not isinstance(reply, str) or not 0 < len(reply) <= 24000:
        raise ValueError()
    bench = request.get("bench")
    if name != TASK and (not isinstance(bench, str) or not 0 < len(bench) <= 24000):
        raise ValueError()
    return grade(reply, task, engine, bench_reply=bench)


if __name__ == "__main__":
    try:
        payload = sys.stdin.buffer.read(LIMIT + 1)
        if len(payload) > LIMIT:
            raise ValueError()
        answer = handle(json.loads(payload))
    except (tools.MissingToolError, FileNotFoundError, ImportError):
        answer = {"error": "unavailable"}
    except Exception:
        answer = {"error": "inconclusive"}
    print(json.dumps(answer, ensure_ascii=False, allow_nan=False))
