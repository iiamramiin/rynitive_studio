# Rynitive Studio capabilities

**Version 0.3.0 · Windows x64 · Updated December 28, 2026**

Studio coordinates roles sequentially. The owner can browse, edit and approve sources in [Project files](README.md#project-files-and-terminal). The bottom panel has separate interactive PowerShell and Read-only tabs. Agents supply proposals through public replies. Demo simulates checks. Pilot requires the local RTLgym image. Live uses the authorized ChatGPT plan.

**Windows Demo confirmed** — [Counter lab run #5](PROGRESS.md#counter-lab-run-5) completed the popcount16 workflow with four scripted agents and two simulated RTLgym submissions. Grade #21 passed. The desktop showed 37 events and 16 messages.

**[Pilot #9 completed](PROGRESS.md#pilot-9-results)** — The local RTLgym worker caught a defect at `0xBEEF` that all three simulation tests missed. After one scripted correction, grade #26 passed exhaustive equivalence across all 65,536 inputs. The 42-event report matched the journal. No Codex turn ran.

**[LED Blinker](PROGRESS.md#led-blinker)** - The packaged Windows app opened a separate project, saved a review task with two SystemVerilog sources and displayed the design in the editor. A local Icarus Verilog simulation passed 27 cycles outside Studio.

**Next milestone** - Package the [reliability fixes](PROGRESS.md#reliability-fixes-after-030) as 0.3.1 and check them in the Windows app. In the same session, check interactive PowerShell by running `python run.py` in LED Blinker, then Alt+drag and overwrite approval on a disposable file. A Live benchmark requires separate authorization.

**Source changes after 0.3.0** - Five reliability bugs are fixed in the source and covered by 16 new tests. The packaged 0.3.0 app does not include them yet. See [what changed](ARCHITECTURE.md#reliability-changes-after-030) and the [evidence](PROGRESS.md#reliability-fixes-after-030).

**Version 0.3.0** - [Interactive PowerShell](README.md#interactive-powershell) starts in the selected project after one native confirmation. Only the owner can use the prompt. Agent suggestions continue through the five-command Read-only tab. The packaged shell host ran real PowerShell commands. The UI passed in Chrome with simulated IPC. Starting and using a session in the packaged window still needs a check. See the [test results](PROGRESS.md#interactive-powershell-in-030).

**Version 0.2.1** — [Alt+drag column editing](README.md#column-editing) supports aligned typing and rectangular replacement. The production renderer passed the [column editing tests](PROGRESS.md#column-editing-in-021) in Chrome. The packaged desktop gesture still needs a native check.

## Phase 1.0 · Current capabilities

| Capability | Status | What works today |
| --- | --- | --- |
| ChatGPT authentication | ✅ Verified | The Windows app signed in and obtained permission to use the ChatGPT plan. |
| Real Codex responses | ✅ Verified | Live run #3 completed five turns across four role threads. |
| Automatic agent coordination | ✅ Verified with approvals | The app routed replies between roles without manual copying. Each live handoff was approved individually. |
| Visual communication graph | ✅ Verified | The graph showed ten handoffs and replies across eight routes. Clicking a timestamp opened the message in the Inspector. |
| Persistent history | ✅ Verified | The original live report matched 37 events. A separate Windows recovery test restored the same Demo across five processes. |
| Generate RTL code as text | ✅ Verified | The Implementer proposed `assign y = a ^ b;`. The Reviewer and Tester checked all four binary cases by inspection. |

**Completed · Live handoff.** In Counter lab run #3, the Implementer received the Manager’s actual reply. The Reviewer returned PASS, the Tester supplied the expected truth table, and the Manager resumed its original thread to summarize the results. See the [verification record](PROGRESS.md).

## Phase 1.1 · Restart and recovery

| Capability | Status | Evidence |
| --- | --- | --- |
| Pause after the current step | ✅ Tested | The controller commits the result before pausing. Resume continues at the next saved step. |
| Approval and crash recovery | ✅ Tested on Windows | A forced exit mid-turn, approval and clean pause survived independent processes. Five handoffs, five accepted turns and five replies appeared exactly once. |
| Reopen history in the UI | ✅ Tested in Chrome | Reloaded the main process code and renderer from disk with a desktop shell double. The saved approval and paused records matched. |
| Saved authorization and renewal | 🟡 Native restore verified | Session and plan access survived restart. Manager #10 answered with that registration. Rotation passed synthetic tests. Actual token rotation was not observed. |
| Errors before a step is sent | 🟡 Tested in source | The run pauses with its finished replies. Resume continues from the saved handoff. Checked with fixtures, not with a real account. |
| Unclear review verdict | 🟡 Tested in source and Chrome | The owner chooses PASS or REVISE. The choice survives a restart and sends no turn. |
| Damaged run file | 🟡 Tested in source and Chrome | Studio starts, skips the file unchanged and names it. |
| Interrupted live turn | 🟡 Real history recovered offline | The real server restored the identical public answer from copies of #10 at dispatch and acceptance. No second turn. The desktop restart happened at approval. No forced loss while inference was still running. |

## Milestones

| Phase | Capability | Status | Evidence or next check |
| --- | --- | --- | --- |
| 1.1 | Native Windows restart | ✅ Verified on 0.1.5 | Demo #8 restored at pause #13, resumed from reply #12 and completed at #40. Live #10 restored at approval #9. The isolated 0.2.0 Electron launcher remains blocked. |
| 1.5 | Windows popcount16 Demo | ✅ Confirmed on desktop | Run #5 showed all four agents completed. The Manager cited simulated grade #21 and the RTL hash in reply #36. Event #37 closed the run. |
| 1.5 | RTLgym integration | Verified in Pilot #9 | Worker ready at #6. Both grades came from RTLgym 0.3.0. The four roles followed scripts. |
| 1.5 | Compilation and linting | Verified | Icarus compiled both proposals. Verilator reported no warnings. |
| 1.5 | Actual RTL simulation | Verified | Both proposals passed all three cocotb tests on Icarus. |
| 1.5 | Synthesis and formal equivalence | Verified | Yosys synthesized both designs. SAT found the rare mismatch at #18 and proved the correction at #26. |
| 1.5 | Corrections from tool feedback | Verified with scripted roles | Handoff #20 included the worker failure. Scripted proposal #24 passed all six checks. |
| 1.5 | Grade cannot be overruled by review | Tested in source | With real tools and scripted roles, a proven design completed after a REVISE and used no correction. |
| 1.5 | Latch defects reach the Implementer | Tested in source | With real tools and scripted roles, a latch failed the grade, one correction followed and the next proposal passed. |
| 1.5 | Verification graph and reports | Demo graph and Pilot report verified | Demo #5 matched 37 events. Pilot #9 matched 42 events, including both extracted candidates and their hashes. |
| 2.0 | Source editor and file explorer | Verified on Windows | Counter lab displayed the saved SystemVerilog source with highlighting and line numbers. |
| 2.0 | Column editing | Tested in Chrome | Alt+drag inserts or replaces text across lines. Escape returns to a single caret. The original save review remains in place. |
| 2.0 | Controlled project edits and terminal | Native creation and command confirmed | The desktop saved proposal #24 and ran `Get-Location` with approval. Automated tests cover all five read-only operations. Native overwrite approval remains unverified. |
| 3.0 | Vivado and QuestaSim integration | ⏳ Future | Run vendor tools and collect their reports. |
| 3.0 | Parallel repository editing | ⏳ Future | Isolate concurrent writers in separate worktrees. |

## Phase 1.5 · RTLgym verification engine

Studio uses [RTLgym 0.3.0](https://github.com/iiamramiin/rtlgym/tree/4e714b7744acf2e09e7e3b69ae200e15e5252ef1) as an independent evaluator. A fixed Linux worker receives the Implementer reply. It extracts the candidate, applies static checks and calls the evaluator with formal checking enabled. Studio requires a complete pass with exhaustive equivalence. Unavailable tools, skipped checks and inconclusive results pause the workflow.

### First pilot · popcount16

| Fixture | Expected result with real tools | Current evidence |
| --- | --- | --- |
| Correct loop | Pass all stages | Pilot #9 grade #26 passed all six checks, including exhaustive equivalence. |
| Width bug | At `0xFFFF`, observe 0 instead of 16 | Confirmed with the real tools outside Docker, in simulation and formal. Not yet confirmed in the Docker worker. |
| Rare input | Sampled simulation passes. Equivalence finds 12 instead of 13 at `0xBEEF`. | Pilot #9 grade #18 confirmed this exact mismatch after 3/3 simulation tests passed. |

Use [worker setup and acceptance checks](README.md#set-up-real-rtlgym-checks) before relying on tool results. After local acceptance, an authorized Live run should confirm that the Manager receives the verified revision and cites its result. No model, payment or provider fallback is available.

[Setup and usage](README.md) · [Development history](PROGRESS.md)
