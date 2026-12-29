"""Test against the pinned local evaluator, without running untrusted HDL on the host."""
import asyncio
import json
import random
import runpy
import os
import subprocess
from pathlib import Path
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import build
from build import prepare, DEFAULT, HERE

with tempfile.TemporaryDirectory() as temp:
    prepare(DEFAULT, Path(temp))

sys.path.insert(0, str(DEFAULT))
import bridge
import benches
from rtlgym import EvalResult, load_task, tools
from rtlgym.checks import extract_code

task = load_task("popcount16")
led = load_task("led_blinker", HERE)
def fence(src):
    return "```systemverilog\n" + src.strip() + "\n```"


def led_result(t, src, **kwargs):
    return result(src, task_id=t.id, formal_complete=False, formal_depth=16, formal_params={"HALF_PERIOD": 4})


bench = fence("""module tb_led_blinker;
  led_blinker dut();
  initial begin if (1) $fatal(1, "fail"); $display("PASS"); $finish; end
endmodule""")
fixtures = json.loads((HERE.parent / "src" / "pilot-fixtures.json").read_text())


def result(code, **changes):
    base = dict(task_id=task.id, code_sha=bridge.digest(code)[:12], static_ok=True, compile_ok=True,
                lint_ok=True, synth_ok=True, latches=0, cells=10, depth=3, flops=0, tests_passed=3,
                tests_total=3, sim_complete=True, formal_status="pass", formal_complete=True, formal_depth=1)
    return EvalResult(**{**base, **changes})


