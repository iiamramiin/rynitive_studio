import { z } from 'zod'
import type { Agent, Config, Entry, Run, Verification } from './domain.ts'

// Agents say who works. Steps say what they do, in which order and who corrects it.
// Nothing outside this file may infer a responsibility from an agent's ID or name.
export const jobs = {
  plan: 'Planning',
  design: 'RTL design',
  verification: 'Verification / testbench',
  review: 'Review',
  documentation: 'Documentation',
  summary: 'Summary',
  custom: 'Other work',
} as const
export type Job = keyof typeof jobs
const jobNames = Object.keys(jobs) as [Job, ...Job[]]
export const stepSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,48}$/),
    agent: z.string().min(1).max(41),
    job: z.enum(jobNames),
    // Step IDs. "rtlgym" waits for the recorded checks.
    after: z.array(z.string().max(49)).max(24),
    instructions: z.string().trim().max(2400).optional(),
    // Where a review sends corrections. Without it the review names the faulty work.
    revise: z.string().max(49).optional(),
  })
  .strict()
export type Step = z.infer<typeof stepSchema>
export type Stage = Step | { id: 'rtlgym'; agent: 'rtlgym'; job: 'check'; after: string[] }
export const maxSteps = 24
export const withBench = (v?: Verification) => v === 'led_blinker' || v === 'custom'

// Only this adapter interprets the IDs in projects that predate configurable steps.
const legacy: Record<string, Job> = {
  manager: 'plan',
  implementer: 'design',
  tester: 'verification',
  reviewer: 'review',
}
export function editableSteps(c: Config): Step[] {
  if (c.steps) return c.steps
  return [
    ...c.agents.map((a) => ({ id: a.id, agent: a.id, job: legacy[a.id] ?? 'custom', after: a.after })),
    { id: 'summary', agent: 'manager', job: 'summary', after: c.agents.map((a) => a.id) },
  ]
}
export function depends(steps: Stage[], step: Stage, id: string, seen = new Set<string>()): boolean {
  if (seen.has(step.id)) return false
  seen.add(step.id)
  return step.after.some((parent) => {
    if (parent === id) return true
    const p = steps.find((s) => s.id === parent)
    return !!p && depends(steps, p, id, seen)
  })
}
// The last step whose output RTLGym needs, or would need if it were switched on.
function gate(steps: Step[], v?: Verification) {
  const last = (job: Job) => steps.findLast((s) => s.job === job)
  return v === 'popcount16' ? last('design') : (last('verification') ?? last('design'))
}
export function compile(c: Config): Stage[] {
  const ids = new Set(c.agents.map((a) => a.id))
  if (
    ids.size !== c.agents.length ||
    [...ids].some((id) => ['you', 'app', 'rtlgym'].includes(id) || Object.hasOwn(Object.prototype, id))
  )
    throw Error('Invalid or duplicate agent IDs.')
  let steps = editableSteps(c)
  if (!c.steps) {
    if (Object.keys(legacy).some((id) => !ids.has(id)) || ids.has('summary')) throw Error('Invalid role IDs.')
    for (const a of c.agents)
      if (a.id === 'manager' ? a.after.length : !a.after.length)
        throw Error('Each specialist needs a prerequisite. The manager starts first.')
  }
  const names = new Set(steps.map((s) => s.id))
  if (names.size !== steps.length || names.has('rtlgym'))
    throw Error('Steps need distinct IDs. RTLGym is reserved.')
  const title = (s: Step) =>
    'Step ' +
    (steps.indexOf(s) + 1) +
    ' (' +
    (c.agents.find((a) => a.id === s.agent)?.name ?? 'no agent') +
    ' · ' +
    jobs[s.job] +
    ')'
  for (const s of steps) {
    if (!ids.has(s.agent)) throw Error(title(s) + ' needs an agent.')
    if (new Set(s.after).size !== s.after.length) throw Error('Duplicate prerequisite.')
    if (s.after.some((id) => id !== 'rtlgym' && !names.has(id)))
      throw Error(title(s) + ' waits for a step that no longer exists.')
    if (s.job !== 'review' && s.revise) throw Error('Only a review can set a correction target.')
  }
  const waiting: Stage[] = []
  if (c.verification) {
    const producer = (job: 'design' | 'verification') => {
      const matches = steps.filter((s) => s.job === job)
      if (matches.length !== 1)
        throw Error(
          'RTLGym needs exactly one step with the responsibility "' +
            jobs[job] +
            '". This workflow has ' +
            matches.length +
            '.',
        )
      return matches[0]
    }
    const design = producer('design')
    const input = withBench(c.verification) ? producer('verification') : design
    if (input !== design && !depends(steps, input, design.id))
      throw Error('The testbench must wait for the RTL design. Check the order of the steps.')
    // Always schedule the tool immediately after its last required input.
    waiting.push({ id: 'rtlgym', agent: 'rtlgym', job: 'check', after: [input.id] })
  } else if (steps.some((s) => s.after.includes('rtlgym'))) {
    // Text review only. A step that waits for the checks waits for their input instead.
    const input = gate(steps)
    steps = steps.map((s) =>
      s.after.includes('rtlgym')
        ? {
            ...s,
            after: [
              ...new Set(
                s.after.flatMap((id) =>
                  id !== 'rtlgym' ? [id] : input && input.id !== s.id ? [input.id] : [],
                ),
              ),
            ],
          }
        : s,
    )
  }
  waiting.push(...steps)
  const sorted: Stage[] = []
  const done = new Set<string>()
  while (waiting.length) {
    const i = waiting.findIndex((s) => s.after.every((id) => done.has(id)))
    if (i < 0) throw Error('The steps wait for each other in a cycle. Remove one of the prerequisites.')
    const step = waiting.splice(i, 1)[0]
    done.add(step.id)
    sorted.push(step)
  }
  if (
    !c.steps &&
    (!depends(
      sorted,
      steps.find((s) => s.job === 'review')!,
      'implementer',
    ) ||
      !depends(
        sorted,
        steps.find((s) => s.job === 'verification')!,
        'reviewer',
      ))
  )
    throw Error('Review must follow implementation and testing must follow review.')
  for (const s of steps)
    if (s.job === 'review' && !revisionTarget(sorted, s))
      throw Error(
        s.revise
          ? title(s) + ' sends corrections to a step that does not come before it.'
          : title(s) + ' needs earlier work to review.',
      )
  return sorted
}
export const order = (c: Config) => compile(c).map((s) => s.id)
export function stageFor(steps: Stage[], id: string) {
  const s = steps.find((s) => s.id === id)
  if (!s || s.job === 'check') throw Error('Unknown workflow step.')
  return s
}
export const firstAgent = (c: Config) => compile(c)[0].agent

