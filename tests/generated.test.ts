import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { defaults, type Project } from '../src/domain.ts'
import { blinker, brokenBlinker, blinkBench, svFence } from '../src/blinker.ts'
import { Store } from '../src/store.ts'
import { demoBlinker, digest } from '../src/verification.ts'
import { Workflow, Demo, type Adapter } from '../src/workflow.ts'

function setup(t: TestContext) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-outputs-')))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  const records = path.join(root, 'records')
  const db = new Store(records)
  const project: Project = {
    id: randomUUID(),
    folder: path.join(root, 'design'),
    config: { ...defaults('Outputs'), verification: 'led_blinker', revisionDemo: true },
  }
  fs.mkdirSync(project.folder)
  db.save(project)
  const file = (name: string) => path.join(project.folder, name)
  const read = (name: string) => fs.readFileSync(file(name), 'utf8')
  const execute = async (adapter: Adapter = new Demo(0), store = db) => {
    const wf = new Workflow(store, { demo: adapter, live: adapter })
    const run = wf.start(project, 'demo')
    for (let i = 0; i < 500 && wf.busy; i++) await sleep(10)
    assert.equal(wf.busy, false)
    return run
  }
  return { project, db, records, file, read, execute }
}

test('generated design and bench land before the following step and update on correction', async (t) => {
  const { execute, read, project } = setup(t)
  const observed: string[] = []
  const demo = new Demo(0)
  const run = await execute({
    async execute(q) {
      if (q.step === 'reviewer') observed.push(read('led_blinker.sv'))
      if (q.step === 'summary') {
        observed.push(read('tb_led_blinker.sv'))
        observed.push(read('report.md'))
      }
      return demo.execute(q)
    },
  })
  assert.equal(run.status, 'completed')
  assert.deepEqual(observed.slice(0, 3), [brokenBlinker, blinker, blinkBench])
  assert.match(observed[3], /PASSED/)
  assert.equal(read('led_blinker.sv'), blinker)
  assert.match(read('report.md'), /completed/)
  assert.match(read('report.md'), /simulated/i)
  assert.match(read('report.md'), /Manager/)
  assert(!read('report.md').includes(run.threads.manager))
  assert.deepEqual(fs.readdirSync(project.folder).sort(), [
    'led_blinker.sv',
    'report.md',
    'tb_led_blinker.sv',
  ])
})

test('manual edits, existing files, fallback edits and previous runs survive reopening', async (t) => {
  const { project, records, file, read, execute } = setup(t)
  fs.writeFileSync(file('report.md'), 'personal report')
  const demo = new Demo(0)
  await execute({
    async execute(q) {
      if (q.step === 'reviewer' && !q.run.round) fs.writeFileSync(file('led_blinker.sv'), 'hand edit')
      return demo.execute(q)
    },
  })
  assert.equal(read('led_blinker.sv'), 'hand edit')
  assert.equal(read('led_blinker.generated.sv'), blinker)
  assert.equal(read('report.md'), 'personal report')
  assert.match(read('report.generated.md'), /completed/)
  fs.writeFileSync(file('led_blinker.generated.sv'), 'another edit')
  fs.writeFileSync(file('tb_led_blinker.sv'), 'user bench')
  const restarted = new Store(records)
  assert.equal(read('tb_led_blinker.sv'), 'user bench')
  project.config.revisionDemo = false
  const run = await execute(demo, restarted)
  assert.equal(run.status, 'completed')
  assert.equal(read('led_blinker.generated.sv'), 'another edit')
  assert.equal(read('led_blinker.sv'), 'hand edit')
  assert.equal(read('tb_led_blinker.sv'), 'user bench')
  assert.equal(read('tb_led_blinker.generated.sv'), blinkBench)
  assert(!fs.existsSync(file('led_blinker.generated.generated.sv')))
  assert.match(read('report.generated.md'), /led_blinker\.sv/)
})

test('failed workflows retain the last design and an accurate project report', async (t) => {
  const { project, execute, read, file } = setup(t)
  project.config.retries = 0
  project.config.verification = undefined
  const run = await execute({
    async execute(q) {
      if (q.step === 'implementer') return svFence('module fp; endmodule')
      if (q.step === 'reviewer') return 'REVISE\nRTL defect: no product output.'
      return 'Plan'
    },
  })
  assert.equal(run.status, 'failed')
  assert.match(read('fp.sv'), /module fp/)
  assert.match(read('report.md'), /Correction limit reached/)
  assert.match(read('report.md'), /no product output/)
  assert(!fs.existsSync(file('tb_fp.sv')))
})

