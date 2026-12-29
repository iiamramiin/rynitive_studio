# Rynitive Studio capabilities

**Version 0.4.0 · Windows x64 · Updated December 28, 2026**

Studio coordinates roles sequentially. The owner can browse, edit and approve sources in [Project files](README.md#project-files-and-terminal). The bottom panel has separate interactive PowerShell and Read-only tabs. Agents supply proposals through public replies. Demo simulates checks. Pilot requires the local RTLgym image. Live uses the authorized ChatGPT plan.

**Status key** · ✅ Verified in the stated environment · 🟡 Partial, further checks needed · ⛔ Blocked · ⏳ Planned

## At a glance

| Capability | Status | Evidence or next check |
| --- | --- | --- |
| [Windows Demo](PROGRESS.md#counter-lab-run-5) | ✅ Verified | Counter lab #5 completed with four scripted roles. Simulated grade #21 passed. Studio showed 37 events and 16 messages. |
| [RTLgym Pilot #9](PROGRESS.md#pilot-9-results) | ✅ Verified | The worker caught a defect at `0xBEEF` missed by all three simulation tests. After one scripted correction, grade #26 passed all 65,536 inputs. The report matched all 42 events. |
| [LED Blinker example](PROGRESS.md#led-blinker) | ✅ Verified locally | The Windows app opened the project and saved a review task with both sources. Icarus Verilog passed 27 cycles outside Studio. |
| [New project and shared folder](PROGRESS.md#project-folders-and-cleanup) | 🟡 Partial | In Chrome, the **+** workflow suggested `Rynitive Projects` in a simulated folder picker. Check the native Windows picker after restarting Studio. |
| [Agent projects in 0.4.0](README.md#create-led-blinker-with-agents) | 🟡 Partial | The Implementer and Tester propose separate files. The simulated workflow saved both. A Live run with a measured grade is pending. |
| LED and custom RTL worker | ⛔ Blocked | Docker denied this session access to its Windows pipe. The new worker image still needs acceptance tests. This does not affect the recorded popcount16 Pilot result. |
| [Reliability fixes](ARCHITECTURE.md#reliability-changes-after-030) | ✅ Verified in tests | Version 0.4.0 includes five fixes covered by [16 regression tests](PROGRESS.md#reliability-fixes-after-030). |
| [Interactive PowerShell](README.md#interactive-powershell) | 🟡 Partial | The packaged host ran real commands. The [Chrome tests](PROGRESS.md#interactive-powershell-in-030) used a simulated connection to the owner-only prompt. Check session startup, typing and exit in the desktop window. |
| [Alt+drag column editing](README.md#column-editing) | 🟡 Partial | In Chrome, aligned typing and rectangular replacement passed the [editor tests](PROGRESS.md#column-editing-in-021). Check the gesture in the desktop window. |

**⏳ Next milestone** · Create an LED Blinker project with **+**, verify the new worker in Docker and complete an approved Live run. Confirm the desktop controls and overwrite approval on a disposable file.

## Phase 1.0 · Current capabilities

| Capability | Status | What works today |
| --- | --- | --- |
| ChatGPT authentication | ✅ Verified | The Windows app signed in and obtained permission to use the ChatGPT plan. |
| Real Codex responses | ✅ Verified | Live run #3 completed five turns across four role threads. |
| Automatic agent coordination | ✅ Verified with approvals | The app routed replies between roles without manual copying. Each live handoff was approved individually. |
| Visual communication graph | ✅ Verified | The graph showed ten handoffs and replies across eight routes. Clicking a timestamp opened the message in the Inspector. |
| Persistent history | ✅ Verified | The original live report matched 37 events. A separate Windows recovery test restored the same Demo across five processes. |
| Generate RTL code as text | ✅ Verified | The Implementer proposed `assign y = a ^ b;`. The Reviewer and Tester checked all four binary cases by inspection. |

**✅ Verified · Live handoff.** In Counter lab run #3, the Implementer received the Manager’s actual reply. The Reviewer returned PASS, the Tester supplied the expected truth table, and the Manager resumed its original thread to summarize the results. See the [verification record](PROGRESS.md).

## Phase 1.1 · Restart and recovery

| Capability | Status | Evidence |
| --- | --- | --- |
| Pause after the current step | ✅ Verified | The controller commits the result before pausing. Resume continues at the next saved step. |
| Approval and crash recovery | ✅ Verified on Windows | A forced exit mid-turn, approval and clean pause survived independent processes. Five handoffs, five accepted turns and five replies appeared exactly once. |
| Reopen history in the UI | ✅ Verified in Chrome | A simulated desktop shell reloaded the main process and renderer from disk. The saved approval and paused records matched. |
| Saved authorization and renewal | 🟡 Partial | Windows restored the session and plan access after restart. Manager #10 answered with that registration. Rotation passed synthetic tests. Actual token rotation was not observed. |
| Errors before a step is sent | 🟡 Partial | In automated tests, the run pauses with its finished replies. Resume continues from the saved handoff. A real account check is pending. |
| Unclear review verdict | 🟡 Partial | In automated and Chrome tests, the owner chooses PASS or REVISE. The choice survives a restart and sends no turn. |
| Damaged run file | 🟡 Partial | In automated and Chrome tests, Studio starts, skips the damaged file and identifies it without modifying it. |
| Interrupted live turn | 🟡 Partial | In an offline recovery test, the real server restored the identical public answer from copies of #10 at dispatch and acceptance. No second turn. The desktop restart happened at approval. No forced loss while inference was still running. |

## Milestones

| Phase | Capability | Status | Evidence or next check |
| --- | --- | --- | --- |
| 1.1 | Native Windows restart | ✅ Verified on 0.1.5 | Demo #8 restored at pause #13, resumed from reply #12 and completed at #40. Live #10 restored at approval #9. The isolated 0.2.0 Electron launcher remains blocked. |
| 1.5 | Windows popcount16 Demo | ✅ Verified on desktop | Run #5 showed all four agents completed. The Manager cited simulated grade #21 and the RTL hash in reply #36. Event #37 closed the run. |
| 1.5 | RTLgym integration | ✅ Verified in Pilot #9 | Worker ready at #6. Both grades came from RTLgym 0.3.0. The four roles followed scripts. |
| 1.5 | Compilation and linting | ✅ Verified | Icarus compiled both proposals. Verilator reported no warnings. |
| 1.5 | Actual RTL simulation | ✅ Verified | Both proposals passed all three cocotb tests on Icarus. |
| 1.5 | Synthesis and formal equivalence | ✅ Verified | Yosys synthesized both designs. SAT found the rare mismatch at #18 and proved the correction at #26. |
| 1.5 | Corrections from tool feedback | ✅ Verified with scripted roles | Handoff #20 included the worker failure. Scripted proposal #24 passed all six checks. |
| 1.5 | Grade cannot be overruled by review | 🟡 Partial | In source tests with real tools and scripted roles, a proven design completed after a REVISE and used no correction. |
| 1.5 | Latch defects reach the Implementer | 🟡 Partial | In source tests with real tools and scripted roles, a latch failed the grade, one correction followed and the next proposal passed. |
| 1.5 | Verification graph and reports | ✅ Verified | The Demo #5 graph matched 37 events. The Pilot #9 report matched 42 events, including both extracted candidates and their hashes. |
| 2.0 | Source editor and file explorer | ✅ Verified on Windows | Counter lab displayed the saved SystemVerilog source with highlighting and line numbers. |
| 2.0 | Column editing | 🟡 Partial | In Chrome, Alt+drag inserts or replaces text across lines. Escape returns to a single caret. The original save review remains in place. |
| 2.0 | Create a file from a proposal | ✅ Verified on Windows | The owner reviewed proposal #24 and approved saving `popcount16.sv` in Counter lab. |
| 2.0 | Overwrite an existing file | 🟡 Partial | Automated tests passed. Confirm the native overwrite prompt on a disposable file. |
| 2.0 | Read-only PowerShell | ✅ Verified on Windows | The desktop ran `Get-Location` with approval. Automated tests cover all five commands. |
| 2.0 | Interactive PowerShell | 🟡 Partial | The host and Chrome tests passed. Only the owner can start a session after native confirmation. Check the full session in the desktop window. |
| 3.0 | Vivado and QuestaSim integration | ⏳ Planned | Run vendor tools and collect their reports. |
| 3.0 | Parallel repository editing | ⏳ Planned | Isolate concurrent writers in separate worktrees. |

## Phase 1.5 · RTLgym verification engine

Studio uses [RTLgym 0.3.0](https://github.com/iiamramiin/rtlgym/tree/4e714b7744acf2e09e7e3b69ae200e15e5252ef1) as an independent evaluator. For popcount16 the fixed Linux worker requires exhaustive equivalence. LED Blinker uses a 16-step comparison, independent simulation and a check that the Tester’s bench catches a pause defect. Custom projects use RTLgym tools with a generated bench only. Missing tools and inconclusive checks pause the workflow.

### First pilot · popcount16

A checkmark means the worker produced the expected verdict. For a deliberately faulty design, that means detecting the bug.

| Fixture | Status | Expected result with real tools | Current evidence |
| --- | --- | --- | --- |
| Correct loop | ✅ Verified | Pass all stages | Pilot #9 grade #26 passed all six checks, including exhaustive equivalence. |
| Width bug | 🟡 Partial | At `0xFFFF`, observe 0 instead of 16 | Confirmed with the real tools outside Docker, in simulation and formal. Not yet confirmed in the Docker worker. |
| Rare input | ✅ Verified | Sampled simulation passes. Equivalence finds 12 instead of 13 at `0xBEEF`. | Pilot #9 grade #18 confirmed this exact mismatch after 3/3 simulation tests passed. |

Use [worker setup and acceptance checks](README.md#set-up-real-rtlgym-checks) before relying on tool results. After local acceptance, an authorized Live run should confirm that the Manager receives the verified revision and cites its result. No model, payment or provider fallback is available.

[Setup and usage](README.md) · [Development history](PROGRESS.md)