// Labels a reviewer uses to name the faulty work.
export const defects: Partial<Record<Job, string>> = {
  design: 'RTL defect',
  verification: 'Testbench defect',
  documentation: 'Document defect',
}
export function upstream(steps: Stage[], step: Stage) {
  return steps.filter((s): s is Step => s.job !== 'check' && depends(steps, step, s.id))
}
// Only defer a request to the first test of this work. A second test later
// in the list does not invalidate a testbench already supplied to this review.
export function pendingVerification(steps: Stage[], review: Step) {
  const inputs = upstream(steps, review)
  if (inputs.some((s) => s.job === 'verification') || depends(steps, review, 'rtlgym')) return
  const designs = inputs.filter((s) => s.job === 'design')
  return steps
    .slice(steps.indexOf(review) + 1)
    .find(
      (s) =>
        (s.job === 'verification' || s.job === 'check') &&
        (depends(steps, s, review.id) || designs.some((d) => depends(steps, s, d.id))),
    )
}
// The nearest earlier step with the responsibility that the review names.
export function namedTarget(steps: Stage[], review: Step, text: string) {
  const work = upstream(steps, review)
  const found = (Object.keys(defects) as Job[]).flatMap((job) => {
    const at = text.search(
      new RegExp('^[^\\p{L}\\p{N}\\n]*' + defects[job] + '\\b[^:\\n]{0,3}:\\s*\\S', 'imu'),
    )
    const step = work.findLast((s) => s.job === job)
    return at >= 0 && step ? [{ at, step }] : []
  })
  return found.sort((a, b) => a.at - b.at)[0]?.step
}
export function revisionTarget(steps: Stage[], review: Step, text = ''): Step | undefined {
  const work = upstream(steps, review)
  if (review.revise) return work.find((s) => s.id === review.revise)
  return namedTarget(steps, review, text) ?? work.findLast((s) => s.job === 'design') ?? work.at(-1)
}
// Who needs a result next. Used for routing on the map, never for permissions.
export function recipient(steps: Stage[], id: string) {
  return steps.find((s) => s.after.includes(id))?.agent ?? 'you'
}
export function lastReply(r: Run, step: Stage | undefined) {
  if (!step || step.job === 'check') return undefined
  const matches = r.events.filter(
    (e) =>
      e.type === 'reply' &&
      e.agent === step.agent &&
      (e.stepId === step.id || (!r.config.steps && !e.stepId)),
  )
  // Journals before step IDs reused the planning agent for the final summary.
  if (!r.config.steps && step.job === 'plan') return matches[0]
  if (
    !r.config.steps &&
    step.job === 'summary' &&
    !matches.some((e) => e.stepId === step.id) &&
    r.events.filter((e) => e.type === 'reply' && e.agent === step.agent).length < 2
  )
    return undefined
  return matches.at(-1)
}
export function replyStep(r: Run, e: Entry): Step | undefined {
  const steps = editableSteps(r.config)
  if (e.stepId) return steps.find((s) => s.id === e.stepId)
  return (
    steps.find((s) => s.agent === e.agent && s.job === 'summary' && lastReply(r, s)?.seq === e.seq) ??
    steps.find((s) => s.agent === e.agent)
  )
}
// Stable, readable names for generated files: design, review, review-2.
export function stepName(c: Config, step: Step) {
  if (!c.steps) return step.id
  const same = c.steps.filter((s) => s.job === step.job)
  const i = same.findIndex((s) => s.id === step.id)
  const base = step.job === 'custom' ? 'notes' : step.job
  return i > 0 ? base + '-' + (i + 1) : base
}
export const stepsOf = (c: Config, agent: string) => editableSteps(c).filter((s) => s.agent === agent)