test('a blocked project export leaves the controller, journal and private report usable', async (t) => {
  const { project, records, execute } = setup(t)
  const blocked = new Store(records, [records, project.folder])
  const run = await execute(new Demo(0), blocked)
  assert.equal(run.status, 'completed')
  assert.deepEqual(fs.readdirSync(project.folder), [])
  assert.match(blocked.generated.update!.notice, /Could not save/)
  assert.equal(new Store(records).runs[0].status, 'completed')
  assert.match(fs.readFileSync(blocked.file(run, '.md'), 'utf8'), /completed/)
})

test('opening an interrupted historical run never exports to the project at startup', async (t) => {
  const { project, records, db, execute } = setup(t)
  const run = await execute()
  const log = db.file(run, '.jsonl')
  const history = fs.readFileSync(log, 'utf8').trimEnd().split('\n')
  fs.writeFileSync(log, history.slice(0, -1).join('\n') + '\n')
  const before = fs.readFileSync(path.join(project.folder, 'report.md'), 'utf8')
  const reopened = new Store(records)
  const demo = new Demo(0)
  new Workflow(reopened, { demo, live: demo })
  assert.equal(reopened.runs[0].status, 'paused')
  assert.equal(fs.readFileSync(path.join(project.folder, 'report.md'), 'utf8'), before)
  assert.equal(reopened.generated.update, undefined)
})

test('a correction to a testbench replaces only the generated bench and preserves the design', async (t) => {
  const { project, db, read } = setup(t)
  project.config.revisionDemo = false
  const demo = new Demo(0)
  const adapter: Adapter = {
    execute: async (q) =>
      q.step === 'tester' && !q.run.round
        ? svFence(blinkBench.replace('repeat (17)', 'repeat (1)'))
        : demo.execute(q),
  }
  const benches: string[] = []
  const wf = new Workflow(db, { demo: adapter, live: adapter }, undefined, 60000, {
    async probe() {},
    async grade(reply, _signal, _task, bench) {
      assert.equal(read('led_blinker.sv'), blinker)
      benches.push(read('tb_led_blinker.sv'))
      const grade = demoBlinker(reply, svFence(blinkBench))
      if (benches.length === 1) {
        grade.verdict = 'failed'
        grade.accepted = false
        grade.bench!.code = benches[0]
        grade.bench!.codeHash = digest(benches[0])
        grade.bench!.replyHash = digest(bench!)
        grade.bench!.repair = 'tester'
        grade.bench!.check = { status: 'failed', detail: 'Test misses a fault' }
      } else assert.equal(bench, svFence(blinkBench))
      return grade
    },
  })
  const run = wf.start(project, 'pilot')
  for (let i = 0; i < 500 && wf.busy; i++) await sleep(10)
  assert.equal(run.status, 'completed')
  assert.deepEqual(benches, [blinkBench.replace('repeat (17)', 'repeat (1)'), blinkBench])
  assert.equal(run.events.filter((e) => e.type === 'reply' && e.agent === 'implementer').length, 1)
})

test('text tasks save multiple sources and a specialist report without commands or redacted code', async (t) => {
  const { project, execute, read, file } = setup(t)
  project.config.verification = undefined
  project.config.agents.push({
    id: 'writer',
    name: 'Documenter',
    role: 'Report',
    prompt: 'Write the report',
    after: ['tester'],
  })
  await execute({
    async execute(q) {
      if (q.step === 'implementer')
        return (
          svFence('module first; endmodule') +
          '\n' +
          svFence('module second; endmodule') +
          '\n' +
          svFence('module bad; // [credential removed]\nendmodule') +
          '\n' +
          svFence('module incomplete;')
        )
      if (q.step === 'tester')
        return svFence('module tb_first; endmodule') + '\n```powershell\nGet-Location\n```'
      if (q.step === 'reviewer') return 'PASS'
      if (q.step === 'writer') return '```markdown\n# Verification document\nFindings here.\n```'
      return 'Summary'
    },
  })
  for (const name of ['first', 'second', 'tb_first']) assert.match(read(name + '.sv'), /endmodule/)
  assert.match(read('report.md'), /Findings here/)
  for (const name of ['bad.sv', 'incomplete.sv', 'proposal.ps1']) assert(!fs.existsSync(file(name)))
})
