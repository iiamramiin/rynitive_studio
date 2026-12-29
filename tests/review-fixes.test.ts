import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { defaults, type Project, type Run } from '../src/domain.ts'
import { Store, markdown } from '../src/store.ts'
import { Demo, Stop, Workflow, verdictOf, type Adapter, type Request } from '../src/workflow.ts'
import { clean, redact, source } from '../src/safety.ts'
import {
  digest,
  gradeSummary,
  simulatedGrade,
  stages,
  validateGrade,
  type Verifier,
} from '../src/verification.ts'
import { proposals } from '../src/project.ts'
import { Workspace } from '../src/workspace.ts'
import fixtures from '../src/pilot-fixtures.json' with { type: 'json' }

const good = fixtures.good_loop
const worker: Verifier = {
  async probe() {},
  async grade(reply) {
    return simulatedGrade(reply)
  },
}
function make(t: TestContext, live: Adapter, verifier = worker) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'rynitive-fix-')))
  t.after(() => fs.rmSync(dir, { force: true, recursive: true, maxRetries: 4 }))
  const p: Project = { id: randomUUID(), folder: dir, config: defaults('Fixes') }
  const open = () =>
    new Workflow(new Store(path.join(dir, 'data')), { live, demo: new Demo(0) }, undefined, 1000, verifier)
  return { dir, p, open, wf: open() }
}
async function done(wf: Workflow) {
  for (let i = 0; i < 600 && wf.busy; i++) await wait(5)
  assert.equal(wf.busy, false)
}
const count = (r: Run, type: string) => r.events.filter((e) => e.type === type).length
// Completes every turn, with optional answers per role.
function agent(answers: Record<string, string>, before?: (q: Request) => void): Adapter {
  return {
    async execute(q) {
      before?.(q)
      q.threadReady(q.thread ?? 'thread-' + q.step + '-' + randomUUID())
      q.dispatch(randomUUID())
      q.started(randomUUID())
      return answers[q.step] ?? 'Done.'
    },
  }
}

// ---------------------------------------------------------------- 1. verdict order

function graded(reply: string, status: Partial<Record<(typeof stages)[number], string>>) {
  const checks = Object.fromEntries(
    stages.map((k) => [k, { status: status[k] ?? 'passed', detail: k + ' detail' }]),
  )
  return {
    task: 'popcount16',
    replyHash: digest(reply),
    code: reply,
    codeHash: digest(reply),
    engine: 'fixture',
    accepted: Object.keys(status).length === 0,
    testEscape: status.formal === 'failed' && !status.simulation,
    checks,
    scope: 'none',
  }
}
test('a confirmed failure wins over a stage that could not finish', () => {
  const verdict = (s: object) => validateGrade(graded(good, s), good).verdict
  // Recorded from real tools for an inferred latch.
  assert.equal(verdict({ simulation: 'failed', synthesis: 'failed', formal: 'inconclusive' }), 'failed')
  assert.equal(verdict({ synthesis: 'failed', formal: 'inconclusive' }), 'failed')
  assert.equal(verdict({ simulation: 'failed', formal: 'inconclusive' }), 'failed')
  // Nothing confirmed, or the simulation never finished.
  assert.equal(verdict({ formal: 'inconclusive' }), 'inconclusive')
  assert.equal(verdict({ synthesis: 'inconclusive' }), 'inconclusive')
  assert.equal(verdict({ simulation: 'inconclusive', formal: 'failed' }), 'inconclusive')
  assert.equal(verdict({ simulation: 'inconclusive', synthesis: 'failed' }), 'inconclusive')
  assert.equal(verdict({ simulation: 'failed', formal: 'unavailable' }), 'unavailable')
})
test('a latch uses the correction budget instead of pausing on every resume', async (t) => {
  let calls = 0
  const { wf, p } = make(t, agent({ implementer: good, reviewer: 'PASS' }), {
    async probe() {},
    async grade(reply) {
      return calls++
        ? simulatedGrade(reply)
        : validateGrade(
            graded(reply, { simulation: 'failed', synthesis: 'failed', formal: 'inconclusive' }),
            reply,
          )
    },
  })
  p.config.verification = 'popcount16'
  const r = wf.start(p, 'live', 'account')
  await done(wf)
  assert.equal(r.status, 'completed')
  assert.equal(r.round, 1)
  assert.equal(calls, 2)
})

