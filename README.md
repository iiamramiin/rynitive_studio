# Rynitive Studio · Windows 0.4.1

Rynitive Studio runs a team of up to eight agents. You decide what each one does: planning, RTL design, verification, review, documentation or other work, in the order you choose. Each agent in a Live run uses its own local Codex thread. Studio passes the public output of completed turns to later roles. Start with Demo to explore the workflow offline.

[Capabilities and verification status](CAPABILITIES.md) · [Architecture](ARCHITECTURE.md)

## Start from this source folder on Windows 11 x64

Close older Studio windows first. Use the launcher in the source folder for current workflow changes. An older portable executable may skip newer journals or run an older assignment order.

1. Double-click `Start-Rynitive-Studio.cmd` in File Explorer. Keep its window open during setup. The first build needs internet access to nodejs.org, npm and GitHub. The launcher uses a compatible Node.js 24 installation when available. Otherwise it downloads Node.js 24.24.0 x64, verifies its SHA-256 and extracts it under `.check` for this project only.
2. When there is no package for this version, setup installs the locked dependencies with `npm ci`, which replaces the generated `node_modules` folder, then builds and opens the portable app. When the package already exists, the launcher builds the current source and opens it with local Electron, downloading the runtime if needed. A failed build stops the launcher. The existing portable app stays unchanged.
3. In **Counter lab**, leave **Demo** selected and click **Run demo**. Click an arrow timestamp or a timeline entry to read the message in **Inspector**. **Event log** includes lifecycle events. **Report** reveals the Markdown file in Explorer. Demo needs no account.

To relocate a portable build, close it and move the whole `release\Rynitive Studio 0.4.1` folder. Open `Rynitive Studio.exe` at its new location. Your settings and run history remain in `%APPDATA%\Rynitive Studio`.

## Start from a portable Windows folder or ZIP

