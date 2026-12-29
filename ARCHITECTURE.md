# Rynitive Studio · Architecture

## Project files and permissions

Studio publishes supported source blocks and a project report after the public event is committed. The writer resolves the registered folder from the run's project ID. It ignores streaming text, shell suggestions and the one-turn recovery check. Loading history never exports a past run. A failed export leaves the journal intact and cannot trigger another model turn.

The same `Sources` boundary protects automatic and manual writes. Automatic output names come from the fixed task, a module or entity identifier, or the step's responsibility and block index. A documentation step writes `documentation.md`. Only the RTL design and testbench steps can write the graded task files, so a quoted copy in another reply gets its own name. Studio keeps hashes in the private `records/generated.json` index, scoped by project, folder and file. A changed or unowned file, an output of a newer run, or a Live output targeted by a scripted run triggers one alternate name. If that target is also protected, the user keeps both versions and receives a notice. Manual changes still require review.

The renderer receives project-specific updates through the existing snapshots. Explorer refreshes its current directory and reloads clean generated documents. In-memory edits and open reviews stay intact. The project report contains the latest reviews and the grade linked to the current submission, with any documents and the closing summary. It leaves out replies that are older than the work they describe. The full execution transcript stays in private storage.

Agents provide text only. The renderer can request a project-relative source snapshot or preview a specific proposal from a recorded public reply. The main process resolves project IDs and proposal origins, checks every path component and source type, and owns all disk access. Stage a single file at a time and show both versions before approval. Bind the review to the exact project, file, bytes and original digest. Recheck the target immediately before saving. Flush a same-directory temporary file, replace existing files by rename, use exclusive copy for new files and verify the resulting digest. These checks assume a trusted local filesystem without a malicious process racing directory changes. Reject concurrent writers, stale reviews and hidden or linked paths.

The reviewed Read-only tab accepts a small grammar of read-only PowerShell commands. Parse each request in the main process. Only constant, profile-free commands may execute, using validated project data as input. Require a separate native decision for each operation. Keep raw file data and terminal output outside agent prompts, logs and run reports. This channel accepts no arbitrary scripts, automatic changes, Git operations or parallel editing.

Test with disposable folders, rejected and approved proposals, stale edits, boundary violations and real local PowerShell output. Exercise the production renderer and the packaged Windows build where the desktop is available.

### Implemented interfaces in 0.2.0

The sandboxed renderer uses the validated workspace intent. The main process selects the project from its own state and resolves proposals against the selected journal. It issues one expiring ticket for each preview. Approval rechecks input hashes, records the decision and runs the exact reviewed action. File replacement uses the whole proposed source. A separate workspace audit stores no file text or command output.

A fixed Windows PowerShell script processes typed project snapshots on standard input. Only the project location uses the live working directory. Directory listings and source data are prepared by the same path checks as the editor. No submitted text is interpolated into script code. Commands have a minimal environment, a 15-second timeout and an output cap.

The optional one-turn Live diagnostic records one dispatch and turn. After the completed response it persists a digest and a paused checkpoint with the pending turn. Explicit resume looks up the original history, compares the reply digest and finishes without a specialist step. Successful near-expiry refresh stores a timestamp with the rotating token set. The UI receives only the timestamp and session flags. See [account and session guidance](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions).

### Column editing in 0.2.1

The renderer maps Alt+drag coordinates to the unwrapped editor grid using font metrics, padding, scroll offsets and two-column tabs. It draws a selection overlay while the textarea retains focus. Each input replaces one continuous span in the draft through the browser editing command so undo covers all affected rows together. Short rows receive padding only on insertion. A rectangular paste accepts a single repeated line or one clipboard line per row. Normal source review, disk access and PowerShell permissions are unchanged.

### Interactive PowerShell in 0.3.0

The interactive tab runs user commands with normal Windows permissions. The existing reviewed command path and the restrictions on agents remain in force. Only the personal session takes direct terminal input. It is a full user shell, so the project directory is its starting location and does not limit filesystem access.

