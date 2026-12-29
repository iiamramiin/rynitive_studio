import { createHash } from 'node:crypto'
import { z } from 'zod'
import { redact, redactTool } from './safety.ts'
import fixtures from './pilot-fixtures.json' with { type: 'json' }
import type { Job } from './plan.ts'
import { graderLabel, withBench, type Verification, type Config, type Run } from './domain.ts'
import { blinker, brokenBlinker, blinkBench, svFence } from './blinker.ts'

export const stages = ['static', 'compile', 'lint', 'simulation', 'synthesis', 'formal'] as const
const status = z.enum(['passed', 'failed', 'inconclusive', 'skipped', 'unavailable'])
const check = z.object({ status, detail: z.string().max(2200) }).strict()
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const response = z
  .object({
    task: z.enum(['popcount16', 'led_blinker', 'custom']),
    depth: z.literal(16).optional(),
    bench: z
      .object({
        replyHash: hash,
        codeHash: hash,
        code: z.string().max(24576),
        check,
        repair: z.enum(['implementer', 'tester']).optional(),
      })
      .strict()
      .optional(),
    replyHash: hash,
    code: z.string().max(24576),
    codeHash: hash,
    engine: z.string().min(1).max(600),
    graderVersion: z
      .string()
      .regex(/^\d{1,16}$/)
      .optional(),
    accepted: z.boolean(),
    testEscape: z.boolean(),
    checks: z.record(z.enum(stages), check),
    scope: z.enum(['exhaustive', 'bounded', 'none']),
  })
  .strict()
export type Grade = z.infer<typeof response> & { verdict: z.infer<typeof status> }
export interface Verifier {
  probe(signal: AbortSignal, task?: Verification): Promise<void>
  grade(reply: string, signal: AbortSignal, task?: Verification, bench?: string): Promise<Grade>
}
export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export function sourceBlock(reply: string) {
  const matches = [
    ...reply.replace(/\r\n/g, '\n').matchAll(/^```(?:systemverilog|sv)[ \t]*\n([\s\S]*?)^```[ \t]*$/gim),
  ]
  return matches.length === 1 ? matches[0][1].trim() + '\n' : ''
}
export function validateGrade(
  raw: unknown,
  reply: string,
  task: Verification = 'popcount16',
  bench?: string,
): Grade {
  const data = response.parse(raw)
  const b = data.bench
  if (
    data.task !== task ||
    withBench(task) !== !!b ||
    (data.depth && (task !== 'led_blinker' || data.scope !== 'bounded'))
  )
    throw Error('Wrong verification task or scope.')
  if (b) {
    if (
      !bench ||
      digest(bench) !== b.replyHash ||
      b.code !== sourceBlock(bench) ||
      digest(b.code) !== b.codeHash ||
      redact(b.code, true) !== b.code ||
      data.code !== sourceBlock(reply) ||
      (b.check.status === 'failed') !== !!b.repair
    )
      throw Error('Uncorrelated testbench result.')
    b.check.detail = redactTool(b.check.detail)
  }
  if (
    data.replyHash !== digest(reply) ||
    digest(data.code) !== data.codeHash ||
    redact(data.code, true) !== data.code ||
    data.code.split('\n').some((line) => line.trim() && !reply.includes(line.trim()))
  )
    throw Error('Uncorrelated RTL result.')
  for (const item of Object.values(data.checks)) item.detail = redactTool(item.detail)
  data.engine = redact(data.engine)
  const c = data.checks
  const states = stages.filter((k) => !(task === 'custom' && k === 'formal')).map((k) => c[k].status)
  if (b) states.push(b.check.status)
  if (task === 'custom' && (data.scope !== 'none' || c.formal.status !== 'skipped'))
    throw Error('Unexpected custom proof.')
  const escape = c.formal.status === 'failed' && c.simulation.status === 'passed'
  if (data.testEscape !== escape) throw Error('Conflicting evidence.')
  let verdict: Grade['verdict'] = 'inconclusive'
  // RTLGym's own order. An unfinished simulation decides nothing. After that, a
  // confirmed failure counts even if another stage could not finish: formal cannot
  // check a design with latches, but the latches are still a defect.
  if (states.includes('unavailable')) verdict = 'unavailable'
  else if (c.simulation.status === 'inconclusive') verdict = 'inconclusive'
  else if (states.includes('failed')) verdict = 'failed'
  else if (states.includes('inconclusive')) verdict = 'inconclusive'
  else if (states.includes('skipped')) verdict = 'skipped'
  else if (
    data.accepted &&
    (task === 'popcount16'
      ? data.scope === 'exhaustive' && /\bmodule\s+popcount16\b[\s\S]*\bendmodule\b/.test(data.code)
      : task === 'led_blinker'
        ? data.scope === 'bounded' &&
          data.depth === 16 &&
          /\bmodule\s+led_blinker\b[\s\S]*\bendmodule\b/.test(data.code) &&
          /\bmodule\s+tb_led_blinker\b[\s\S]*\bendmodule\b/.test(b!.code)
        : /\bmodule\s+project_top\b[\s\S]*\bendmodule\b/.test(data.code) &&
          /\bmodule\s+tb_project_top\b[\s\S]*\bendmodule\b/.test(b!.code))
  )
    verdict = 'passed'
  return { ...data, verdict }
}
export const proofScope = (g: Grade) =>
  g.scope === 'bounded' && g.depth
    ? 'Bounded to 16 cycles, HALF_PERIOD=4, reset on cycle 1'
    : g.scope === 'none'
      ? 'No formal proof'
      : g.scope