1. Close older Studio windows. Use a local Windows 11 x64 account and allow about 1 GB for the program, plus space for run history. If you have a ZIP, extract it to a private local folder. Keep the EXE, DLLs, locales and resources together.
2. Open **Rynitive Studio 0.4.1** and double-click `Rynitive Studio.exe`. Check for **v0.4.1** in the bottom status bar. The portable build includes Electron 45.8.2 and Codex CLI 0.180.0. No Node.js, global Codex login or API credentials are needed for this build. There is no installer, updater or Rynitive Studio code-signing certificate. If Windows or organizational policy blocks the program, stop and use a trusted source build when permitted.
3. Start with **Counter lab → Run demo**. All demo replies are scripted and tagged. Demo does not use your plan. The initial Counter lab directory is inside the local application data folder. Click **+**, name a project and choose a local folder for your own tab.
4. Click **Configure**. Edit the task, name, time limit, correction budget, model or per-handoff approval. Select an agent to edit its name, role description and prompt. [Workflow steps](#assign-the-work) decide who does what. Save changes before launching. Use **Add agent** for another reader. The counter demo uses a fixed example even when you change the task.
5. To attach context, use **Append project source**. Review the appended plain text before saving. Supported UTF-8 file extensions include .v, .vh, .sv, .svh, .vhd, .vhdl, .py, .c, .cpp, .h, .rs, .ts, .js, .md and .txt. The file must be a regular, unlinked file under the selected project, at most 12,000 bytes. Studio adds it as a labeled code block. Keep the fence lines, because they protect RTL from the secret filter. The combined task limit is 16,000 characters. Never include secrets or source you cannot share.

Right-click an underlined word in an editable task or agent prompt to see spelling suggestions. Choose a suggestion to replace the word. Suggestions depend on the available dictionary. The source editor and terminal keep spellchecking off.

## Choose a task and verification mode

In **Configure → Project & task**, use **Verification** and **Example Projects** together.

| To run | Verification | Example Projects |
| --- | --- | --- |
| A text review | Text review only | My own task |
| Your own RTL and testbench workflow (Live only) | RTLGym verification | My own task |
| A built-in example | RTLGym verification (selected automatically) | Popcount16 or LED Blinker |

Choosing an example displays its fixed brief and keeps your own task text. Choose **My own task** to restore that text with RTLGym enabled, or **Text review only** to restore it without the worker. Click **Save workflow** to keep your choice. Existing projects reopen with their previous task and verification settings.

The older 0.4.0 package can read the project list and uses the project default for every agent. It may skip newer runs with individual model settings. Open those runs in the updated app.

## Assign the work

**Configure → Workflow steps** lists the work in order. Each step has one responsibility and one agent. An agent can own several steps, such as planning first and reviewing later. Names and role descriptions never decide what an agent does.

| Responsibility | What the agent returns |
| --- | --- |
| Planning | A short plan and acceptance criteria |
| RTL design | The design file |
| Verification / testbench | The self-checking testbench |
| Review | PASS or REVISE on the work before it |
| Documentation | A Markdown document, saved as `documentation.md` |
| Summary | A closing report of results and limits |
| Other work | Anything else. Labeled source blocks are saved as files. |

For the usual flow, open **Start from a template** and choose **Design, verify, review, document**:

Manager → RTL Designer → DV Engineer → RTLGym → Manager review → Documenter

The standard templates replace the team and steps in the dialog and carry over the models chosen for each responsibility. One template reviews the design before the testbench is written. To keep four existing agents, select **Design, verify, review, document · use my agents in list order**. The first agent plans and reviews, the second designs, the third writes the testbench and the fourth documents. Check each assignment and adjust it as needed. Nothing changes until you click **Save workflow**.

1. Pick a responsibility and an agent for each step. Use the arrows to change the order, **Add step** for more work and **Add agent** for another person on the team.
2. The line above the list shows the resulting order. If a plan cannot run, it explains the problem instead, and **Save workflow** refuses it.
3. Clear **Run the steps one after another** to choose which results each step waits for. Steps run one at a time. When several are ready, the higher one in the list goes first.
4. **Add step instructions** gives extra guidance for a single step.

**RTLGym** runs as soon as its input is ready. It needs exactly one RTL design step and, for LED and custom tasks, exactly one testbench step after it. With RTLGym off, steps that wait for its checks wait for the testbench instead.

### Who corrects a problem

- **A failed RTLGym check** goes to the agent whose file is wrong. A weak or broken testbench goes to the testbench step. Everything else goes to the RTL design step.
- **A review that says REVISE** goes to the work it names with `RTL defect:`, `Testbench defect:` or `Document defect:`. Without a label it goes to the design. **Send corrections to** fixes the target instead.
- **A review that only asks for pending verification** costs no correction. Studio records a **review-note** for the upcoming test of that work. A defect in a testbench already supplied to the reviewer still goes back for correction, even if another test is scheduled later.
- **A review after a passed check** cannot undo the result of Popcount16 or LED Blinker, because those are checked against an independent reference. Studio records the disagreement. Custom tasks have no reference, so a later review can still send their work back.

After a correction, only the steps that depend on it run again. A project that still uses the old fixed roles repeats every later step, as before. Both kinds of correction share the **Correction retries** limit.

### Existing projects

Older projects open unchanged and run in the same order as before. The dialog shows their four fixed roles as steps. Studio stores explicit steps when you first change a step, add or remove an agent, or apply a template. If you renamed the old roles, check the responsibilities first. For example, an agent called Documenter in the old Tester role still writes the testbench until you change it.

Before a new Live run of an older custom or LED project, **Check assignments** shows who reviews the design and who writes the testbench. Choose **Review new order** to preview verification before review with four agents, or **Edit steps** for a larger team. Save the workflow and start a new run. **Run current order** keeps the old sequence and proceeds to the usual authorization checks. A failed review also has a **Review workflow** shortcut. Changing the project leaves earlier runs intact.

An older 0.4.0 package still opens these projects, but shows its own default team and skips runs that used steps. Its edits to the team have no effect in the updated app.

## Project files and terminal

### Automatic saves

Run a workflow in the folder you chose for its project. **Project files → Explorer** refreshes as each source and testbench arrives. You can open drafts while the workflow runs. A saved draft can still fail verification.

| Task | Generated files in the project folder |
| --- | --- |
| Custom RTLGym | `project_top.sv`, `tb_project_top.sv` and `report.md` |
| LED Blinker | `led_blinker.sv`, `tb_led_blinker.sv` and `report.md` |
| Popcount16 | `popcount16.sv` and `report.md` |
| Text review | Recognized source blocks and `report.md` |
| A Documentation step | Also `documentation.md` |
| An Other work step | Also its labeled source blocks |

Studio updates its own files after corrections. If a file already existed or you changed it, Studio preserves it and tries a second name such as `project_top.generated.sv`. If both files are protected, Studio shows a notice and retains the reply in the timeline. When there are two versions of a module, compile only the one you intend to use. An unsaved editor draft stays open during refresh.

The project report includes the current status, reviews, available grade, documentation and final summary. A failure can leave a partial report. **Report** on the timeline opens the separate private execution history. No older runs are exported on startup. To recover an older design, select the RTL design reply and choose **Review source**.

### Editing and reviewing files

1. Select your project tab, then **Project files** beside the account indicator. **Explorer** lists supported sources and folders. Select a file or choose **New source** and enter a project-relative name such as `rtl/counter.sv` in an existing folder.
2. Edit Verilog, SystemVerilog, VHDL, Python or another supported text file. **Ctrl+F** searches and **Ctrl+S** opens **Review save**. **Reload** asks before discarding a draft. Unsaved drafts live in memory.
3. Compare both full versions. Color marks the changed span. Choose **Reject** to back out or **Approve change** and **Save file** in the Windows prompt. A replacement overwrites the whole file. Keep backups. Reopen and review if another editor changed the source.
4. To try agent suggestions, open a completed Demo in **Run history**. Select an RTL design reply in the timeline and choose **Review source**, or open **Project files → Run proposals**. Match the proposal to the accepted grade and check the target path. Choose **Preview change** if prompted. If **Review new file** or **Review full replacement** is already visible, you are viewing the comparison. Earlier revisions may contain defects.
5. In the bottom panel select [PowerShell](#interactive-powershell) for your own commands. [Read-only](#read-only-powershell) keeps the five reviewed operations for saved project files and agent suggestions. Use **Terminal** at the top right to show or hide the panel.

### Interactive PowerShell

1. Open **Project files**. Click **PowerShell** next to **Read-only** at the bottom. Finish any active agent workflow first.
2. Check the starting folder in the Windows dialog and click **Start PowerShell**. Each session requires this confirmation. Commands run with your Windows permissions and can change files outside the project. Only paste commands you trust.
3. Click inside the prompt, type a command such as `Get-Date`, then press **Enter**. You can change directories, set variables and run installed tools. This is Windows PowerShell with profiles disabled. A tool must be installed and available on your PATH or invoked by its full path.
4. Use **Expand terminal** for more room. Switching to **Read-only** or hiding the panel keeps the session running. **Clear** clears the screen. Use `exit` or **End session** to close it. Leaving **Project files** ends the session after confirmation.

Studio keeps the terminal stream out of saved run reports and agent prompts. Programs and PowerShell can keep their own history. Studio never sends an agent suggestion to the interactive prompt. Agent-proposed commands open in the reviewed, read-only tab. If you change a file from PowerShell, refresh Explorer and reload the file after preserving any unsaved draft.

### Column editing

In the source editor, hold **Alt** and drag with the left mouse button. To insert before two aligned ports, start just before `input` on line 3, then drag straight down to just before `output` on line 4. Release the mouse and Alt. The status bar shows **Column edit** and the number of lines. Type `hi` once to insert it on both lines. This is an editing example and would change the SystemVerilog keywords. Undo the example before saving.

Drag sideways as well to select a rectangle. Typing replaces that slice of each row. Backspace and Delete stay within each line. Paste a single line to repeat it, or paste one line per selected row. Press **Esc** or click normally to return to a single caret. **Ctrl+S** still opens the usual review.

### Read-only PowerShell

Choose a command from **Commands** or type it at **PS >**. With a saved `popcount16.sv` in the project root, try `Get-Content popcount16.sv`. Select **Review command**, **Approve command**, then **Run command** in the Windows prompt. The output is based on the last saved file, so a draft edit will not appear. **Exit 0** means the operation succeeded.

| Command example | Output |
| --- | --- |
| `Get-Location` | Project directory |
| `Get-ChildItem rtl` | Supported files and folders. Omit the folder for the project root. |
| `Get-FileHash popcount16.sv` | SHA-256 of the saved bytes |
| `Get-Content popcount16.sv` | Redacted text preview |
| `Measure-Object popcount16.sv` | Lines, words and characters in normalized text |

The **Read-only** tab accepts only those five forms. Studio supplies validated project snapshots to a fixed script. Arbitrary programs, pipes, scripts, redirection and writes are blocked. Output stays local and is limited to 32,000 characters per operation. Commands have a 15-second deadline. Closing Project files clears displayed output. No edited files or terminal output go to agents automatically.

The editor accepts UTF-8 up to 512 KiB with consistent LF or CRLF endings. It preserves the byte-order mark and line endings. Basic highlighting covers files up to 80,000 characters. Use ordinary relative names without dot-prefixed components, links or traversal. Reviews expire after ten minutes. Finish active runs before accepting changes. The local `workspace.jsonl` records decisions, operation types, hashes and proposal references separately from run reports. It excludes file contents and terminal output.

## Create LED Blinker with agents

1. Click **+**, enter a project name and click **Choose folder**. Create or select a separate directory for the project. Click **Select Folder**. This opens the workflow settings without importing files.
2. Under **Project & task → Example Projects**, select **LED Blinker** and click **Save workflow**. The fixed brief starts with the specification alone. Studio preserves your task text and local files.
3. For **Live** or **Pilot**, complete [worker setup](#set-up-real-rtlgym-checks) once for this worker version. Choose **Live > Run live** to have Codex create both files. Review the [plan requirements](#plus-only-live-use) and confirm the native prompt only if they are met. **Pilot** uses scripted files and the real worker. **Demo** simulates both.
4. With the default team, the Manager plans, the Implementer proposes `led_blinker.sv`, the Reviewer checks it and the Tester writes `tb_led_blinker.sv`. The worker checks both before the Manager summarizes. You can [assign the work](#assign-the-work) differently. **Grade** shows both source hashes, grader version, independent tests and formal result. A failing design goes back to its designer. A weak test goes back to whoever wrote the testbench. The shared retry limit applies.
5. Open **Project files → Explorer**. Select `led_blinker.sv`, `tb_led_blinker.sv` or `report.md`. **Run proposals** still lets you review the verified pair and choose a different target. A proposal that already matches disk opens directly.

The simulation default is four enabled edges per toggle. The independent cocotb tests exercise reset, pause, resume and exact timing. The random test ends with 4,096 consecutive clocks without reset. Yosys compares 16 steps at `HALF_PERIOD=4` with reset active on the first step. This bound leaves longer traces and other parameter values outside the proof. The agent testbench must also pass the reference and catch a broken version that ignores enable.

## Other custom projects

Choose **My own task** under **Example Projects** and **RTLGym verification** under **Verification**. Describe ports, behavior and test cases in **Task**. This Live workflow expects one synthesizable `project_top` and a self-checking `tb_project_top`. The worker uses RTLGym checks and tool runners for Icarus, Verilator and Yosys. Success means the generated bench ran and the required tool checks passed. There is no independent reference or formal proof for custom tasks. Review the tests for coverage. The worker accepts SystemVerilog source from the RTL design and testbench steps. It never loads project Python, shell commands or local test scripts. The report and source hashes refer to the original submission.

### Write the complete logic

If **Static** fails, read the diagnostic before retrying. Keep display calls such as `$display` in the testbench. Expand macros in the design and include any helper logic inside the required top module. Studio names the offending task, macro or extra module.

The worker rejects the following hints before running tools. Synthesis may interpret them differently from simulation, including when another tool reads the saved file.

- **LED and custom designs** must omit `translate_off`, `translate_on`, `synthesis off` and `synthesis on` in comments. They must also omit `full_case` and `parallel_case` in comments or attributes.
- **Custom designs** must also omit `unique`, `unique0` and `priority` before `case`, `casez`, `casex` or `if`. Write out the behavior for every input, including defaults. Ordinary explanatory comments are allowed.

The worker removes comments before passing the design to the tools. For both built-in examples, RTLGym grader 13 checks the synthesized gates against the reference and allows undefined bits to take either value. The acceptance suite includes designs that pass RTL simulation but synthesize to zero cells. Both must fail formal comparison.

## Try the popcount16 workflow

1. Open **Configure → Project & task → Example Projects** and select **Popcount16**. **Verification** switches to **RTLGym verification** automatically.
2. Under **Demo and Pilot starting design**, choose **Rare input**. Set **Correction retries** to 1. For an automatic Demo, clear **Approve every handoff**. Click **Save workflow**, then **Demo → Run demo**. This uses no Docker or ChatGPT allowance.
3. Scroll up in **Timeline** and select the first **Grade** event. The simulated checks illustrate a design that passes sampled tests but returns 12 instead of 13 at `0xBEEF`. The second proposal corrects the defect. Select **RTLGym · Latest** to inspect the replacement, or open **Report** to compare both revisions.
4. Check the **DEMO · SIMULATED** badge. Event numbers depend on approvals, retries and the selected team. To see measurements, [set up the worker](#set-up-real-rtlgym-checks) and choose **Pilot**.

| Mode | Roles | RTLGym checks | Plan usage |
| --- | --- | --- | --- |
| Demo | Scripted | Simulated and labeled | None |
| Pilot | Scripted, with selected RTLGym fixture | Local Linux worker | None |
| Live | Codex via the authorized ChatGPT plan | Local Linux worker when the benchmark is selected | Requires native confirmation on every start or resume |

**Pilot** is available for popcount16 and LED blinker. Starting designs apply to Demo and Pilot. Live asks Codex for the implementation. Studio records a digest of the public proposal, the exact extracted SystemVerilog, its SHA-256, diagnostics and check results. A failed check can send the evidence back to the responsible agent under the shared correction budget. Once a benchmark proposal passes, a review can disagree but cannot overrule the grade. Studio records the disagreement as a **review-note** and spends no correction. Later handoffs include the accepted result. Read the Grade event for measured evidence. A model summary is a separate public reply.

### Set up real RTLGym checks

If you already have the local 0.3.0-2 or 0.3.0-1 worker, run `python -B worker/build.py --upgrade` from the Studio source folder to reuse its toolchain offline. This builds the new worker from the reviewed inputs. Run `npm.cmd run test:rtl` to check it.

**RTLGym unavailable** means the local worker could not start. Check the [Docker CLI location](ARCHITECTURE.md#rtlgym-worker-on-windows), Linux engine and worker image. After fixing the cause, select **Resume** to retry. **Plan authorized** refers only to ChatGPT access. Demo works with simulated grades.

**Docker agreement** means the [Docker Subscription Service Agreement](https://www.docker.com/legal/docker-subscription-service-agreement/), the terms for using Docker Desktop. Docker lists personal use as free in its [licensing summary](https://docs.docker.com/subscription-billing/desktop-license/). Review the terms yourself. Docker Desktop requires acceptance before it runs. Studio cannot accept them for you.

1. Complete [Docker Desktop installation for Windows](https://docs.docker.com/desktop/setup/install/windows-install/) in a standard location. A downloaded installer alone does not provide the Docker CLI. Open Docker Desktop and, if you agree to its terms, continue with **Linux containers**.
   If **Welcome to Docker** offers **Skip**, you can continue without signing in. This screen is separate from the license agreement.
2. Wait for the engine to start. In a new PowerShell window, run `docker --host npipe:////./pipe/docker_engine info`. Look for `OSType: linux` under **Server**. If the client is missing, check the [locations Studio uses](ARCHITECTURE.md#rtlgym-worker-on-windows). If the server is unreachable, check Docker Desktop's startup status.
3. Use the Studio **source folder** with dependencies installed, Python 3.11 or newer and the reviewed [RTLGym checkout](https://github.com/iiamramiin/rtlgym/tree/5f318d8a932330be0273091de0499a64a77ca9fd) in a sibling folder named `rtlgym`. Double-click `Setup-RTLgym.cmd`. It checks the source files, builds `rynitive-rtlgym:0.3.0-3` and checks LED blinker, custom RTL, the three popcount16 fixtures and a correction workflow. The build downloads Ubuntu packages, cocotb and the pinned sv2v release. Grading runs offline.
4. Wait for **Worker checks passed**. The acceptance suite requires the good loop to pass, a width bug to fail simulation at `0xFFFF` and a rare-input design to pass simulation but fail formal comparison at `0xBEEF`. Formal comparison must reject the two zero-cell designs and the LED design that resets only its counter. The suite also checks that simulation catches a late LED inversion and that the worker rejects `translate_off` before synthesis. A design with ordinary comments must still synthesize to real flip-flops. The correction workflow must pass and its saved report must match.
5. To continue a paused Pilot, select it in history and click **Resume**. The highlighted **Demo** button sets the mode for a new run. **Resume** keeps the saved mode. To start a new benchmark, select **Pilot** and then **Run pilot**.

**Preflight** checks worker readiness. Open **Grade** for a verdict, the exact submitted source, tool diagnostics and the grader version. Compare the failed and corrected submissions by their hashes. Older records display **Grader version: not recorded**. Demo simulates its checks and invokes no grader.

If setup reports a required commit and **Nothing was built**, the checkout is missing a reviewed file or its contents differ. Verify the revision with `python -B worker\build.py --check` before building. This check reads the pinned inputs without starting Docker or changing an existing image.

For manual setup, run the following in the source directory. To build from another reviewed checkout, use `python -B worker\build.py --source <checkout>` with the checkout directory in place of the placeholder. The portable folder includes the builder. The setup script and acceptance runner require the source tree.

If your portable folder contains `worker\inputs`, you can build directly from that folder with `python -B worker\build.py --source worker\inputs`. Add `--upgrade` to reuse a local toolchain or `--check` to verify the files without Docker.

```powershell
npm.cmd run test:bridge
npm.cmd run build:rtl
npm.cmd run test:rtl
```

The worker has no project mounts, host credentials or network access. It receives the public RTL design reply and, for LED or custom projects, the testbench reply on stdin. Built-in benchmarks include independent reference RTL and tests in the image. Preflight runs before the first Pilot or benchmark Live handoff. A missing worker, timeout, inconclusive result or missing required proof pauses the run. Fix the cause and select **Resume**. A confirmed failure counts even when another check could not finish. For example, formal cannot check a design with latches, but the latches fail synthesis and go back to the designer. A pending check reuses the saved proposal. No correction is charged for an infrastructure problem. A preflight has a 30-second deadline. Grading uses the shorter of the configured turn limit and five minutes. Docker never pulls a missing image at run time.

## Plus-only live use

**Before any live run, verify you have selected your personal ChatGPT Plus account and turned off credit use for apps in [ChatGPT Settings → Usage](https://chatgpt.com/settings/usage). If you cannot verify this, stay in Demo.** Set a conservative app limit there. Plus shares usage across apps. OpenAI can draw on credits if you allow it. The documented grant proves scope, and the app cannot independently verify the subscription tier, balance, or credit preference. A local confirmation cannot override an account setting.

1. Click **Continue with ChatGPT** and confirm the native prompt. The default browser opens OpenAI authorization. Sign in, confirm the correct account and workspace, and allow ChatGPT plan usage. Return to the app after the loopback callback. A firewall must permit a temporary listener on 127.0.0.1. The attempt expires after three minutes.
2. Check for **Plan authorized**. This confirms saved OAuth permission only. If consent is declined, unavailable, or incomplete, stop and resolve the displayed error. The app keeps a single registration bound to one identity and workspace. **Reconnect** uses the same registration. Sign out stops local access and attempts remote session revocation. If revocation is unconfirmed, disconnect Rynitive Studio in ChatGPT Settings.
3. Check app credit settings after registration. Choose **Live → Run live**, review the data disclosure, then confirm only if the settings are correct. This is also required on live resume. The next-run switch resets to Demo on launch. The badge on the graph identifies the actual selected run independently.
4. **Configure → Project & task → Default Live model** sets the project default. For a different model, select an agent in the sidebar, enter a supported model ID in **Live model** and click **Save workflow**. Clear the field or choose **Use default** to inherit the project setting. An agent uses its model for all of its steps. Demo and Pilot remain scripted. Model availability depends on your account.
5. If an error happens before a step is sent, such as a sign-in, network, limit or App Server problem, the run pauses. Fix the cause and select **Resume** to continue from the saved handoff. After a step is sent, an authorization, scope, model, policy or limit error ends the run. There is no API key setting, credit purchase, fallback, limit bypass or automatic resubmission of a failed turn. For a usage or availability error, check Usage and wait for availability. Do not retry sign-in to clear a usage limit. Cancellation cannot undo allowance already consumed.

### Check one saved Live reply

Choose **Live → Check Live recovery** only when you intend to use one included Manager turn. Confirm Plus and disabled credits. Studio sends a fixed request for READY without project source or specialists. It pauses after completion before committing the reply. Close and reopen Studio, select the paused Live check and **Resume**. Confirm again. Studio retrieves the existing history and verifies the reply digest. A mismatch or ambiguous history stops the check. Resume sends no second turn. This tests a completed answer after an interruption in local processing. An interrupted server turn may still fail or remain pending.

Hover over **Plan authorized** to see the last recorded successful renewal, if one occurred in this version. Studio renews near expiry during a Live operation. Reopening the app alone does not force rotation.

### Small authorized live smoke test

Use **Text review only** with no private files. Set **Correction retries** to 0 and **Approve every handoff** on. Replace the task with this short prompt.

> Propose one SystemVerilog continuous assignment for a two-input XOR named y with inputs a and b. Review the assignment and list four expected truth-table rows. Keep each answer under 80 words.

Choose Live, confirm the setting above, inspect the first prompt and approve. For a one-turn check, wait for the manager reply and cancel at the next approval. For the full acceptance test, approve the implementer, reviewer, tester and manager summary in order. A successful path consumes five turns. The review must start with PASS or REVISE. Letter case, Markdown and punctuation around the word are ignored. If the verdict is unclear, the run pauses and you select **Choose PASS** or **Choose REVISE**. The choice itself sends no turn.

Verify the following before treating live integration as proven.

- The manager reply has a Codex source and its own thread and turn IDs. The implementer handoff includes that reply. The reviewer receives the implementation. The tester receives the implementation and review. The final manager turn resumes the manager thread.
- The graph, event log and Markdown report share the same event numbers, routes, public messages and times. The report contains the XOR proposal and expected truth table. This is a text verification exercise. No simulator executes.
- If an error occurs, inspect its public reason. Do not provide tokens, authorization URLs, raw server traces or confidential source when reporting a problem.

## Graph and workflow

Before launch, dashed lines show prerequisites. During a run, arrows show app handoffs, public replies, commentary, submissions and grade events. Purple marks outgoing requests and green marks responses. The local node groups You and Rynitive Studio. Sender and recipient describe the app's routing. Each reply goes to whoever needs it next. In a project that still uses the old fixed roles, it goes to the Manager. Every prompt includes the results that its step depends on.

- Click a timestamp, arrow, event or agent. Each route groups repeated events and displays its latest timestamp and count. Selecting an older message in the log displays its timestamp on the map. The inspector provides exact UTC times, inputs and available thread, turn and result references. The log displays local time. Streaming text is provisional and excluded from durable history until a public item or reply is accepted.
- **Timeline** shows milestones and messages. **Event log** includes lifecycle details. **Report** regenerates the selected Markdown file and reveals it in Explorer. The run picker reopens historical configuration snapshots. Choose **New workflow** for current project settings.
- The steps run one at a time in the order shown under **Workflow steps**. A step starts after every step it waits for. Studio rejects missing agents, unknown steps, cycles and a testbench that does not wait for the design.
- **Configure → Correction retries** allows 0–10 corrections after the initial attempt. The default stays at 1. Reviews and RTLGym share this budget. Transport errors never trigger automatic retries. Older 0.4.0 builds read at most three corrections from the project list.
- Each turn has a 1–120 minute deadline, default 30. Setup RPCs have a separate 30-second deadline. **Cancel** requests interruption when a turn ID is known and stops the workflow. Paused and approval states require deliberate action. A finished, cancelled or failed run is terminal. Launching another run starts a new history and new threads.

## Recovery and storage

The Windows data root is `%APPDATA%\Rynitive Studio`. Protect this directory with your Windows account and avoid synced or shared storage. There is no automatic history deletion.

| Location | Contents |
| --- | --- |
| session.enc | Identity binding, host ID, registration and rotating OAuth credentials encrypted by Electron safeStorage on Windows. No plaintext fallback. |
| records/projects.json | Project definitions, paths, prompts and any imported text. |
| records/generated.json | File ownership and content hashes for automatic saves. The project folder needs no tracking files. |
| records/*.jsonl | One durable run per file. Each line commits public event and controller state together. |
| records/*.md | Regenerated report for each run, including failed and cancelled attempts. |
| threads/ | Dedicated per-project Codex homes, empty working directories and Codex-managed local thread history used for resume. |

Project text, reports and journals are plaintext. Treat all local data as sensitive. The filter recognizes labeled HDL fences, module text and inline HDL expressions such as `grant_token = ~busy & req;` and `access_token = {a, b};`. It preserves port names in tool output while removing recognizable credentials. Filtering cannot catch every secret. Codex maintains its own thread files. The Live provider receives the task, prompts and handoffs. The renderer has no direct network access.

To exercise recovery without plan usage, use Demo with **Approve every handoff** enabled. Approve the Manager, close the app at the next approval, and reopen it. The newest unfinished run is selected first. Click **Resume**, inspect the pending handoff and approve it. During an active step, the pause icon requests a stop after that step completes. Restart and select **Resume** again. On the four-role counter example, a complete run has five handoffs, five accepted turns and five replies.

A crash during a running step creates a paused record on launch. Studio reuses the saved prompt, pending IDs and approval. An unfinished simulated response can be regenerated without recording a second dispatch. For Live, the same account registration and renewed consent are required. The controller resumes the original thread and reads full paginated history via `thread/turns/list`. Only one matching completed turn with a public answer advances. An in-progress turn remains paused. Missing, ambiguous or interrupted history stops without replay. An unreadable protected session locks Live. Preserve the original data folder for recovery. A torn last journal line is backed up before truncation to the last committed newline. If a run file is damaged elsewhere or comes from a newer version, Studio skips it, leaves it unchanged and names it in a notice. Other runs stay available.

## Development from source

Keep the bundled `vendor` directory with the source. It contains the terminal runtime and license files. Use Windows x64, Node.js 24.16 or later in the 24.x line with npm 11, internet access for dependencies and a local writable checkout. Use a short folder path. From the extracted source directory in PowerShell run the following.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

The first Electron start can download its runtime from the official release distribution. The installed platform-specific Codex package supplies the executable. Do not set an API key. For automated validation run the following from the same folder.

```powershell
npm.cmd test
npm.cmd run test:protocol
npm.cmd run test:ui
npm.cmd run test:native
npm.cmd run package:win
```

For a portable package with the reviewed grader files, set `$env:RTLGYM_SOURCE = (Resolve-Path ..\rtlgym).Path` before packaging. The packager includes only the files listed in `worker/inputs.json` and checks their SHA-256 hashes before publishing the folder.

- The test suite uses synthetic identity data, local HTTP callbacks, temporary stores and stdio fixtures. The protocol probe starts the pinned native CLI with a placeholder, initializes it and creates a read-only thread. It never sends turn/start or uses your saved login.
- The UI test uses Microsoft Edge on Windows. To use another installed Chromium browser, set `QA_CHROMIUM` to its executable. The test runs the React bundle and intent handler with a temporary profile and a simulated desktop shell.
- The Windows native test uses a temporary application profile and synthetic encrypted session. If Electron was installed with lifecycle scripts disabled, set `ELECTRON_WIN_ZIP` to the matching cached Windows x64 Electron ZIP. The test verifies the archive checksum. An Electron launch failure leaves native restart unverified.
- The native test first resumes the original fixed-role Demo at approval and pause boundaries. It then creates a separate LED Blinker project with **Design, verify, review, document**, restarts at the Manager's review approval and checks that the simulated grade and earlier steps are preserved. A successful run also checks the new project's documentation and report.
- Packaging creates `release\Rynitive Studio 0.4.1\Rynitive Studio.exe` with its runtime. Move any existing output directory first. Check the pinned dependencies and bundled license files. For reproducibility, use the lockfile and avoid substituting a global Codex binary.

## Design limits

Only one workflow runs at a time. Codex uses an isolated working directory with project-instruction loading, shell tools, automatic subagents, web search, hooks and plugins disabled. Elevated operations are denied. Manual approval covers each role prompt and each proposed benchmark submission. The worker supports two built-in benchmarks and custom project simulations. The owner controls source changes and terminal actions. Interactive PowerShell is reserved for the owner. Concurrent agent edits, worktrees, integrated vendor tool workflows and Git UI remain outside this version. RTLGym remains a separate MIT-licensed project. See RTLGYM-LICENSE.txt for the distributed candidate fixtures.

The app starts a fresh App Server process for each live step. It checks the token first, serializes renewal near expiry and resumes each existing role thread under the plan provider. If authorization expires during a turn, the run stops. There is no automatic payment or replay. Preview behavior can change. Consult [registration](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [App Server configuration](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server), [preview limits](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [App Server RPC](https://developers.openai.com/codex/app-server/) and [ChatGPT app usage controls](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites).