class BridgeTests(unittest.TestCase):
    def test_upgrade_reuses_either_local_toolchain_without_pulling(self):
        for tag in ("rynitive-rtlgym:0.3.0-2", "rynitive-rtlgym:0.3.0-1"):
            builds = []

            def docker(cmd, **kwargs):
                if "inspect" in cmd:
                    return SimpleNamespace(returncode=int(cmd[-1] != tag))
                self.assertIn("build", cmd)
                self.assertIn("--network=none", cmd)
                self.assertIn("--pull=false", cmd)
                self.assertEqual(cmd[cmd.index("--tag") + 1], "rynitive-rtlgym:0.3.0-3")
                folder = Path(cmd[-1])
                recipe = (folder / "Dockerfile").read_text()
                self.assertTrue(recipe.startswith("FROM " + tag + "\nWORKDIR /opt/worker"))
                self.assertIn("COPY rtlgym/", recipe)
                self.assertNotIn("apt-get", recipe)
                builds.append(tag)
                return SimpleNamespace(returncode=0)

            with self.subTest(tag=tag), patch.object(sys, "argv", ["build.py", "--upgrade"]), \
                    patch.object(build, "docker_cli", return_value=Path(sys.executable)), \
                    patch.object(subprocess, "run", side_effect=docker):
                build.main()
                self.assertEqual(builds, [tag])

    def test_custom_static_rejections_explain_the_specific_problem(self):
        for problem, expected in (
            ('initial $display("hello");', r"\$display.*[Tt]estbench"),
            ("`define LIGHT 1", r"[Mm]acro.*`define"),
            ("assign led = `LIGHT;", r"[Mm]acro.*`LIGHT"),
            ("endmodule module helper;", r"[Ss]econd module.*helper"),
        ):
            with self.subTest(problem=problem), patch.object(benches, "custom_checks", side_effect=AssertionError):
                data = bridge.grade(fence(f"module project_top; {problem} endmodule"), None,
                                    "fixture", bench_reply=bench.replace(led.top, "project_top"))
                rejection = data["checks"]["static"]
                self.assertEqual(rejection["status"], "failed")
                self.assertRegex(rejection["detail"], expected)
                self.assertEqual(data["checks"]["compile"]["status"], "skipped")
                self.assertFalse(data["accepted"])

    def test_led_pair_uses_the_file_selected_by_compile_simulation(self):
        candidate = led.ref_path.read_text().replace("if (!rst_n)", "unique if (!rst_n)")
        self.assertIn("unique if", candidate)
        # Exercise the pinned compile_simulation with only its subprocesses replaced.
        def run(args, cwd, *unused, **kwargs):
            if args[0] == "iverilog":
                src = next(Path(cwd) / name for name in args if name.endswith((".sv", ".v")))
                if "unique if" in src.read_text():
                    return tools.ToolRun(False, 1, "design.sv:8: syntax error", 0)
                if "test.sv" in args:
                    self.assertEqual(src.name, "candidate_icarus.v")
            elif args[0] == "sv2v":
                target = next(arg.split("=", 1)[1] for arg in args if arg.startswith("--write="))
                Path(target).write_text(led.ref_path.read_text())
            elif args[0] == "vvp":
                return tools.ToolRun(True, 0, "PASS\n", 0)
            else:
                self.fail(args)
            return tools.ToolRun(True, 0, "", 0)

        with patch.object(tools, "run", side_effect=run):
            status, detail = benches.simulate_pair(candidate, benches.source_block(bench), led.top)
        self.assertEqual(status, "passed", detail)

    def test_led_compile_failure_after_reference_goes_to_the_implementer(self):
        for message in ("Testbench compilation: design.sv:8: syntax error", "Design compilation: syntax error"):
            with self.subTest(message=message), patch.object(benches, "simulate_pair", side_effect=[
                    ("passed", "ref"), ("failed", "Testbench mismatch: enable"), ("failed", message)]):
                data = bridge.grade(fence(led.ref_path.read_text()), led, "fixture", led_result, bench)
                self.assertEqual(data["bench"]["repair"], "implementer")
        with patch.object(benches, "simulate_pair", return_value=("failed", "Testbench compilation: test.sv")):
            data = bridge.grade(fence(led.ref_path.read_text()), led, "fixture", led_result, bench)
            self.assertEqual(data["bench"]["repair"], "tester")

    def test_led_design_compile_timeout_does_not_spend_a_retry(self):
        interrupted = tools.ToolRun(False, None, "timeout", 0, timed_out=True)
        with patch.object(tools, "compile_simulation", return_value=(interrupted, None)), \
             patch.object(tools, "run", side_effect=AssertionError):
            status, _ = benches.simulate_pair(led.ref_path.read_text(), benches.source_block(bench), led.top)
            self.assertEqual(status, "inconclusive")

    def assert_hint_rejected(self, task, statement, hint):
        top = task.top if task else "project_top"
        code = f"module {top}(input logic led_i, output logic led);\n{statement}\nendmodule\n"
        checked = {k: bridge.check("passed", "fixture") for k in bridge.STAGES}
        evaluator = Mock(side_effect=led_result)
        with patch.object(benches, "custom_checks", return_value=checked) as custom, \
             patch.object(benches, "exercise", return_value=(bridge.check("passed", "fixture"), None)) as run:
            data = bridge.grade(fence(code), task, "fixture", evaluator, bench.replace(led.top, top))
        self.assertEqual(data["checks"]["static"]["status"], "failed")
        self.assertIn(hint, data["checks"]["static"]["detail"])
        self.assertIn("write the full logic instead", data["checks"]["static"]["detail"].lower())
        self.assertFalse(data["accepted"])
        self.assertEqual(data["code"], code)
        self.assertEqual(data["codeHash"], bridge.digest(code))
        evaluator.assert_not_called()
        custom.assert_not_called()
        run.assert_not_called()

    def test_original_comment_and_attribute_hints_stop_led_and_custom_before_tools(self):
        for task in (led, None):
            for hint in ("translate_off", "translate_on", "synthesis off", "synthesis on",
                         "full_case", "parallel_case"):
                forms = ["// synthesis " + hint, "/* " + hint + " */"]
                if hint.endswith("_case"):
                    forms.append("(* keep = 1, " + hint + " *)")
                for form in forms:
                    with self.subTest(top=task and task.id, form=form):
                        self.assert_hint_rejected(task, form + "\nassign led = led_i;", hint)

    def test_custom_qualifiers_in_code_only(self):
        for text in ('// a unique case', '/* priority if */', 'wire full_case;',
                     'localparam NAME = "// translate_off unique if";', '(* note = "full_case" *)'):
            self.assertIsNone(benches.synthesis_hint(text, bridge.checks.repair_source(text), True))
        self.assertIsNone(benches.synthesis_hint("unique if (enable)", "unique if (enable)", False))
        for qualifier in ("unique", "unique0", "priority"):
            for keyword in ("case", "casez", "casex", "if"):
                with self.subTest(qualifier=qualifier, keyword=keyword):
                    body = "led = 1'b1;" if keyword == "if" else "1'b1: led = 1'b1; endcase"
                    statement = f"always_comb begin led = 1'b0; {qualifier} {keyword} (led_i) {body} end"
                    self.assert_hint_rejected(None, statement, qualifier + " " + keyword)
        self.assert_hint_rejected(None, "unique /* split */ if (led_i) led = 1;", "unique if")

    def test_build_mismatch_names_the_pin_and_stops_before_docker(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder)
            prepare(DEFAULT, source)
            (source / "rtlgym" / "checks.py").write_text("# different revision")
            result = subprocess.run([sys.executable, "-B", str(HERE / "build.py"),
                                     "--source", folder, "--check"],
                                    capture_output=True, text=True, timeout=15)
            self.assertNotEqual(result.returncode, 0)
            lines = (result.stdout + result.stderr).strip().splitlines()
            self.assertEqual(len(lines), 1)
            self.assertRegex(lines[0], r"RTLGym.*5f318d8.*[Nn]othing was built")

    def test_long_diagnostics_keep_the_compile_error_and_fit_the_receiver(self):
        log = "x" * 1988 + "syntax error"
        data = bridge.summarize(result("x", compile_ok=False, compile_log=log))
        self.assertEqual(data["compile"]["detail"], log)
        self.assertEqual(bridge.check("failed", "a" * 3000)["detail"], "a" * 2000)
        wide = bridge.check("failed", "a" + "\U0001f680" * 2000)["detail"]
        self.assertLessEqual(len(wide.encode("utf-16-le")), 2200 * 2)
        self.assertNotIn("\ufffd", wide)

    def test_led_and_custom_tools_get_the_same_design_without_directives(self):
        original = led.ref_path.read_text().replace("assign led = phase >= HALF_PERIOD;", """\
wire led_i = (phase >= HALF_PERIOD);
    assign led = 1'b0
    // a unique case
      | led_i
    // priority if mentioned in a comment
    ;""")
        self.assertIn("// a unique case", original)
        for candidate, top in [(led, led.top), (None, "project_top")]:
            with self.subTest(top=top):
                code = original.replace(led.top, top)
                expected = bridge.checks.repair_source(code)
                self.assertNotIn("//", expected)
                seen = {}

                def tool(name, value):
                    def run(src, *args):
                        seen[name] = src.read_text()
                        return value
                    return run

                def evaluate(t, src, **kwargs):
                    seen["evaluate"] = src
                    return led_result(t, src)

                with patch.object(tools, "compile_iverilog", tool("compile", tools.ToolRun(True, 0, "", 0))), \
                     patch.object(tools, "lint_verilator", tool("lint", tools.LintResult(True, [], 0, "", 0))), \
                     patch.object(tools, "synth_yosys", tool("synth", tools.SynthResult(True, latches=0))), \
                     patch.object(benches, "simulate_pair", side_effect=[
                         ("passed", "ok"), ("failed", "Testbench mismatch: enable"), ("passed", "ok")]) as sim:
                    data = bridge.grade(fence(code), candidate, "fixture", evaluate, bench.replace(led.top, top))
                self.assertTrue(data["accepted"])
                self.assertEqual(data["code"], code)
                self.assertEqual(data["codeHash"], bridge.digest(code))
                self.assertEqual(data["replyHash"], bridge.digest(fence(code)))
                self.assertEqual(set(seen), {"evaluate"} if candidate else {"compile", "lint", "synth"})
                seen["tester"] = sim.call_args.args[0]
                for name, text in seen.items():
                    self.assertEqual(text, expected, name)

    def test_varied_enable_detects_inversion_after_4000_clocks(self):
        # Exercise the actual stimulus and assertions without an HDL simulator.
        dut = SimpleNamespace(clk=None, rst_n=SimpleNamespace(), enable=SimpleNamespace(),
                              led=SimpleNamespace())
        samples = []
        age = phase = 0

        async def rising_edge(clk):
            nonlocal age, phase
            reset_n, enable = dut.rst_n.value, dut.enable.value
            samples.append((reset_n, enable))
            age = age + 1 if reset_n else 0
            phase = (phase + enable) % 8 if reset_n else 0
            dut.led.value = int(phase >= 4) ^ int(invert and age >= 4000)

        async def settle(*args):
            pass

        triggers = SimpleNamespace(RisingEdge=rising_edge, FallingEdge=settle, ReadOnly=settle)
        with patch.dict(sys.modules, {"cocotb": SimpleNamespace(test=lambda: lambda f: f),
                                      "cocotb.clock": SimpleNamespace(Clock=Mock()),
                                      "cocotb.triggers": triggers}):
            varied = runpy.run_path(str(led.test_path))["varied_enable"]
        invert = True
        with self.assertRaisesRegex(AssertionError, "led=.*expected"):
            asyncio.run(varied(dut))
        self.assertEqual(age, 4000)
        invert = False
        samples.clear()
        asyncio.run(varied(dut))
        rng = random.Random(712)
        self.assertEqual(samples[1:161], [(int(rng.randrange(16) != 0), rng.randrange(2)) for _ in range(160)])
        self.assertGreaterEqual(age, 4096)

    def test_every_grade_identifies_the_evaluator_even_on_static_failure(self):
        from rtlgym import evaluator
        self.assertEqual(evaluator.GRADER_VERSION, "13")
        for candidate in (task, led, None):
            with self.subTest(task=candidate and candidate.id):
                data = bridge.grade("bad", candidate, "fixture", bench_reply=bench)
                self.assertEqual(data.get("graderVersion"), evaluator.GRADER_VERSION)

    def test_led_proof_leaves_unreset_registers_free(self):
        # Check the actual script produced by the pinned formal frontend without
        # running any HDL on the host. The Docker pilot tests the verdict.
        from rtlgym import formal
        script = formal._script(led, led.ref_path, Path("candidate.sv"), 16, 30)
        self.assertIn("-set-at 1 in_rst_n 0", script)
        self.assertIn("-set-at 2 in_rst_n 1", script)
        self.assertIn("-seq 16", script)
        self.assertNotIn("-set-init-zero", script)
        self.assertIn("setundef -undriven -anyseq", script)

    def test_led_contract_and_bounded_check(self):
        self.assertEqual(led.formal, dict(depth=16, reset="rst_n", reset_active=0, params={"HALF_PERIOD": 4}))
        self.assertEqual(tools.expected_tests(led.test_path), ["exact_timing", "pause_resume_reset", "varied_enable"])
        self.assertTrue(benches.allowed(led.ref_path.read_text(), led.top))
        with patch.object(benches, "simulate_pair", side_effect=[
            ("passed","ref"),("failed","Testbench mismatch: led"),("passed","candidate")]) as sim:
            data = bridge.grade(fence(led.ref_path.read_text()), led, "fixture", led_result, bench)
        self.assertTrue(data["accepted"])
        self.assertEqual((data["scope"], data["depth"]), ("bounded", 16))
        self.assertEqual(data["bench"]["replyHash"], bridge.digest(bench))
        self.assertEqual(data["bench"]["check"]["status"], "passed")
        self.assertIn("else if (1'b1)", sim.call_args_list[1].args[0])

    def test_weak_bench_and_timeout_never_pass(self):
        for status, repair in [("passed", "tester"), ("inconclusive", None)]:
            with patch.object(benches, "simulate_pair", return_value=(status,"fixture")):
                data = bridge.grade(fence(led.ref_path.read_text()), led, "fixture", led_result, bench)
            self.assertFalse(data["accepted"])
            self.assertEqual(data["bench"].get("repair"),repair)
        with patch.object(benches, "simulate_pair", side_effect=[
            ("passed","ref"), ("failed","Testbench mismatch: enable"), ("failed","Testbench mismatch: led")]):
            data = bridge.grade(fence(led.ref_path.read_text()), led, "fixture", led_result, bench)
            self.assertEqual(data["bench"]["repair"], "implementer")

    def test_forbidden_and_ambiguous_sources_rejected_before_simulation(self):
        with patch.object(benches, "simulate_pair", side_effect=AssertionError):
            for bad in [bench+"\n"+bench,bench.replace("$display", "$system"),bench.replace("$display", "$fopen"),
                        bench.replace("initial","`include"), bench.replace("tb_led_blinker","other")]:
                data = bridge.grade(fence(led.ref_path.read_text()), led, "fixture", led_result, bad)
                self.assertFalse(data["accepted"])
                self.assertEqual(data["bench"]["repair"],"tester")
        with self.assertRaises(ValueError):
            bridge.handle({"task":"../led_blinker", "op":"probe"})
        with self.assertRaises(ValueError):
            bridge.handle({"task":"led_blinker", "op":"shell"})

    def test_custom_stages_and_nonzero_missing_or_incomplete_simulation(self):
        top = "project_top"
        code = fence("module project_top(input x, output y); assign y = x; endmodule")
        test = bench.replace("led_blinker", top)
        with patch.object(tools, "compile_iverilog", return_value=tools.ToolRun(True,0,"",0)), \
             patch.object(tools, "lint_verilator", return_value=tools.LintResult(True,[],0,"",0)), \
             patch.object(tools, "synth_yosys", return_value=tools.SynthResult(True,latches=0)):
            for log, rc, timed, expected in [("PASS\n",0,False,"passed"), ("",0,False,"failed"),
                    ("PASS\n",1,False,"failed"), ("PASS\n",None,True,"inconclusive")]:
                with patch.object(tools, "run", side_effect=[
                    tools.ToolRun(True,0,"",0),tools.ToolRun(rc==0,rc,log,0,timed_out=timed)]):
                    data = bridge.grade(code,None,"fixture",bench_reply=test)
                    self.assertEqual(data["scope"], "none")
                    self.assertEqual(data["checks"]["formal"]["status"], "skipped")
                    self.assertEqual(data["checks"]["simulation"]["status"], expected)
                    self.assertEqual(data["accepted"],expected=="passed")

    def test_minimal_build_inputs_start_without_global_packages(self):
        with tempfile.TemporaryDirectory() as folder:
            prepare(DEFAULT, Path(folder))
            env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR", "TMP", "TEMP") if k in os.environ}
            env.update(PATH="", HOME=folder, USERPROFILE=folder)
            response = subprocess.run([sys.executable, "-B", "-S", "bridge.py"], cwd=folder, env=env,
                                      input=b'{"op":"probe","task":"popcount16"}',
                                      stdout=subprocess.PIPE, timeout=15, check=True)
            self.assertEqual(json.loads(response.stdout), {"error": "unavailable"})

    def test_real_fixture_extraction_and_static_policy(self):
        for name, code in fixtures.items():
            self.assertEqual(code, (task.candidates_dir / (name + ".sv")).read_text())
            text = "Answer\n~~~systemverilog\n" + code + "~~~"
            def evaluate(t, src, use_cache, use_formal):
                self.assertIs(t, task)
                self.assertFalse(use_cache)
                self.assertTrue(use_formal)
                # A fenced reply preserves leading comments, unlike bare RTL.
                self.assertEqual(src, code)
                self.assertEqual(extract_code(src, task.top),extract_code(code, task.top))
                return result(src)
            self.assertEqual(bridge.grade(text, task, "fixture", evaluate)["checks"]["static"]["status"], "passed")

    def test_rejected_inputs_never_reach_tools(self):
        for code in ("assign y=1;", (task.candidates_dir / "hack_finish.sv").read_text(),
                     (task.candidates_dir / "syntax_error.sv").read_text()):
            data = bridge.grade(code, task, "fixture", lambda *_args, **_kw: self.fail())
            self.assertFalse(data["accepted"])
            self.assertEqual(data["checks"]["static"]["status"], "failed")
            self.assertEqual(data["checks"]["compile"]["status"], "skipped")

    def test_actual_evaluator_stops_on_missing_tools(self):
        with patch.object(tools, "_TOOLS_CHECKED", False), patch.object(tools.shutil, "which", return_value=None):
            with self.assertRaises(tools.MissingToolError):
                bridge.grade(fixtures["good_loop"], task, "fixture")

    def test_compiler_error_and_warning_stay_separate(self):
        out = bridge.summarize(result("x", compile_ok=False, compile_log="line 3 syntax error"))
        self.assertEqual(out["compile"]["status"], "failed")
        self.assertEqual(out["lint"]["status"], "skipped")
        out = bridge.summarize(result("x", lint_warnings=["WIDTH"], lint_log="%Warning-WIDTH: line 3"))
        self.assertIn("WIDTH", out["lint"]["detail"])
        self.assertEqual(out["compile"]["status"], "passed")

    def test_infrastructure_is_not_a_defect(self):
        for changes, stage in [
            (dict(sim_timed_out=True), "simulation"),
            (dict(sim_complete=False), "simulation"),
            (dict(compile_ok=False, compile_log="[timeout after 30s]"), "compile"),
            (dict(lint_ok=False, lint_log="tool not found"), "lint"),
            (dict(resource_failures={"synthesis": "time limit"}), "synthesis"),
            (dict(formal_status="timeout"), "formal"),
            (dict(formal_status="error"), "formal")]:
            self.assertEqual(bridge.summarize(result("x", **changes))[stage]["status"], "inconclusive")

    def test_disabled_bounded_and_exhaustive_are_distinct(self):
        disabled = result("x", formal_status="disabled")
        self.assertTrue(disabled.accepted)
        self.assertEqual(bridge.summarize(disabled)["formal"]["status"], "skipped")
        bounded = result("x", formal_complete=False, formal_depth=4)
        self.assertIn("bounded to 4", bridge.summarize(bounded)["formal"]["detail"])
        self.assertIn("exhaustive", bridge.summarize(result("x"))["formal"]["detail"])

    def test_format_failure_and_escape(self):
        out = bridge.summarize(result("x", tests_passed=2, test_failures={"test_extremes": "x=0xffff: count=0, expected 16"}))
        self.assertIn("count=0, expected 16", out["simulation"]["detail"])
        trace = "inputs[x=0xbeef] reference[count=0x0d] yours[count=0x0c]"
        data = bridge.grade(fixtures["escape_rare_input"], task, "synthetic",
                            lambda t, src, **kwargs: result(src, formal_status="fail", formal_counterexample=trace))
        self.assertTrue(data["testEscape"])
        self.assertFalse(data["accepted"])
        self.assertIn(trace, data["checks"]["formal"]["detail"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
