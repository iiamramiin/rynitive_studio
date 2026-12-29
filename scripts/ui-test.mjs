// Test the production renderer and main intent handler with an isolated native shell double.
import { chromium } from 'playwright-core'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
import pkg from '../package.json' with { type: 'json' }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rynitive-studio-ui-'))
const dist = path.resolve('dist')
const url = pathToFileURL(path.join(dist, 'index.html')).href
let pending = Promise.withResolvers()
let openOwner
const project = path.join(tmp, 'Example')
let confirmNext = false
const approvals = []
fs.mkdirSync(project)
const browser = await chromium.launch(
  process.env.QA_CHROMIUM
    ? { executablePath: process.env.QA_CHROMIUM }
    : process.platform === 'win32'
      ? { channel: 'msedge' }
      : {},
)
const page = await browser.newPage({ viewport: { width: 1440, height: 930 } })
page.setDefaultTimeout(7000)
const failures = []
let contextMenu, menuItems, replacement
page.on('pageerror', (e) => failures.push(e.message))
page.on('console', (m) => {
  if (['warning', 'error'].includes(m.type())) console.log(m.type(), m.text().slice(0, 300))
})
const sender = {
  mainFrame: { url },
  setWindowOpenHandler() {},
  on(name, handler) {
    if (name === 'context-menu') contextMenu = handler
  },
  replaceMisspelling(word) {
    replacement = word
  },
  send(_, s) {
    void page.evaluate((s) => window.update?.(s), s).catch(() => {})
  },
}
const shell = {
  app: {
    setName(name) {
      assert.equal(name, 'Rynitive Studio')
    },
    getPath: () => tmp,
    setPath() {},
    requestSingleInstanceLock: () => true,
    on() {},
    whenReady: () => Promise.resolve(),
    getAppPath: () => process.cwd(),
  },
  dialog: {
    showMessageBoxSync(_, options) {
      assert(['Review project operation', 'Interactive PowerShell'].includes(options.title))
      assert.equal(options.defaultId, 0)
      assert.equal(options.cancelId, 0)
      approvals.push(options)
      const choice = confirmNext
      confirmNext = false
      return Number(choice)
    },
    showOpenDialogSync: () => [project],
    showErrorBox: (_, message) => {
      throw Error(message)
    },
  },
  Menu: {
    setApplicationMenu() {},
    buildFromTemplate(items) {
      return {
        popup: () => {
          menuItems = items
        },
      }
    },
  },
  ipcMain: {
    handle: (name, fn) => {
      if (name === 'intent') pending.resolve(fn)
      else if (name === 'owner-open') openOwner = fn
    },
    on() {},
  },
  safeStorage: { isEncryptionAvailable: () => false },
  session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
  BrowserWindow: class {
    webContents = sender
    isDestroyed() {
      return false
    }
    loadURL() {}
  },
}
try {
  globalThis.testShell = shell
  const entry = path.join(dist, 'test.cjs')
  await build({
    entryPoints: ['src/main.ts'],
    outfile: entry,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    plugins: [
      {
        name: 'test-shell',
        setup(b) {
          b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'test' }))
          b.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
            contents: 'module.exports=globalThis.testShell',
          }))
        },
      },
    ],
  })
  const require = createRequire(import.meta.url)
  async function restart() {
    pending = Promise.withResolvers()
    delete require.cache[entry]
    require(entry)
    return await pending.promise
  }
  let listener = await restart()
  const spelling = {
    frame: sender.mainFrame,
    isEditable: true,
    spellcheckEnabled: true,
    formControlType: 'text-area',
    misspelledWord: 'precesion',
    dictionarySuggestions: ['precision', 'precession'],
    editFlags: { canCopy: true, canPaste: true },
  }
  assert.equal(typeof contextMenu, 'function')
  contextMenu({}, spelling)
  assert.deepEqual(
    menuItems.slice(0, 2).map((item) => item.label),
    spelling.dictionarySuggestions,
  )
  assert.equal(replacement, undefined)
  menuItems[0].click()
  assert.equal(replacement, 'precision')
  menuItems = undefined
  contextMenu({}, { ...spelling, spellcheckEnabled: false })
  contextMenu({}, { ...spelling, isEditable: false })
  assert.equal(menuItems, undefined)
  contextMenu({}, { ...spelling, dictionarySuggestions: [] })
  assert(menuItems.some((item) => item.role === 'paste'))
  console.log('PASS · spelling suggestions and replacement through the desktop menu handler')
  await page.exposeFunction('invoke', (a) => listener({ sender, senderFrame: sender.mainFrame }, a))
  await page.exposeFunction('reviewOwner', (a) => openOwner({ sender, senderFrame: sender.mainFrame }, a))
  // Exercise the packaged preload with a local IPC double. Echo keystrokes
  // without executing any UI-supplied text. The actual PTY has a separate test.
  const preload = fs.readFileSync(path.join(dist, 'preload.cjs'), 'utf8')
  await page.addInitScript({
    content: `(() => {
    const channels = new Map()
    const ipcRenderer = {
      on(k,f) { channels.set(k,f); if(k==='state') window.update=s=>f(null,s) },
      removeListener(k) { channels.delete(k) },
      invoke(k,a) {
        if(k==='intent') return window.invoke(a)
        if(!window.allowTestConsole) return window.reviewOwner(a)
        window.testSession=a.session
        setTimeout(()=>channels.get('owner-output')?.(null,a.session,{data:'PS > '}),20)
        return Promise.resolve('')
      },
      send(k,m) {
        if(m.kind==='input') {
          window.testKeys=(window.testKeys||'')+m.data
          channels.get('owner-output')?.(null,m.session,{data:m.data})
        }
        if(m.kind==='resize') window.testRows=m.rows
        if(m.kind==='close') window.testClosed=true
      }
    }
    const require = () => ({ipcRenderer,contextBridge:{ exposeInMainWorld: (key,v)=>window[key]=v }})
    ${preload}
  })();`,
  })
  await page.goto(url)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const snap = async (name) => {
    if (process.env.QA_SHOTS) await page.screenshot({ path: path.join(process.env.QA_SHOTS, name + '.png') })
  }
  await page.locator('.node').last().waitFor()
  assert.equal(await page.title(), 'Rynitive Studio')
  assert.equal(await page.locator('.brand').innerText(), 'Rynitive Studio')
  assert.equal(await page.getByLabel('Studio version').innerText(), 'v' + pkg.version)
  await page.waitForTimeout(400)
  assert.equal(await page.locator('.node').count(), 5)
  assert.equal(await page.locator('.react-flow__edge').count(), 4)
  await snap('idle')
  const verification = page.getByLabel('Verification', { exact: true })
  const examples = page.getByLabel('Example Projects', { exact: true })
  const taskField = page.getByRole('textbox', { name: 'Task', exact: true })
  await button('Configure').click()
  assert.deepEqual(await verification.locator('option').allTextContents(), [
    'Text review only',
    'RTLGym verification',
  ])
  assert.deepEqual(await examples.locator('option').allTextContents(), [
    'My own task',
    'Popcount16',
    'LED Blinker',
  ])
  assert.equal(await taskField.evaluate((el) => el.spellcheck), true)
  const ownTask = 'Design a single precision floating point multiplier.'
  await taskField.fill(ownTask)
  await snap('own-task')
  await examples.selectOption('popcount16')
  assert.equal(await verification.inputValue(), 'rtlgym')
  assert.equal(await page.getByLabel('Fixed benchmark task').isEditable(), false)
  await examples.selectOption('led_blinker')
  await page.getByLabel('Start Demo or Pilot with a pause bug').check()
  await examples.selectOption('')
  assert.equal(await verification.inputValue(), 'rtlgym')
  assert.equal(await taskField.inputValue(), ownTask)
  await examples.selectOption('led_blinker')
  await verification.selectOption('')
  assert.equal(await examples.inputValue(), '')
  assert.equal(await taskField.inputValue(), ownTask)
  await button('Close settings').click()
  console.log('PASS · two verification choices, example selection and original task restoration')
  await button('Run demo').click()
  await page.locator('.node.running').first().waitFor()
  await page.locator('.entry.completed').waitFor({ timeout: 16000 })
  assert.equal(await page.locator('.node.completed:visible').count(), 4)
  await page.waitForTimeout(250)
  await snap('completed')
  const run = await page.evaluate(async () => (await window.desk.call({ op: 'load' })).snapshot.current)
  assert.equal(run.status, 'completed')
  assert.equal(await page.locator('.stamp').count(), 8)
  const msg = run.events.find((e) => e.type === 'reply' && e.agent === 'tester')
  await page.locator('.stamp[title^="#' + msg.seq + ' "]').click()
  assert.equal(await page.locator('.inspector pre').innerText(), msg.text)
  const report = fs.readFileSync(path.join(tmp, 'Rynitive Studio', 'records', run.id + '.md'), 'utf8')
  const lab = path.join(tmp, 'Rynitive Studio', 'Counter lab')
  assert.equal(
    fs.readFileSync(path.join(lab, 'counter.sv'), 'utf8'),
    run.events.find((e) => e.agent === 'implementer' && e.type === 'reply').text,
  )
  assert.match(fs.readFileSync(path.join(lab, 'report.md'), 'utf8'), /completed/)
  // Exercise manual review and approval for a distinct copy of the saved proposal.
  const counter = path.join(lab, 'review-copy.sv')
  await page.locator('.entry.reply').filter({ hasText: 'Implementer' }).click()
  await button('Review source').click()
  await page.getByLabel('Project-relative file').fill('review-copy.sv')
  await button('Preview change').click()
  await button('Reject').click()
  await button('Preview change').click()
  await button('Approve change').click()
  await button('Preview change').waitFor()
  assert.equal(approvals.length, 1)
  assert(!fs.existsSync(counter))
  await button('Preview change').click()
  await snap('change')
  confirmNext = true
  await button('Approve change').click()
  const editor = page.getByLabel('Source editor')
  await editor.waitFor()
  assert.equal(
    fs.readFileSync(counter, 'utf8'),
    run.events.find((e) => e.agent === 'implementer' && e.type === 'reply').text,
  )
  await editor.fill('// locally edited\n' + (await editor.inputValue()))
  await editor.press('Control+s')
  await button('Approve change').waitFor()
  await snap('diff')
  assert(!fs.readFileSync(counter, 'utf8').includes('locally edited'))
  confirmNext = true
  await button('Approve change').click()
  await editor.waitFor()
  assert(fs.readFileSync(counter, 'utf8').includes('locally edited'))
  await button('Close source').click()
  await button('review-copy.sv').click()
  await editor.press('Control+f')
  await page.getByLabel('Find in source').fill('posedge')
  await button('Next').click()
  assert.equal(await editor.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)), 'posedge')
  await button('Close search').click()
  await page.getByLabel('PowerShell command').fill('Get-Content ../secret.txt')
  await button('Review command').click()
  await page.getByRole('alert').waitFor()
  assert.equal(approvals.length, 3)
  await page.getByLabel('PowerShell command').fill('Get-FileHash counter.sv')
  await button('Review command').click()
  await button('Reject').click()
  if (process.platform === 'win32') {
    await button('Review command').click()
    confirmNext = true
    await button('Approve command').click()
    await page.getByText('Command finished').waitFor({ timeout: 18000 })
    assert.match(await page.getByLabel('Terminal output').innerText(), /[0-9a-f]{64}/)
  }
  await editor.waitFor()
  await page.setViewportSize({ width: 1090, height: 740 })
  await snap('editor')
  assert(
    await page.evaluate(
      () =>
        document.body.scrollWidth <= innerWidth &&
        document.querySelector('.source-layer textarea').clientHeight > 180,
    ),
  )
  const original = await editor.inputValue()
  const sample = '// test\nmodule popcount16 (\n    input  logic [15:0] x,\n    output logic [4:0] count\n);'
  await editor.fill(sample)
  async function columnDrag(row, col, last, end) {
    const grid = await editor.evaluate((el) => {
      const style = getComputedStyle(el)
      const box = el.getBoundingClientRect()
      const marker = document.createElement('span')
      marker.style.fontFamily = style.fontFamily
      marker.style.fontSize = style.fontSize
      marker.style.fontVariantLigatures = 'none'
      marker.style.position = 'absolute'
      marker.textContent = '0'.repeat(100)
      document.body.appendChild(marker)
      const width = marker.getBoundingClientRect().width / 100
      marker.remove()
      return {
        x: box.left + parseFloat(style.paddingLeft) - el.scrollLeft,
        y: box.top + parseFloat(style.paddingTop) - el.scrollTop,
        width,
        height: parseFloat(style.lineHeight),
      }
    })
    const move = (r, c) =>
      page.mouse.move(grid.x + c * grid.width, grid.y + (r - 0.5) * grid.height, { steps: 4 })
    await move(row, col)
    await page.keyboard.down('Alt')
    await page.mouse.down()
    await move(last, end)
    await page.mouse.up()
    await page.keyboard.up('Alt')
    await page.locator('.column-selection').waitFor()
  }
  await columnDrag(3, 4, 4, 4)
  await page.keyboard.type('hi')
  assert.equal(await editor.inputValue(), sample.replaceAll('    ', '    hi'))
  await snap('column')
  await page.keyboard.press('Backspace')
  assert.equal(await editor.inputValue(), sample.replaceAll('    ', '    h'))
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  assert.equal(await editor.inputValue(), sample.replaceAll('    ', '    hi'))
  await page.keyboard.press('Control+y')
  assert.equal(await editor.inputValue(), sample.replaceAll('    ', '    h'))
  await columnDrag(4, 5, 3, 4)
  await page.keyboard.press('Delete')
  assert.equal(await editor.inputValue(), sample)
  await columnDrag(3, 4, 4, 6)
  await page.keyboard.type('XX')
  assert.equal(await editor.inputValue(), sample.replace('input', 'XXput').replace('output', 'XXtput'))
  await editor.click()
  assert.equal(await page.locator('.column-selection').count(), 0)
  const long = 'x'.repeat(180)
  await editor.fill(Array(45).fill(long).join('\n'))
  await editor.evaluate((el) => {
    el.scrollTop = 420
    el.scrollLeft = 320
  })
  await columnDrag(24, 60, 23, 60)
  await page.keyboard.type('hi')
  assert.deepEqual(
    (await editor.inputValue())
      .split('\n')
      .map((line) => line.indexOf('hi'))
      .filter((i) => i >= 0),
    [60, 60],
  )
  await columnDrag(23, 60, 24, 62)
  const copied = await editor.evaluate((el) => {
    const clipboardData = new DataTransfer()
    el.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }))
    const text = clipboardData.getData('text/plain')
    clipboardData.setData('text/plain', 'ab\r\ncd')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
    return text
  })
  assert.equal(copied, 'hi\nhi')
  assert.deepEqual(
    (await editor.inputValue())
      .split('\n')
      .slice(22, 24)
      .map((line) => line.slice(60, 62)),
    ['ab', 'cd'],
  )
  await editor.press('Escape')
  assert.equal(fs.readFileSync(counter, 'utf8'), original)
  await editor.fill(original)
  console.log('PASS - Alt+drag, typing, undo/redo, reverse drag, delete, replace, scroll, clipboard and exit')
  if (process.platform === 'win32') {
    await button('PowerShell').click()
    await page.getByText('PowerShell startup cancelled.').waitFor()
    assert.equal(approvals.at(-1).title, 'Interactive PowerShell')
    assert(approvals.at(-1).detail.includes(fs.realpathSync.native(lab)))
    await page.evaluate(() => {
      window.allowTestConsole = true
    })
    await button('Start PowerShell').click()
    await page.getByText('Interactive · your Windows account').waitFor()
    await page.locator('#owner-terminal .xterm-rows').getByText('PS >').first().waitFor()
    await page.locator('#owner-terminal .xterm-helper-textarea').waitFor({ state: 'attached' })
    await page.keyboard.type('interactive')
    await page.waitForFunction(() => window.testKeys === 'interactive')
    await snap('interactive')
    assert.deepEqual(await page.evaluate(() => Object.keys(window.desk.console).sort()), [
      'clear',
      'close',
      'focus',
      'start',
    ])
    await page.evaluate(() => {
      document
        .querySelector('#owner-terminal textarea')
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'A', bubbles: true }))
    })
    assert.equal(await page.evaluate(() => window.testKeys), 'interactive')
    await button('Expand terminal').click()
    await page.waitForFunction(() => window.testRows > 12)
    await button('Restore terminal').click()
    await button('Read-only').click()
    await page.getByLabel('PowerShell command').fill('Get-Location')
    await page.getByLabel('PowerShell command').press('Enter')
    await button('Reject').click()
    assert.equal(await page.evaluate(() => window.testKeys), 'interactive')
    await button('PowerShell').click()
    await page.keyboard.type('!')
    assert.equal(await page.evaluate(() => window.testKeys), 'interactive!')
    page.once('dialog', (d) => d.accept())
    await button('End session').click()
    await page.waitForFunction(() => window.testClosed)
    console.log(
      'PASS - isolated terminal, native cancel, tab switching, input, resize, close and read-only isolation',
    )
  }
  await button('New source').click()
  await page.getByLabel('Project-relative file').fill('sample.py')
  await button('Create draft').click()
  await editor.fill('print("local")\n')
  await button('Review save').click()
  confirmNext = true
  await button('Approve change').click()
  await button('sample.py').waitFor()
  assert.equal(fs.readFileSync(path.join(lab, 'sample.py'), 'utf8'), 'print("local")\n')
  await page.setViewportSize({ width: 1440, height: 930 })
  await button('Agents').click()
  await page.locator('.entry.reply').filter({ hasText: 'Tester' }).click()
  await button('Review command').click()
  await button('Approve command').waitFor()
  assert.equal(await page.locator('.command-preview h2').innerText(), 'Get-ChildItem')
  await button('Reject').click()
  await button('Agents').click()
  assert.equal(fs.readFileSync(path.join(tmp, 'Rynitive Studio', 'records', run.id + '.md'), 'utf8'), report)
  console.log(
    'PASS · scoped editor, creation, review/reject/accept, proposal origin, terminal, saved report isolation',
  )
  assert(report.startsWith('# Rynitive Studio execution report\n'))
  assert(report.includes('### ' + msg.seq + ' · reply · ' + msg.time))
  await page.locator('.node').filter({ hasText: 'Reviewer' }).click()
  assert((await page.locator('.inspector').innerText()).includes('demo-reviewer'))
  await page.locator('button').filter({ hasText: 'Event log' }).click()
  assert.equal(await page.locator('.entry').count(), run.events.length)
  await page.reload()
  await page.locator('.entry.completed').waitFor()
  await page.locator('.stamp').last().waitFor()
  await button('Configure').click()
  await page.getByLabel('Approve every handoff').check()
  const settings = page.getByRole('dialog', { name: 'Workflow settings' })
  const agentModel = settings.getByLabel('Live model', { exact: true })
  const selectAgent = (name) => settings.getByRole('button', { name, exact: true }).click()
  await settings.getByLabel('Default Live model').fill('gpt-default')
  const retries = settings.getByLabel('Correction retries')
  assert.equal(await retries.getAttribute('max'), '10')
  await retries.fill('10')
  await selectAgent('Manager')
  assert.equal(await agentModel.getAttribute('placeholder'), 'gpt-default')
  await agentModel.fill('gpt-planning')
  await selectAgent('Implementer')
  assert.equal(await agentModel.inputValue(), '')
  await agentModel.fill('gpt-implementation')
  await selectAgent('Tester')
  await agentModel.fill('gpt-testing')
  await button('Use default').click()
  assert.equal(await agentModel.inputValue(), '')
  await selectAgent('Manager')
  assert.equal(await agentModel.inputValue(), 'gpt-planning')
  await snap('agent-model')
  await button('Add agent').click()
  await page.getByLabel('Agent name').fill('Timing')
  await agentModel.fill('gpt-timing')
  await button('Save workflow').click()
  await settings.waitFor({ state: 'hidden' })
  await button('Run demo').click()
  await button('Approve handoff').click()
  await button('Approve handoff').waitFor()
  const state = () => page.evaluate(async () => (await window.desk.call({ op: 'load' })).snapshot)
  const approval = (await state()).current
  assert.equal(approval.status, 'approval')
  listener = await restart()
  await page.reload()
  await button('Resume').waitFor()
  assert.deepEqual((await state()).current, JSON.parse(JSON.stringify(approval)))
  const savedConfig = (await state()).projects.find((p) => p.id === approval.project).config
  assert.equal(savedConfig.model, 'gpt-default')
  assert.equal(savedConfig.retries, 10)
  assert.deepEqual(
    savedConfig.agents.map((a) => a.model),
    ['gpt-planning', 'gpt-implementation', undefined, undefined, 'gpt-timing'],
  )
  assert.deepEqual(approval.config.agents, savedConfig.agents)
  console.log('PASS · independent agent models, default inheritance and restart')
  await button('Resume').click()
  await button('Approve handoff').click()
  await button('Pause after step').click()
  await page.locator('.entry.paused').first().waitFor()
  const checkpoint = (await state()).current
  assert.equal(checkpoint.step, 2)
  listener = await restart()
  await page.reload()
  await button('Resume').waitFor()
  assert.deepEqual((await state()).current, JSON.parse(JSON.stringify(checkpoint)))
  await button('Resume').click()
  await button('Approve handoff').click()
  await button('Approve handoff').waitFor()
  assert.equal((await state()).current.events.filter((e) => e.type === 'handoff').length, 3)
  await button('Cancel').click()
  await page.locator('.entry.cancelled').waitFor()
  await button('New project').click()
  await page.getByLabel('Project name').fill('UART')
  await button('Choose folder').click()
  await button('Close settings').click()
  await button('Project files').click()
  await page.getByText('No supported sources in this folder.').waitFor()
  assert.equal(await button('counter.sv').count(), 0)
  await button('Agents').click()
  assert.equal(await page.locator('.node').count(), 5)
  await button('Counter lab').click()
  await page.locator('.node').filter({ hasText: 'Timing' }).waitFor()
  assert.equal(await page.locator('.node').count(), 6)
  await page.setViewportSize({ width: 1090, height: 740 })
  await page.waitForTimeout(300)
  await snap('small')
  await button('UART').click()
  await button('Configure').click()
  await examples.selectOption('popcount16')
  await page.getByLabel('Demo and Pilot starting design').selectOption('escape_rare_input')
  await snap('settings')
  await button('Save workflow').click()
  await button('Pilot').waitFor()
  await button('Run demo').click()
  await page.locator('.entry.completed').waitFor({ timeout: 20000 })
  const benchmark = (await state()).current
  const results = benchmark.events.filter((e) => e.type === 'grade')
  assert.deepEqual(
    results.map((e) => e.grade.verdict),
    ['failed', 'passed'],
  )
  assert(results.every((e) => e.source === 'demo'))
  assert.match(await page.locator('.grade-link').textContent(), /RTLGym/)
  for (const [seq, type] of [
    [13, 'grade'],
    [14, 'revision'],
    [15, 'handoff'],
    [21, 'grade'],
    [36, 'reply'],
  ]) {
    const event = benchmark.events[seq - 1]
    assert.equal(event.type, type)
    await page
      .locator('.entry')
      .filter({ has: page.getByText('#' + seq, { exact: true }) })
      .click()
    assert((await page.locator('.inspector').textContent()).includes('#' + seq + ' · ' + type))
    if (type !== 'grade') assert.equal(await page.locator('.inspector pre').textContent(), event.text)
  }
  assert(benchmark.events[14].text.includes(benchmark.events[12].text))
  assert(benchmark.events[35].text.includes(benchmark.events[20].grade.codeHash))
  assert.equal(await page.locator('.stamp').count(), 10)
  await page.locator('.entry.grade').first().click()
  assert.match(await page.locator('.evidence').innerText(), /BEEF/)
  assert.match(await page.locator('.evidence').innerText(), /Grader version: not recorded/i)
  await page.locator('.stamp[title^="#' + results[0].seq + ' "]').waitFor()
  assert.equal(await page.locator('.evidence section').count(), 6)
  assert.equal(await page.evaluate(() => document.body.scrollWidth > innerWidth), false)
  await page.setViewportSize({ width: 1440, height: 930 })
  await page.waitForTimeout(300)
  await snap('verification')
  await page.locator('.grade-link').click()
  assert.match(await page.locator('.evidence').innerText(), /Simulated.+passed/)
  assert.equal(await page.locator('.node.completed:visible').count(), 5)
  const evidence = fs.readFileSync(path.join(tmp, 'Rynitive Studio', 'records', benchmark.id + '.md'), 'utf8')
  for (const e of results) assert(evidence.includes(e.grade.codeHash))
  listener = await restart()
  await page.reload()
  await page.locator('.entry.completed').waitFor()
  assert.equal((await state()).current.id, benchmark.id)
  assert.equal(await page.locator('.switch .active').innerText(), 'Demo')
  await button('Configure').click()
  assert.equal(await verification.inputValue(), 'rtlgym')
  assert.equal(await examples.inputValue(), 'popcount16')
  assert.equal(await page.getByLabel('Demo and Pilot starting design').inputValue(), 'escape_rare_input')
  await button('Close settings').click()
  // The test double exposes neither a live registration nor permission to
  // invoke an installed Docker daemon. A preflight failure must be actionable.
  if (
    process.platform === 'win32' &&
    !fs.existsSync(
      path.join(
        process.env.LOCALAPPDATA || '.',
        'Programs',
        'DockerDesktop',
        'resources',
        'bin',
        'docker.exe',
      ),
    ) &&
    !fs.existsSync(
      path.join(
        process.env.ProgramFiles || 'C:\\Program Files',
        'Docker',
        'Docker',
        'resources',
        'bin',
        'docker.exe',
      ),
    )
  ) {
    await button('Pilot').click()
    await button('Run pilot').click()
    await button('Resume').waitFor()
    const paused = (await state()).current
    assert.equal(paused.status, 'paused')
    assert.equal(paused.mode, 'pilot')
    assert.equal(paused.round, 0)
    assert(!paused.events.some((e) => e.type === 'dispatch'))
    assert.match(await page.locator('.banner').innerText(), /RTLGym unavailable/)
    await button('Cancel run').click()
    await page.locator('.entry.cancelled').waitFor()
  }
  // Reopen a run whose review lacked a verdict, next to a damaged run file.
  const records = path.join(tmp, 'Rynitive Studio', 'records')
  const first = JSON.parse(JSON.stringify(run))
  const unclear = randomUUID()
  const review = first.events.find((e) => e.type === 'reply' && e.agent === 'reviewer')
  const frames = fs
    .readFileSync(path.join(records, run.id + '.jsonl'), 'utf8')
    .split('\n')
    .slice(0, review.seq)
    .map((line) => JSON.parse(line))
  for (const frame of frames) frame.state.id = unclear
  const last = frames.at(-1)
  last.event.text = 'Looks good to me.'
  last.event.status = 'paused'
  Object.assign(last.state, { status: 'paused', step: 2, decision: review.seq })
  frames[0].state.started = last.state.started = new Date().toISOString()
  fs.writeFileSync(
    path.join(records, unclear + '.jsonl'),
    frames.map((frame) => JSON.stringify(frame) + '\n').join(''),
  )
  const damaged = randomUUID() + '.jsonl'
  fs.writeFileSync(path.join(records, damaged), '{"state":\n{}\n')
  listener = await restart()
  await page.reload()
  await button('Choose PASS').waitFor()
  assert((await page.locator('.alert').innerText()).includes(damaged))
  assert.equal(await button('Resume').count(), 0)
  await snap('decision')
  await page.locator('.banner').getByRole('button', { name: 'Inspect' }).click()
  assert.equal(await page.locator('.inspector pre').innerText(), 'Looks good to me.')
  await button('Choose PASS').click()
  await page.locator('.entry.completed').waitFor({ timeout: 16000 })
  const decided = (await state()).current
  assert.equal(decided.id, unclear)
  assert.equal(decided.events.filter((e) => e.type === 'reply' && e.agent === 'reviewer').length, 1)
  await page.locator('.entry.decision').click()
  assert((await page.locator('.inspector').innerText()).includes('You chose PASS'))
  assert.equal(fs.readFileSync(path.join(records, damaged), 'utf8'), '{"state":\n{}\n')
  console.log('PASS · owner verdict for an unclear review, damaged run file skipped and named')
  const home = path.join(tmp, 'Rynitive Projects')
  const blinkerFolder = path.join(home, 'Blinker Lab')
  fs.mkdirSync(blinkerFolder, { recursive: true })
  shell.dialog.showOpenDialogSync = (_, options) => {
    assert.equal(options.defaultPath, fs.realpathSync.native(home))
    return [blinkerFolder]
  }
  await button('New project').click()
  await page.getByLabel('Project name').fill('Blinker Lab')
  await button('Choose folder').click()
  await button('Blinker Lab').waitFor()
  assert.equal((await state()).current, undefined)
  assert.equal(await verification.inputValue(), '')
  await taskField.fill(ownTask)
  await verification.selectOption('rtlgym')
  await page.getByText(/Describe the ports/).waitFor()
  await button('Save workflow').click()
  await button('Select Live').waitFor()
  assert.equal(await button('Pilot').count(), 0)
  // An inherited review-first project shows who will actually write the
  // testbench before any Live authorization. Dismissing the draft changes nothing.
  const prior = await state()
  await button('Live').click()
  await button('Run live').click()
  const assignments = page.getByRole('dialog', { name: 'Check assignments' })
  await assignments.waitFor({ timeout: 3000 })
  assert.match(
    await assignments.innerText(),
    /Reviewer reviews the design before Tester writes the testbench/,
  )
  await button('Review new order').click()
  const preview = settings.getByRole('status', { name: 'Execution order' })
  assert.match(
    await preview.innerText(),
    /Reviewer Verification \/ testbench → RTLGym → Manager Review → Tester Documentation/,
  )
  await button('Close settings').click()
  assert.deepEqual((await state()).projects, prior.projects)
  assert.deepEqual((await state()).runs, prior.runs)
  await button('Demo').click()
  console.log('PASS · legacy assignment check, verify-first draft and cancel without dispatch')
  assert.equal(
    (await state()).projects.find((p) => p.folder === fs.realpathSync.native(blinkerFolder)).config
      .verification,
    'custom',
  )
  await button('Configure').click()
  assert.equal(await verification.inputValue(), 'rtlgym')
  assert.equal(await examples.inputValue(), '')
  assert.equal(await taskField.inputValue(), ownTask)
  await examples.selectOption('led_blinker')
  await page.getByLabel('Start Demo or Pilot with a pause bug').check()
  await button('Save workflow').click()
  await button('Save workflow').waitFor({ state: 'hidden' })
  assert.match(await page.locator('.inspector').innerText(), /Create a SystemVerilog LED blinker/)
  await button('Configure').click()
  assert.equal(await examples.inputValue(), 'led_blinker')
  await verification.selectOption('')
  assert.equal(await taskField.inputValue(), ownTask)
  await button('Close settings').click()
  await button('Live').click()
  await button('Run live').waitFor()
  assert.equal(await button('Check Live recovery').count(), 0)
  await button('Demo').click()
  await button('Run demo').click()
  await button('Project files').click()
  await button('led_blinker.sv').click({ timeout: 14000 })
  await editor.waitFor()
  const draft = '// my edit\n' + (await editor.inputValue())
  await editor.fill(draft)
  await button('tb_led_blinker.sv').waitFor({ timeout: 14000 })
  await button('report.md').waitFor()
  await page.waitForFunction(
    async () => (await window.desk.call({ op: 'load' })).snapshot.current.status === 'completed',
    null,
    { timeout: 20000 },
  )
  assert.equal(await editor.inputValue(), draft)
  page.once('dialog', (d) => d.accept())
  await button('Agents').click()
  await page.locator('.entry.completed').waitFor({ timeout: 16000 })
  await page.locator('.grade-link').click()
  assert.match(await page.locator('.evidence').innerText(), /Tester testbench/i)
  assert.equal(await page.locator('.evidence section').count(), 7)
  await snap('led-grade')
  await button('Project files').click()
  await page.locator('.suggestions button').first().waitFor()
  assert.equal(await page.locator('.suggestions button').count(), 2)
  for (const file of ['led_blinker.sv', 'tb_led_blinker.sv']) {
    await page
      .locator('.suggestions button')
      .filter({ hasText: new RegExp('^' + file.replace('.', '\\.')) })
      .click()
    assert.equal(await page.getByLabel('Project-relative file').inputValue(), file)
    await button('Preview change').click()
    await page.getByText('Already saved', { exact: true }).waitFor()
    await button(file).waitFor()
    await editor.waitFor()
  }
  const ledRun = (await state()).current
  assert.equal(ledRun.round, 1)
  const measured = ledRun.events.findLast((e) => e.grade).grade
  const ledDir = (await state()).projects.find((p) => p.id === ledRun.project).folder
  assert.equal(fs.readFileSync(path.join(ledDir, 'led_blinker.sv'), 'utf8'), measured.code)
  assert.equal(fs.readFileSync(path.join(ledDir, 'tb_led_blinker.sv'), 'utf8'), measured.bench.code)
  assert.match(fs.readFileSync(path.join(ledDir, 'report.md'), 'utf8'), /PASSED/)
  console.log(
    'PASS · automatic project files, Explorer refresh, correction, preserved draft and project report',
  )
  assert.equal(ledDir, fs.realpathSync.native(blinkerFolder))
  assert.equal((await state()).projects.filter((p) => p.config.name === 'Blinker Lab').length, 1)
  console.log('PASS New project, shared folder, settings, demo grade, RTL and testbench proposals')
  // Assign responsibilities freely: the Manager also reviews and a Documenter finishes.
  const flow = settings.getByRole('status', { name: 'Execution order' })
  const plan =
    'Manager Planning → RTL Designer RTL design → DV Engineer Verification / testbench → RTLGym → Manager Review → Documenter Documentation'
  await button('Agents').click()
  await button('Configure').click()
  await settings.getByRole('button', { name: 'Workflow steps' }).click()
  assert.match(await flow.innerText(), /^Manager Planning → Implementer RTL design → Reviewer Review/)
  await snap('steps-old')
  await settings.getByLabel('Workflow template').selectOption('delivery')
  assert.equal(await flow.innerText(), plan)
  await snap('steps')
  // A plan without a testbench step cannot be saved.
  const duty = settings.getByLabel('Responsibility of step 3')
  await duty.selectOption('custom')
  assert.match(await flow.innerText(), /RTLGym needs exactly one step .+ This workflow has 0/)
  await button('Save workflow').click()
  assert.match(await settings.locator('footer .error').innerText(), /RTLGym needs/)
  await duty.selectOption('verification')
  assert.equal(await flow.innerText(), plan)
  assert.equal(await settings.locator('footer .error').innerText(), '')
  // Order follows the list. Dependencies can also be set by hand.
  await button('Move step 5 up').click()
  assert.match(await flow.innerText(), /RTLGym → Documenter Documentation → Manager Review$/)
  await button('Move step 4 down').click()
  assert.equal(await flow.innerText(), plan)
  await settings.getByLabel(/one after another/).uncheck()
  await settings.getByRole('group', { name: 'Step 5 waits for' }).getByLabel('RTLGym checks').check()
  await snap('steps-custom')
  assert.equal(await flow.innerText(), plan)
  await settings
    .getByLabel('Corrections from step 4')
    .selectOption({ label: '3 DV Engineer · Verification / testbench' })
  await settings.getByLabel('Corrections from step 4').selectOption('')
  await settings.getByText('Add step instructions').last().click()
  await settings.getByLabel('Instructions for step 5').fill('State the proof bound.')
  await selectAgent('Documenter')
  await settings.getByText('5 · Documentation').waitFor()
  await snap('agent-steps')
  await button('Save workflow').click()
  await settings.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.node').count(), 6)
  await page.waitForTimeout(400)
  await snap('steps-map')
  // The examples and text review keep working with the same steps.
  await button('Configure').click()
  await verification.selectOption('')
  await settings.getByRole('button', { name: 'Workflow steps' }).click()
  assert.equal(await flow.innerText(), plan.replace('RTLGym → ', ''))
  await button('Close settings').click()
  listener = await restart()
  await page.reload()
  await button('Blinker Lab').click()
  await button('View current task').click()
  await button('Run demo').click()
  await page.locator('.entry.completed').waitFor({ timeout: 25000 })
  const team = (await state()).current
  assert.equal(team.round, 1)
  const agentName = (id) => team.config.agents.find((a) => a.id === id).name
  assert.deepEqual(
    team.events.filter((e) => e.type === 'handoff').map((e) => agentName(e.agent)),
    ['Manager', 'RTL Designer', 'DV Engineer', 'RTL Designer', 'DV Engineer', 'Manager', 'Documenter'],
  )
  assert.match(team.events.findLast((e) => e.type === 'handoff').text, /State the proof bound/)
  assert.match(fs.readFileSync(path.join(ledDir, 'documentation.md'), 'utf8'), /Scripted example document/)
  assert.match(fs.readFileSync(path.join(ledDir, 'report.md'), 'utf8'), /## Review · Manager/)
  await page.waitForTimeout(300)
  await snap('steps-done')
  await page.locator('.node').filter({ hasText: 'Manager' }).click()
  assert.match(await page.locator('.inspector').innerText(), /Review\s+Waits for RTLGym/)
  listener = await restart()
  await page.reload()
  await page.locator('.entry.completed').waitFor()
  assert.equal((await state()).current.id, team.id)
  assert.equal(await button('View current task').count(), 0)
  console.log('PASS · free roles, templates, order, dependencies, corrections and generated documentation')
  fs.unlinkSync(entry)
  assert.deepEqual(failures, [])
  console.log('PASS · main process reload, saved approvals, pause, RTLGym Demo correction and evidence')
  console.log(
    'PASS · graph, inspector, report, event log, reload, approval, cancellation, extra worker, tab isolation',
  )
} finally {
  await browser.close()
  fs.rmSync(tmp, { recursive: true, force: true })
}
