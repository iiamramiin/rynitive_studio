import { z } from 'zod'
import { operation, type Result } from './project.ts'
import metadata from '../package.json' with { type: 'json' }

export const appName = metadata.productName
export const ledTask =
  'Create a SystemVerilog LED blinker from scratch. Module led_blinker has one-bit inputs clk, rst_n, enable and output led. Integer parameter HALF_PERIOD defaults to 4 and supports positive values including 1. On a rising clock edge a low synchronous reset clears the count and turns the LED off, even when paused. Toggle after exactly HALF_PERIOD enabled edges. Hold count and LED while disabled. Use one clock. Test periods 1, 3 and 4, reset priority, exact timing, pause before a toggle and resume.'
export type Verification = 'popcount16' | 'led_blinker' | 'custom'
export const withBench = (v?: Verification) => v === 'led_blinker' || v === 'custom'
export const taskFor = (c: Config) =>
  c.verification === 'led_blinker' ? ledTask : c.verification === 'popcount16' ? pilotTask : c.task
export const pilotTask =
  'Design a purely combinational SystemVerilog module popcount16(input logic [15:0] x, output logic [4:0] count). Return the number of set bits in x, 0 through 16. No clock, state or testbench. Provide one complete, self-contained module.'

export const id = z.string().uuid()
const name = z.string().trim().min(1).max(48)
const model = z.string().regex(/^gpt-[a-z0-9.-]{1,64}$/, 'Enter a valid model ID starting with gpt-.')
const agent = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,40}$/),
    name,
    role: name,
    prompt: z.string().trim().min(1).max(2400),
    model: model.optional(),
    after: z.array(z.string()).max(8),
  })
  .strict()
export const maxRetries = 10
export const settings = z
  .object({
    name,
    task: z.string().trim().min(1).max(16000),
    agents: z.array(agent).min(4).max(8),
    minutes: z.number().int().min(1).max(120),
    retries: z.number().int().min(0).max(maxRetries),
    manual: z.boolean(),
    revisionDemo: z.boolean(),
    verification: z.enum(['popcount16', 'led_blinker', 'custom']).optional(),
    fixture: z.enum(['good_loop', 'bug_width', 'escape_rare_input']).optional(),
    model,
  })
  .strict()
export type Config = z.infer<typeof settings>
export type Agent = Config['agents'][number]
export type Project = { id: string; folder: string; config: Config }
export const sample =
  'Design a 4-bit synchronous up counter in SystemVerilog. Active-low synchronous reset takes priority over enable. Include wraparound and a short table of expected outputs.'
export function defaults(name: string): Config {
  return {
    name,
    task: sample,
    minutes: 30,
    retries: 1,
    manual: false,
    revisionDemo: false,
    model: 'gpt-6.1-sol',
    agents: [
      {
        id: 'manager',
        name: 'Manager',
        role: 'Workflow lead',
        prompt: 'Plan the work briefly and summarize the evidence at the end.',
        after: [],
      },
      {
        id: 'implementer',
        name: 'Implementer',
        role: 'RTL design',
        prompt: 'Supply a concise implementation proposal with a complete code block.',
        after: ['manager'],
      },
      {
        id: 'reviewer',
        name: 'Reviewer',
        role: 'Design review',
        prompt: 'Check the proposed code against the task. Give precise fixes for defects.',
        after: ['implementer'],
      },
      {
        id: 'tester',
        name: 'Tester',
        role: 'Verification',
        prompt: 'Check the design by inspection. Provide expected test vectors, including boundary cases.',
        after: ['reviewer'],
      },
    ],
  }
}
export function order(c: Config): string[] {
  const all = c.agents.map((a) => a.id),
    done: string[] = []
  const required = ['manager', 'implementer', 'reviewer', 'tester']
  if (
    new Set(all).size !== all.length ||
    required.some((x) => !all.includes(x)) ||
    all.some((x) => ['you', 'app', 'summary', 'rtlgym'].includes(x) || Object.hasOwn(Object.prototype, x))
  )
    throw Error('Invalid role IDs.')
  for (const a of c.agents) {
    if (a.id === 'manager' ? a.after.length : !a.after.length)
      throw Error('Each specialist needs a prerequisite. The manager starts first.')
    if (new Set(a.after).size !== a.after.length) throw Error('Duplicate prerequisite.')
  }
  while (done.length < all.length) {
    const next = c.agents.find((a) => !done.includes(a.id) && a.after.every((x) => done.includes(x)))
    if (!next) throw Error('Dependencies contain a cycle or missing role.')
    done.push(next.id)
  }
  function needs(at: string, source: string): boolean {
    return c.agents.find((a) => a.id === at)!.after.some((x) => x === source || needs(x, source))
  }
  if (!needs('reviewer', 'implementer') || !needs('tester', 'reviewer'))
    throw Error('Review must follow implementation and testing must follow review.')
  if (c.verification)
    done.splice(done.indexOf(withBench(c.verification) ? 'tester' : 'implementer') + 1, 0, 'rtlgym')
  return [...done, 'summary']
}
export type Mode = 'demo' | 'live' | 'pilot'
export const statuses = ['running', 'approval', 'paused', 'failed', 'completed', 'cancelled'] as const
export type Status = (typeof statuses)[number]
export type NodeState = 'idle' | 'running' | 'waiting' | 'completed' | 'failed'
export type EventType =
  | 'start'
  | 'handoff'
  | 'reply'
  | 'message'
  | 'thread'
  | 'turn'
  | 'approval'
  | 'approved'
  | 'paused'
  | 'resumed'
  | 'revision'
  | 'failed'
  | 'cancelled'
  | 'completed'
  | 'tool'
  | 'dispatch'
  | 'pause-request'
  | 'submit'
  | 'grade'
  | 'preflight'
  | 'review-note'
  | 'decision'