The main process checks the sending frame, selected project and workflow state. A native confirmation shows the starting directory. A dedicated Node child loads node-pty and opens Windows PowerShell with system ConPTY. Studio starts a fixed executable with profiles disabled and passes no task, source or proposal as a launch argument. Terminal I/O uses separate session-bound channels. The isolated preload owns xterm, filters synthetic input and exposes only start, focus, clear and close controls to the renderer. Data acknowledgments limit queued output.

The shell remains open when hidden. Changing projects and starting or resuming agents require ending the session. Leaving the workspace, losing the renderer and quitting Studio close the host. Studio does not add terminal output or keystrokes to the task, run journal or workspace audit. OS-level history and changes made by user programs are outside Studio's controls.

The bundled Windows runtime uses the MIT-licensed xterm.js 6.1.0-beta.304 and node-pty 1.2.0-beta.18 components from the VS Code distribution (revision c4453f8ea4). The bundled files use Windows' own ConPTY. Source builds and portable releases require no separate VS Code installation.

### Reliability changes after 0.3.0

The controller applies the following rules when grading, routing and restoring runs.

**Grade order.** Studio follows RTLGym. An unavailable tool or an unfinished simulation decides nothing. After that, any failed check makes the grade failed, even if another check is inconclusive. Tool trouble without a confirmed defect still pauses and costs no correction.

**Review and grade.** The passing grade must refer to the newest design reply and, for paired tasks, the newest testbench. For the benchmarks with an independent reference, a REVISE after such a grade moves the workflow forward and adds a `review-note` event that references both results. Later prompts and the final event include it. A custom task has no reference, so its grade cannot block a later correction. Without a passing grade, REVISE keeps the correction loop.

**Unclear verdict.** The reply is committed in the same journal line that pauses the run and stores its sequence number in `decision`. Resume refuses to continue until the owner chooses. The choice is a `decision` event from the owner and uses the same transition code as a parsed verdict. Live asks for the usual confirmation because later steps send turns.

**Unsent steps.** In Live, an error without a recorded dispatch keeps the handoff and pauses. Resume reuses that handoff. A thread that never had a dispatch has no Codex history, so the step gets a new thread. A recorded dispatch keeps the existing rule: only one matching completed turn can advance the run. The one-turn recovery check still fails on early errors.

**Secret filtering.** Studio detects HDL fences, bare modules, packages and interfaces, and single inline expressions with sized literals, bitwise or logical operations, concatenation, comparisons or conditional selection. Ordinary prose and ambiguous inline assignments use the stricter filter. Worker diagnostics can contain ports named `token` or `secret`. Studio preserves these assignments and filters bearer tokens, private keys and recognizable issued credentials. It renders grade events from the filtered fields, then preserves the recorded evidence when filtering the rest of a handoff. Redactions in proposed RTL pause the run before grading.

**Run files.** Each journal loads on its own. A file with broken JSON, a sequence gap, an unknown setting or an unknown status is skipped and named in the notice. Studio repairs a torn last line only after every earlier line is accepted. Damage in `projects.json` still stops startup.

## Agents, steps and routing

`src/plan.ts` owns the workflow plan. `config.agents` describes who works. The optional `config.steps` describes the work: an ID, an agent, a responsibility, prerequisites, optional instructions and an optional correction target for reviews. No other module reads a responsibility from an agent's ID or name.

**Compilation.** `compile` checks the plan and returns the steps in run order. It takes the first ready step in list order. With RTLGym on, it inserts the check directly after its last input and requires one design step and, for paired tasks, one testbench step that depends on the design. With RTLGym off, a prerequisite on the check becomes a prerequisite on that input. The same function guards saving, starting and loading.

**Compatibility.** A configuration without `steps` keeps its original meaning. An adapter derives the plan from the four fixed role IDs with the original order, routing and replay rules. Those projects and their journals are never rewritten. The settings dialog makes the steps explicit on the first structural edit. The project list keeps `steps` and their agents in a `workflow` field beside `config`, because the 0.4.0 loader rejects unknown settings. Journals keep the full plan, so 0.4.0 skips those runs.

**Journals.** Events carry a `stepId`, because one agent can own several steps. A handoff or approval recorded for another step stops the run. The state stores the position and the completed steps to skip after a correction.

