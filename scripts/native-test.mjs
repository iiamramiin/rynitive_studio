// Launch the production Electron files in a disposable Windows profile.
// Never read the user's real vault. The synthetic session cannot authorize inference.
import { _electron } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import extract from 'extract-zip'

if (process.platform !== 'win32') throw Error('Windows safeStorage check requires Windows.')
fs.mkdirSync('.check', { recursive: true })
const tmp = fs.mkdtempSync(path.resolve('.check', 'rynitive-restart-'))
const profile = path.join(tmp, 'profile')
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'))
const version = pkg.devDependencies.electron
const cache = path.join(process.env.LOCALAPPDATA || '.', 'electron', 'Cache')
const zip =
  process.env.ELECTRON_WIN_ZIP ||
  (fs.existsSync(cache)
    ? fs
        .readdirSync(cache, { recursive: true, encoding: 'utf8' })
        .map((p) => path.join(cache, p))
        .find((p) => path.basename(p) === 'electron-v' + version + '-win32-x64.zip')
    : undefined)
let executablePath = path.resolve('node_modules/electron/dist/electron.exe')
let app
let projectDir
try {
  if (!fs.existsSync(executablePath)) {
    const checks = JSON.parse(fs.readFileSync('node_modules/electron/checksums.json', 'utf8'))
    if (!zip) throw Error('Set ELECTRON_WIN_ZIP to the cached Windows Electron ZIP.')
    assert.equal(
      createHash('sha256').update(fs.readFileSync(zip)).digest('hex'),
      checks['electron-v' + version + '-win32-x64.zip'],
    )
    await extract(zip, { dir: path.join(tmp, 'runtime') })
    executablePath = path.join(tmp, 'runtime', 'electron.exe')
  }
  fs.mkdirSync(profile)
  // Test the actual app window. Console --version support is not a prerequisite.
  const appDir = path.join(tmp, 'app')
  fs.mkdirSync(appDir)
  fs.writeFileSync(
    path.join(appDir, 'package.json'),
    JSON.stringify({ name: pkg.name, version: pkg.version, main: 'test.cjs' }),
  )
  const entry = path.join(appDir, 'test.cjs')
  const dist = path.resolve('dist/main.cjs')
  fs.writeFileSync(
    entry,
    [
      "const {app,safeStorage}=require('electron'),fs=require('node:fs'),path=require('node:path')",
      'const profile=' + JSON.stringify(profile),
      "app.setPath('appData',profile)",
      "const base=path.join(profile,'Rynitive Studio')",
      'fs.mkdirSync(base,{recursive:true})',
      "app.setPath('userData',base)",
      'app.whenReady().then(()=>{',
      "const file=path.join(base,'session.enc')",
      'if(!fs.existsSync(file) && safeStorage.isEncryptionAvailable()){',
      "const data={host:'urn:uuid:'+require('node:crypto').randomUUID(),client:'synthetic',sub:'test',binding:require('node:crypto').randomUUID(),tokens:{id:'test',access:'synthetic-only',refresh:'synthetic-only',scope:'offline_access resource.invoke chatgpt.tokens.use.direct',expires:1}}",
      'fs.writeFileSync(file,safeStorage.encryptString(JSON.stringify(data)))',
      '}})',
      'require(' + JSON.stringify(dist) + ')',
    ].join('\n'),
  )
  const boot = async () => {
    app = await _electron.launch({
      executablePath,
      env: { ...process.env, APPDATA: profile, LOCALAPPDATA: profile },
      args: [
        appDir,
        '--enable-logging',
        '--disable-gpu',
        '--user-data-dir=' + path.join(profile, pkg.productName),
      ],
      timeout: 20000,
    })
    const page = await app.firstWindow({ timeout: 15000 })
    page.setDefaultTimeout(12000)
    await page.locator('.node').first().waitFor()
    assert.equal(await page.title(), pkg.productName)
    assert.equal(await page.locator('.switch .active').innerText(), 'Demo')
    return page
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  const state = () => page.evaluate(async () => (await window.desk.call({ op: 'load' })).snapshot)
  let page = await boot()
  const secure = (await state()).session.secure
  const file = path.join(profile, pkg.productName, 'session.enc')
  if (secure) {
    assert((await state()).session.allowed)
    assert(!fs.readFileSync(file).includes('synthetic-only'))
  }
  await button('Configure').click()
  await page.getByLabel('Approve every handoff').check()
  await button('Save workflow').click()
  await button('Run demo').click()
  await button('Approve handoff').click()
  await page.locator('.entry.reply').first().waitFor()
  await button('Approve handoff').waitFor()
  const original = (await state()).current
  assert.equal(original.status, 'approval')
  assert.equal(original.step, 1)
  await app.close()
  page = await boot()
  const restored = await state()
  assert.deepEqual(restored.current, JSON.parse(JSON.stringify(original)))
  assert.equal(restored.active, undefined)
  if (secure) assert(restored.session.allowed)
  await button('Resume').click()
  await button('Approve handoff').click()
  await button('Pause after step').click()
  await page.locator('.entry.paused').first().waitFor()
  const checkpoint = (await state()).current
  assert.equal(checkpoint.status, 'paused')
  assert.equal(checkpoint.step, 2)
  await app.close()
  page = await boot()
  assert.deepEqual((await state()).current, JSON.parse(JSON.stringify(checkpoint)))
  await button('Resume').click()
  for (const role of ['reviewer', 'tester', 'manager']) {
    await button('Approve handoff').waitFor()
    assert.equal((await state()).current.events.at(-1).agent, role)
    await button('Approve handoff').click()
  }
  await page.locator('.entry.completed').waitFor()
  const final = (await state()).current
  assert.equal(final.id, original.id)
  for (const type of ['handoff', 'turn', 'reply', 'dispatch'])
    assert.equal(final.events.filter((e) => e.type === type).length, 5)
  const output = path.join(profile, pkg.productName, 'records', final.id + '.md')
  assert.equal(fs.readFileSync(output, 'utf8').match(/^### /gm).length, final.events.length)
  assert.equal(final.config.steps, undefined)
  console.log(
    'PASS · native Electron, two restarts, approval and pause boundaries, five handoffs, report, Demo reset.',
  )
  console.log(
    secure
      ? 'PASS · encrypted synthetic Windows session reloaded.'
      : 'NOT VERIFIED · Windows protected storage unavailable in this session.',
  )

  // Only supply the folder picker result. Create and configure a separate project
  // through Studio, outside its protected install directory.
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rynitive-steps-'))
  await app.evaluate(({ dialog }, folder) => {
    const pick = dialog.showOpenDialogSync
    dialog.showOpenDialogSync = (_, options) => {
      dialog.showOpenDialogSync = pick
      if (options.title !== 'Select project folder') throw Error('Unexpected file dialog')
      return [folder]
    }
  }, projectDir)
  await button('New project').click()
  await page.getByLabel('Project name').fill('Delivery test')
  await button('Choose folder').click()
  const settings = page.getByRole('dialog', { name: 'Workflow settings' })
  await settings.getByLabel('Example Projects').selectOption('led_blinker')
  await settings.getByLabel('Approve every handoff').check()
  await settings.getByRole('button', { name: 'Workflow steps' }).click()
  await settings.getByLabel('Workflow template').selectOption('delivery')
  await button('Save workflow').click()
  await settings.waitFor({ state: 'hidden' })
  const project = (await state()).projects.find((p) => p.config.name === 'Delivery test')
  assert.equal(project.folder, fs.realpathSync.native(projectDir))
  const { steps } = project.config
  assert.deepEqual(
    steps.map((s) => s.job),
    ['plan', 'design', 'verification', 'review', 'documentation'],
  )
  const [plan, design, bench, review, document] = steps
  assert.equal(plan.agent, review.agent)
  assert.deepEqual(review.after, ['rtlgym'])

  const approve = async (stepId) => {
    await page.waitForFunction(async (id) => {
      const { current, active } = (await window.desk.call({ op: 'load' })).snapshot
      return current?.status === 'approval' && active === current.id && current.events.at(-1).stepId === id
    }, stepId)
    await button('Approve handoff').click()
  }
  await button('Run demo').click()
  for (const id of [plan.id, design.id, bench.id, 'rtlgym']) await approve(id)
  // Restart at the second assignment for the same agent, after the simulated grade.
  await page.locator('.entry.grade').waitFor()
  await button('Approve handoff').waitFor()
  const pending = (await state()).current
  assert.equal(pending.project, project.id)
  assert.equal(pending.status, 'approval')
  assert.equal(pending.events.at(-1).stepId, review.id)
  const grade = pending.events.find((e) => e.type === 'grade')
  assert.equal(grade.grade.verdict, 'passed')
  assert(pending.events.at(-1).refs.includes(grade.seq))
  await app.close()
  page = await boot()
  const reopened = await state()
  assert.equal(reopened.active, undefined)
  assert.deepEqual(reopened.current, JSON.parse(JSON.stringify(pending)))
  assert.deepEqual(
    reopened.projects.find((p) => p.id === project.id),
    JSON.parse(JSON.stringify(project)),
  )
  assert.equal(reopened.projects.find((p) => p.id === final.project).config.steps, undefined)
  await button('Resume').click()
  await approve(review.id)
  await approve(document.id)
  await page.locator('.entry.completed').waitFor()
  const done = (await state()).current
  assert.equal(done.id, pending.id)
  assert.equal(done.status, 'completed')
  for (const type of ['handoff', 'dispatch', 'turn', 'reply'])
    assert.deepEqual(
      done.events.filter((e) => e.type === type).map((e) => e.stepId),
      steps.map((s) => s.id),
    )
  assert.equal(done.events.filter((e) => e.type === 'grade').length, 1)
  assert.match(
    fs.readFileSync(path.join(projectDir, 'documentation.md'), 'utf8'),
    /Scripted example document/,
  )
  assert.match(fs.readFileSync(path.join(projectDir, 'report.md'), 'utf8'), /## Review · Manager/)
  await app.close()
  app = undefined
  console.log(
    'PASS · explicit steps saved, review approval restored, Demo completed once with documentation.',
  )
} finally {
  if (app) await app.close().catch(() => {})
  if (projectDir) fs.rmSync(projectDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 })
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 })
}