export type Entry = {
  seq: number
  time: string
  type: EventType
  source: 'app' | 'demo' | 'codex' | 'rtlgym' | 'fixture'
  from: string
  to: string
  text: string
  status: Status
  agent: string
  state: NodeState
  thread?: string
  turn?: string
  refs?: number[]
  artifact?: string
  grade?: import('./verification.ts').Grade
}
export type Run = {
  recoveryCheck?: boolean
  recoveryDigest?: string
  id: string
  project: string
  mode: Mode
  config: Config
  started: string
  events: Entry[]
  status: Status
  step: number
  round: number
  threads: Record<string, string>
  pending?: { clientId: string; thread: string; turn?: string }
  approved?: boolean
  binding?: string
  handoff?: number
  pauseRequested?: boolean
  // Sequence number of a review whose verdict the owner still has to choose.
  decision?: number
}
export const roleId = (step: string) => (step === 'summary' ? 'manager' : step)
export function modelFor(config: Config, step: string) {
  return config.agents.find((agent) => agent.id === roleId(step))?.model ?? config.model
}
export const graderLabel = (grade: NonNullable<Entry['grade']>) =>
  'Grader version: ' + (grade.graderVersion ?? 'not recorded')
// Display a fallback on historical entries without rewriting their journals.
export function eventText(event: Entry, events: Entry[]) {
  const grade =
    event.grade ??
    (event.type === 'completed' && event.refs?.length ? events[event.refs[0] - 1]?.grade : undefined)
  if (!grade || event.text.includes(graderLabel(grade))) return event.text
  return event.text + '\n' + graderLabel(grade)
}
export const label = (c: Config, x: string) =>
  c.agents.find((a) => a.id === x)?.name ?? ({ you: 'You', app: appName, rtlgym: 'RTLGym' }[x] || x)
export function edges(events: Entry[]) {
  return events.filter(
    (e) => e.from !== e.to && ['handoff', 'reply', 'message', 'submit', 'grade'].includes(e.type),
  )
}
export function statusOf(run: Run | undefined, id: string): NodeState {
  return run?.events.findLast((e) => e.agent === id)?.state ?? 'idle'
}
export type Session = {
  renewedAt?: string
  signed: boolean
  allowed: boolean
  registered: boolean
  secure: boolean
  connecting: boolean
}
export type Snapshot = {
  generated?: { project: string; revision: string; files: string[]; notice: string }
  projects: Project[]
  runs: Array<Pick<Run, 'id' | 'project' | 'started' | 'mode' | 'status'>>
  current?: Run
  active?: string
  session: Session
  notice?: string
  stream?: string
}
export const actions = z.discriminatedUnion('op', [
  z.object({ op: z.literal('checkRecovery'), project: id }).strict(),
  z.object({ op: z.literal('workspace'), project: id, action: operation }).strict(),
  z.object({ op: z.literal('create'), name }),
  z.object({ op: z.literal('save'), project: id, config: settings }),
  z.object({ op: z.literal('open'), project: id, run: id.optional() }),
  z.object({ op: z.literal('start'), project: id, mode: z.enum(['demo', 'live', 'pilot']) }),
  z.object({ op: z.enum(['approve', 'cancel', 'resume', 'report', 'pause']), run: id }),
  z.object({ op: z.literal('decide'), run: id, verdict: z.enum(['PASS', 'REVISE']) }).strict(),
  z.object({ op: z.literal('import'), project: id }),
  z.object({ op: z.enum(['auth', 'logout', 'usage', 'load', 'cancelAuth']) }),
])
export type Action = z.infer<typeof actions>
export type Bridge = {
  console: {
    start: (project: string, ended: (code: number) => void) => Promise<string>
    close: () => void
    focus: () => void
    clear: () => void
  }
  call: (a: Action) => Promise<{ error?: string; text?: string; snapshot?: Snapshot; work?: Result }>
  subscribe: (fn: (s: Snapshot) => void) => () => void
}
