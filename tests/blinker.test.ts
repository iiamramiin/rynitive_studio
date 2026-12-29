import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { defaults, ledTask, order, type Project } from '../src/domain.ts'
import { blinker, blinkBench, svFence } from '../src/blinker.ts'
import { proposals } from '../src/project.ts'
import { demoBlinker, digest, validateGrade, type Verifier } from '../src/verification.ts'
import { LocalWorker, maxWorkerBytes, WorkerIssue } from '../src/worker.ts'
import { Store, markdown } from '../src/store.ts'
import { Demo, Workflow, promptFor } from '../src/workflow.ts'

const rtl = svFence(blinker)
const tb = svFence(blinkBench)
const { verdict, ...evidence } = demoBlinker(rtl, tb)
test('all seven long diagnostics fit the grade schema and the worker byte limit', async () => {
  const raw = structuredClone(evidence)
  for (const item of [...Object.values(raw.checks), raw.bench!.check]) item.detail = 'x'.repeat(2000)
  const g = await new LocalWorker(async () => raw).grade(rtl, new AbortController().signal, 'led_blinker', tb)
  assert.equal(g.bench!.check.detail.length, 2000)
  assert.equal(g.checks.compile.detail.length, 2000)
  raw.checks.compile.detail = 'x'.repeat(2201)
  assert.throws(() => validateGrade(raw, rtl, 'led_blinker', tb))
  // Maximum sources and diagnostics, even with six-byte JSON escapes.
  raw.code = raw.bench!.code = '\u0001'.repeat(24576)
  raw.engine = '\u0001'.repeat(600)
  raw.graderVersion = '9'.repeat(16)
  for (const item of [...Object.values(raw.checks), raw.bench!.check]) item.detail = '\u0001'.repeat(2000)
  assert(Buffer.byteLength(JSON.stringify(raw)) < maxWorkerBytes)
})
function setup(t: TestContext, worker?: Verifier) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'led-agents-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  const project: Project = {
    id: randomUUID(),
    folder,
    config: { ...defaults('New LED'), verification: 'led_blinker', task: 'Original text review only.' },
  }
  const db = new Store(folder)
  db.save(project)
  const wf = new Workflow(db, { demo: new Demo(0), live: new Demo(0) }, undefined, 60000, worker)
  return { wf, db, project }
}
async function wait(wf: Workflow) {
  for (let i = 0; i < 400 && wf.busy; i++) await sleep(10)
  assert(!wf.busy)
}
test('fresh LED demo tests the pair, corrects a pause bug and offers only the final pair after restart', async (t) => {
  const { wf, project, db } = setup(t)
  project.config.revisionDemo = true
  assert.deepEqual(order(project.config), [
    'manager',
    'implementer',
    'reviewer',
    'tester',
    'rtlgym',
    'summary',
  ])
  const run = wf.start(project, 'demo')
  await wait(wf)
  assert.equal(run.status, 'completed')
  const ledPrompt = run.events.find((e) => e.type === 'handoff' && e.agent === 'implementer')!.text
  assert.match(
    ledPrompt,
    /translate_off.*translate_on.*synthesis off.*synthesis on.*full_case.*parallel_case/,
  )
  assert.doesNotMatch(ledPrompt, /unique0/)
  const customPrompt = promptFor(
    { ...run, config: { ...run.config, verification: 'custom' } },
    'implementer',
  ).prompt
  assert.match(customPrompt, /unique.*unique0.*priority.*case.*casez.*casex.*if/)
  assert.equal(run.config.task, ledTask)
  assert.equal(project.config.task, 'Original text review only.')
  const results = run.events.filter((e) => e.grade)
  assert.deepEqual(
    results.map((e) => e.grade!.verdict),
    ['failed', 'passed'],
  )
  assert(results.every((e) => e.source === 'demo' && e.refs?.length === 2))
  const current = results[1]
  const summary = run.events.findLast((e) => e.type === 'handoff')!
  assert(summary.refs?.includes(current.seq))
  assert(summary.text.includes(current.grade!.bench!.codeHash))
  assert(!summary.text.includes(results[0].grade!.codeHash))
  assert.match(markdown(run), /Bounded to 16 cycles/)
  const saved = new Store(db.dir).runs[0]
  assert.equal(saved.status, 'completed')
  const files = saved.events.flatMap((e) => proposals(saved, e))
  assert.deepEqual(
    files.map((p) => p.file),
    ['led_blinker.sv', 'tb_led_blinker.sv'],
  )
  assert.equal(digest(files[0].content!), current.grade!.codeHash)
  assert.equal(digest(files[1].content!), current.grade!.bench!.codeHash)
})
test('an invalid testbench goes back only to Tester with its diagnostics and the same design', async (t) => {
  let n = 0
  const { wf, project } = setup(t, {
    async probe(_, name) {
      assert.equal(name, 'led_blinker')
    },
    async grade(reply, _, task, bench) {
      assert.equal(task, 'led_blinker')
      assert.equal(reply, rtl)
      assert.equal(bench, tb)
      const g = demoBlinker(reply, bench)
      if (++n === 1) {
        g.verdict = 'failed'
        g.accepted = false
        g.bench!.repair = 'tester'
        g.bench!.check = { status: 'failed', detail: 'missing enable checks' }
      }
      return g
    },
  })
  const r = wf.start(project, 'pilot')
  await wait(wf)
  assert.equal(r.status, 'completed')
  const turns = r.events.filter((e) => e.type === 'handoff')
  assert.deepEqual(
    turns.map((e) => e.agent),
    ['manager', 'implementer', 'reviewer', 'tester', 'tester', 'manager'],
  )
  assert.match(turns[4].text, /missing enable checks/)
  assert.equal(r.round, 1)
})
test('Live adapter double preflights before turns and pauses on infrastructure failures without replaying either agent', async (t) => {
  const calls: string[] = []
  const { wf, project } = setup(t, {
    async probe(_, name) {
      calls.push(String(name))
    },
    async grade(reply, _, task, bench) {
      calls.push(task + ' grade')
      if (calls.length === 2) throw new WorkerIssue('unavailable', 'Test offline')
      return demoBlinker(reply, bench!)
    },
  })
  const r = wf.start(project, 'live', 'mock')
  await wait(wf)
  assert.equal(r.status, 'paused')
  assert.equal(r.round, 0)
  assert.deepEqual(calls, ['led_blinker', 'led_blinker grade'])
  assert.equal(r.events[1].type, 'preflight')
  const before = r.events.find((e) => e.type === 'submit')!.refs
  wf.resume(r, 'mock')
  await wait(wf)
  assert.equal(r.status, 'completed')
  assert.deepEqual(r.events.findLast((e) => e.type === 'submit')!.refs, before)
  assert.equal(r.events.filter((e) => e.type === 'dispatch').length, 5)
})
test('a premature verification demand goes to the Tester without spending a design correction', async (t) => {
  for (const verification of ['custom', 'led_blinker'] as const) {
    const { wf, project } = setup(t, {
      async probe() {},
      async grade(reply, _, task, bench) {
        assert.equal(task, verification)
        assert.equal(bench, tb)
        return demoBlinker(reply, bench!)
      },
    })
    project.config.verification = verification
    project.config.retries = 0
    project.config.agents[2].name = 'DV eng'
    project.config.agents[3].name = 'Documenter'
    const steps: string[] = []
    wf.adapters.live = {
      async execute(q) {
        steps.push(q.step)
        if (q.step === 'implementer') return rtl
        if (q.step === 'reviewer')
          return 'REVISE\nResult #45 adds documentation but supplies no `tb_project_top` or recorded verification results.'
        if (q.step === 'tester') return tb
        return 'Report'
      },
    }
    const run = wf.start(project, 'live', 'mock')
    await wait(wf)
    assert.equal(run.status, 'completed')
    assert.deepEqual(steps, ['manager', 'implementer', 'reviewer', 'tester', 'summary'])
    assert.equal(run.round, 0)
    const turns = run.events.filter((e) => e.type === 'handoff')
    assert.match(turns[2].text, /before the testbench is written/i)
    assert.match(turns[3].text, /workflow role is Tester/i)
    assert.match(turns[3].text, /No correction used/i)
    assert.equal(run.events.filter((e) => e.grade).length, 1)
    assert.match(markdown(run), /verification request/i)
  }
})
test('pre-test review still corrects an RTL defect even when the review mentions a missing bench', async (t) => {
  const { wf, project } = setup(t)
  const demo = wf.adapters.demo
  wf.adapters.demo = {
    async execute(q) {
      if (q.step === 'reviewer' && q.run.round === 0)
        return 'REVISE\nRTL defect: enable is ignored. The testbench is also missing.'
      return demo.execute(q)
    },
  }
  const run = wf.start(project, 'demo')
  await wait(wf)
  assert.equal(run.status, 'completed')
  assert.equal(run.round, 1)
  assert.equal(run.events.filter((e) => e.type === 'revision').length, 1)
})
test('task, testbench, hashes, acceptance and proof bound must agree', async () => {
  assert.equal(verdict, 'passed')
  assert.throws(() => validateGrade(evidence, rtl, 'popcount16'))
  assert.throws(() => validateGrade(evidence, rtl, 'led_blinker', 'other'))
  assert.throws(() =>
    validateGrade({ ...evidence, bench: { ...evidence.bench, code: 'wrong' } }, rtl, 'led_blinker', tb),
  )
  assert.throws(() => validateGrade({ ...evidence, depth: 8 }, rtl, 'led_blinker', tb))
  assert.equal(
    validateGrade({ ...evidence, depth: undefined }, rtl, 'led_blinker', tb).verdict,
    'inconclusive',
  )
  assert.equal(
    validateGrade({ ...evidence, accepted: false }, rtl, 'led_blinker', tb).verdict,
    'inconclusive',
  )
  const worker = new LocalWorker(async (body) => {
    assert.deepEqual(body, { op: 'grade', task: 'led_blinker', reply: rtl, bench: tb })
    return evidence
  })
  assert.equal((await worker.grade(rtl, AbortSignal.timeout(500), 'led_blinker', tb)).verdict, 'passed')
  await assert.rejects(
    new LocalWorker(async () => ({ ready: true, task: 'popcount16', version: 1 })).probe(
      AbortSignal.timeout(500),
      'led_blinker',
    ),
    WorkerIssue,
  )
})
test('custom checks require Live and never accept a claim of formal proof', (t) => {
  const { wf, project } = setup(t)
  project.config.verification = 'custom'
  assert.throws(() => wf.start(project, 'pilot'), /Live/)
  assert.throws(() => wf.start(project, 'demo'), /Live/)
  const code = blinker.replaceAll('led_blinker', 'project_top')
  const test = blinkBench.replaceAll('led_blinker', 'project_top')
  const custom = {
    ...evidence,
    task: 'custom',
    depth: undefined,
    scope: 'none',
    code,
    codeHash: digest(code),
    replyHash: digest(svFence(code)),
    bench: { ...evidence.bench, code: test, codeHash: digest(test), replyHash: digest(svFence(test)) },
    checks: { ...evidence.checks, formal: { status: 'skipped', detail: 'No formal proof' } },
  }
  assert.equal(validateGrade(custom, svFence(code), 'custom', svFence(test)).verdict, 'passed')
  assert.throws(() =>
    validateGrade({ ...custom, scope: 'exhaustive' }, svFence(code), 'custom', svFence(test)),
  )
})
