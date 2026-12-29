# Rynitive Studio · Architecture

## Phase 2.0 design · December 28, 2026

The owner approved the project explorer, source editor, controlled edits and terminal. Keep Codex text-only. The renderer can request a project-relative source snapshot or preview a specific proposal from a recorded public reply. The main process resolves project IDs and proposal origins, checks every path component and source type, and owns all disk access. Stage a single file at a time and show both versions before approval. Bind the review to the exact project, file, bytes and original digest. Recheck the target immediately before saving. Flush a same-directory temporary file, replace existing files by rename, use exclusive copy for new files and verify the resulting digest. These checks assume a trusted local filesystem without a malicious process racing directory changes. Reject concurrent writers, stale reviews and hidden or linked paths.

The reviewed Read-only tab accepts a small grammar of read-only PowerShell commands. Parse each request in the main process. Only constant, profile-free commands may execute, using validated project data as input. Require a separate native decision for each operation. Keep raw file data and terminal output outside agent prompts, logs and run reports. This channel accepts no arbitrary scripts, automatic changes, Git operations or parallel editing.

Test with disposable folders, rejected and approved proposals, stale edits, boundary violations and real local PowerShell output. Exercise the production renderer and the packaged Windows build where the desktop is available.

### Implemented interfaces in 0.2.0

The sandboxed renderer uses the validated workspace intent. The main process selects the project from its own state and resolves proposals against the selected journal. It issues one expiring ticket for each preview. Approval rechecks input hashes, records the decision and runs the exact reviewed action. File replacement uses the whole proposed source. A separate workspace audit stores no file text or command output.

A fixed Windows PowerShell script processes typed project snapshots on standard input. Only the project location uses the live working directory. Directory listings and source data are prepared by the same path checks as the editor. No submitted text is interpolated into script code. Commands have a minimal environment, a 15-second timeout and an output cap.

The optional one-turn Live diagnostic records one dispatch and turn. After the completed response it persists a digest and a paused checkpoint with the pending turn. Explicit resume looks up the original history, compares the reply digest and finishes without a specialist step. Successful near-expiry refresh stores a timestamp with the rotating token set. The UI receives only the timestamp and session flags. See [account and session guidance](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions).

### Column editing in 0.2.1

The renderer maps Alt+drag coordinates to the unwrapped editor grid using font metrics, padding, scroll offsets and two-column tabs. It draws a selection overlay while the textarea retains focus. Each input replaces one continuous span in the draft through the browser editing command so undo covers all affected rows together. Short rows receive padding only on insertion. A rectangular paste accepts a single repeated line or one clipboard line per row. Normal source review, disk access and PowerShell permissions are unchanged.

### Interactive PowerShell in 0.3.0

On December 28, 2026 the owner approved a separate interactive tab for personal commands with normal Windows permissions. The existing reviewed command path and the restrictions on agents remain in force. Only the personal session takes direct terminal input. It is a full user shell, so the project directory is its starting location and does not limit filesystem access.

The main process checks the sending frame, selected project and workflow state. A native confirmation shows the starting directory. A dedicated Node child loads node-pty and opens Windows PowerShell with system ConPTY. Studio starts a fixed executable with profiles disabled and passes no task, source or proposal as a launch argument. Terminal I/O uses separate session-bound channels. The isolated preload owns xterm, filters synthetic input and exposes only start, focus, clear and close controls to the renderer. Data acknowledgments limit queued output.

The shell remains open when hidden. Changing projects and starting or resuming agents require ending the session. Leaving the workspace, losing the renderer and quitting Studio close the host. Studio does not add terminal output or keystrokes to the task, run journal or workspace audit. OS-level history and changes made by user programs are outside Studio's controls.

The bundled Windows runtime uses the MIT-licensed xterm.js 6.1.0-beta.304 and node-pty 1.2.0-beta.18 components from the local VS Code distribution (revision c4453f8ea4). Both native x64 bindings had valid Microsoft signatures. The bundled files use Windows' own ConPTY. Source builds and portable releases require no separate VS Code installation.

