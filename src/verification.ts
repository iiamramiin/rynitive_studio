import { createHash } from 'node:crypto'
import { z } from 'zod'
import { redact } from './safety.ts'
import fixtures from './pilot-fixtures.json' with { type: 'json' }
import type { Config, Run } from './domain.ts'

export const stages = ['static', 'compile', 'lint', 'simulation', 'synthesis', 'formal'] as const
const status = z.enum(['passed', 'failed', 'inconclusive', 'skipped', 'unavailable'])
const check = z.object({ status, detail: z.string().max(2200) }).strict()
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const response = z
  .object({
    task: z.literal('popcount16'),
    replyHash: hash,
    code: z.string().max(24576),
    codeHash: hash,
    engine: z.string().min(1).max(600),
    accepted: z.boolean(),
    testEscape: z.boolean(),
    checks: z.record(z.enum(stages), check),
    scope: z.enum(['exhaustive', 'bounded', 'none']),
  })
  .strict()
export type Grade = z.infer<typeof response> & { verdict: z.infer<typeof status> }
export interface Verifier {
  probe(signal: AbortSignal): Promise<void>
  grade(reply: string, signal: AbortSignal): Promise<Grade>
}
export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export function validateGrade(raw: unknown, reply: string): Grade {
  const data = response.parse(raw)
  if (
    data.replyHash !== digest(reply) ||
    digest(data.code) !== data.codeHash ||
    redact(data.code, true) !== data.code ||
    data.code.split('\n').some((line) => line.trim() && !reply.includes(line.trim()))
  )
    throw Error('Uncorrelated RTL result.')
  for (const item of Object.values(data.checks)) item.detail = redact(item.detail)
  data.engine = redact(data.engine)
  const states = stages.map((k) => data.checks[k].status)
  const c = data.checks
  const escape = c.formal.status === 'failed' && c.simulation.status === 'passed'
  if (data.testEscape !== escape) throw Error('Conflicting evidence.')
  let verdict: Grade['verdict'] = 'inconclusive'
  // RTLgym's own order. An unfinished simulation decides nothing. After that, a
  // confirmed failure counts even if another stage could not finish: formal cannot
  // check a design with latches, but the latches are still a defect.
  if (states.includes('unavailable')) verdict = 'unavailable'
  else if (c.simulation.status === 'inconclusive') verdict = 'inconclusive'
  else if (states.includes('failed')) verdict = 'failed'
  else if (states.includes('inconclusive')) verdict = 'inconclusive'
  else if (states.includes('skipped')) verdict = 'skipped'
  else if (
    data.accepted &&
    data.scope === 'exhaustive' &&
    /\bmodule\s+popcount16\b[\s\S]*\bendmodule\b/.test(data.code)
  )
    verdict = 'passed'
  return { ...data, verdict }
}
export function gradeSummary(g: Grade, seq: number, simulated: boolean) {
  return [
    (simulated ? 'SIMULATED · ' : '') + 'popcount16 · ' + g.verdict.toUpperCase() + ' · proposal #' + seq,
    'RTL SHA-256 ' + g.codeHash,
    g.engine,
    ...stages.map((k) => k + ' · ' + g.checks[k].status + ' · ' + g.checks[k].detail),
    g.testEscape ? 'Simulation passed but formal comparison found a mismatch.' : '',
  ]
    .filter(Boolean)
    .join('\n')
}
export const fixtureFor = (c: Config) => c.fixture ?? (c.revisionDemo ? 'bug_width' : 'good_loop')
export function pilotReply(step: string, r: Run) {
  const sample = r.round ? 'good_loop' : fixtureFor(r.config)
  const grade = r.events.findLast((e) => e.type === 'grade')
  const simulated = r.mode === 'demo'
  const record = grade?.grade
  const summary = record
    ? 'RTLgym ' +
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
  const replies: Record<string, string> = {
    manager:
      'Return a combinational popcount16 module. Check 0, one-hot inputs and all 16 bits set. Require exhaustive equivalence.',
    implementer: fixtures[sample],
    reviewer: 'PASS\nThe five-bit accumulator represents all values from 0 through 16.',
    tester: 'Expected by inspection: 0000 → 0, 0001 → 1, FFFF → 16.\n' + summary,
    summary: 'popcount16 · ' + summary,
  }
  return replies[step] ?? 'Scripted specialist response.'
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