// ---------------------------------------------------------------- 2. reviewer and proof

test('a reviewer cannot overrule a passing grade, and the disagreement is recorded', async (t) => {
  const prompts: Record<string, string> = {}
  const { wf, p, open } = make(
    t,
    agent({ implementer: good, reviewer: 'REVISE\nBit 15 is not counted.' }, (q) => {
      prompts[q.step] = q.prompt
    }),
  )
  p.config.verification = 'popcount16'
  p.config.retries = 1
  const r = wf.start(p, 'live', 'account')
  await done(wf)
  assert.equal(r.status, 'completed')
  assert.equal(r.round, 0)
  assert.equal(count(r, 'grade'), 1)
  assert.equal(count(r, 'revision'), 0)
  const grade = r.events.find((e) => e.type === 'grade')!
  const reply = r.events.find((e) => e.type === 'reply' && e.agent === 'reviewer')!
  const note = r.events.find((e) => e.type === 'review-note')!
  assert.deepEqual(note.refs, [reply.seq, grade.seq])
  assert(note.text.includes('#' + grade.seq))
  assert(prompts.summary.includes(note.text))
  assert(prompts.summary.includes('Bit 15 is not counted.'))
  assert(r.events.at(-1)!.text.includes('#' + reply.seq))
  assert(markdown(r).includes(note.text))
  assert.deepEqual(open().store.runs[0], JSON.parse(JSON.stringify(r)))
})
test('text review keeps its correction loop', async (t) => {
  let reviews = 0
  const { wf, p } = make(t, {
    execute: async (q) =>
      agent({
        reviewer: reviews === 0 && q.step === 'reviewer' && ++reviews ? 'REVISE\nFix it.' : 'PASS',
      }).execute(q),
  })
  const r = wf.start(p, 'live', 'account')
  await done(wf)
  assert.equal(r.status, 'completed')
  assert.equal(r.round, 1)
  assert.equal(count(r, 'review-note'), 0)
})

// ---------------------------------------------------------------- 3a. verdict format

test('review verdicts tolerate formatting but never guess from a sentence', () => {
  for (const s of ['PASS', '**PASS**\nok', '\n\n# Pass.\nok', '`PASS`', '> PASS', 'pass!', '__PASS__\r\nx'])
    assert.equal(verdictOf(s), 'PASS', s)
  for (const s of ['REVISE', '**Revise:**\nfix', '- REVISE']) assert.equal(verdictOf(s), 'REVISE', s)
  for (const s of [
    '',
    'I would PASS this',
    'PASS or REVISE',
    'Not PASS',
    'PASSED',
    'PASS with one change',
    'ok\nPASS',
  ])
    assert.equal(verdictOf(s), undefined, s)
})
test('an unclear verdict pauses for the owner and sends no extra turn', async (t) => {
  const { wf, p, open } = make(t, agent({ reviewer: 'Looks good to me.' }))
  const r = wf.start(p, 'live', 'account')
  await done(wf)
  assert.equal(r.status, 'paused')
  assert.equal(count(r, 'dispatch'), 3)
  const reply = r.events.findLast((e) => e.type === 'reply')!
  assert.equal(reply.text, 'Looks good to me.')
  assert.equal(r.decision, reply.seq)
  assert.throws(() => wf.resume(r, 'account'), /Choose PASS or REVISE/)
  // The choice survives a restart and needs the same registration.
  const next = open(),
    saved = next.store.runs[0]
  assert.throws(() => next.decide(saved, 'PASS', 'another'), /registration/)
  next.decide(saved, 'PASS', 'account')
  await done(next)
  assert.equal(saved.status, 'completed')
  assert.equal(saved.decision, undefined)
  assert.equal(count(saved, 'dispatch'), 5)
  const choice = saved.events.find((e) => e.type === 'decision')!
  assert.equal(choice.from, 'you')
  assert.deepEqual(choice.refs, [reply.seq])
  assert.throws(() => next.decide(saved, 'PASS', 'account'), /No review decision/)
})
test('choosing REVISE follows the normal correction budget', async (t) => {
  for (const retries of [1, 0]) {
    let reviews = 0
    const { wf, p } = make(t, {
      execute: async (q) =>
        agent({ reviewer: q.step === 'reviewer' && reviews++ ? 'PASS' : 'Hmm.' }).execute(q),
    })
    p.config.retries = retries
    const r = wf.start(p, 'live', 'account')
    await done(wf)
    wf.decide(r, 'REVISE', 'account')
    await done(wf)
    assert.equal(r.status, retries ? 'completed' : 'failed')
    assert.equal(r.round, retries)
    assert.equal(count(r, 'dispatch'), retries ? 7 : 3)
    if (!retries) assert.match(r.events.at(-1)!.text, /limit reached/)
  }
})