### Reliability changes after 0.3.0

These changes are in the source. The packaged 0.3.0 build does not include them.

**Grade order.** Studio follows RTLgym. An unavailable tool or an unfinished simulation decides nothing. After that, any failed check makes the grade failed, even if another check is inconclusive. Tool trouble without a confirmed defect still pauses and costs no correction.

**Review and grade.** The passing grade must refer to the newest Implementer reply. A REVISE after such a grade moves the workflow forward and adds a `review-note` event that references both results. Later prompts and the final event include it. Without a passing grade, REVISE keeps the correction loop.

**Unclear verdict.** The reply is committed in the same journal line that pauses the run and stores its sequence number in `decision`. Resume refuses to continue until the owner chooses. The choice is a `decision` event from the owner and uses the same transition code as a parsed verdict. Live asks for the usual confirmation because later steps send turns.

**Unsent steps.** In Live, an error without a recorded dispatch keeps the handoff and pauses. Resume reuses that handoff. A thread that never had a dispatch has no Codex history, so the step gets a new thread. A recorded dispatch keeps the existing rule: only one matching completed turn can advance the run. The one-turn recovery check still fails on early errors.

**Secret filter.** Text is split into RTL and everything else. RTL means fenced blocks labeled as Verilog, SystemVerilog or VHDL, and bare `module`, `package` or `interface` text up to its end keyword. The filter for RTL removes private keys and text shaped like an issued credential. All other text also loses `name = value` pairs with secret-like names, and `code` or `state` values inside a link. Extracted candidates are always treated as RTL. Imported files are fenced with their extension, so later saves treat them the same way. If a credential is cut from proposed RTL, the run pauses before grading.

**Run files.** Each journal loads on its own. A file with broken JSON, a sequence gap, an unknown setting or an unknown status is skipped and named in the notice. Studio repairs a torn last line only after every earlier line is accepted. Damage in `projects.json` still stops startup.

## Original plan

The empty starting workspace has Node 24, npm 11, Chromium and a Linux Codex CLI. The target is Windows x64. Use Electron + React + TypeScript with React Flow. Keep the renderer sandboxed and local. The main process owns the folder picker, workflow, journal, OAuth, Codex process and report generator. Only typed intent messages and sanitized view state cross the bridge.

1. Define project, agent, DAG, run and public event contracts. Build a single-flight scheduler and a deterministic, tagged demo adapter. Commit changes to durable JSONL before notifying views. Derive graph, timeline, inspector and Markdown from the same ordered events. Test bounded corrections and recovery.
2. Implement single-account dynamic OAuth with PKCE over system browser / loopback, OIDC validation and encrypted Windows storage. Check permissions and require per-run confirmation of Plus and disabled app credits. Use only the official plan provider. No payment or fallback path.
3. Drive an isolated Codex App Server over stdio. Give each role a separate thread. Restart and resume at turn boundaries, including after rotating refresh. Only correlated completed turns advance the workflow. Decline privileged tools. Reconcile uncertain turns from local thread history, never automatically repeat them.
4. Build tabs, editable specialist dependencies, controls, live graph, timeline and report access. Start in demo. Phase 1 passes task text and optional explicitly imported source, producing proposals and test designs. No simultaneous repository writers, shell execution or unattended edits. Phase 2 can add a worktree broker, command approvals, language editors and other tools behind main-process interfaces.
5. Validate with automated unit, subprocess, protocol and UI tests, produce a Windows distribution and record unverified platform and consent-dependent steps.

## Restart and recovery in 0.1.5

Each JSONL commit contains a public event and the controller checkpoint. A handoff pointer preserves the original prompt across a shutdown. Legacy journals use an open handoff after the last committed reply. Approval, dispatch and accepted turn IDs remain distinct. Restart never launches a run. An explicit resume checks registration and consent for Live, then reconciles pending work against full items from paginated local thread history. A single correlated completed public answer is required. An in-progress result stays paused and ambiguous history stops. A pause requested during a turn takes effect at the next safe boundary.

## Paired design and testbench submissions in 0.4.0

