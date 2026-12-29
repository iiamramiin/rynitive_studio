import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { defaults, modelFor, order, settings, type Config, type Project } from '../src/domain.ts'
import { Store } from '../src/store.ts'
import { Demo, Workflow, type Adapter } from '../src/workflow.ts'
import { demoBlinker, digest, stages, validateGrade, type Verifier } from '../src/verification.ts'
import {
  addAgent,
  applyPreset,
  chain,
  compile,
  depends,
  explicit,
  isChain,
  presets,
  withVerification,
  withoutAgent,
  withoutStep,
} from '../src/plan.ts'
import { blinker, blinkBench, svFence } from '../src/blinker.ts'

function configured(): Config {
  const c = defaults('User team')
  c.agents = ['lead', 'ip', 'dv', 'writer'].map((id) => ({
    id,
    name: id,
    role: 'Engineer',
    prompt: 'Work on your assigned step.',
    model: 'gpt-' + id,
    after: [],
  }))
  c.verification = 'led_blinker'
  c.steps = [
    { id: 'brief', agent: 'lead', job: 'plan', after: [] },
    { id: 'build', agent: 'ip', job: 'design', after: ['brief'] },
    { id: 'exercise', agent: 'dv', job: 'verification', after: ['build'] },
    { id: 'signoff', agent: 'lead', job: 'review', after: ['rtlgym'] },
    {
      id: 'publish',
      agent: 'writer',
      job: 'documentation',
      after: ['signoff'],
      instructions: 'State the proof bound.',
    },
  ]
  return c
}
function setup(t: TestContext, config = configured()) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-plan-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 }))
  const p: Project = { id: randomUUID(), folder: path.join(dir, 'project'), config }
  fs.mkdirSync(p.folder)
  const records = path.join(dir, 'records')
  const db = new Store(records)
  db.save(p)
  return { p, db, records, read: (file: string) => fs.readFileSync(path.join(p.folder, file), 'utf8') }
}
async function finish(w: Workflow) {
  for (let i = 0; i < 600 && w.busy; i++) await sleep(10)
  assert(!w.busy)
}
test('steps can reuse an agent, wait on RTLGym and end with documentation', async (t) => {
  const { p, db, read, records } = setup(t)
  const c = p.config
  assert.deepEqual(order(c), ['brief', 'build', 'exercise', 'rtlgym', 'signoff', 'publish'])
  assert.equal(modelFor(c, 'signoff'), 'gpt-lead')
  const demo = new Demo(0)
  const w = new Workflow(db, { demo, live: demo })
  const r = w.start(p, 'demo')
  await finish(w)
  assert.equal(r.status, 'completed')
  const turns = r.events.filter((e) => e.type === 'handoff')
  assert.deepEqual(
    turns.map((e) => e.agent),
    ['lead', 'ip', 'dv', 'lead', 'writer'],
  )
  assert.deepEqual(
    turns.map((e) => e.stepId),
    ['brief', 'build', 'exercise', 'signoff', 'publish'],
  )
  const grade = r.events.find((e) => e.grade)!
  assert(grade.seq < turns[3].seq)
  for (const turn of turns.slice(3)) assert(turn.refs?.includes(grade.seq))
  assert.match(turns[4].text, /State the proof bound/)
  assert.equal(read('led_blinker.sv'), blinker)
  assert.equal(read('tb_led_blinker.sv'), blinkBench)
  assert.match(read('report.md'), /writer/)
  assert.equal(
    r.events.filter((e) => e.type === 'thread' && e.agent === 'lead').at(-1)!.text,
    'Thread resumed.',
  )
  const fresh = new Store(records)
  assert.deepEqual(fresh.projects[0].config, c)
  assert.deepEqual(fresh.runs[0].config.steps, c.steps)
})
test('validation rejects ambiguous producers, invalid references and cycles before dispatch', () => {
  for (const edit of [
    (c: Config) => {
      c.steps![1].agent = 'unknown'
    },
    (c: Config) => {
      c.steps![1].after = ['publish']
    },
    (c: Config) => {
      c.steps![2].after = []
    },
    (c: Config) => {
      c.steps![4].job = 'design'
    },
    (c: Config) => {
      c.steps![2].job = 'custom'
    },
    (c: Config) => {
      c.steps![0].id = 'rtlgym'
    },
    (c: Config) => {
      c.steps![0].id = 'build'
    },
    (c: Config) => {
      c.steps![3].revise = 'publish'
    },
  ]) {
    const c = configured()
    edit(c)
    assert.throws(() => order(settings.parse(c)))
  }
  const simple = configured()
  simple.verification = undefined
  simple.agents = simple.agents.slice(0, 1)
  simple.steps = [{ id: 'read', job: 'custom', agent: 'lead', after: [] }]
  assert.deepEqual(order(settings.parse(simple)), ['read'])
})
test('repairs follow the responsible step, preserve independent work and use only the latest grade', async (t) => {
  for (const fix of ['tester', 'implementer'] as const) {
    const c = configured()
    c.steps!.splice(2, 0, { id: 'notes', job: 'custom', agent: 'writer', after: ['brief'] })
    const { p, db } = setup(t, c)
    const demo = new Demo(0)
    let attempts = 0
    const worker: Verifier = {
      async probe() {},
      async grade(reply, _, __, bench) {
        const g = demoBlinker(reply, bench!)
        if (!attempts++) {
          g.verdict = 'failed'
          g.accepted = false
          g.bench!.repair = fix
          g.bench!.check = { status: 'failed', detail: 'old diagnostic' }
        }
        return g
      },
    }
    const w = new Workflow(db, { demo, live: demo }, undefined, 60000, worker)
    const r = w.start(p, 'pilot')
    await finish(w)
    assert.equal(r.status, 'completed')
    const turns = r.events.filter((e) => e.type === 'handoff')
    assert.deepEqual(
      turns.map((e) => e.stepId),
      [
        'brief',
        'build',
        'notes',
        'exercise',
        ...(fix === 'tester' ? [] : ['build']),
        'exercise',
        'signoff',
        'publish',
      ],
    )
    assert.match(turns[4].text, /old diagnostic/)
    assert(!turns.at(-1)!.text.includes('old diagnostic'))
    assert.equal(r.round, 1)
  }
})
test('a custom review can route revisions to a specific upstream step owned by the same agent', async (t) => {
  const c = configured()
  c.verification = undefined
  c.steps = [
    { id: 'rough', agent: 'lead', job: 'custom', after: [] },
    { id: 'polish', agent: 'lead', job: 'documentation', after: ['rough'] },
    { id: 'check', agent: 'dv', job: 'review', after: ['polish'], revise: 'polish' },
  ]
  const { p, db, read } = setup(t, c)
  const adapter: Adapter = {
    async execute(q) {
      if (q.step === 'check') return q.run.round ? 'PASS' : 'REVISE\nExplain rounding.'
      return q.step === 'rough' ? 'Outline' : q.run.round ? 'Edited report' : 'Draft'
    },
  }
  const w = new Workflow(db, { demo: adapter, live: adapter })
  const r = w.start(p, 'demo')
  await finish(w)
  assert.equal(r.status, 'completed')
  const turns = r.events.filter((e) => e.type === 'handoff')
  assert.deepEqual(
    turns.map((e) => e.stepId),
    ['rough', 'polish', 'check', 'polish', 'check'],
  )
  assert.match(turns[3].text, /Explain rounding/)
  assert.match(turns[4].text, /Outline/)
  assert.match(turns[4].text, /Edited report/)
  assert.match(read('report.md'), /Edited report/)
})