// ---- Editing helpers. The settings dialog changes plans only through these. ----

// Drop prerequisites that another prerequisite already implies.
export function tidy(steps: Step[]): Step[] {
  return steps.map((s) => ({
    ...s,
    after: s.after.filter(
      (id) =>
        !s.after.some((other) => {
          const p = other !== id && steps.find((x) => x.id === other)
          return !!p && depends(steps, p, id)
        }),
    ),
  }))
}
// Make the steps of an older project explicit. Order and dependencies stay the same.
export function explicit(c: Config): Config & { steps: Step[] } {
  if (c.steps) return c as Config & { steps: Step[] }
  const steps = compile({ ...c, verification: undefined }).filter((s): s is Step => s.job !== 'check')
  return { ...c, agents: c.agents.map((a) => ({ ...a, after: [] })), steps: tidy(steps) }
}
// Each step waits for the one above it. With RTLGym on, the step below its input waits for the checks.
export function chain(steps: Step[], v?: Verification): Step[] {
  const input = v && gate(steps, v)
  return steps.map((s, i) => ({
    ...s,
    after: !i ? [] : [input && steps[i - 1] === input ? 'rtlgym' : steps[i - 1].id],
  }))
}
export function isChain(steps: Step[], v?: Verification) {
  const linear = chain(steps, v)
  return steps.every(
    (s, i) => s.after.join() === linear[i].after.join() || (i > 0 && s.after.join() === steps[i - 1].id),
  )
}
export function newId(taken: { id: string }[], base: string) {
  let id = base
  for (let i = 2; taken.some((x) => x.id === id); i++) id = base + '-' + i
  return id
}
// Removing a step hands its prerequisites to the steps that waited for it.
export function withoutStep(steps: Step[], id: string): Step[] {
  const gone = steps.find((s) => s.id === id)
  if (!gone) return steps
  return steps
    .filter((s) => s !== gone)
    .map(({ revise, ...s }) => ({
      ...s,
      ...(revise && revise !== id ? { revise } : {}),
      after: [...new Set(s.after.flatMap((x) => (x === id ? gone.after : [x])))],
    }))
}
type Member = Omit<Agent, 'after' | 'model'> & { jobs: Job[] }
const lead = (jobs: Job[]): Member => ({
  id: 'manager',
  name: 'Manager',
  role: 'Workflow lead',
  prompt: 'Plan the work briefly. Later, judge the results against the task and the recorded evidence.',
  jobs,
})
export const presets: Record<string, { name: string; about: string; team: Member[]; flow: [Job, string][] }> =
  {
    delivery: {
      name: 'Design, verify, review, document',
      about: 'Manager → RTL Designer → DV Engineer → RTLGym → Manager review → Documenter',
      team: [
        lead(['plan', 'review', 'summary']),
        {
          id: 'designer',
          name: 'RTL Designer',
          role: 'RTL design',
          prompt: 'Write a complete, synthesizable design that meets the specification.',
          jobs: ['design'],
        },
        {
          id: 'dv',
          name: 'DV Engineer',
          role: 'Design verification',
          prompt: 'Verify the design with a thorough self-checking testbench, including boundary cases.',
          jobs: ['verification'],
        },
        {
          id: 'documenter',
          name: 'Documenter',
          role: 'Documentation',
          prompt:
            'Write clear documentation for engineers: interface, behavior, verification results and limits.',
          jobs: ['documentation'],
        },
      ],
      flow: [
        ['plan', 'manager'],
        ['design', 'designer'],
        ['verification', 'dv'],
        ['review', 'manager'],
        ['documentation', 'documenter'],
      ],
    },
    inspection: {
      name: 'Review the design before testing',
      about: 'Manager → Implementer → Reviewer → Tester → RTLGym → Manager summary',
      team: [
        lead(['plan', 'summary']),
        {
          id: 'implementer',
          name: 'Implementer',
          role: 'RTL design',
          prompt: 'Supply a concise implementation proposal with a complete code block.',
          jobs: ['design'],
        },
        {
          id: 'reviewer',
          name: 'Reviewer',
          role: 'Design review',
          prompt: 'Check the proposed code against the task. Give precise fixes for defects.',
          jobs: ['review'],
        },
        {
          id: 'tester',
          name: 'Tester',
          role: 'Verification',
          prompt: 'Verify the design with a self-checking testbench, including boundary cases.',
          jobs: ['verification'],
        },
      ],
      flow: [
        ['plan', 'manager'],
        ['design', 'implementer'],
        ['review', 'reviewer'],
        ['verification', 'tester'],
        ['summary', 'manager'],
      ],
    },
  }