// ---------------------------------------------------------------- 3b. nothing sent yet

test('an error before dispatch pauses, and resume continues from the saved handoff', async (t) => {
  let fail = true
  const seen: Array<string | undefined> = []
  const { wf, p, open } = make(t, {
    async execute(q) {
      if (q.step === 'tester') {
        seen.push(q.thread)
        if (fail) {
          // A thread without a first turn has no saved history to resume.
          q.threadReady('empty-thread')
          throw new Stop('Usage or rate limit reached (429).')
        }
      }
      return agent({ reviewer: 'PASS' }).execute(q)
    },
  })
  const r = wf.start(p, 'live', 'account')
  await done(wf)
  assert.equal(r.status, 'paused')
  assert.match(r.events.at(-1)!.text, /429.*Nothing was sent/)
  assert.equal(count(r, 'reply'), 3)
  assert.equal(count(r, 'dispatch'), 3)
  fail = false
  const next = open(),
    saved = next.store.runs[0]
  assert.throws(() => next.resume(saved, 'another'), /registration/)
  next.resume(saved, 'account')
  await done(next)
  assert.equal(saved.status, 'completed')
  assert.deepEqual(seen, [undefined, undefined])
  assert.notEqual(saved.threads.tester, 'empty-thread')
  for (const type of ['handoff', 'dispatch', 'reply']) assert.equal(count(saved, type), 5)
})
test('an error after dispatch is still terminal', async (t) => {
  let calls = 0
  const { wf, p } = make(t, {
    async execute(q) {
      calls++
      q.threadReady('thread')
      q.dispatch('client')
      throw new Stop('Usage or rate limit reached (429).')
    },
  })
  const r = wf.start(p, 'live', 'account')
  await done(wf)
  assert.equal(r.status, 'failed')
  assert.throws(() => wf.resume(r, 'account'), /cannot be resumed/)
  assert.equal(calls, 1)
})
test('a prompt that breaks a local limit is still terminal', async (t) => {
  const long = Object.fromEntries(
    ['manager', 'implementer', 'one', 'two'].map((k) => [k, k[0].repeat(23000)]),
  )
  const { wf, p } = make(t, agent({ ...long, reviewer: 'PASS' }))
  p.config.task = 'z'.repeat(15000)
  for (const id of ['one', 'two'])
    p.config.agents.push({ id, name: id, role: 'Reader', prompt: 'Read.', after: ['reviewer'] })
  const r = wf.start(p, 'live', 'account')
  await done(wf)
  assert.equal(r.status, 'failed')
  assert.match(r.events.at(-1)!.text, /size limit/)
})

// ---------------------------------------------------------------- 4. redaction and RTL