const top = 'module project_top(input logic a, output logic y);\n  assign y = a;\nendmodule\n'
const bench = 'module tb_project_top;\n  initial $finish;\nendmodule\n'
// A passing custom grade: tools and the agents' own testbench, no independent reference.
const tools: Verifier = {
  async probe() {},
  async grade(reply, _signal, task, tb) {
    const passed = { status: 'passed', detail: 'ok' }
    return validateGrade(
      {
        task,
        replyHash: digest(reply),
        code: top,
        codeHash: digest(top),
        bench: { replyHash: digest(tb!), code: bench, codeHash: digest(bench), check: passed },
        engine: 'test double',
        graderVersion: '10',
        accepted: true,
        testEscape: false,
        scope: 'none',
        checks: Object.fromEntries(
          stages.map((k) => [k, k === 'formal' ? { status: 'skipped', detail: 'No reference' } : passed]),
        ),
      },
      reply,
      task,
      tb,
    )
  },
}
function delivery(verification: Config['verification'], retries = 2) {
  const c = applyPreset({ ...defaults('Delivery'), verification, retries }, 'delivery')
  return settings.parse(c)
}
// Answers by responsibility. "review" lists the verdicts in the order they are asked for.
function team(review: string[], seen: string[] = []): Adapter {
  return {
    async execute(q) {
      const { job, agent } = q.run.config.steps!.find((s) => s.id === q.step)!
      seen.push(agent)
      q.threadReady(q.thread ?? 'thread-' + agent)
      q.dispatch(randomUUID())
      q.started('turn-' + randomUUID())
      if (job === 'design') return svFence(top)
      if (job === 'verification') return svFence(bench)
      if (job === 'review') return review.shift() ?? 'PASS'
      return job === 'documentation' ? '# Manual\n\nCopies a to y.' : 'Plan'
    },
  }
}
async function live(t: TestContext, c: Config, adapter: Adapter, worker = tools) {
  const kit = setup(t, c)
  const w = new Workflow(kit.db, { demo: adapter, live: adapter }, undefined, 60000, worker)
  const r = w.start(kit.p, 'live', 'binding')
  await finish(w)
  return { ...kit, r, w }
}