**Corrections.** RTLGym decides between the design and testbench steps through the recorded `repair` field. A review uses its fixed target if set, then the defect label in its text, then the nearest design step before it. Only earlier steps can be targets. The run returns to the target and repeats its dependents. Independent finished steps keep their results. The correction prompt contains the previous deliverable and the feedback. If the app closes between the verdict and its revision event, the feedback is recovered from the verdict.

**Assignments before Live.** For a legacy workflow that requires both design and testbench, `inheritedAssignments` identifies the actual reviewer and testbench owner. The renderer shows those assignments before a new Live start. A four-agent team can preview the delivery template with its own agents in list order. Reusing the team preserves each agent's ID, name, instructions and model. Only saving the draft changes the project. Resuming a run always uses its journaled plan.

**Early requests.** The review prompt and the correction decision both use `pendingVerification` to find a test of the reviewed work. An early request for verification alone creates a `review-note` without consuming a correction. Once the reviewer has received a testbench, another verification step further down the list cannot divert the correction. During recovery a revision note must follow the latest verdict. If the process stopped before writing that note, the saved verdict supplies the feedback even if a previous correction targeted a different step.

**Messages.** With explicit steps, each reply goes to the agent of the next dependent step, and a failed grade goes to the agent who must correct it.

## Workflow and identity

The project model is the default for all roles. Each agent can store a model override. Older configurations without overrides use the original project model. Live thread creation and resume resolve the model from the run snapshot. An agent uses the same model for all of its steps. The one-turn recovery check uses the model of the first agent. A server response naming another model stops the request. Reports list the effective models when a Live run has overrides.

The project list stores overrides by agent ID in an optional `agentModels` map alongside `config`. This keeps the project settings readable by the strict 0.4.0 loader. Studio restores overrides before validating settings. Run journals retain the individual models in the frozen agent configuration so older builds cannot resume a run with the wrong model.

The main process owns the project registry, workflow plan and journal. A single scheduler runs ready steps in dependency order. Each Live agent uses a dedicated App Server thread for all of its steps. The renderer receives public events and session flags. Sign-in uses a system browser, loopback callback and PKCE. The main process verifies the identity and stores the session encrypted on Windows.

## Restart and recovery in 0.1.5

Each JSONL commit contains a public event and the controller checkpoint. A handoff pointer preserves the original prompt across a shutdown. Legacy journals use an open handoff after the last committed reply. Approval, dispatch and accepted turn IDs remain distinct. Restart never launches a run. An explicit resume checks registration and consent for Live, then reconciles pending work against full items from paginated local thread history. A single correlated completed public answer is required. An in-progress result stays paused and ambiguous history stops. A pause requested during a turn takes effect at the next safe boundary.

## Paired design and testbench submissions in 0.4.1

Prompts name the responsibility of the step, so renamed agents keep their assignment. An explicit RTL defect takes priority over a separate request for test evidence in the same review. The original review remains visible, and explicit owner decisions still control an unclear verdict.

The **New project** dialog uses a native directory picker. Project creation registers the selected directory. The verification mode is a separate setting. Source imports and model requests require separate actions.

The **Verification** and **Example Projects** menus share the existing optional `verification` field. An absent value means text review, `custom` means RTLGym with the user's task, and `popcount16` or `led_blinker` selects a fixed brief with RTLGym. The editor keeps the user's original `task` intact. Studio derives both selections from `verification` on every load, so old projects and run snapshots need no migration.

For LED and custom tasks the controller places verification after the testbench step. A submission references the design reply and the later testbench reply. Each must contain one SystemVerilog fence. Studio correlates the task, both replies, both normalized sources, their hashes, the stage results and proof scope. The Markdown report includes both files. Successful paired runs offer the exact graded pair for separate user approval. No agent receives a shell.

The LED task uses a trusted phase-counter reference, three cocotb tests including a 4,096-clock interval without reset and an active-low reset in a 16-step Yosys comparison at half-period 4. The agent's testbench must pass the reference, fail on an ignored-enable mutation with a fatal assertion, then pass the candidate. A test-quality failure returns to the testbench step. A design failure returns to the design step and repeats the steps that depend on it. Infrastructure interruptions preserve both replies. The custom task runs only static, compile, lint, synthesis and simulation checks. Its formal stage is explicitly skipped because it has no independent reference. Its verdict is limited by the generated testbench.

