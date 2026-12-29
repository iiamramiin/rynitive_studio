import fs from 'node:fs'
import path from 'node:path'
import { atomic, clean, redact } from './safety.ts'
import { gradeSummary } from './verification.ts'
import { GeneratedFiles } from './generated.ts'
import {
  type Entry,
  type Project,
  type Run,
  appName,
  eventText,
  id,
  order,
  settings,
  statuses,
  label,
  defaults,
  type Config,
} from './domain.ts'

export function markdown(r: Run) {
  const literal = (s: string) =>
    s
      .split('\n')
      .map((l) => '    ' + l)
      .join('\n')
  return [
    `# ${appName} execution report`,
    '',
    r.mode === 'pilot'
      ? '**Local Pilot · scripted roles, real checks only when recorded by RTLGym**'
      : r.mode === 'demo'
        ? '**DEMO · simulated activity only**'
        : '**Live mode · ChatGPT plan**',
    '',
    literal(
      [
        r.config.name,
        r.started,
        r.id,
        r.status,
        ...(r.mode !== 'live'
          ? ['Model: scripted']
          : r.config.agents.some((agent) => agent.model)
            ? r.config.agents.map((agent) => agent.name + ' model: ' + (agent.model ?? r.config.model))
            : ['Model: ' + r.config.model]),
      ].join('\n'),
    ),
    '',
    '## Task',
    '',
    literal(r.config.task),
    '',
    '## Transcript',
    '',
    'All times are UTC. Handoffs are assembled by the app. Reply destinations indicate routing. ' +
      (r.config.verification && r.mode !== 'demo'
        ? 'Only RTLGym grade events record local measurements.'
        : 'No shell or simulator execution.'),
    '',
    ...r.events.flatMap((e) => [
      '### ' + e.seq + ' · ' + e.type + ' · ' + e.time,
      '',
      literal(
        [
          label(r.config, e.from) + ' → ' + label(r.config, e.to),
          (e.source === 'rtlgym' ? 'RTLGym' : e.source) +
            ' / ' +
            e.status +
            ' / ' +
            (e.agent === 'rtlgym' ? 'RTLGym' : e.agent) +
            ' ' +
            e.state,
          e.thread && 'Thread ' + e.thread,
          e.turn && 'Turn ' + e.turn,
          e.refs?.length && 'Inputs ' + e.refs.join(', '),
          e.artifact,
        ]
          .filter(Boolean)
          .join('\n'),
      ),
      '',
      literal(eventText(e, r.events)),
      '',
      ...(e.grade ? ['Extracted candidate · ' + e.grade.codeHash, '', literal(e.grade.code), ''] : []),
      ...(e.grade?.bench
        ? ['Testbench source · ' + e.grade.bench.codeHash, '', literal(e.grade.bench.code), '']
        : []),
    ]),
  ].join('\n')
}

// 0.4.0 validates project.config strictly at startup. Keep optional overrides
// beside it in the project list. Run journals retain the exact model snapshot.
type SavedProject = Project & {
  workflow?: Pick<Config, 'steps' | 'agents'>
  agentModels?: Record<string, string>
  correctionRetries?: number
}
function projectForDisk(p: Project): SavedProject {
  const agentModels: Record<string, string> = {}
  const agents = p.config.agents.map(({ model, ...agent }) => {
    if (model) agentModels[agent.id] = model
    return agent
  })
  const saved: SavedProject = { ...p, config: { ...p.config, agents } }
  if (p.config.steps) {
    saved.workflow = { steps: p.config.steps, agents: p.config.agents }
    delete saved.config.steps
    // Version 0.4.0 only understands its original four roles.
    saved.config.agents = defaults(p.config.name).agents
  } else if (Object.keys(agentModels).length) saved.agentModels = agentModels
  if (p.config.retries > 3) {
    saved.correctionRetries = p.config.retries
    saved.config.retries = 3
  }
  return saved
}