test('Manager, RTL Designer, DV Engineer, RTLGym, Manager review and Documenter finish in that order', async (t) => {
  const seen: string[] = []
  const { r, read } = await live(t, delivery('custom'), team([], seen))
  assert.equal(r.status, 'completed', r.events.at(-1)!.text)
  assert.deepEqual(seen, ['manager', 'designer', 'dv', 'manager', 'documenter'])
  const at = (type: string, agent: string) => r.events.findLast((e) => e.type === type && e.agent === agent)!
  assert(at('reply', 'dv').seq < r.events.find((e) => e.grade)!.seq)
  assert(r.events.find((e) => e.grade)!.seq < at('handoff', 'manager').seq)
  // Each message goes to whoever needs it next.
  const routes = r.events
    .filter((e) => ['reply', 'submit', 'grade'].includes(e.type))
    .map((e) => e.from + '>' + e.to)
  assert.deepEqual(routes, [
    'manager>designer',
    'designer>dv',
    'dv>rtlgym',
    'dv>rtlgym',
    'rtlgym>manager',
    'manager>documenter',
    'documenter>you',
  ])
  assert.match(at('handoff', 'manager').text, /RTLGym has already checked this design/)
  assert.match(at('handoff', 'manager').text, /"RTL defect: " or "Testbench defect: "/)
  assert.equal(read('project_top.sv'), top)
  assert.equal(read('tb_project_top.sv'), bench)
  assert.equal(read('documentation.md'), '# Manual\n\nCopies a to y.\n')
  assert.match(read('report.md'), /## Review · Manager/)
})
test('a late review of a custom design sends work back to the agent it names', async (t) => {
  for (const [label, agents] of [
    ['RTL defect: output is not registered.', ['designer', 'dv', 'manager', 'documenter']],
    ['**Testbench defect**: a=1 is never driven.', ['dv', 'manager', 'documenter']],
    ['The output polarity looks wrong.', ['designer', 'dv', 'manager', 'documenter']],
  ] as const) {
    const seen: string[] = []
    const { r } = await live(t, delivery('custom'), team(['REVISE\n' + label], seen))
    assert.equal(r.status, 'completed', r.events.at(-1)!.text)
    assert.equal(r.round, 1)
    assert.deepEqual(seen.slice(4), agents)
    const fix = r.events.filter((e) => e.type === 'handoff')[4]
    assert(fix.text.includes(label))
    assert.equal(fix.from, 'manager')
    assert.match(fix.text, /Correct your previous/)
    assert.equal(r.events.filter((e) => e.grade).length, 2)
  }
  const { r } = await live(t, delivery('custom', 0), team(['REVISE\nRTL defect: wrong.']))
  assert.equal(r.status, 'failed')
  assert.match(r.events.at(-1)!.text, /limit reached/)
})
test('a chosen correction target wins over the label, and an independent pass cannot be undone', async (t) => {
  const c = delivery('custom')
  c.steps!.find((s) => s.job === 'review')!.revise = 'verification'
  const seen: string[] = []
  const { r } = await live(t, c, team(['REVISE\nRTL defect: wrong.'], seen))
  assert.equal(r.status, 'completed')
  assert.deepEqual(seen.slice(4), ['dv', 'manager', 'documenter'])

  const { p, db } = setup(t, delivery('led_blinker'))
  const demo = new Demo(0)
  const w = new Workflow(db, {
    demo: {
      execute: async (q) =>
        q.step === 'review' ? 'REVISE\nRTL defect: rename the counter.' : demo.execute(q),
    },
    live: demo,
  })
  const led = w.start(p, 'demo')
  await finish(w)
  assert.equal(led.status, 'completed')
  assert.equal(led.round, 0)
  assert(led.events.some((e) => e.type === 'review-note' && /The grade stands/.test(e.text)))
  assert.match(led.events.at(-1)!.text, /Manager disagreed in #/)
})
test('an early review cannot demand results that do not exist yet, whatever the agents are called', async (t) => {
  const c = settings.parse(
    applyPreset({ ...defaults('Early'), verification: 'custom', retries: 0 }, 'inspection'),
  )
  c.agents.find((a) => a.id === 'reviewer')!.name = 'DV eng'
  c.agents.find((a) => a.id === 'tester')!.name = 'Documenter'
  const seen: string[] = []
  const { r } = await live(t, c, team(['REVISE\nNo simulation results were provided.'], seen))
  assert.equal(r.status, 'completed', r.events.at(-1)!.text)
  assert.deepEqual(seen, ['manager', 'implementer', 'reviewer', 'tester', 'manager'])
  const note = r.events.find((e) => e.type === 'review-note')!
  assert.equal(note.to, 'tester')
  assert.match(note.text, /Forwarded to Documenter. No correction used/)
  const review = r.events.find((e) => e.type === 'handoff' && e.agent === 'reviewer')!
  assert.match(review.text, /before the testbench is written/)
  assert.match(review.text, /Never request or require a testbench/)
})
test('a review waiting only for verification advances to the actual testbench with no retries', async (t) => {
  for (const reason of [
    'Missing verification. No concrete RTL failure has been established.',
    'Verification pending: run the directed vectors and attach the waveform.',
    'Result #12 supplies the RTL but no `tb_project_top` or recorded RTLGym evidence.',
  ]) {
    const c = defaults('Early review')
    c.verification = 'led_blinker'
    c.retries = 0
    c.agents[2].name = 'Analyst'
    c.agents[3].name = 'Author'
    const { db, p } = setup(t, c)
    const demo = new Demo(0)
    const w = new Workflow(db, {
      live: demo,
      demo: {
        async execute(q) {
          return q.step === 'reviewer' ? 'REVISE\n' + reason : demo.execute(q)
        },
      },
    })
    const r = w.start(p, 'demo')
    await finish(w)
    assert.equal(r.status, 'completed', reason)
    assert.equal(r.round, 0)
    assert.equal(r.events.filter((e) => e.type === 'grade').length, 1)
    assert.equal(r.events.find((e) => e.type === 'review-note')?.to, 'tester')
    const handoff = r.events.find((e) => e.type === 'handoff' && e.stepId === 'tester')!
    assert(handoff.text.includes(reason))
  }
})
test('a second verification step cannot steal corrections from an existing testbench', async (t) => {
  const c = configured()
  c.verification = undefined
  c.steps![3].after = ['exercise']
  c.steps![3].revise = 'exercise'
  c.steps![4].job = 'verification'
  const { db, p } = setup(t, c)
  const demo = new Demo(0)
  const w = new Workflow(db, {
    live: demo,
    demo: {
      async execute(q) {
        if (q.step === 'signoff' && !q.run.round)
          return 'REVISE\nThe testbench must exercise reset. It only checks normal operation.'
        return demo.execute(q)
      },
    },
  })
  const r = w.start(p, 'demo')
  await finish(w)
  assert.equal(r.status, 'completed')
  assert.equal(r.round, 1)
  assert.equal(r.events.find((e) => e.type === 'revision')?.stepId, 'exercise')
  assert(!r.events.some((e) => e.type === 'review-note'))
  assert(
    !r.events
      .find((e) => e.type === 'handoff' && e.stepId === 'signoff')!
      .text.includes('before the testbench is written'),
  )
})
test('after a second verdict, an older revision for another step cannot hide the new feedback', async (t) => {
  const c = configured()
  c.verification = undefined
  c.retries = 2
  c.steps![3].after = ['exercise']
  const { db, p, records } = setup(t, c)
  const demo = new Demo(0)
  const adapters = {
    live: demo,
    demo: {
      async execute(q: Parameters<Adapter['execute']>[0]) {
        if (q.step === 'signoff')
          return ['REVISE\nTestbench defect: exercise reset.', 'REVISE\nRTL defect: invert enable.', 'PASS'][
            q.run.round
          ]
        return demo.execute(q)
      },
    },
  }
  const w = new Workflow(db, adapters)
  const r = w.start(p, 'demo')
  await finish(w)
  const verdict = r.events.findLast((e) => e.type === 'reply' && e.text.startsWith('REVISE'))!
  const file = db.file(r, '.jsonl')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n').slice(0, verdict.seq).join('\n') + '\n')
  const fresh = new Store(records)
  const resume = new Workflow(fresh, adapters)
  const restored = fresh.runs[0]
  resume.resume(restored)
  await finish(resume)
  assert.equal(restored.status, 'completed')
  const fix = restored.events.find((e) => e.type === 'handoff' && e.seq > verdict.seq)!
  assert.equal(fix.stepId, 'build')
  assert.deepEqual(fix.refs, [
    r.events.find((e) => e.stepId === 'brief' && e.type === 'reply')!.seq,
    r.events.find((e) => e.stepId === 'build' && e.type === 'reply')!.seq,
    verdict.seq,
  ])
  assert.deepEqual(fix.refs, r.events.find((e) => e.type === 'handoff' && e.seq > verdict.seq)!.refs)
  assert(fix.text.includes(verdict.text))
})
test('a correction keeps its feedback when Studio closes right after the verdict is saved', async (t) => {
  const { r, db, records } = await live(t, delivery('custom'), team(['REVISE\nTestbench defect: weak.']))
  const file = db.file(r, '.jsonl')
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  const verdict = r.events.find((e) => e.type === 'reply' && e.text.startsWith('REVISE'))!
  fs.writeFileSync(file, lines.slice(0, verdict.seq).join('\n') + '\n')
  const again = new Store(records)
  const seen: string[] = []
  const w = new Workflow(again, { demo: team([], seen), live: team([], seen) }, undefined, 60000, tools)
  w.resume(again.runs[0], 'binding')
  await finish(w)
  assert.equal(again.runs[0].status, 'completed')
  assert.deepEqual(seen, ['dv', 'manager', 'documenter'])
  const fix = again.runs[0].events.find((e) => e.type === 'handoff' && e.seq > verdict.seq)!
  assert.match(fix.text, /Testbench defect: weak/)
})
test('a plan that waits for RTLGym still works when RTLGym is switched off or on another task', () => {
  const c = delivery('custom')
  assert.deepEqual(order(c), ['plan', 'design', 'verification', 'rtlgym', 'review', 'documentation'])
  const text = withVerification(c, undefined)
  assert.deepEqual(order(text), ['plan', 'design', 'verification', 'review', 'documentation'])
  const stages = compile(text)
  assert(
    depends(
      stages,
      stages.find((s) => s.id === 'review')!,
      'verification',
    ),
  )
  assert.deepEqual(order(withVerification(c, 'popcount16')), [
    'plan',
    'design',
    'rtlgym',
    'verification',
    'review',
    'documentation',
  ])
  // The raw setting alone, without the editor's help.
  assert.deepEqual(order({ ...c, verification: undefined }), order(text))
  for (const key of Object.keys(presets))
    for (const verification of [undefined, 'custom', 'popcount16', 'led_blinker'] as const) {
      const plan = settings.parse(applyPreset({ ...defaults('x'), verification }, key))
      assert.equal(new Set(order(plan)).size, plan.steps!.length + (verification ? 1 : 0))
    }
})
test('verify-first migration keeps the existing agents, prompts, models and project history', async (t) => {
  const c = defaults('Saved team')
  c.verification = 'led_blinker'
  const names = ['Lead', 'Builder', 'Validation', 'Writer']
  c.agents.forEach((a, i) => {
    a.name = names[i]
    a.prompt = 'Original instruction ' + i
    a.model = 'gpt-test-' + i
  })
  const before = structuredClone(c)
  const revised = applyPreset(c, 'delivery', true)
  assert.deepEqual(c, before)
  assert.deepEqual(
    revised.agents,
    c.agents.map((a) => ({ ...a, after: [] })),
  )
  assert.equal(revised.task, c.task)
  const { db, p, records, read } = setup(t, c)
  const demo = new Demo(0)
  const w = new Workflow(db, { demo, live: demo })
  const old = w.start(p, 'demo')
  await finish(w)
  db.save({ ...p, config: revised })
  const fresh = new Store(records)
  assert.equal(fresh.runs.find((r) => r.id === old.id)!.config.steps, undefined)
  const current = fresh.projects[0]
  assert.deepEqual(
    compile(current.config).map((s) => s.agent),
    ['manager', 'implementer', 'reviewer', 'rtlgym', 'manager', 'tester'],
  )
  assert.equal(modelFor(current.config, 'verification'), 'gpt-test-2')
  assert.equal(modelFor(current.config, 'documentation'), 'gpt-test-3')
  const next = new Workflow(fresh, { demo, live: demo })
  const r = next.start(current, 'demo')
  await finish(next)
  assert.equal(r.status, 'completed')
  const check = r.events.find((e) => e.grade)!
  const review = r.events.find((e) => e.type === 'handoff' && e.stepId === 'review')!
  assert(check.seq < review.seq && review.refs?.includes(check.seq))
  assert.match(read('documentation.md'), /Scripted example document/)
  assert.throws(() => applyPreset(addAgent(c), 'delivery', true))
})
test('editing keeps plans valid and carries chosen models into a template', () => {
  const old = defaults('Edit')
  old.agents[1].model = 'gpt-design'
  const c = explicit(old)
  assert.deepEqual(order(c), order(old))
  assert(isChain(c.steps, undefined))
  assert.deepEqual(applyPreset(old, 'delivery').agents.find((a) => a.id === 'designer')!.model, 'gpt-design')
  const more = addAgent(old)
  assert.equal(more.agents.length, 5)
  assert.deepEqual(order(more), ['manager', 'implementer', 'reviewer', 'tester', 'work', 'summary'])
  assert.deepEqual(order(withoutAgent(more, more.agents[4].id)), order(old))
  const fewer = settings.parse(withoutAgent(old, 'reviewer'))
  assert.deepEqual(order(fewer), ['manager', 'implementer', 'tester', 'summary'])
  // Hand-made dependencies survive edits elsewhere in the plan.
  const steps = c.steps.map((s) => (s.id === 'tester' ? { ...s, after: ['implementer'] } : s))
  steps.at(-1)!.after = ['reviewer', 'tester']
  assert(!isChain(steps, undefined))
  const cut = withoutStep(steps, 'implementer')
  assert.deepEqual(
    cut.map((s) => [s.id, s.after]),
    [
      ['manager', []],
      ['reviewer', ['manager']],
      ['tester', ['manager']],
      ['summary', ['reviewer', 'tester']],
    ],
  )
  assert.deepEqual(
    chain(cut).map((s) => s.after),
    [[], ['manager'], ['reviewer'], ['tester']],
  )
})
test('projects without steps stay unchanged on disk, and version 0.4.0 can still open the others', async (t) => {
  const plain = setup(t, { ...defaults('Plain'), verification: 'led_blinker' })
  const file = path.join(plain.records, 'projects.json')
  assert(!/steps|workflow/.test(fs.readFileSync(file, 'utf8').replace(plain.p.folder, '')))
  assert.deepEqual(order(plain.p.config), [
    'manager',
    'implementer',
    'reviewer',
    'tester',
    'rtlgym',
    'summary',
  ])
  const kit = setup(t, delivery('led_blinker'))
  const saved = JSON.parse(fs.readFileSync(path.join(kit.records, 'projects.json'), 'utf8'))[0]
  assert.equal(saved.config.steps, undefined)
  assert.deepEqual(saved.config.agents, defaults('x').agents)
  // A finished run still counts as the current settings after a restart.
  const demo = new Demo(0)
  const w = new Workflow(kit.db, { demo, live: demo })
  w.start(kit.p, 'demo')
  await finish(w)
  const fresh = new Store(kit.records)
  const { task: _a, ...now } = fresh.projects[0].config
  const { task: _b, ...then } = fresh.runs[0].config
  assert.equal(JSON.stringify(now), JSON.stringify(then))
})
test('other work cannot replace graded files by changing case, including generated copies', async (t) => {
  for (const manual of [false, true]) {
    const c = delivery('led_blinker')
    c.steps!.push({ id: 'extra', agent: 'documenter', job: 'custom', after: ['documentation'] })
    const { db, p, read } = setup(t, c)
    const names = ['led_blinker', 'tb_led_blinker']
    if (manual) for (const name of names) fs.writeFileSync(path.join(p.folder, name + '.sv'), 'manual')
    const demo = new Demo(0)
    const w = new Workflow(db, {
      live: demo,
      demo: {
        execute: async (q) =>
          q.step === 'extra'
            ? names.map((name) => svFence('module ' + name.toUpperCase() + '; endmodule\n')).join('\n')
            : demo.execute(q),
      },
    })
    const r = w.start(p, 'demo')
    await finish(w)
    assert.equal(r.status, 'completed')
    const grade = r.events.find((e) => e.grade)!.grade!
    assert.equal(grade.verdict, 'passed')
    names.forEach((name, index) => {
      if (manual) assert.equal(read(name + '.sv'), 'manual')
      assert.equal(read(name + (manual ? '.generated.sv' : '.sv')), index ? grade.bench!.code : grade.code)
      assert.match(read('notes-' + (index + 1) + '.sv'), new RegExp(name.toUpperCase()))
    })
  }
})
test('other work that quotes the design cannot replace the graded file', async (t) => {
  const c = delivery('custom')
  c.steps!.splice(4, 0, { id: 'notes', agent: 'documenter', job: 'custom', after: ['review'] })
  c.steps![5].after = ['notes']
  const base = team([])
  const { read, r } = await live(t, c, {
    execute: async (q) => {
      const text = await base.execute(q)
      return q.step === 'notes' ? svFence(top.replace('= a', '= ~a')) : text
    },
  })
  assert.equal(r.status, 'completed', r.events.at(-1)!.text)
  assert.equal(read('project_top.sv'), top)
  assert.match(read('notes-1.sv'), /= ~a/)

  const pop = setup(t, delivery('popcount16'))
  const demo = new Demo(0)
  const w = new Workflow(pop.db, { demo, live: demo })
  const run = w.start(pop.p, 'demo')
  await finish(w)
  assert.equal(run.status, 'completed')
  assert.deepEqual(fs.readdirSync(pop.p.folder).sort(), ['documentation.md', 'popcount16.sv', 'report.md'])
})