The fixed worker passes only hard-coded arguments and file names to its subprocesses. The bench and RTL are untrusted data in isolated temporary files. A conservative subset of system tasks permits assertions and completion reporting. The container still provides the isolation boundary. The host neither executes these files nor mounts a project directory. The static gate inspects the original comments for synthesis directives and the comment-free source for case attributes. It also rejects decision qualifiers for custom designs without a formal reference. The bridge calls `checks.repair_source` once on each LED or custom design. It sends that same text to the evaluator, tool runners and testbench simulation. The evaluator digest is checked against the cleaned design. The evidence and proposal hashes identify the original source, including its comments.

For LED simulations the testbench uses the file selected by `tools.compile_simulation`. This can be the original comment-free design or the Verilog produced by sv2v. The same testbench must first compile and pass on the reference. If it then fails to compile with the candidate, the design step receives the correction. An interrupted compilation remains inconclusive.

## RTLGym worker on Windows

Studio 0.4.1 uses RTLGym 0.3.0, grader 13 and image `rynitive-rtlgym:0.3.0-3`. The builder verifies 16 files against the reviewed manifest before copying them. Offline upgrades reuse only the installed toolchain and replace the worker inputs. The formal check maps the candidate to gates with Yosys and ABC. Uninitialized registers may start at either value. The LED proof applies synchronous reset on the first cycle and checks the following cycles through cycle 16. Unsupported formal models yield inconclusive evidence. A custom project still has no independent formal reference.

The builder and the runtime look for `resources\bin\docker.exe` under `%ProgramFiles%\Docker\Docker` and then `%LOCALAPPDATA%\Programs\DockerDesktop`. They use the local `npipe:////./pipe/docker_engine` endpoint. Studio does not search PATH, use a remote Docker context or run candidate RTL directly on Windows.

If neither executable exists, Studio pauses before contacting the engine. If the CLI starts but cannot run the image, check the Linux engine and local image separately. A successful probe records readiness. Only a subsequent Grade event records results for a design. The [setup guide](README.md#set-up-real-rtlgym-checks) covers both installation and acceptance checks.

The optional popcount16 check runs directly after the design step. Demo uses labeled simulated checks. Pilot uses fixed candidate fixtures with the real worker. Live keeps the existing ChatGPT plan adapter. The controller probes the worker before the first real benchmark handoff. The fixed local Docker CLI runs with an empty configuration and minimal environment, Linux networking disabled, read-only root, no host mounts, bounded tmpfs, CPU, memory, process limits and a wall deadline. The image is built separately from verified RTLGym inputs. The trusted computing base includes the local Docker daemon, locally built image, Python and grading tools.

The bridge extracts the module and calls the Python evaluator with caching disabled and formal comparison enabled. Only bounded structured diagnostics, the candidate, hashes and tool metadata return over stdout. The host validates task, schema, proposal hash, candidate hash and proof scope. A Grade event and next step commit together. The retry budget is shared with review. Inconclusive checks preserve the same proposal. Cancel discards late results. The immutable grade remains distinct from any agent's interpretation. Project paths, reference RTL, built-in test source, account state and tokens never appear in the grading request. Grades record `rtlgym.evaluator.GRADER_VERSION` separately from the package version. Older journals stay unchanged and display “not recorded”. Each diagnostic is limited to 2,000 characters and 2,200 UTF-16 units. The worker response limit is 384 KiB.

## Integration review

The [overview](https://developers.openai.com/siwc/token-sharing-open-source) and [sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) specify a stable host, issued registration, loopback callback, PKCE, verified identity and direct scope. The [provider](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server) requires child-only ACCESS_TOKEN and HTTP Responses behind stdio. The [preview](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) rules exclude a multi_agent request parameter and various hosted tools. As described in [Codex as a platform](https://developers.openai.com/blog/codex-as-a-platform), the host owns workflow policy. Rynitive Studio routes actual public replies. No inference of hidden inter-agent traffic.

[App limits](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites) are account-controlled. The documented flow does not prove an included-only balance or expose a per-call credit prohibition. Require the user to verify settings before every live launch or resume. A model listing or OAuth grant alone cannot prove inference access.
