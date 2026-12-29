import test from 'node:test'
import assert from 'node:assert/strict'
import { Live, Rpc, environment, args } from '../src/server.ts'
import { defaults, settings, type Run } from '../src/domain.ts'
import { markdown } from '../src/store.ts'
import { type Request } from '../src/workflow.ts'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
function setup(t: any, scenario: string) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rpc-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 4 }))
  const adapter = new Live(
    async () => 'fixture',
    process.execPath,
    home,
    (exe, dir, token) => new Rpc(exe, dir, token, [path.resolve('tests/rpc-fixture.mjs'), scenario]),
  )
  const events: string[] = []
  const record = (x: string) => {
    events.push(x)
  }
  const run = { project: 'test', config: defaults('test') } as Run
  const q: Request = {
    run,
    signal: AbortSignal.timeout(5000),
    prompt: 'hello',
    step: 'manager',
    stream: record,
    threadReady: record,
    started: record,
    dispatch: record,
    message: record,
    tool: record,
  }
  return { adapter, q, events }
}
test('each agent opens and resumes its own model while other roles inherit the project default', async (t) => {
  const { adapter, q } = setup(t, 'models')
  const c = q.run.config
  c.model = 'gpt-default'
  assert.equal(await adapter.execute(q), 'thread/start gpt-default')
  c.agents[0].model = 'gpt-plan'
  c.agents[1].model = 'gpt-design'
  c.agents.push({ ...c.agents[2], id: 'timing', name: 'Timing', model: 'gpt-timing' })
  for (const [step, expected, thread] of [
    ['manager', 'gpt-plan'],
    ['implementer', 'gpt-design'],
    ['reviewer', 'gpt-default'],
    ['timing', 'gpt-timing'],
    ['implementer', 'gpt-design', 'thread'],
    ['summary', 'gpt-plan', 'thread'],
  ]) {
    const response = await adapter.execute({ ...q, step, thread, signal: AbortSignal.timeout(5000) })
    assert.equal(response, (thread ? 'thread/resume ' : 'thread/start ') + expected)
  }
})
test('saved model overrides are optional, validated and included in live reports', () => {
  const original = defaults('Models')
  assert.deepEqual(settings.parse(original), original)
  const config = structuredClone(original)
  config.agents[2].model = 'gpt-review'
  assert.deepEqual(settings.parse(config), config)
  const snapshot: Run = {
    mode: 'live',
    config,
    events: [],
    threads: {},
    step: 0,
    round: 0,
    status: 'completed',
    id: 'fixture',
    project: 'test',
    started: new Date().toISOString(),
  }
  assert(markdown(snapshot).includes('Reviewer model: gpt-review'))
  assert(markdown(snapshot).includes('Manager model: ' + original.model))
  assert(!markdown({ ...snapshot, mode: 'demo' }).includes('gpt-review'))
  config.agents[2].model = 'invalid model'
  assert.equal(settings.safeParse(config).success, false)
})
test('stdio correlates out-of-order notifications, ignores private items and waits for terminal event', async (t) => {
  const { adapter, q, events } = setup(t, 'normal')
  assert.equal(await adapter.execute(q), 'Public result.')
  assert(events.includes('Checking.'))
  assert(events.includes('Public'))
  assert(!events.includes('hidden'))
})
for (const [mode, match] of [
  ['limit', /429/],
  ['interrupt', /interrupted/],
  ['deny', /denied/],
  ['wrong', /policy/],
  ['disconnect', /connection/],
] as const)
  test('stdio blocks ' + mode, async (t) => {
    const { adapter, q } = setup(t, mode)
    await assert.rejects(adapter.execute(q), match)
  })
