import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { defaults, edges, type Project, pilotTask } from '../src/domain.ts'
import { Store, markdown } from '../src/store.ts'
import { Demo, Disconnected, Workflow, type Adapter } from '../src/workflow.ts'
import { LocalWorker, sandboxArgs, workerEnv, WorkerIssue } from '../src/worker.ts'
import { simulatedGrade, validateGrade, type Verifier } from '../src/verification.ts'
import fixtures from '../src/pilot-fixtures.json' with { type: 'json' }

const fixtureWorker: Verifier = {
  async probe() {},
  async grade(reply) {
    return simulatedGrade(reply)
  },
}
test('five independent processes restore a crash, approval and clean pause from disk', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rynitive-process-'))
  t.after(() => fs.rmSync(dir, { force: true, recursive: true, maxRetries: 4 }))
  for (const stage of ['begin', 'interrupt', 'resume', 'pause', 'finish'])
    execFileSync(process.execPath, ['--import', 'tsx', 'tests/restart-process.mjs', dir, stage], {
      windowsHide: true,
      timeout: 15000,
    })
  const store = new Store(dir)
  const r = store.runs[0]
  assert.equal(r.status, 'completed')
  assert.equal(store.runs.length, 1)
  assert.equal(store.projects[0].id, r.project)
  for (const type of ['handoff', 'dispatch', 'reply', 'turn'])
    assert.equal(r.events.filter((e) => e.type === type).length, 5)
  assert.equal(markdown(r), fs.readFileSync(store.file(r, '.md'), 'utf8'))
})
function make(
  t: TestContext,
  worker = fixtureWorker,
  live: Adapter = new Demo(0),
  ms = 1000,
  demo = new Demo(0),
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rynitive-qa-'))
  t.after(() => fs.rmSync(dir, { force: true, recursive: true, maxRetries: 4 }))
  const p: Project = {
    id: randomUUID(),
    folder: dir,
    config: { ...defaults('Pilot'), verification: 'popcount16' },
  }
  function open() {
    const db = new Store(dir)
    return new Workflow(db, { live, demo }, undefined, ms, worker)
  }
  const wf = open()
  return { p, wf, open }
}
async function done(wf: Workflow) {
  for (let i = 0; i < 600 && wf.busy; i++) await wait(5)
  assert.equal(wf.busy, false)
}
test('shutdown in the middle of a demo turn reuses exactly one handoff, turn and dispatch', async (t) => {
  const { wf, p, open } = make(t, fixtureWorker, new Demo(0), 1000, new Demo(25))
  p.config.verification = undefined
  const r = wf.start(p, 'demo')
  assert(r.pending?.turn)
  wf.cancel(r, true)
  await done(wf)
  const after = open(),
    saved = after.store.runs[0]
  assert.equal(saved.status, 'paused')
  after.resume(saved)
  await done(after)
  assert.equal(saved.status, 'completed')
  for (const kind of ['handoff', 'turn', 'reply', 'dispatch'])
    assert.equal(saved.events.filter((e) => e.type === kind).length, 5)
  assert.equal(saved.events.find((e) => e.type === 'reply')!.turn, r.pending.turn)
})
test('pause waits for one completed step and survives process reconstruction', async (t) => {
  const { wf, p, open } = make(t)
  const r = wf.start(p, 'demo')
  wf.pause(r)
  await done(wf)
  assert.equal(r.status, 'paused')
  assert.equal(r.step, 1)
  assert.equal(r.pending, undefined)
  const next = open()
  const saved = next.store.runs[0]
  assert.equal(next.active, undefined)
  next.resume(saved)
  await done(next)
  assert.equal(saved.status, 'completed')
  assert.equal(saved.events.filter((e) => e.type === 'dispatch').length, 5)
})
test('accepted live turn lost after dispatch is checked once and never resubmitted', async (t) => {
  const adapter: Adapter = {
    async execute(q) {
      if (q.run.pending) {
        assert.equal(q.run.pending.turn, 't1')
        return 'Recovered public result.'
      }
      q.threadReady('thread')
      q.dispatch('client')
      q.started('t1')
      throw new Disconnected('disconnected')
    },
  }
  const { wf, p, open } = make(t, fixtureWorker, adapter)
  p.config.verification = undefined
  p.config.manual = true
  const r = wf.start(p, 'live', 'fixture-account')
  wf.approve(r)
  await done(wf)
  assert.equal(r.status, 'paused')
  const next = open(),
    saved = next.store.runs[0]
  assert.throws(() => next.resume(saved, 'another'))
  next.resume(saved, 'fixture-account')
  await done(next)
  assert.equal(saved.status, 'approval')
  assert.equal(saved.step, 1)
  assert.match(saved.events.at(-1)!.text, /Recovered public result/)
  assert.equal(saved.events.filter((e) => e.type === 'dispatch').length, 1)
  assert.equal(saved.events.filter((e) => e.type === 'handoff').length, 1)
})
for (const fixture of ['good_loop', 'bug_width', 'escape_rare_input'] as const)
  test('pilot routing with injected measurements: ' + fixture, async (t) => {
    const { wf, p, open } = make(t, fixtureWorker, {
      async execute() {
        throw Error('unexpected live call')
      },
    })
    p.config.fixture = fixture
    p.config.task = 'Do not include this project text'
    const r = wf.start(p, 'pilot')
    await done(wf)
    assert.equal(r.status, 'completed')
    assert.equal(r.config.task, pilotTask)
    assert(
      !r.events.some(
        (e) => e.source === 'codex' || e.source === 'demo' || e.text.includes('this project text'),
      ),
    )
    const checks = r.events.filter((e) => e.type === 'grade')
    assert.equal(checks.length, fixture === 'good_loop' ? 1 : 2)
    assert.equal(r.round, checks.length - 1)
    if (checks.length === 2) {
      const fail = checks[0]
      assert.equal(fail.grade!.verdict, 'failed')
      assert(fail.text.includes(fixture === 'bug_width' ? 'FFFF' : 'BEEF'))
      assert(
        r.events
          .find((e) => e.type === 'handoff' && e.agent === 'implementer' && e.refs?.includes(fail.seq))
          ?.text.includes(fail.text),
      )
    }
    const final = checks.at(-1)!
    assert.equal(final.grade!.verdict, 'passed')
    assert.equal(r.events.findLast((e) => e.type === 'handoff')!.refs!.includes(final.seq), true)
    assert(r.events.at(-1)!.text.includes(final.grade!.codeHash))
    assert(r.events.findLast((e) => e.type === 'reply')!.text.includes(final.grade!.codeHash))
    assert.equal(edges(r.events).filter((e) => e.type === 'grade').length, checks.length)
    const db = open().store
    assert.equal(markdown(db.runs[0]), fs.readFileSync(db.file(r, '.md'), 'utf8'))
    for (const check of checks) assert(markdown(r).includes(check.grade!.codeHash))
  })