export function gradeSummary(g: Grade, seq: number, simulated: boolean) {
  return [
    (simulated ? 'SIMULATED · ' : '') + g.task + ' · ' + g.verdict.toUpperCase() + ' · proposal #' + seq,
    'RTL SHA-256 ' + g.codeHash,
    proofScope(g),
    ...(g.bench
      ? [
          'Testbench SHA-256 ' + g.bench.codeHash,
          'Testbench: ' + g.bench.check.status + ' / ' + g.bench.check.detail,
        ]
      : []),
    g.engine,
    graderLabel(g),
    ...stages.map((k) => k + ' · ' + g.checks[k].status + ' · ' + g.checks[k].detail),
    g.testEscape ? 'Simulation passed but formal comparison found a mismatch.' : '',
  ]
    .filter(Boolean)
    .join('\n')
}
export const fixtureFor = (c: Config) => c.fixture ?? (c.revisionDemo ? 'bug_width' : 'good_loop')
export function pilotReply(job: Job, r: Run) {
  const sample = r.round ? 'good_loop' : fixtureFor(r.config)
  const grade = r.events.findLast((e) => e.type === 'grade')
  const simulated = r.mode === 'demo'
  const record = grade?.grade
  const summary = record
    ? 'RTLGym ' +
      (simulated ? 'simulation' : 'worker') +
      ' #' +
      grade!.seq +
      ' · ' +
      record.verdict +
      ' · RTL SHA-256 ' +
      record.codeHash +
      '\n' +
      record.checks.formal.detail
    : ''
  const replies: Partial<Record<Job, string>> = {
    plan: 'Return a combinational popcount16 module. Check 0, one-hot inputs and all 16 bits set. Require exhaustive equivalence.',
    design: fixtures[sample],
    review: 'PASS\nThe five-bit accumulator represents all values from 0 through 16.',
    verification: 'Expected by inspection: 0000 → 0, 0001 → 1, FFFF → 16.\n' + summary,
    summary: 'popcount16 · ' + summary,
  }
  if (r.config.verification === 'led_blinker') {
    return (
      (
        {
          plan: 'Design one enabled blinker. Check exact timing, pause, resume and synchronous reset.',
          design: svFence(!r.round && r.config.revisionDemo ? brokenBlinker : blinker),
          review: 'PASS\nProceed to independent timing tests. Scripted review only.',
          verification: svFence(blinkBench),
          summary: 'led_blinker · ' + summary + '\n' + (record?.bench?.check.detail ?? ''),
        } as Partial<Record<Job, string>>
      )[job] ?? 'Scripted specialist response.'
    )
  }
  return replies[job] ?? 'Scripted specialist response.'
}
export function demoBlinker(reply: string, bench: string) {
  const code = sourceBlock(reply),
    test = sourceBlock(bench)
  if (![blinker, brokenBlinker].includes(code) || test !== blinkBench) throw Error('Unknown blinker fixture.')
  const ok = code === blinker
  const pass = { status: 'passed', detail: 'Simulated check' }
  const fail = { status: 'failed', detail: 'Simulated defect: enable ignored' }
  return validateGrade(
    {
      task: 'led_blinker',
      replyHash: digest(reply),
      code,
      codeHash: digest(code),
      bench: {
        replyHash: digest(bench),
        code: test,
        codeHash: digest(test),
        check: ok ? pass : { status: 'skipped', detail: 'Fix design first' },
      },
      engine: 'Simulated example. No tools ran.',
      accepted: ok,
      testEscape: false,
      scope: 'bounded',
      depth: 16,
      checks: {
        static: pass,
        compile: pass,
        lint: pass,
        synthesis: pass,
        simulation: ok ? pass : fail,
        formal: {
          status: ok ? 'passed' : 'failed',
          detail: 'Simulated comparison bounded to 16 cycles at HALF_PERIOD=4',
        },
      },
    },
    reply,
    'led_blinker',
    bench,
  )
}
// Demo never starts a worker. The local Pilot uses the same inputs with real tools.
export function simulatedGrade(reply: string) {
  const rare = reply.trim() === fixtures.escape_rare_input.trim()
  const narrow = reply.trim() === fixtures.bug_width.trim()
  if (!rare && !narrow && reply.trim() !== fixtures.good_loop.trim()) throw Error('Unknown demo candidate.')
  const ok = !rare && !narrow
  const passed = { status: 'passed', detail: 'Simulated example' }
  return validateGrade(
    {
      task: 'popcount16',
      replyHash: digest(reply),
      code: reply,
      codeHash: digest(reply),
      engine: 'Simulated example. No tools ran.',
      accepted: ok,
      testEscape: rare,
      scope: 'exhaustive',
      checks: {
        static: passed,
        compile: passed,
        lint: passed,
        synthesis: passed,
        simulation: narrow ? { status: 'failed', detail: 'x=0xFFFF, count=0, expected 16' } : passed,
        formal: ok
          ? { status: 'passed', detail: 'Simulated exhaustive comparison' }
          : {
              status: 'failed',
              detail: rare ? 'x=0xBEEF, count=12, expected 13' : 'x=0xFFFF, count=0, expected 16',
            },
      },
    },
    reply,
  )
}
