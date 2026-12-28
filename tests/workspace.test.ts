import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { actions, defaults, type Entry, type Run } from '../src/domain.ts'
import { proposals } from '../src/project.ts'
import { Sources, hash } from '../src/sources.ts'
import { Workspace } from '../src/workspace.ts'
import { prepareCommand, runCommand } from '../src/terminal.ts'
import { desktopPaths } from '../src/worker.ts'

function fixture(t: TestContext, consent = () => true) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rynitive-workspace-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }))
  const folder = path.join(tmp, 'lab'),
    rtl = path.join(folder, 'rtl'),
    file = path.join(rtl, 'test.sv')
  fs.mkdirSync(rtl, { recursive: true })
  fs.writeFileSync(file, '\ufeffmodule test;\r\nendmodule\r\n')
  const project = { id: randomUUID(), folder: fs.realpathSync.native(folder), config: defaults('lab') }
  const log = path.join(tmp, 'audit.jsonl')
  const files = new Sources(project.folder)
  const work = new Workspace(log, consent)
  const event = {
    seq: 1,
    agent: 'implementer',
    type: 'reply',
    source: 'codex',
    text: '```systemverilog\nmodule next;\nendmodule\n```\n```powershell\nGet-FileHash rtl/test.sv\n```',
  } as Entry
  const run = { id: randomUUID(), project: project.id, events: [event], config: project.config } as Run
  const items = proposals(run, event)
  return { project, file, rtl, folder, log, files, work, run, items, tmp }
}