const rtl = [
  'assign start = valid&&state==IDLE;',
  'if (en&state==RUN) q <= d;',
  'assign grant_token = req & ready;',
  'token = token + 1;',
  'TOKEN: next = DATA;',
  "localparam TOKEN = 8'h69;",
  'assign hash_secret = k0 ^ k1;',
  "assign y = sel&code=='h3;",
  'assign z = c?state==A:cookie;',
  'ghr_checkpoint_q <= ghr_speculative_d;',
  'assign d = sk-round_constant_q;',
]
const design = 'module arb(input logic clk);\n  ' + rtl.join('\n  ') + '\nendmodule'
test('inline review expressions keep their full HDL syntax through repeated filtering', () => {
  const expressions = [
    'grant_token = ~busy & req;',
    'assign grant_token = req && ready;',
    "if (grant_token == 1'b1)",
    'access_token = {a, b};',
    'grant_token = req ? a : b;',
    "token = count + 1'b1;",
  ]
  const advice = expressions.map((s) => 'Try `' + s + '` here.')
  assert.deepEqual(
    advice.map((s) => clean({ text: redact(s) }).text),
    advice,
  )
  const key = 'ghp_' + 'A1bc'.repeat(9)
  for (const value of ['password = hunter2', 'token: abc123', key, 'access_token = {' + key + ', b};']) {
    for (const s of [value, '`' + value + '`']) {
      const out = redact(advice.join(' ') + ' Avoid ' + s)
      assert(out.startsWith(advice.join(' ')))
      assert.doesNotMatch(out, /hunter2|abc123|ghp_/)
    }
  }
})
test('inline HDL survives prose filtering without exempting other inline secrets', () => {
  const advice = "Set `grant_token = req & ready;` and `TOKEN = 8'h69;`."
  assert.equal(redact(advice), advice)
  for (const secret of ['password = hunter2', 'token: abc123']) {
    for (const s of [secret, '`' + secret + '`', '`' + secret + '; x = a & b;`']) {
      const text = redact(advice + ' Avoid ' + s)
      assert(text.startsWith(advice))
      assert.doesNotMatch(text, /hunter2|abc123/)
    }
  }
})
test('grader version survives a restart and missing versions stay explicit in old reports', async (t) => {
  const { wf, p, open } = make(t, new Demo(0), {
    ...worker,
    async grade(reply) {
      return validateGrade({ ...graded(reply, {}), scope: 'exhaustive', graderVersion: '11' }, reply)
    },
  })
  p.config.verification = 'popcount16'
  p.config.fixture = 'good_loop'
  const run = wf.start(p, 'pilot')
  await done(wf)
  assert.equal(run.status, 'completed')
  const restored = open().store.runs[0]
  const event = restored.events.find((e) => e.grade)!
  assert.equal(event.grade!.graderVersion, '11')
  for (const s of [event.text, restored.events.at(-1)!.text, markdown(restored)]) {
    assert.match(s, /Grader version: 11/)
  }
  const file = wf.store.file(run, '.jsonl')
  assert.match(markdown(restored), /RTLGym/)
  const historicalName = 'RTL' + 'gym'
  const old =
    fs
      .readFileSync(file, 'utf8')
      .trimEnd()
      .split('\n')
      .map((line) => {
        const frame = JSON.parse(line)
        if (frame.event.grade) delete frame.event.grade.graderVersion
        frame.event.text = frame.event.text
          .replaceAll('Grader version: 11', '')
          .replaceAll('RTLGym', historicalName)
        return JSON.stringify(frame)
      })
      .join('\n') + '\n'
  fs.writeFileSync(file, old)
  const legacy = open().store.runs[0]
  assert(legacy.events.some((e) => e.text.includes(historicalName)))
  assert(markdown(legacy).includes(historicalName))
  assert.equal(legacy.events.find((e) => e.grade)!.source, 'rtlgym')
  assert.equal(legacy.events.find((e) => e.grade)!.grade!.graderVersion, undefined)
  assert.match(markdown(legacy), /Grader version: not recorded/)
  assert.equal(fs.readFileSync(file, 'utf8'), old)
})
test('tool ports survive validation, grade text, handoffs and journal reload', async (t) => {
  const detail = 'inputs[token=0x5, secret=0x8, en=1] expected 0\nBearer simulated_value'
  const expected = detail.replace('simulated_value', '[removed]')
  const { wf, p, open } = make(t, new Demo(0), {
    ...worker,
    async grade(reply) {
      const raw = graded(reply, {})
      raw.scope = 'exhaustive'
      raw.checks.formal.detail = detail
      return validateGrade(raw, reply)
    },
  })
  p.config.verification = 'popcount16'
  p.config.fixture = 'good_loop'
  const run = wf.start(p, 'pilot')
  await done(wf)
  assert.equal(run.status, 'completed')
  const restored = open().store.runs[0]
  const e = restored.events.find((x) => x.grade)!
  assert.equal(e.grade!.checks.formal.detail, expected)
  assert.equal(e.text, gradeSummary(e.grade!, e.refs![0], false))
  assert(restored.events.some((x) => x.type === 'handoff' && x.text.includes(e.text)))
  assert(!JSON.stringify(restored).includes('simulated_value'))
})
test('RTL is never rewritten, whether fenced, bare, imported or nested in a prompt', () => {
  const samples = [
    '```systemverilog\n' + design + '\n```',
    '~~~verilog\n' + rtl.join('\n') + '\n~~~',
    '```sv\n' + rtl.join('\n'), // reply cut off before the closing fence
    'Here it is.\n\n' + design + '\n\nDone.',
    'package p;\n  localparam TOKEN = 3;\nendpackage\n' + design,
    'Unclosed\n```\ntext\n\nResult #4 from Implementer:\n```systemverilog\n' + rtl.join('\n') + '\n```',
    '```vhdl\ntoken : in std_logic;\nsecret <= token;\n```',
  ]
  for (const s of samples) {
    assert.equal(redact(s), s)
    assert.deepEqual(clean({ text: s }), { text: s })
  }
  assert.deepEqual(clean({ grade: { code: rtl.join('\n') } }), { grade: { code: rtl.join('\n') } })
})
test('secrets are still removed from prose, other languages and RTL', () => {
  const key = 'sk-' + 'Ab3dEf6hIj9kLm2nOp5qRs8t'
  const pat = 'ghp_' + 'a1B2'.repeat(9)
  const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXZhbHVl'
  const pem = '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----'
  for (const secret of [key, pat, jwt, pem])
    for (const wrap of [
      (s: string) => s,
      (s: string) => '```systemverilog\n// ' + s + '\n```',
      (s: string) => 'module a; // ' + s + '\nendmodule',
    ]) {
      const out = redact(wrap(secret))
      assert(!out.includes(secret), wrap(secret))
      assert.equal(redact(out), out)
    }
  for (const s of [
    'Token=example_secret_value',
    'password: hunter2',
    'Bearer example_secret_value',
    '```python\napi_key = "example_secret_value"\n```',
    'https://host/auth/callback?code=example_secret_value&state=example_secret_value',
    '/auth/callback?code=example_secret_value',
  ]) {
    assert(!/example_secret_value|hunter2/.test(redact(s)), s)
    assert.equal(redact(redact(s)), redact(s))
  }
})
test('imported RTL is fenced so later saves leave it unchanged', (t) => {
  const { dir, p, open } = make(t, new Demo(0))
  const put = (name: string, text: string) => {
    fs.writeFileSync(path.join(dir, name), text)
    return source(dir, path.join(dir, name))
  }
  const body = rtl.join('\n') // no module line, as in an include file
  const text = put('arb.svh', body)
  assert(text.includes(body))
  p.config.task =
    'Review this.' + text + put('notes.md', '```\ninner\n```') + put('cfg.py', 'password = "hunter2"')
  const store = open().store
  store.save(p)
  store.save(store.projects[0])
  const saved = new Store(store.dir).projects[0].config.task
  assert(saved.includes(body))
  assert(!saved.includes('hunter2'))
})
test('one RTL proposal is identical in the reply, prompts, grade, journal, report and saved file', async (t) => {
  const code = good.replace(
    'logic [4:0]  count\n);',
    "logic [4:0]  count\n);\n    localparam TOKEN = 8'h69;\n    wire hit = x[0]&&state==1;\n    wire state = x[1];",
  )
  assert.notEqual(code, good)
  const reply = 'Proposal\n\n```systemverilog\n' + code + '```'
  let submitted = ''
  const prompts: string[] = []
  const { wf, p, dir, open } = make(
    t,
    agent({ implementer: reply, reviewer: 'PASS' }, (q) => {
      if (q.step === 'reviewer') prompts.push(q.prompt)
    }),
    {
      async probe() {},
      async grade(text) {
        submitted = text
        const g = graded(code, {})
        return validateGrade({ ...g, replyHash: digest(text), scope: 'exhaustive' }, text)
      },
    },
  )
  p.config.verification = 'popcount16'
  const r = wf.start(p, 'live', 'account')
  await done(wf)
  assert.equal(r.status, 'completed')
  assert.equal(submitted, reply)
  assert(prompts[0].includes(code))
  const saved = open().store.runs[0]
  const event = saved.events.find((e) => e.type === 'reply' && e.agent === 'implementer')!
  assert.equal(event.text, reply)
  const grade = saved.events.find((e) => e.type === 'grade')!.grade!
  assert.equal(grade.code, code)
  assert.equal(digest(grade.code), grade.codeHash)
  assert(markdown(saved).includes("    localparam TOKEN = 8'h69;"))
  const [proposal] = proposals(saved, event)
  const ws = new Workspace(path.join(dir, 'audit.jsonl'), () => true)
  const folder = path.join(dir, 'src')
  fs.mkdirSync(folder)
  const project = { ...p, folder }
  const { review } = await ws.handle(
    project,
    { kind: 'propose', file: 'popcount16.sv', origin: proposal.origin },
    saved,
  )
  await ws.handle(project, { kind: 'accept', ticket: review!.ticket }, saved)
  assert.equal(fs.readFileSync(path.join(folder, 'popcount16.sv'), 'utf8'), code)
})
test('RTL that held a credential is not graded', async (t) => {
  let grades = 0
  const { wf, p } = make(
    t,
    agent({ implementer: good.replace('endmodule', '// ghp_' + 'a1B2'.repeat(9) + '\nendmodule') }),
    {
      async probe() {},
      async grade(reply) {
        grades++
        return simulatedGrade(reply)
      },
    },
  )
  p.config.verification = 'popcount16'
  const r = wf.start(p, 'live', 'account')
  await done(wf)
  assert.equal(r.status, 'paused')
  assert.match(r.events.at(-1)!.text, /credential/)
  assert.equal(grades, 0)
  assert.equal(r.round, 0)
  assert(!JSON.stringify(r).includes('ghp_a1B2'))
})

