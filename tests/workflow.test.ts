import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { defaults, edges, order, type Run } from '../src/domain.ts'
import { Store, markdown } from '../src/store.ts'
import { source } from '../src/safety.ts'
import { Demo, Stop, Workflow, type Adapter } from '../src/workflow.ts'

function make(t: any, adapter: Adapter = new Demo(0), ms = 1000) {
  // Match the native folder picker's canonical path even when TEMP uses different casing.
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'rynitive-studio-')))
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }))
  const store = new Store(path.join(dir, 'data'))
  const p = { id: randomUUID(), folder: dir, config: defaults('Counter') }
  store.save(p)
  const wf = new Workflow(store, { demo: adapter, live: adapter }, undefined, ms)
  return { dir, p, store, wf }
}
async function done(w: Workflow) {
  for (let i = 0; i < 250 && w.busy; i++) await wait(5)
  assert(!w.busy)
}
test('saved project settings stay readable by 0.4.0 when an agent overrides its model', (t) => {
  const { p, store } = make(t)
  const file = path.join(store.dir, 'projects.json')
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'))[0]
  for (const verification of [undefined, 'custom', 'popcount16', 'led_blinker'] as const) {
    const original = { ...p, config: { ...p.config, verification } }
    fs.writeFileSync(file, JSON.stringify([original]))
    const legacy = read()
    const project = new Store(store.dir).projects[0]
    assert.deepEqual(project, legacy)
    project.config.agents[0].model = 'gpt-planning'
    store.save(project)
    // The packaged app strictly validates every key in config and each agent.
    assert.deepEqual(read().config, legacy.config)
    const reopened = new Store(store.dir).projects[0]
    assert.deepEqual(reopened, project)
    delete reopened.config.agents[0].model
    store.save(reopened)
    assert.deepEqual(read(), legacy)
  }
})
test('public reply is used verbatim, correlated and consistent across history and Markdown', async (t) => {
  const demo = new Demo(0),
    { wf, p, store } = make(t, {
      execute: async (q) => {
        const s = await demo.execute(q)
        if (['reviewer', 'tester', 'summary'].includes(q.step)) assert(q.prompt.includes('UNIQUE-ANSWER'))
        return q.step === 'implementer' ? 'UNIQUE-ANSWER' : s
      },
    })
  const r = wf.start(p, 'demo')
  await done(wf)
  assert.equal(r.status, 'completed')
  assert.equal(edges(r.events).length, 10)
  const fresh = new Store(store.dir).runs[0]
  assert.deepEqual(JSON.parse(JSON.stringify(r)), fresh)
  const md = fs.readFileSync(store.file(r, '.md'), 'utf8')
  assert.equal(md, markdown(fresh))
  for (const e of edges(fresh.events)) assert(md.includes('### ' + e.seq + ' · ' + e.type + ' · ' + e.time))
  assert.equal(Object.keys(fresh.threads).length, 4)
})
test('bounded correction, test only after pass', async (t) => {
  const { wf, p } = make(t)
  p.config.revisionDemo = true
  const r = wf.start(p, 'demo')
  await done(wf)
  assert.equal(r.round, 1)
  assert.equal(r.status, 'completed')
  assert(r.events.find((e) => e.type === 'handoff' && e.agent === 'implementer' && e.text.includes('REVISE')))
  p.config.retries = 0
  const bad = wf.start(p, 'demo')
  await done(wf)
  assert.equal(bad.status, 'failed')
  assert(!bad.events.some((e) => e.agent === 'tester'))
})
test('ten corrections are allowed and persist without changing the default or accepting eleven', async (t) => {
  const { wf, p, store } = make(t, {
    async execute(q) {
      return q.step === 'reviewer' ? 'REVISE\nReset polarity is wrong.' : 'Draft'
    },
  })
  assert.equal(p.config.retries, 1)
  p.config.retries = 10
  store.save(p)
  assert.equal(new Store(store.dir).projects[0].config.retries, 10)
  const run = wf.start(p, 'demo')
  await done(wf)
  assert.equal(run.status, 'failed')
  assert.equal(run.round, 10)
  assert.equal(run.events.filter((e) => e.type === 'reply' && e.agent === 'implementer').length, 11)
  for (const invalid of [-1, 1.5, 11]) {
    p.config.retries = invalid
    assert.throws(() => store.save(p))
  }
})
test('reject cyclic, detached or out-of-order dependencies', () => {
  const c = defaults('a')
  c.agents[1].after = ['reviewer']
  assert.throws(() => order(c), /cycle/)
  c.agents[1].after = ['manager']
  c.agents[3].after = ['implementer']
  assert.throws(() => order(c), /testing/)
})
test('manual approval persists and resume does not double dispatch', async (t) => {
  const { wf, p, store } = make(t)
  p.config.manual = true
  const r = wf.start(p, 'demo')
  wf.approve(r)
  await done(wf)
  assert.equal(r.status, 'approval')
  const db = new Store(store.dir),
    again = new Workflow(db, { demo: new Demo(0), live: new Demo(0) })
  const saved = db.runs[0]
  again.resume(saved)
  for (let i = 0; i < 4; i++) {
    again.approve(saved)
    await done(again)
  }
  assert.equal(saved.status, 'completed')
  assert.equal(saved.events.filter((e) => e.type === 'turn').length, 5)
})
test('unfinished live turn recovers as paused and is reconciled with original registration', async (t) => {
  let calls = 0
  const { wf, p, store } = make(t, {
    async execute(q) {
      calls++
      q.threadReady('thread1')
      q.dispatch('client1')
      q.started('turn1')
      return new Promise(() => {})
    },
  })
  const r = wf.start(p, 'live', 'account')
  fs.appendFileSync(store.file(r, '.jsonl'), '{"partial"')
  const db = new Store(store.dir),
    saved = db.runs[0]
  const check: Adapter = {
    async execute(q) {
      assert.equal(q.run.pending?.turn, 'turn1')
      throw new Stop('Unconfirmed turn. Stopped.')
    },
  }
  const again = new Workflow(db, { demo: new Demo(), live: check })
  assert.equal(saved.status, 'paused')
  assert.throws(() => again.resume(saved, 'wrong'))
  again.resume(saved, 'account')
  await done(again)
  assert.equal(saved.status, 'failed')
  assert.equal(calls, 1)
  assert.equal(saved.events.filter((e) => e.type === 'dispatch').length, 1)
  wf.controller?.abort()
  wf.active = undefined
  await done(wf)
})
test('timeout stops a noncooperative adapter, cancel aborts, parallel launches blocked', async (t) => {
  const { wf, p } = make(t, { execute: () => new Promise(() => {}) }, 2)
  p.config.minutes = 1
  const r = wf.start(p, 'demo')
  assert.throws(() => wf.start(p, 'demo'))
  await done(wf)
  assert.equal(r.status, 'failed')
  assert.match(r.events.at(-1)!.text, /timed out/)
  const c = wf.start(p, 'demo')
  wf.cancel(c)
  await done(wf)
  assert.equal(c.status, 'cancelled')
})
test('usage error after dispatch is terminal, no retries, no mode change, masks secrets', async (t) => {
  let calls = 0
  const { wf, p, store } = make(t, {
    execute: async (q) => {
      calls++
      q.threadReady('thread')
      q.dispatch('client')
      throw new Stop('429 plan limit. Bearer example_secret_value')
    },
  })
  assert.throws(() => wf.start(p, 'live'))
  const r = wf.start(p, 'live', 'verified')
  await done(wf)
  assert.equal(calls, 1)
  assert.equal(r.status, 'failed')
  assert.match(markdown(r), /429/)
  assert(!fs.readFileSync(store.file(r, '.jsonl'), 'utf8').includes('example_secret_value'))
})
test('projects isolated, source scope and config redaction', (t) => {
  const { store, p, dir } = make(t)
  const sub = path.join(dir, 'child')
  fs.mkdirSync(sub)
  const f = path.join(dir, 'input.sv')
  fs.writeFileSync(f, 'module a; endmodule')
  assert.throws(() => source(sub, f))
  assert.match(source(dir, f), /module a/)
  const c = defaults('Next')
  c.task = 'Token=example_secret_value'
  store.save({ id: randomUUID(), folder: sub, config: c })
  const db = new Store(store.dir)
  assert.equal(db.projects.length, 2)
  assert.equal(db.projects[0].config.name, p.config.name)
  assert(!db.projects[1].config.task.includes('example_secret_value'))
})
test('malformed review and inaccessible storage never trigger a later handoff', async (t) => {
  const { wf, p, store } = make(t, { execute: async () => 'unstructured review' })
  const r = wf.start(p, 'demo')
  await done(wf)
  assert.equal(r.status, 'paused')
  assert.match(r.events.at(-1)!.text, /PASS or REVISE/)
  assert(!r.events.some((e) => e.agent === 'tester'))
  store.append = () => {
    throw Error('disk unavailable')
  }
  assert.throws(() => wf.start(p, 'demo'), /Journal write failed/)
  assert(!wf.active)
  assert.throws(() => wf.start(p, 'demo'), /Journal write failed/)
})
