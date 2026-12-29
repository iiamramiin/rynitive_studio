# Rynitive Studio capabilities

**Windows x64 · 0.4.1 · Updated December 29, 2026**

These results cover the 0.4.1 source and the checks named below. Opening the portable application on a Windows desktop is still pending.

On December 29, 2026, all 120 tests ran and passed on Windows x64 with Node.js 24.24.0. The build, offline protocol check, 25 bridge tests and all 13 Chrome UI groups passed, including the Windows terminal checks. Two filesystem checks simulated link metadata because the test environment denied hard-link and junction creation.

**Status key** · ✅ Checked · 🟡 Partial or awaiting verification · ⛔ Blocked · ⏳ Planned

## At a glance

| Capability | Status | Scope |
| --- | --- | --- |
| Portable package contents | ✅ Checked | The Windows x64 build contains both executables, all six application bundles, terminal modules, licenses and the 16 pinned grader files. All 30 local guide links resolved. Private development notes were excluded. |
| Source launcher | 🟡 Partial | A Windows test with a temporary package folder confirmed that the launcher attempts the current build and stops if it fails. Opening the native window remains unverified. |
| [New projects](README.md#create-led-blinker-with-agents) | ✅ Checked | Chrome exercised the folder picker with a simulated dialog, saved workflow settings and displayed the selected task. |
| [Verification and Example Projects](README.md#choose-a-task-and-verification-mode) | ✅ Checked | Chrome covered both verification modes, both examples, restoring the original task and reopening saved settings. |
| [Free roles and steps](README.md#assign-the-work) | 🟡 Partial | Tests and Chrome covered templates, ordering, dependencies, validation, restart and one agent planning and reviewing. A saved plan can exceed the 96,000-character handoff limit as upstream replies accumulate. |
| [Corrections to the responsible agent](README.md#who-corrects-a-problem) | 🟡 Partial | Windows tests covered premature verification requests, actual RTL defects and a fixed testbench target with a second tester. Docker and Live behavior still need verification. |
| [Assignment check](README.md#existing-projects) | ✅ Checked | Chrome previewed a new order and cancelled it without dispatch. A Demo test saved and reopened a four-agent team with its original models, then ran verification before review and saved documentation. |
| Saved project compatibility | ✅ Checked | Projects without steps kept their order, routing and saved form. The released 0.4.0 loader opened a project with steps, kept its settings and skipped its runs. |
| [Individual agent models](README.md#plus-only-live-use) | ✅ Checked | Chrome covered saving and resetting overrides. An offline test server checked new and resumed threads, specialists and the Manager's summary. Live model access remains unverified. |
| Spelling suggestions | 🟡 Partial | A simulated Electron menu tested replacement and missing suggestions. The installed Windows dictionary still needs a native check. |
| Demo and agent coordination | ✅ Checked | Scripted agents passed replies in dependency order. Demo grades are simulated. |
| Graph, timeline and reports | 🟡 Partial | Chrome covered route selection, the Inspector, saved reports and project isolation. Inclusion of plain text from Other work in `report.md` can depend on the agent's name or role description. Use Documentation for a dedicated document. |
| [Project files](README.md#project-files-and-terminal) | ✅ Checked | The editor and Explorer opened sources. Chrome covered manual copy, rejection, approval and opening the saved pair. |
| [Automatic saves](README.md#automatic-saves) | ✅ Checked | Windows tests covered manual edits, corrections and Explorer refresh. Other work with a differently capitalized module name gets a separate file, preserving the graded design, testbench and any `.generated.sv` copies. |
| [Column editing](README.md#column-editing) | ✅ Checked | Chrome covered Alt+drag, reverse drag, aligned typing, rectangular replacement, paste, undo and redo. |
| [Read-only PowerShell](README.md#read-only-powershell) | ✅ Checked | Windows PowerShell processed saved project data through the restricted command path. Tests covered stale reviews and rejected commands. |
| [Interactive PowerShell](README.md#interactive-powershell) | 🟡 Partial | Chrome exercised input, resizing, tab switching and closing with a simulated desktop shell. The packaged session still needs a native check. |
| Native approvals | 🟡 Partial | Automated tests cover creation, replacement and stale edits. Verify the native overwrite prompt on a disposable file. |
| [Pilot](README.md#try-the-popcount16-workflow) | 🟡 Partial | Tests used injected grades to exercise retries and reporting. A Pilot with the updated worker still needs Docker. |
| [Live mode](README.md#plus-only-live-use) | 🟡 Partial | The offline protocol probe initialized a read-only thread. Sign-in, renewal and model responses require separate verification. |

## Restart and recovery

| Capability | Status | Scope |
| --- | --- | --- |
| Pause, approval and resume | ✅ Checked | Automated process restarts preserved pending approvals. A replay stopped at a second REVISE for a different step restored the same inputs and feedback as the uninterrupted Demo. |
| Saved history | ✅ Checked | Chrome reopened saved runs with an isolated profile and a simulated desktop shell. |
| Damaged run files | ✅ Checked | Tests preserved a damaged journal, displayed a notice and loaded the other runs. |
| Unclear review verdict | ✅ Checked | Tests covered formatted verdicts and the owner's explicit PASS or REVISE decision. |
| Errors before dispatch | ✅ Checked | Simulated failures paused the workflow and preserved the original handoff. |
| Interrupted turn | 🟡 Partial | Synthetic histories covered completed, missing, ambiguous and in-progress turns. No interrupted account turn was tested. |
| Native restart | ⛔ Blocked | Electron failed to launch in the Windows test environment. Run `npm.cmd run test:native` on a Windows desktop to check both the fixed-role workflow and the saved review approval in the explicit LED workflow. |

## Phase 1.5 · RTLGym verification engine

The worker uses a reviewed subset of RTLGym. [Setup and acceptance checks](README.md#set-up-real-rtlgym-checks) explain the dependency pin and required Linux container. **Preflight** establishes readiness. **Grade** records the verdict, hashes, checks and proof scope. A successful Demo illustrates the workflow without measuring a design.

| Capability | Status | Scope |
| --- | --- | --- |
| Worker setup | 🟡 Partial | All 16 reviewed files at `5f318d8` matched the manifest. Tests simulated offline upgrades from either previous toolchain. Docker was unavailable to build and test `rynitive-rtlgym:0.3.0-3`. |
| Grader version | ✅ Checked | The Python bridge returned the evaluator version on all three tasks. Tests covered display, reports, final events and the “not recorded” fallback for older journals. |
| Evidence integrity | ✅ Checked | Inline HDL, signal names in diagnostics and original source hashes survived validation and reload. Tests also covered credential filtering. |
| Diagnostic length | ✅ Checked | The bridge retained a 2,000-character compile error. Seven long diagnostics fit the receiver limits. |
| Corrections | ✅ Checked | Tests exercised ten corrections, rejected eleven and forwarded early requests for verification without spending a correction. Injected grades and named review defects returned to the responsible step. |
| LED simulation source | 🟡 Partial | The pinned RTLGym compiler helper selected the converted file in a test with simulated subprocesses. Confirm the `unique if` design with real tools in Docker. |
| Static diagnostics | ✅ Checked | Tests confirmed that diagnostics identify `$display`, macro definitions and uses, and extra modules by name. |
| LED blinker | 🟡 Partial | A software model exercised the three-test suite's random stimulus. It caught an inversion at clock 4,000 and checked 4,096 consecutive clocks without reset. The Docker simulation and 16-step proof remain pending. |
| [Synthesis hints](README.md#write-the-complete-logic) | ✅ Checked | Static tests reject synthesis directives in LED and custom designs. They also reject custom decision qualifiers and allow ordinary comments. |
| Custom RTL and testbench | 🟡 Partial | The Docker checks require static rejection of `translate_off` and nonzero flip-flops for the normally commented design. Custom tasks have no formal reference. |
| Compilation, lint, simulation, synthesis and formal comparison | 🟡 Pending | Run the worker acceptance suite to measure Icarus, Verilator, cocotb and Yosys results. |
| Zero-cell regression | 🟡 Docker pending | The grader 13 acceptance suite requires the Popcount16 and LED zero-cell fixtures to pass simulation and fail formal comparison. |
| LED output reset | 🟡 Partial | The bridge test checks the generated proof script for arbitrary starting values and first-cycle reset. The Docker test requires formal failure when reset clears only the counter. |

### Expected popcount16 results

| Fixture | Status | Acceptance criterion |
| --- | --- | --- |
| Correct loop | 🟡 Pending | All checks pass, including exhaustive equivalence over 65,536 input values. |
| Width bug | 🟡 Pending | Simulation detects 0 instead of 16 at `0xFFFF`. With one retry the corrected design passes. |
| Rare input | 🟡 Pending | Sampled simulation passes. Formal comparison detects 12 instead of 13 at `0xBEEF`. |

## Next milestones

| Capability | Status | Next check |
| --- | --- | --- |
| Updated worker and portable application | 🟡 Pending | Run Docker acceptance and open the Windows package. Check for **v0.4.1** in the status bar, then verify saved workflows, the terminal and file prompts. |
| Vivado and QuestaSim | ⏳ Planned | Collect vendor tool reports. |
| Parallel repository editing | ⏳ Planned | Isolate concurrent writers before enabling parallel edits. |

[Setup and usage](README.md) · [Architecture](ARCHITECTURE.md) · [Reliability rules](ARCHITECTURE.md#reliability-changes-after-030)