// ---------------------------------------------------------------- 5. damaged history

test('damaged or newer run files are skipped untouched and named', async (t) => {
  const { wf, p, open } = make(t, new Demo(0))
  const ok = wf.start(p, 'demo')
  await done(wf)
  const dir = wf.store.dir
  const lines = fs.readFileSync(wf.store.file(ok, '.jsonl'), 'utf8').trimEnd().split('\n')
  const bad: Record<string, string> = {}
  function add(change: (l: string[]) => void, tail = '\n') {
    const id = randomUUID()
    const l = lines.map((x) => x.replaceAll(ok.id, id))
    change(l)
    bad[id + '.jsonl'] = l.join('\n') + tail
  }
  add((l) => (l[3] = l[3].slice(0, 40)))
  add((l) => l.splice(2, 1)) // missing event
  add((l) => (l[0] = l[0].replace('"minutes":', '"future":1,"minutes":')))
  add((l) => (l[l.length - 1] = l[l.length - 1].replace('"status":"completed"', '"status":"archived"')))
  add((l) => (l[3] = '{'), '\n{"partial"') // damaged and torn: must not be truncated
  bad['notes.jsonl'] = 'not a run\n'
  for (const [name, text] of Object.entries(bad)) fs.writeFileSync(path.join(dir, name), text)
  const store = open().store
  assert.deepEqual(
    store.runs.map((r) => r.id),
    [ok.id],
  )
  assert.equal(store.projects.length, 0)
  for (const [name, text] of Object.entries(bad)) {
    assert(store.warning.includes(name), name)
    assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), text)
  }
  assert(!fs.readdirSync(dir).some((f) => f.includes('.torn-')))
  // A torn last line on a healthy run is still repaired.
  fs.appendFileSync(path.join(dir, ok.id + '.jsonl'), '{"partial"')
  const again = open().store
  assert.equal(again.runs.length, 1)
  assert.match(again.warning, /incomplete journal write/)
  assert.equal(fs.readdirSync(dir).filter((f) => f.includes('.torn-')).length, 1)
})