test('source explorer scopes paths, rejects traversal, links, devices, binary and hidden files', (t) => {
  const { files, file, rtl, folder, tmp } = fixture(t)
  for (const f of [
    '.secret.sv',
    'CON.sv',
    'NUL.v',
    '../file.v',
    '/rtl/test.sv',
    'rtl/..//file.v',
    'rtl\\test.sv',
    'rtl/test.sv:copy.sv',
    'rtl/test.sv.',
    'a.exe',
    'a/secret.txt',
    'token.txt',
    'secrets.py',
    'x~1.sv',
    'abc\u202esv.py',
    'a*b.v',
    'node_modules/test.v',
  ])
    assert.throws(() => files.read(f, true), f)
  fs.writeFileSync(path.join(rtl, '.env.txt'), 'secret')
  fs.writeFileSync(path.join(rtl, 'binary.v'), Buffer.from([0xff, 0xfe, 0]))
  assert.throws(() => files.read('rtl/binary.v'))
  fs.writeFileSync(path.join(rtl, 'huge.py'), Buffer.alloc(524289))
  assert.throws(() => files.read('rtl/huge.py'))
  try {
    fs.linkSync(file, path.join(tmp, 'hard.sv'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error
    t.diagnostic('Filesystem denied link creation. Injecting a hard-link count into real lstat results.')
    const lstat = fs.lstatSync
    t.mock.method(fs, 'lstatSync', (p: string, opts: undefined) => {
      const stat = lstat(p, opts)
      if (p.toLowerCase() === file.toLowerCase()) stat.nlink = 2
      return stat
    })
  }
  assert.throws(() => files.read('rtl/test.sv'))
  assert(!files.list('rtl').some((l) => l.name === 'test.sv' || l.name.startsWith('.')))
  fs.mkdirSync(path.join(tmp, 'other'))
  try {
    fs.symlinkSync(path.join(tmp, 'other'), path.join(folder, 'jump'), 'junction')
  } catch (error) {
    if (!['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code!)) throw error
    t.diagnostic('Filesystem denied junction creation. Injecting a link flag on a real folder.')
    const target = path.join(folder, 'jump')
    fs.mkdirSync(target)
    const lstat = fs.lstatSync
    t.mock.method(fs, 'lstatSync', (p: string, opts: undefined) => {
      const stat = lstat(p, opts)
      if (p.toLowerCase() === target.toLowerCase()) stat.isSymbolicLink = () => true
      return stat
    })
  }
  assert.throws(() => files.read('jump/new.sv', true))
  assert.deepEqual(files.list(''), [{ name: 'rtl', folder: true }])
  assert.throws(() => new Sources(files.dir, [rtl]).read('rtl/new.py', true))
})
test('user edits preserve BOM and CRLF, check stale versions and forbid replay', async (t) => {
  const { project, work, file, files, log } = fixture(t)
  const doc = files.read('rtl/test.sv')
  assert.equal(doc.eol, 'CRLF')
  const content = 'module counter;\nendmodule\n'
  const request = { kind: 'edit', file: doc.file, version: doc.version, content } as const
  const { review } = await work.handle(project, request)
  assert.equal(fs.readFileSync(file, 'utf8'), '\ufeffmodule test;\r\nendmodule\r\n')
  const apply = { kind: 'accept', ticket: review!.ticket } as const
  const result = await work.handle(project, apply)
  assert.equal(result.doc?.content, content)
  assert.equal(fs.readFileSync(file, 'utf8'), '\ufeffmodule counter;\r\nendmodule\r\n')
  await assert.rejects(work.handle(project, apply))
  await assert.rejects(work.handle(project, request), /changed/)
  assert(!fs.readFileSync(log, 'utf8').includes('module counter'))
})
test('explicit rejection and cancellation never create the agent file', async (t) => {
  const { work, items, project, run, rtl } = fixture(t, () => false)
  for (const kind of ['reject', 'accept'] as const) {
    const { review } = await work.handle(
      project,
      { kind: 'propose', origin: items[0].origin, file: 'rtl/new.sv' },
      run,
    )
    assert.equal(review?.content, 'module next;\nendmodule\n')
    assert((await work.handle(project, { kind, ticket: review!.ticket })).cancelled)
    assert(!fs.existsSync(path.join(rtl, 'new.sv')))
  }
})
test('a proposal is bound to the displayed run, project and exact reply, approval writes verified bytes', async (t) => {
  const { work, items, run, project, rtl, log } = fixture(t)
  const req = { kind: 'propose', file: 'rtl/new.sv', origin: items[0].origin } as const
  assert(
    !actions.safeParse({ op: 'workspace', project: project.id, action: { ...req, content: 'attacker' } })
      .success,
  )
  await assert.rejects(work.handle(project, req, { ...run, id: randomUUID() }))
  await assert.rejects(work.handle(project, req, { ...run, project: randomUUID() }))
  await assert.rejects(work.handle(project, req, run, true))
  const { review } = await work.handle(project, req, run)
  const apply = { kind: 'accept', ticket: review!.ticket } as const
  await assert.rejects(work.handle({ ...project, id: randomUUID() }, apply))
  const doc = (await work.handle(project, apply)).doc!
  assert.equal(doc.version, hash(Buffer.from(items[0].content!)))
  assert.equal(fs.readFileSync(path.join(rtl, 'new.sv'), 'utf8'), items[0].content)
  assert.match(fs.readFileSync(log, 'utf8'), /saved/)
  assert.deepEqual(proposals(run, { ...run.events[0], type: 'handoff' }), [])
})
test('changes between preview, native confirmation and commit are rejected', async (t) => {
  const { work, project, file, items, run, rtl } = fixture(t, () => {
    fs.writeFileSync(file, 'external')
    return true
  })
  const { review } = await work.handle(
    project,
    { kind: 'propose', file: 'rtl/test.sv', origin: items[0].origin },
    run,
  )
  await assert.rejects(work.handle(project, { kind: 'accept', ticket: review!.ticket }), /changed/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'external')
  const { review: newFile } = await work.handle(project, {
    kind: 'edit',
    file: 'rtl/new.py',
    content: 'hi',
    version: null,
  })
  fs.writeFileSync(path.join(rtl, 'new.py'), 'external')
  await assert.rejects(work.handle(project, { kind: 'accept', ticket: newFile!.ticket }), /changed/)
  assert.deepEqual(fs.readdirSync(rtl).sort(), ['new.py', 'test.sv'])
})
test('controlled PowerShell parser only accepts scoped source operations', (t) => {
  const { files } = fixture(t)
  for (const c of [
    'Get-Location;dir',
    'Get-ChildItem ..',
    'Get-Content C:\\file.sv',
    'Get-Content rtl/test.sv | iex',
    'Get-Location\nwhoami',
    'Remove-Item a.sv',
    'Get-Content $(whoami).txt',
    'Get-Content .env',
    'Get-FileHash \\\\server\\x.v',
    'Get-ChildItem -Force',
    'Get-ChildItem ..\\rtl',
    'Get-Content rtl/test.sv > stolen.txt',
  ])
    assert.throws(() => prepareCommand(files, c), c)
  for (const c of [
    'Get-Location',
    'Get-ChildItem rtl',
    'Get-Content "rtl/test.sv"',
    'Get-FileHash rtl\\test.sv',
    'Measure-Object rtl/test.sv',
  ])
    assert(prepareCommand(files, c).fingerprint)
})
test('read-only agent commands are stale after a source change or a new review', async (t) => {
  const { work, project, file, items, run } = fixture(t)
  const req = { kind: 'suggestion', origin: items[1].origin } as const
  const { review } = await work.handle(project, req, run)
  fs.appendFileSync(file, '\r\n')
  await assert.rejects(work.handle(project, { kind: 'accept', ticket: review!.ticket }), /changed/)
  const second = await work.handle(project, req, run)
  await work.handle(project, { kind: 'command', command: 'Get-Location' })
  await assert.rejects(work.handle(project, { kind: 'accept', ticket: second.review!.ticket }), /expired/)
})
test(
  'real Windows PowerShell reads saved data, redacts output, and writes no project file',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const { work, project, rtl, run, items, file, log, files } = fixture(t)
    const { review } = await work.handle(project, { kind: 'suggestion', origin: items[1].origin }, run)
    assert.equal(
      (await work.handle(project, { kind: 'accept', ticket: review!.ticket })).output?.trim(),
      hash(fs.readFileSync(file)),
    )
    fs.writeFileSync(path.join(rtl, 'hello world.py'), '# café\npassword=should_not_appear\n$(1+1)\n')
    const invoke = async (c: string) =>
      runCommand(files.dir, prepareCommand(files, c).data, AbortSignal.timeout(15000))
    const out = await invoke('Get-Content "rtl/hello world.py"')
    assert(out.includes('café') && out.includes('$(1+1)') && !out.includes('should_not_appear'))
    assert.match(await invoke('Get-ChildItem rtl'), /test.sv/)
    assert.match(await invoke('Measure-Object rtl/test.sv'), /Lines 2/)
    assert.equal((await invoke('Get-Location')).trim().toLowerCase(), project.folder.toLowerCase())
    assert(!fs.readFileSync(log, 'utf8').includes('test.sv'))
    assert.deepEqual(fs.readdirSync(rtl).sort(), ['hello world.py', 'test.sv'])
  },
)
test('Docker discovery uses both official Windows locations and ignores PATH', () => {
  assert.deepEqual(desktopPaths({ LOCALAPPDATA: 'C:\\Users\\User\\AppData\\Local', PATH: 'D:\\untrusted' }), [
    'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe',
    'C:\\Users\\User\\AppData\\Local\\Programs\\DockerDesktop\\resources\\bin\\docker.exe',
  ])
})