All designs use the same **New project** dialog. The native picker suggests an existing `Rynitive Projects` directory if it contains the last registered project or sits beside it. Otherwise Windows supplies the starting location. The user selects a project folder and chooses the verification mode separately. Studio imports no sources and starts no model during project creation. The packaged worker builder can reuse the original image as a local base or build the pinned RTLgym dependencies from scratch.

For LED and custom tasks the controller places verification after the Tester. A submission references the Implementer reply and the later Tester reply. Each must contain one SystemVerilog fence. Studio correlates the task, both replies, both normalized sources, their hashes, the stage results and proof scope. The Markdown report includes both files. Successful paired runs offer the exact graded pair for separate user approval. No agent receives a shell.

The LED task uses a trusted phase-counter reference, cocotb tests and an active-low reset in a 16-step Yosys comparison at half-period 4. The Tester bench must pass the reference, fail on an ignored-enable mutation with a fatal assertion, then pass the candidate. A test-quality failure retries the Tester. A design failure restarts implementation, review and testing. Infrastructure interruptions preserve both replies. The custom task runs only static, compile, lint, synthesis and simulation checks. Its formal stage is explicitly skipped because it has no independent reference. Its verdict is limited by the generated testbench.

The fixed worker passes only hard-coded arguments and file names to its subprocesses. The bench and RTL are untrusted data in isolated temporary files. A conservative subset of system tasks permits assertions and completion reporting. The container still provides the isolation boundary. The host neither executes these files nor mounts a project directory.

## RTLgym worker on Windows

In 0.2.0, the builder and the runtime look for `resources\bin\docker.exe` under `%ProgramFiles%\Docker\Docker` and then `%LOCALAPPDATA%\Programs\DockerDesktop`. They use the local `npipe:////./pipe/docker_engine` endpoint. Studio does not search PATH, use a remote Docker context or run candidate RTL directly on Windows.

If neither executable exists, Studio pauses before contacting the engine. If the CLI starts but cannot run the image, check the Linux engine and local image separately. A successful probe records readiness. Only a subsequent Grade event records results for a design. The [setup guide](README.md#set-up-real-rtlgym-checks) covers both installation and acceptance checks.

The optional popcount16 stage sits between the Implementer and review. Demo uses labeled simulated checks. Pilot uses fixed candidate fixtures with the real worker. Live keeps the existing ChatGPT plan adapter. The controller probes the worker before the first real benchmark handoff. The fixed local Docker CLI runs with an empty configuration and minimal environment, Linux networking disabled, read-only root, no host mounts, bounded tmpfs, CPU, memory, process limits and a wall deadline. The image is built separately from verified RTLgym inputs. The trusted computing base includes the local Docker daemon, locally built image, Python and grading tools.

The bridge extracts the module and calls the Python evaluator with caching disabled and formal comparison enabled. Only bounded structured diagnostics, the candidate, hashes and tool metadata return over stdout. The host validates task, schema, proposal hash, candidate hash and proof scope. A Grade event and next step commit together. The retry budget is shared with review. Inconclusive checks preserve the same proposal. Cancel discards late results. The immutable grade remains distinct from the Manager’s interpretation. Project paths, reference RTL, built-in test source, account state and tokens never appear in the grading request.

## Integration review

The five requested pages were read before implementation. The [overview](https://developers.openai.com/siwc/token-sharing-open-source) and [sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) specify a stable host, issued registration, loopback callback, PKCE, verified identity and direct scope. The [provider](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server) requires child-only ACCESS_TOKEN and HTTP Responses behind stdio. The [preview](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) rules exclude a multi_agent request parameter and various hosted tools. As described in [Codex as a platform](https://developers.openai.com/blog/codex-as-a-platform), the host owns workflow policy. Rynitive Studio routes actual public replies. No inference of hidden inter-agent traffic.

[App limits](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) are account-controlled. The documented flow does not prove an included-only balance or expose a per-call credit prohibition. Require the user to verify settings before every live launch or resume. A model listing or OAuth grant alone cannot prove inference access.