test('thread resume reads existing completed turn without another turn/start', async (t) => {
  const { adapter, q, events } = setup(t, 'recovery')
  q.thread = 'thread'
  q.run.pending = { clientId: 'pending', thread: 'thread', turn: 't1' }
  assert.equal(await adapter.execute(q), 'Public result.')
  assert.deepEqual(events, ['thread'])
})
for (const scenario of ['paged', 'absent', 'still-running', 'nontext', 'conflict', 'duplicate', 'partial']) {
  test('recovery checks full persisted turn without dispatch: ' + scenario, async (t) => {
    const { adapter, q, events } = setup(t, scenario)
    q.thread = 'thread'
    q.run.pending = { clientId: 'pending', thread: 'thread', turn: scenario === 'paged' ? undefined : 't1' }
    if (scenario === 'paged') {
      assert.equal(await adapter.execute(q), 'Public result.')
      assert.deepEqual(events, ['thread', 't1'])
    } else {
      await assert.rejects(adapter.execute(q), /No replay|No request|in progress|Non-text/)
      assert.deepEqual(events, ['thread'])
    }
  })
}
test('only the plan provider and a small environment allowlist', () => {
  const env = environment('test', 'placeholder')
  assert(!('OPENAI_API_KEY' in env))
  assert(!('OPENAI_BASE_URL' in env))
  assert.equal(env.ACCESS_TOKEN, 'placeholder')
  assert(args.includes('model_providers.openai_chatgpt_plan.supports_websockets=false'))
  assert(args.includes('model_providers.openai_chatgpt_plan.request_max_retries=0'))
  assert(args.includes('features.shell_tool=false'))
})

for (const scenario of ['read-check', 'changed-check'])
  test('one-turn recovery diagnostic across separate RPC children · ' + scenario, async (t) => {
    const { Workflow, Demo } = await import('../src/workflow.ts')
    const { Store } = await import('../src/store.ts')
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rpc-recovery-'))
    t.after(() => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 }))
    function controller(mode: string) {
      const store = new Store(folder)
      const done = Promise.withResolvers<void>()
      const wf: InstanceType<typeof Workflow> = new Workflow(
        store,
        { demo: new Demo(), live: setup(t, mode).adapter },
        () => {
          if (!wf.active && !wf.busy) done.resolve()
        },
      )
      return { store, wf, done: done.promise }
    }
    const first = controller('normal')
    const r = first.wf.start(
      { id: crypto.randomUUID(), folder, config: defaults('test') },
      'live',
      'fixture',
      true,
    )
    await first.done
    assert.equal(r.status, 'paused')
    assert.equal(r.pending?.turn, 't1')
    assert(r.recoveryDigest)
    assert(!r.events.some((e) => e.type === 'reply'))
    const second = controller(scenario)
    const saved = second.store.runs[0]
    assert.throws(() => second.wf.resume(saved, 'wrong-registration'))
    second.wf.resume(saved, 'fixture')
    await second.done
    assert.equal(saved.status, scenario === 'read-check' ? 'completed' : 'failed')
    for (const type of ['handoff', 'turn', 'dispatch'])
      assert.equal(saved.events.filter((e) => e.type === type).length, 1)
    assert.equal(saved.events.filter((e) => e.type === 'reply').length, scenario === 'read-check' ? 1 : 0)
    assert(!saved.events.some((e) => e.agent !== 'manager'))
  })

test('five separate stdio processes exchange actual fixture outputs through the production controller', async (t) => {
  const { adapter } = setup(t, 'chain')
  const { Workflow, Demo } = await import('../src/workflow.ts')
  const { Store } = await import('../src/store.ts')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rpc-chain-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 }))
  const store = new Store(dir)
  const { promise, resolve } = Promise.withResolvers<void>()
  const wf: InstanceType<typeof Workflow> = new Workflow(store, { demo: new Demo(), live: adapter }, () => {
    if (!wf.active) resolve()
  })
  const r = wf.start(
    { id: crypto.randomUUID(), folder: dir, config: defaults('Fixture') },
    'live',
    'test-session',
  )
  await promise
  assert.equal(r.status, 'completed')
  const replies = r.events.filter((e) => e.type === 'reply')
  assert.equal(replies.length, 5)
  assert.equal(replies.at(-1)?.text, 'SUMMARY-0092')
  assert(!r.events.some((e) => e.source === 'demo'))
})