test('zero correction budget rejects the first confirmed failure without a downstream prompt', async (t) => {
  const { wf, p } = make(t)
  p.config.fixture = 'bug_width'
  p.config.retries = 0
  const r = wf.start(p, 'pilot')
  await done(wf)
  assert.equal(r.status, 'failed')
  assert.equal(r.round, 0)
  assert.equal(r.events.filter((e) => e.type === 'reply').length, 2)
  assert.match(r.events.at(-1)!.text, /limit reached/)
})
test('preflight failure pauses before live usage and Demo never probes', async (t) => {
  let calls = 0
  const { wf, p } = make(t, {
    ...fixtureWorker,
    async probe() {
      calls++
      throw new WorkerIssue('unavailable', 'Worker missing')
    },
  })
  const r = wf.start(p, 'live', 'test')
  await done(wf)
  assert.equal(r.status, 'paused')
  assert.equal(r.round, 0)
  assert(!r.events.some((e) => e.type === 'dispatch' || e.type === 'handoff'))
  const demo = wf.start(p, 'demo')
  await done(wf)
  assert.equal(demo.status, 'completed')
  assert.equal(demo.events.find((e) => e.type === 'grade')?.source, 'demo')
  assert.equal(calls, 1)
})
test('inconclusive or unavailable worker pauses and only the same proposal is regraded', async (t) => {
  const replies: string[] = []
  const { wf, p, open } = make(t, {
    ...fixtureWorker,
    async grade(reply) {
      replies.push(reply)
      if (replies.length === 1) throw new WorkerIssue('unavailable', 'Tool unavailable')
      if (replies.length === 2) return { ...simulatedGrade(reply), verdict: 'inconclusive' }
      return simulatedGrade(reply)
    },
  })
  const r = wf.start(p, 'pilot')
  await done(wf)
  assert.equal(r.status, 'paused')
  assert.equal(r.round, 0)
  const next = open(),
    saved = next.store.runs[0]
  next.resume(saved)
  await done(next)
  assert.equal(saved.status, 'paused')
  assert.equal(saved.round, 0)
  next.resume(saved)
  await done(next)
  assert.equal(saved.status, 'completed')
  assert.equal(replies.length, 3)
  assert.equal(new Set(replies).size, 1)
  assert.equal(saved.events.filter((e) => e.type === 'dispatch').length, 5)
})
test('approval gates the worker, cancellation discards late results', async (t) => {
  let calls = 0
  const { wf, p } = make(t, {
    ...fixtureWorker,
    async grade(_, signal) {
      calls++
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    },
  })
  p.config.manual = true
  const r = wf.start(p, 'pilot')
  await done(wf)
  for (let i = 0; i < 2; i++) {
    wf.approve(r)
    await done(wf)
  }
  assert.equal(calls, 0)
  assert.equal(r.events.at(-1)!.agent, 'rtlgym')
  wf.approve(r)
  assert.equal(calls, 1)
  wf.cancel(r)
  await done(wf)
  assert.equal(r.status, 'cancelled')
  assert(!r.events.some((e) => e.type === 'grade'))
})
test('worker timeout pauses with no correction debit', async (t) => {
  const { wf, p } = make(
    t,
    {
      ...fixtureWorker,
      async grade() {
        return new Promise(() => {})
      },
    },
    new Demo(0),
    100,
  )
  p.config.minutes = 1
  const r = wf.start(p, 'pilot')
  await done(wf)
  assert.equal(r.status, 'paused')
  assert.match(r.events.at(-1)!.text, /timed out/)
  assert.equal(r.round, 0)
})
test('strict bridge rejects stale, malformed, skipped and bounded evidence', async () => {
  const reply = fixtures.good_loop
  const { verdict, ...ok } = simulatedGrade(reply)
  assert.equal(verdict, 'passed')
  assert.throws(() => validateGrade(ok, fixtures.bug_width))
  assert.throws(() => validateGrade({ ...ok, code: 'different' }, reply))
  assert.throws(() => validateGrade({ ...ok, checks: {} }, reply))
  assert.throws(() => validateGrade({ ...ok, extra: 1 }, reply))
  assert.equal(validateGrade({ ...ok, scope: 'bounded' }, reply).verdict, 'inconclusive')
  assert.equal(validateGrade({ ...ok, accepted: false }, reply).verdict, 'inconclusive')
  const disabled = structuredClone(ok)
  disabled.checks.formal.status = 'skipped'
  assert.equal(validateGrade(disabled, reply).verdict, 'skipped')
  const secret = structuredClone(ok)
  secret.checks.compile.detail = 'Bearer simulated_value'
  assert(!validateGrade(secret, reply).checks.compile.detail.includes('simulated_value'))
  await assert.rejects(
    new LocalWorker(async () => ({})).grade(reply, new AbortController().signal),
    WorkerIssue,
  )
})
test('fixed worker transport excludes credentials, mounts and implicit image pulls', async () => {
  const flags = sandboxArgs('a')
  for (const x of [
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--user=65534:65534',
    '--pull=never',
    '--rm',
  ])
    assert(flags.includes(x))
  assert(!flags.some((x) => /^(-v|--volume|--mount|--privileged|--env)/.test(x)))
  assert(!Object.keys(workerEnv('tmp')).some((k) => /TOKEN|KEY|PROXY|DOCKER/.test(k)))
  const { verdict, ...ok } = simulatedGrade(fixtures.good_loop)
  const w = new LocalWorker(async (data) => {
    assert.deepEqual(data, { op: 'grade', reply: fixtures.good_loop, task: 'popcount16' })
    return ok
  })
  assert.equal((await w.grade(fixtures.good_loop, AbortSignal.timeout(500))).verdict, verdict)
})
