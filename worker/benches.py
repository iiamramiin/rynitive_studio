"""Project tests run inside the same disposable sandbox as the RTLgym tools."""
from pathlib import Path
import re
import tempfile

from rtlgym import checks, tools


NON_CODE = re.compile(r'"(?:\\.|[^"\\])*"|\\\S+|//[^\n]*|/\*.*?\*/', re.S)
COMMENT_HINT = re.compile(r"\b(?:translate_(?:off|on)|synthesis\s+(?:off|on)|full_case|parallel_case)\b", re.I)
CASE_HINT = re.compile(r"\b(?:full_case|parallel_case)\b", re.I)
QUALIFIER = re.compile(r"\b(?:unique0?|priority)\s+(?:case[zx]?|if)\b")


def synthesis_hint(submitted, code, custom):
    """Inspect saved comments as well as the design that reaches the tools."""
    for token in NON_CODE.finditer(submitted):
        if token[0].startswith(("//", "/*")):
            match = COMMENT_HINT.search(token[0])
            if match:
                return match[0]
    plain = NON_CODE.sub(" ", code)
    for attribute in re.finditer(r"\(\*(?!\)).*?\*\)", plain, re.S):
        match = CASE_HINT.search(attribute[0])
        if match:
            return match[0]
    if custom:
        match = QUALIFIER.search(plain)
        if match:
            return " ".join(match[0].split())
    return None


def source_block(text):
    blocks = re.findall(r"^```(?:systemverilog|sv)[ \t]*\n([\s\S]*?)^```[ \t]*$",
                        text.replace("\r\n", "\n"), re.M | re.I)
    return blocks[0].strip() + "\n" if len(blocks) == 1 else ""


def source_problem(code, top, bench=False):
    # Conservative subset, in addition to the container and process limits.
    body = re.sub(r"(?m)^\s*`timescale\s+\d+[pfnum]?s\s*/\s*\d+[pfnum]?s\s*$", "", code)
    macro = re.search(r"`\w*", body)
    if macro:
        return f"Macro or directive {macro[0]} is unsupported. Expand it into self-contained logic."
    if "\x00" in body:
        return "Remove the NUL character from the source."
    plain = re.sub(r'"(?:\\.|[^"\\])*"|//[^\n]*|/\*.*?\*/', " ", body, flags=re.S)
    modules = re.findall(r"\bmodule\s+(\w+)", plain)
    if len(modules) > 1:
        extra = next((name for name in modules if name != top), modules[1])
        return f"Second module '{extra}' is unsupported. Put all logic inside {top}."
    if modules != [top] or not checks.has_complete_module(code, top):
        return f"Return one complete module {top} in one systemverilog fence."
    permitted = {"clog2", "signed", "unsigned", "bits"}
    if bench:
        permitted |= {"display", "fatal", "finish", "time", "error"}
    for name in re.findall(r"\$(\w+)", body):
        if name not in permitted:
            if name == "display":
                return "$display is for simulation. Move it to the testbench."
            return f"System task or function ${name} is unsupported in {top}. Remove it."
    return None


def allowed(code, top, bench=False):
    return source_problem(code, top, bench) is None


def custom_checks(code, top, check, decision):
    """There is no golden model for a user brief."""
    out = {k: check("skipped", "Earlier check did not pass") for k in
           ("compile", "lint", "simulation", "synthesis")}
    out["static"] = check("passed", "RTLgym policy checks")
    out["formal"] = check("skipped", "No reference design. Simulation only.")
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        src = root / "design.sv"
        src.write_text(code)
        compiled = tools.compile_iverilog(src, top, root)
        out["compile"] = decision(compiled.ok, "Icarus" if compiled.ok else compiled.log,
                                  trouble=compiled.timed_out, diagnostic=bool(compiled.log))
        if not compiled.ok:
            return out
        lint = tools.lint_verilator(src, top, root / "lint")
        out["lint"] = decision(lint.ok, lint.log or "Verilator", diagnostic=bool(lint.errors))
        syn = tools.synth_yosys(src, top, root / "synth")
        out["synthesis"] = decision(syn.ok and syn.latches == 0,
            f"Yosys: cells {syn.cells}, flops {syn.flops}, latches {syn.latches}" if syn.ok else syn.log,
            trouble=bool(syn.resource_limit or syn.ppa_unavailable),
            diagnostic=bool(syn.log or syn.latches))
    return out


def compile_failure(build, stage):
    if build.timed_out or not build.returncode or build.returncode < 0:
        return "inconclusive", stage + " compilation interrupted"
    return "failed", stage + " compilation: " + build.log[:2000]


def simulate_pair(code, bench, top):
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        source = root / "design.sv"
        source.write_text(code)
        if top == "led_blinker":
            # Match the evaluator's native Icarus or sv2v choice for this DUT.
            compiled, source = tools.compile_simulation(source, top, root)
            if not compiled.ok:
                return compile_failure(compiled, "Design")
        (root / "test.sv").write_text(bench)
        build = tools.run(["iverilog", "-g2012", "-s", "tb_" + top, "-o", "test.vvp",
                           str(source), "test.sv"], root, 20)
        if not build.ok:
            return compile_failure(build, "Testbench")
        sim = tools.run(["vvp", "-n", "test.vvp"], root, 10)
        if sim.timed_out or sim.returncode is None or sim.returncode < 0:
            return "inconclusive", "Testbench incomplete or exceeded resource limit"
        if not sim.ok or re.search(r"^(?:FATAL|ERROR):", sim.log, re.M):
            fatal = re.search(r"^FATAL: test\.sv:\d+: (.*)", sim.log, re.M)
            return "failed", "Testbench mismatch: " + fatal[1][:300] if fatal and not sim.ok else "Simulation failed"
        if sim.log.splitlines().count("PASS") != 1:
            return "failed", 'Expected one line containing PASS at completion.'
        return "passed", "Self-checking SystemVerilog testbench passed"


def exercise(code, bench, top, task):
    def result(status, detail, repair="tester"):
        return {"status": status, "detail": detail}, repair if status == "failed" else None

    if (not allowed(bench, "tb_" + top, True) or "$fatal" not in bench
            or not re.search(rf"\b{top}\b\s*(?:#\s*\(|\w+\s*\()", bench)):
        return result("failed", f"Supply one fenced tb_{top} with a DUT, $fatal and PASS.")
    if task:
        ref = task.ref_path.read_text()
        good, detail = simulate_pair(ref, bench, top)
        if good != "passed":
            return result(good, "On reference: " + detail)
        mutant = ref.replace("else if (enable)", "else if (1'b1)")
        if mutant == ref:
            raise ValueError("Missing pause mutation")
        bad, detail = simulate_pair(mutant, bench, top)
        if bad == "inconclusive":
            return result(bad, detail)
        if bad != "failed" or not detail.startswith("Testbench mismatch:"):
            return result("failed", "The testbench must detect ignored enable with $fatal(1, ...).")
    status, detail = simulate_pair(code, bench, top)
    if task and status == "passed":
        return result("passed", "Passed reference and candidate. Caught the ignored-enable defect.")
    # The identical LED bench already compiled against the reference above.
    design_error = detail.startswith("Testbench mismatch:") or (
        task is not None and detail.startswith(("Design compilation:", "Testbench compilation:")))
    return result(status, detail, "implementer" if design_error else "tester")
