"""One bounded request per isolated Linux container. No agent or CLI imports."""
import hashlib
import json
import re
import shutil
import sys

import rtlgym
from rtlgym import checks, tools

TASK = "popcount16"
LIMIT = 160000
STAGES = ("static", "compile", "lint", "simulation", "synthesis", "formal")
RESOURCE = re.compile(r"timeout after|timed out|time limit|budget exhausted|out of memory|"
                      r"cannot allocate|segmentation fault|killed by|tool not found|"
                      r"no space left|internal error|malformed synthesis", re.I)


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def check(status, detail):
    return {"status": status, "detail": str(detail).strip()[:1000]}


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
    out["compile"] = decision(d["compile_ok"], "Icarus · " + (d["sim_frontend"] or log or "no result"),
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


def grade(reply, task, engine, evaluate=rtlgym.evaluate):
    code = checks.extract_code(reply, TASK)
    policy = checks.static_check(code, TASK)
    complete = checks.has_complete_module(code, TASK)
    data = dict(task=TASK, replyHash=digest(reply), code=code, codeHash=digest(code),
                engine=engine, accepted=False, testEscape=False, scope="none")
    if not complete or not policy.ok:
        stages = {k: check("skipped", "Static rejection") for k in STAGES}
        message = "; ".join(policy.violations) if complete else "Return one complete module popcount16."
        stages["static"] = check("failed", message)
    else:
        r = evaluate(task, code, use_cache=False, use_formal=True)
        if r.task_id != TASK or r.code_sha != digest(code)[:12]:
            raise ValueError("Uncorrelated evaluator result")
        stages = summarize(r)
        scope = ("exhaustive" if r.formal_complete else "bounded") if r.formal_status in ("pass", "fail") else "none"
        data.update(accepted=r.accepted, testEscape=r.test_escape, scope=scope)
    return dict(**data, checks=stages)


def handle(request):
    if request.get("task") != TASK or request.get("op") not in ("probe", "grade"):
        raise ValueError()
    task = rtlgym.load_task(TASK)
    if rtlgym.__version__ != "0.3.0" or task.id != TASK or task.top != TASK or not task.has_formal:
        return {"error": "incompatible"}
    tools.require_tools()
    versions = tools.tool_versions()
    if not shutil.which("vvp") or "missing" in versions.values():
        return {"error": "unavailable"}
    engine = f"RTLgym {rtlgym.__version__} · task {task.fingerprint()} · " + " · ".join(
        f"{tool} {value[:70]}" for tool, value in versions.items())
    if request["op"] == "probe":
        return {"ready": True, "task": TASK, "version": 1}
    reply = request["reply"]
    if not isinstance(reply, str) or not 0 < len(reply) <= 24000:
        raise ValueError()
    return grade(reply, task, engine)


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