export class Store {
  projects: Project[] = []
  runs: Run[] = []
  warning = ''
  readonly generated: GeneratedFiles
  constructor(
    readonly dir: string,
    protectedDirs: string[] = [dir],
  ) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.generated = new GeneratedFiles(path.join(dir, 'generated.json'), protectedDirs)
    const f = path.join(dir, 'projects.json')
    if (fs.existsSync(f)) {
      const saved: SavedProject[] = JSON.parse(fs.readFileSync(f, 'utf8'))
      this.projects = saved.map(({ workflow, agentModels, correctionRetries, ...p }) => {
        id.parse(p.id)
        if (workflow) {
          p.config.agents = workflow.agents
          p.config.steps = workflow.steps
        }
        if (correctionRetries !== undefined) p.config.retries = correctionRetries
        if (agentModels !== undefined) {
          if (!agentModels || typeof agentModels !== 'object' || Array.isArray(agentModels))
            throw Error('Invalid project model settings.')
          for (const agent of p.config.agents)
            if (Object.hasOwn(agentModels, agent.id)) agent.model = agentModels[agent.id]
        }
        // Parsed settings keep one key order, so a reopened project still matches its runs.
        const config = settings.parse(p.config)
        order(config)
        return { ...p, config }
      })
    }
    const skipped: string[] = []
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl'))) {
      // One unreadable run must not hide the others. Leave the file as it is.
      try {
        this.load(file)
      } catch {
        skipped.push(file)
      }
    }
    if (skipped.length)
      this.warning = [
        this.warning,
        'Skipped damaged or newer run files, left unchanged: ' + skipped.join(', ') + '.',
      ]
        .filter(Boolean)
        .join(' ')
    this.runs.sort((a, b) => b.started.localeCompare(a.started))
  }
  private load(file: string) {
    const fileId = id.parse(file.slice(0, -6))
    const full = path.join(this.dir, file),
      data = fs.readFileSync(full)
    const end = data.lastIndexOf(10) + 1
    const events: Entry[] = []
    let last: Run | undefined
    if (end)
      for (const line of data
        .subarray(0, end - 1)
        .toString()
        .split('\n')) {
        const { state, event, config } = JSON.parse(line)
        if (state.id !== fileId || event.seq !== events.length + 1)
          throw Error('Run history failed integrity checks.')
        events.push(event)
        last = { ...state, config: config ?? last?.config, events } as Run
      }
    if (last) {
      order(settings.parse(last.config))
      if (!statuses.includes(last.status) || !Number.isInteger(last.step)) throw Error('Unknown run state.')
    }
    // Repair a torn last line only after everything before it was accepted.
    if (end !== data.length) {
      fs.copyFileSync(full, full + '.torn-' + Date.now())
      fs.truncateSync(full, end)
      this.warning = 'Recovered an incomplete journal write. Review the last event before resuming.'
    }
    if (last) {
      this.runs.push(last)
      this.report(last)
    }
  }
  save(p: Project) {
    id.parse(p.id)
    p = { ...p, config: settings.parse(clean(p.config)) }
    order(p.config)
    const i = this.projects.findIndex((x) => x.id === p.id)
    const list = [...this.projects]
    list[i === -1 ? list.length : i] = p
    atomic(path.join(this.dir, 'projects.json'), JSON.stringify(list.map(projectForDisk), null, 2))
    this.projects = list
  }
  file(r: Run, extension: string) {
    return path.join(this.dir, id.parse(r.id) + extension)
  }
  report(r: Run) {
    try {
      atomic(this.file(r, '.md'), markdown(r))
    } catch {
      this.warning =
        'Cannot update Markdown report. Check disk space and permissions, then reopen the report.'
    }
  }
  append(
    r: Run,
    entry: Omit<Entry, 'seq' | 'time' | 'status'>,
    patch: Partial<Omit<Run, 'events' | 'config' | 'id' | 'project' | 'mode'>> = {},
  ) {
    const { events, config, ...state } = { ...r, ...patch }
    const event: Entry = clean({
      ...entry,
      seq: events.length + 1,
      time: new Date().toISOString(),
      status: state.status,
    })
    // Render from the filtered evidence. In prompts, preserve only the exact
    // recorded grade and continue filtering all surrounding prose.
    if (event.grade && event.refs?.length) {
      event.text = gradeSummary(event.grade, event.refs[0], r.mode === 'demo')
    } else if (event.type === 'handoff' || event.type === 'approval') {
      const evidence = event.refs?.map((seq) => events[seq - 1]).find((e) => e?.grade)?.text
      if (evidence)
        event.text = entry.text
          .split(evidence)
          .map((s) => redact(s))
          .join(evidence)
    }
    const frame = { state, event, config: events.length ? undefined : config }
    fs.appendFileSync(this.file(r, '.jsonl'), JSON.stringify(frame) + '\n', { mode: 0o600, flush: true })
    Object.assign(r, state)
    if (!events.length) this.runs.unshift(r)
    events.push(event)
    const project = this.projects.find((p) => p.id === r.project)
    if (project) this.generated.publish(project, r, event)
    this.report(r)
  }
}