// A template normally supplies its own agents. Reusing the team is an explicit
// choice in the editor. Assign by the displayed order without guessing from names.
export function applyPreset(c: Config, key: string, reuseTeam = false): Config {
  const preset = presets[key]
  if (reuseTeam && c.agents.length !== preset.team.length)
    throw Error('The template needs ' + preset.team.length + ' agents to reuse the team.')
  const before = editableSteps(c)
  const agents = preset.team.map(({ jobs: duties, ...a }, i) => {
    if (reuseTeam) return { ...c.agents[i], after: [] }
    const owner = before.find((s) => duties.includes(s.job))?.agent
    const model = c.agents.find((x) => x.id === owner)?.model
    return { ...a, ...(model ? { model } : {}), after: [] }
  })
  const steps: Step[] = []
  for (const [job, member] of preset.flow) {
    const agent = agents[preset.team.findIndex((a) => a.id === member)].id
    steps.push({ id: newId(steps, job), agent, job, after: [] })
  }
  return { ...c, agents, steps: chain(steps, c.verification) }
}

// Only inherited paired workflows have an implicit review before the bench.
// Keep the choice local to a new run. Never change the stored team on load.
export function inheritedAssignments(c: Config) {
  if (c.steps || !withBench(c.verification)) return
  const steps = editableSteps(c)
  return {
    review: steps.find((s) => s.job === 'review')!.agent,
    bench: steps.find((s) => s.job === 'verification')!.agent,
    proposed: c.agents.length === presets.delivery.team.length ? applyPreset(c, 'delivery', true) : undefined,
  }
}

// Changing the verification mode moves RTLGym. A simple chain follows it.
export function withVerification(c: Config, verification: Verification | undefined): Config {
  const steps = c.steps && isChain(c.steps, c.verification) ? chain(c.steps, verification) : c.steps
  return { ...c, verification, ...(steps ? { steps } : {}) }
}
export function addStep(c: Config, agent: string, job: Job = 'custom'): Config {
  const { steps, ...rest } = explicit(c)
  const linear = isChain(steps, c.verification)
  const last = steps.at(-1)
  // Keep a closing summary at the end.
  const at = last?.job === 'summary' ? steps.length - 1 : steps.length
  const step: Step = { id: newId(steps, job === 'custom' ? 'work' : job), agent, job, after: [] }
  if (linear) return { ...rest, steps: chain(steps.toSpliced(at, 0, step), c.verification) }
  if (steps.length) step.after = [steps[0].id]
  const next = steps.toSpliced(at, 0, step)
  if (last?.job === 'summary') next[at + 1] = { ...last, after: [...last.after, step.id] }
  return { ...rest, steps: next }
}
export function addAgent(c: Config): Config {
  const base = explicit(c)
  const agent: Agent = {
    id: newId(c.agents, 'agent'),
    name: 'Agent ' + (c.agents.length + 1),
    role: 'Specialist',
    prompt: 'Check the evidence and report any gaps.',
    after: [],
  }
  return addStep({ ...base, agents: [...base.agents, agent] }, agent.id)
}
// Removing an agent removes its steps too.
export function withoutAgent(c: Config, id: string): Config {
  const { steps: before, ...rest } = explicit(c)
  const linear = isChain(before, c.verification)
  let steps = before
  for (const s of before) if (s.agent === id) steps = withoutStep(steps, s.id)
  return {
    ...rest,
    agents: c.agents.filter((a) => a.id !== id).map((a) => ({ ...a, after: [] })),
    steps: linear ? chain(steps, c.verification) : steps,
  }
}
// The responsibility that represents an agent in the interface.
export const mainJob = (c: Config, agent: string): Job => stepsOf(c, agent)[0]?.job ?? 'custom'
