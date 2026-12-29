import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell, session, Menu } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Auth } from './auth.ts'
import { agentModel, appName, actions, defaults, type Action, type Snapshot } from './domain.ts'
import { firstAgent } from './plan.ts'
import { Store, markdown } from './store.ts'
import { Demo, Workflow, Stop, failure } from './workflow.ts'
import { binary, Live } from './server.ts'
import { root, source, atomic } from './safety.ts'
import { Workspace } from './workspace.ts'
import { ProjectError } from './sources.ts'
import { OwnerConsole, consoleInput, openConsole } from './owner-console.ts'

app.setName(appName)
const base = path.join(app.getPath('appData'), appName)
app.setPath('userData', base)
const page = pathToFileURL(path.join(__dirname, 'index.html')).href
const usage = 'https://chatgpt.com/settings/usage'
let window: BrowserWindow, workflow: Workflow, auth: Auth, db: Store
let workspace: Workspace, selectedProject: string
const owner = new OwnerConsole()
let selected: string | undefined,
  locked = false
function snapshot(): Snapshot {
  const current = db.runs.find((r) => r.id === selected)
  return {
    projects: db.projects,
    generated: db.generated.update?.project === selectedProject ? db.generated.update : undefined,
    runs: db.runs.map(({ id, project, mode, started, status }) => ({ id, project, mode, started, status })),
    current,
    session: auth.state,
    active: workflow.active?.id,
    notice:
      db.warning ||
      (!auth.state.secure && fs.existsSync(path.join(base, 'session.enc'))
        ? 'Windows protected session unavailable. Live access locked. Check storage and reopen under the original Windows account.'
        : undefined),
    stream: current && workflow.active === current ? workflow.stream : undefined,
  }
}
function push() {
  // A new run can publish its first checkpoint before start() returns its ID.
  if (workflow?.active?.events.length === 1 && workflow.active.events[0].type === 'start') {
    selected = workflow.active.id
    selectedProject = workflow.active.project
  }
  if (window && !window.isDestroyed()) window.webContents.send('state', snapshot())
}
const recoveryTask = 'You are the Manager. Reply with just the word READY. Do not use tools.'
function consent(verification = false, check?: 'start' | 'resume') {
  if (!auth.binding) throw new Stop('Continue with ChatGPT and grant plan access first.')
  const choice = dialog.showMessageBoxSync(window, {
    type: 'warning',
    title: 'Confirm included usage',
    message: 'Use your included ChatGPT Plus allowance?',
    detail:
      (check === 'start'
        ? 'One Manager turn only. Studio pauses before recording the answer. The only task sent is “' +
          recoveryTask +
          '”\n\n'
        : check === 'resume'
          ? 'Read saved Manager history only. No new turn will be requested.\n\n'
          : verification
            ? 'RTLGym runs locally in Docker. Public diagnostics and proposed RTL are included in subsequent Codex handoffs.\n\n'
            : '') +
      (check
        ? ''
        : 'Studio saves generated sources and report.md to this project folder. Manually edited files are preserved.\n\n') +
      `Confirm your selected account is Plus and credit use for apps is OFF in ChatGPT Settings → Usage. ${appName} cannot inspect this setting. Cancel if uncertain.\n\nTask text, imported source and public replies go to OpenAI. Each turn can consume allowance. There is no API key, credit purchase or provider fallback.`,
    buttons: ['Cancel', 'Check usage settings', 'I verified credits are off — continue'],
    defaultId: 0,
    cancelId: 0,
  })
  if (choice === 1) void shell.openExternal(usage)
  return choice === 2
}
// Suggest an existing shared folder beside the last project or containing it.
// The owner still selects the individual project directory in the native picker.
function projectHome() {
  const parent = path.dirname(db.projects.at(-1)!.folder)
  const name = 'Rynitive Projects'
  try {
    return root(path.basename(parent).toLowerCase() === name.toLowerCase() ? parent : path.join(parent, name))
  } catch {
    return undefined
  }
}
function checkRoot(folder: string) {
  try {
    if (root(folder) === folder) return
  } catch {}
  throw new Stop('Project folder moved, unavailable or linked. Select the local folder again.')
}
async function handle(a: Action) {
  if (workspace.busy && !['load', 'workspace', 'usage'].includes(a.op))
    throw new Stop('Finish the project command first.')
  const project = (id: string) => {
    const p = db.projects.find((x) => x.id === id)
    if (!p) throw new Stop('Unknown project.')
    return p
  }
  const run = (id: string) => {
    const r = db.runs.find((x) => x.id === id)
    if (!r) throw new Stop('Unknown run.')
    return r
  }
  switch (a.op) {
    case 'load':
      return
    case 'usage':
      await shell.openExternal(usage)
      return
    case 'cancelAuth':
      auth.cancel()
      return
    case 'auth':
    case 'logout': {
      if (workflow.active || workflow.busy)
        throw new Stop('End the active workflow before changing accounts.')
      if (a.op === 'logout') {
        await auth.logout()
        return
      }
      if (
        dialog.showMessageBoxSync(window, {
          type: 'question',
          title: 'Sign in with ChatGPT',
          message: `Allow ${appName} to request ChatGPT plan access?`,
          detail:
            'Continue in your system browser. Sign-in does not start a workflow. Use only your personal Plus account. Review credit settings before any live run.',
          buttons: ['Cancel', 'Continue with ChatGPT'],
          defaultId: 0,
          cancelId: 0,
        }) !== 1
      )
        return
      const done = auth.login()
      push()
      await done
      return
    }
    case 'create': {
      const home = projectHome()
      const files = dialog.showOpenDialogSync(window, {
        ...(home ? { defaultPath: home } : {}),
        properties: ['openDirectory', 'createDirectory'],
        title: 'Select project folder',
      })
      if (!files) return
      let folder: string
      try {
        folder = root(files[0])
      } catch {
        throw new Stop('Choose a local, unlinked project directory below a drive root.')
      }
      if (db.projects.some((x) => x.folder.toLowerCase() === folder.toLowerCase()))
        throw new Stop('This folder already has a tab.')
      const id = randomUUID()
      db.save({ id, folder, config: defaults(a.name) })
      selectedProject = id
      selected = undefined
      return id
    }
    case 'import': {
      const p = project(a.project)
      checkRoot(p.folder)
      const files = dialog.showOpenDialogSync(window, {
        defaultPath: p.folder,
        properties: ['openFile'],
        title: 'Append source to the task for review',
      })
      if (files)
        try {
          return source(p.folder, files[0])
        } catch {
          throw new Stop(
            'Choose a supported plain source file inside this project, up to 12 KB, without links.',
          )
        }
      return
    }
    case 'save': {
      const p = project(a.project)
      if (workflow.active?.project === p.id) throw new Stop('Finish this run before editing the project.')
      db.save({ ...p, config: a.config })
      selected = undefined
      return
    }
    case 'open': {
      project(a.project)
      if (a.run && run(a.run).project !== a.project) throw new Stop('Run belongs to a different project.')
      selected = a.run
      selectedProject = a.project
      return
    }
    case 'checkRecovery': {
      const p = project(a.project)
      if (p.id !== selectedProject || workflow.active || workflow.busy)
        throw new Stop('Finish the active run and select the project first.')
      checkRoot(p.folder)
      if (!consent(false, 'start')) return
      const config = {
        ...defaults(p.config.name),
        model: agentModel(p.config, firstAgent(p.config)),
        minutes: 2,
        retries: 0,
        task: recoveryTask,
      }
      selected = workflow.start({ ...p, config }, 'live', auth.binding, true).id
      return
    }
    case 'start': {
      const p = project(a.project)
      checkRoot(p.folder)
      if (a.mode === 'live' && !consent(!!p.config.verification)) return
      selected = workflow.start(p, a.mode, auth.binding && a.mode === 'live' ? auth.binding : undefined).id
      return
    }
    case 'resume': {
      const r = run(a.run)
      checkRoot(project(r.project).folder)
      if (r.mode === 'live' && !consent(!!r.config.verification, r.recoveryCheck ? 'resume' : undefined))
        return
      workflow.resume(r, auth.binding)
      selected = r.id
      return
    }
    case 'decide': {
      const r = run(a.run)
      checkRoot(project(r.project).folder)
      if (r.mode === 'live' && !consent(!!r.config.verification)) return
      workflow.decide(r, a.verdict, auth.binding)
      selected = r.id
      return
    }
    case 'pause':
      workflow.pause(run(a.run))
      return
    case 'cancel':
      workflow.cancel(run(a.run))
      return
    case 'approve':
      workflow.approve(run(a.run))
      return
    case 'report': {
      const r = run(a.run)
      const file = db.file(r, '.md')
      atomic(file, markdown(r))
      shell.showItemInFolder(file)
      return
    }
  }
}
function installSpellingMenu(win: BrowserWindow) {
  const contents = win.webContents
  contents.on('context-menu', (_event, params) => {
    if (
      contents.mainFrame.url !== page ||
      (params.frame && params.frame !== contents.mainFrame) ||
      !params.isEditable ||
      !params.spellcheckEnabled ||
      !['text-area', 'input-text'].includes(params.formControlType)
    )
      return

    const items: Electron.MenuItemConstructorOptions[] = []
    if (params.misspelledWord) {
      for (const word of params.dictionarySuggestions) {
        items.push({
          label: word.replaceAll('&', '&&'),
          click: () => {
            if (!win.isDestroyed()) contents.replaceMisspelling(word)
          },
        })
      }
      if (!items.length) items.push({ label: 'No spelling suggestions', enabled: false })
      items.push({ type: 'separator' })
    }
    const flags = params.editFlags
    items.push(
      { role: 'undo', enabled: flags.canUndo },
      { role: 'redo', enabled: flags.canRedo },
      { type: 'separator' },
      { role: 'cut', enabled: flags.canCut },
      { role: 'copy', enabled: flags.canCopy },
      { role: 'paste', enabled: flags.canPaste },
      { role: 'selectAll', enabled: flags.canSelectAll },
    )
    Menu.buildFromTemplate(items).popup({ window: win })
  })
}
function boot() {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, respond) => respond(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  const protectedDirs = [
    path.join(base, 'records'),
    path.join(base, 'threads'),
    path.dirname(__dirname),
    ...(app.isPackaged ? [path.dirname(process.execPath)] : []),
  ]
  db = new Store(path.join(base, 'records'), protectedDirs)
  if (!db.projects.length) {
    const folder = path.join(base, 'Counter lab')
    fs.mkdirSync(folder, { recursive: true })
    db.save({ id: randomUUID(), folder: root(folder), config: defaults('Counter lab') })
  }
  selected = (db.runs.find((r) => ['approval', 'running', 'paused'].includes(r.status)) ?? db.runs[0])?.id
  selectedProject = db.runs.find((r) => r.id === selected)?.project ?? db.projects[0].id
  workspace = new Workspace(
    path.join(base, 'workspace.jsonl'),
    (message, detail) =>
      dialog.showMessageBoxSync(window, {
        type: 'warning',
        title: 'Review project operation',
        message,
        detail,
        buttons: ['Cancel', message.startsWith('Run') ? 'Run command' : 'Save file'],
        defaultId: 0,
        cancelId: 0,
      }) === 1,
    protectedDirs,
  )
  auth = new Auth(
    path.join(base, 'session.enc'),
    {
      available: () => process.platform === 'win32' && safeStorage.isEncryptionAvailable(),
      encrypt: (s) => safeStorage.encryptString(s),
      decrypt: (b) => safeStorage.decryptString(b),
    },
    (url) => shell.openExternal(url),
  )
  const exe = app.isPackaged
    ? path.join(process.resourcesPath, 'codex', 'bin', 'codex.exe')
    : binary(app.getAppPath())
  workflow = new Workflow(
    db,
    { demo: new Demo(), live: new Live(() => auth.access(), exe, path.join(base, 'threads')) },
    push,
  )
  Menu.setApplicationMenu(null)
  window = new BrowserWindow({
    title: appName,
    width: 1510,
    height: 980,
    minWidth: 1090,
    minHeight: 740,
    backgroundColor: '#101318',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      spellcheck: true,
      devTools: !app.isPackaged,
    },
  })
  installSpellingMenu(window)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-prevent-unload', (e) => {
    if (
      dialog.showMessageBoxSync(window, {
        type: 'warning',
        message: owner.busy
          ? 'End PowerShell, discard any unsaved edits and close Studio?'
          : 'Discard unsaved source changes and close Studio?',
        buttons: ['Keep editing', 'Discard and close'],
        defaultId: 0,
        cancelId: 0,
      }) === 1
    )
      e.preventDefault()
  })
  window.webContents.on('will-navigate', (e) => e.preventDefault())
  // This channel belongs to the isolated terminal preload, never the agent
  // command parser or the renderer's general-purpose workspace bridge.
  const trusted = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
    e.sender === window.webContents &&
    e.senderFrame === window.webContents.mainFrame &&
    e.senderFrame?.url === page
  ipcMain.handle('owner-open', (e, msg) => {
    const request = openConsole.safeParse(msg)
    if (!trusted(e) || !request.success || request.data.project !== selectedProject)
      return 'Select the project first.'
    const p = db.projects.find((p) => p.id === selectedProject)
    if (!p || locked || workflow.active || workflow.busy || workspace.busy || owner.busy)
      return 'Finish the active operation before starting PowerShell.'
    if (process.platform !== 'win32') return 'Interactive PowerShell requires Windows.'
    if (
      dialog.showMessageBoxSync(window, {
        title: 'Interactive PowerShell',
        message: 'Start PowerShell with your Windows permissions?',
        detail:
          p.folder +
          '\n\nYour commands run immediately and can change files outside this project. Only paste commands you trust. Agents cannot type here or read the output.',
        type: 'warning',
        buttons: ['Cancel', 'Start PowerShell'],
        defaultId: 0,
        cancelId: 0,
      }) !== 1
    )
      return 'PowerShell startup cancelled.'
    try {
      checkRoot(p.folder)
      const token = request.data.session
      owner.start(p.folder, request.data, (event) => {
        if (!window.isDestroyed()) window.webContents.send('owner-output', token, event)
      })
      return ''
    } catch {
      return 'Could not open PowerShell. Check the folder and the installed terminal files.'
    }
  })
  ipcMain.on('owner-input', (e, msg) => {
    if (!trusted(e)) return
    const parsed = consoleInput.safeParse(msg)
    if (parsed.success) owner.receive(parsed.data)
  })
  window.webContents.on('render-process-gone', () => owner.close())
  window.webContents.on('did-start-loading', () => owner.close())
  window.webContents.on('destroyed', () => owner.close())
  ipcMain.handle('intent', async (e, msg) => {
    if (!trusted(e)) return { error: 'Untrusted frame.' }
    const parsed = actions.safeParse(msg)
    if (!parsed.success) return { error: 'Check names, prompts, task length, model and numeric limits.' }
    if (
      owner.busy &&
      ['start', 'resume', 'decide', 'checkRecovery', 'open', 'create'].includes(parsed.data.op)
    )
      return { error: 'End the interactive PowerShell session before changing projects or running agents.' }
    if (locked && parsed.data.op !== 'cancelAuth') return { error: 'Finish the pending account operation.' }
    const guard = ['auth', 'logout'].includes(parsed.data.op)
    if (guard) locked = true
    try {
      if (parsed.data.op === 'workspace') {
        const a = parsed.data
        const p = db.projects.find((p) => p.id === a.project && p.id === selectedProject)
        if (!p) throw new Stop('Select this project first.')
        checkRoot(p.folder)
        try {
          return {
            work: await workspace.handle(
              p,
              a.action,
              db.runs.find((r) => r.id === selected),
              !!workflow.active || workflow.busy,
            ),
          }
        } catch (err) {
          if (err instanceof ProjectError) throw new Stop(err.message)
          throw new Stop(
            'Cannot access this project item. Check the folder, file name, permissions and available space.',
          )
        }
      }
      if (['open', 'start', 'create', 'save', 'resume', 'decide', 'checkRecovery'].includes(parsed.data.op))
        workspace.clear()
      const text = await handle(parsed.data)
      return { text, snapshot: snapshot() }
    } catch (err) {
      return { error: failure(err), snapshot: snapshot() }
    } finally {
      if (guard) locked = false
    }
  })
  void window.loadURL(page)
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (window) {
      window.restore()
      window.focus()
    }
  })
  app
    .whenReady()
    .then(boot)
    .catch(() => {
      dialog.showErrorBox(
        appName,
        `Unable to open local state. Preserve the ${appName} folder in AppData and check file permissions and journal integrity.`,
      )
      app.quit()
    })
  app.on('before-quit', () => {
    owner.close()
    workspace?.shutdown()
    auth?.cancel()
    if (workflow?.active?.status === 'running') workflow.cancel(workflow.active, true)
  })
  app.on('window-all-closed', () => app.quit())
}
