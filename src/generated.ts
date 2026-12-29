import fs from 'node:fs'
import { type Entry, type Project, type Run, type Snapshot, withBench } from './domain.ts'
import { compile, lastReply, replyStep, stepName, type Stage } from './plan.ts'
import { proposals } from './project.ts'
import { Sources, hash } from './sources.ts'
import { atomic } from './safety.ts'
import { sourceBlock } from './verification.ts'

type Output = { file: string; content: string }
type Owner = { hash: string; started: string; mode: Run['mode']; run: string }
const removed = /\[(?:(?:private key|credential|token) )?removed\]/i

// Pick names locally. Never use a suggested path, shell fence, streaming chunk,
// quoted review snippet or incomplete module as a project write.
function sources(r: Run, e: Entry): Output[] {
  const task = r.config.verification
  if (e.type === 'grade' && e.grade?.task === 'popcount16')
    return [{ file: 'popcount16.sv', content: e.grade.code }]
  if (e.type !== 'reply') return []
  const stage = replyStep(r, e)
  if (!stage) return []
  const name = stepName(r.config, stage)
  if (stage.job === 'documentation') return [{ file: name + '.md', content: documentText(e.text) + '\n' }]
  if (!['design', 'verification', 'custom'].includes(stage.job)) return []
  const top = task === 'custom' ? 'project_top' : task
  if (withBench(task) && stage.job !== 'custom') {
    const module = (stage.job === 'verification' ? 'tb_' : '') + top
    const content = sourceBlock(e.text)
    const matches = new RegExp('\\bmodule\\s+' + module + '\\b').test(content)
    return [{ file: module + '.sv', content: matches ? content : '' }]
  }
  const result: Output[] = []
  for (const p of proposals(r, e)) {
    if (!p.file || !p.content) continue
    const ext = p.file.split('.').at(-1)!
    // Match the case-insensitive ownership index before selecting a destination.
    // Preserve the submitted spelling inside the separately saved source.
    const file = p.file.toLowerCase()
    const quoted =
      !!task &&
      ((file === top + '.sv' && stage.job !== 'design') ||
        (file === 'tb_' + top + '.sv' && stage.job !== 'verification'))
    const named = ['sv', 'v', 'vhd'].includes(ext) && !p.file.startsWith('proposal.') && !quoted
    result.push({ file: named ? p.file : name + '-' + (p.origin.block + 1) + '.' + ext, content: p.content })
  }
  return result
}

function documentText(text: string) {
  return text.match(/^```(?:markdown|md)\s*\n([\s\S]*?)\n```\s*$/i)?.[1] ?? text
}
function projectReport(r: Run, problems: string[]) {
  const last = r.events.at(-1)!
  const steps = compile(r.config)
  const latest = (job: Stage['job']) =>
    lastReply(
      r,
      steps.find((s) => s.job === job),
    )
  const grade = r.events.findLast((e) => e.type === 'grade')
  const lines = [
    '# ' + r.config.name + ' · Run report',
    '',
    (r.mode === 'demo' ? 'Demo · simulated' : r.mode === 'pilot' ? 'Pilot · scripted agents' : 'Live') +
      ' · ' +
      r.status +
      ' · ' +
      r.started,
    '',
    'Corrections used: ' + r.round + ' of ' + r.config.retries,
  ]
  if (problems.length) lines.push('', '## File notices', '', ...problems.map((s) => '- ' + s))
  if (['failed', 'cancelled', 'paused'].includes(last.type)) lines.push('', last.text)
  if (r.config.verification) {
    lines.push('', '## RTLGym', '')
    const current =
      grade?.refs?.[0] === latest('design')?.seq &&
      (!withBench(r.config.verification) || grade?.refs?.[1] === latest('verification')?.seq)
    if (grade?.grade && current)
      lines.push(
        'Recorded submission · grade #' + grade.seq,
        '',
        ...grade.text.split('\n').map((s) => '    ' + s),
      )
    else lines.push('No RTLGym grade recorded for the current revision.')
  } else lines.push('', 'Text review only. No RTLGym checks.')
  for (const step of steps) {
    const reply = lastReply(r, step)
    if (!reply || step.job === 'check') continue
    // While correcting a prerequisite do not label an older downstream
    // review or document as belonging to the new proposal.
    if (
      step.after.some((id) => {
        const parent = steps.find((s) => s.id === id)
        const entry = parent?.job === 'check' ? grade : lastReply(r, parent)
        return entry && entry.seq > reply.seq
      })
    )
      continue
    const a = r.config.agents.find((x) => x.id === step.agent)!
    if (step.job === 'review') {
      lines.push('', '## Review · ' + a.name, '', reply.text)
      const note = r.events.findLast((e) => e.type === 'review-note' && e.refs?.includes(reply.seq))
      if (note) lines.push('', note.text)
    } else if (step.job === 'summary')
      lines.push('', '## ' + a.name + ' summary', '', documentText(reply.text))
    else if (
      step.job === 'documentation' ||
      (step.job === 'custom' &&
        (/report|document|writer/i.test(a.name + ' ' + a.role) || /^```(?:md|markdown)\b/i.test(reply.text)))
    )
      lines.push('', '## ' + a.name, '', documentText(reply.text))
  }
  return lines.join('\n').replaceAll('\r\n', '\n') + '\n'
}

// Ownership lives outside the project. The journal is the source of truth.
// Failure to export must never replay a paid turn or change a verification result.
export class GeneratedFiles {
  update?: Snapshot['generated']
  private problems = new Map<string, string>()
  private updatedFiles = new Set<string>()
  private current?: string
  constructor(
    private index: string,
    private protectedDirs: string[],
  ) {}

  publish(project: Project, r: Run, e: Entry) {
    if (e.type === 'start') this.update = undefined
    // Startup may record an interrupted run as paused. Opening Studio must
    // never cause an old run to publish files into a user's current folder.
    if (e.type === 'paused' && r.id !== this.current) return
    if (
      r.recoveryCheck ||
      r.project !== project.id ||
      !['reply', 'grade', 'completed', 'failed', 'cancelled', 'paused'].includes(e.type)
    )
      return
    if (r.id !== this.current) {
      this.problems.clear()
      this.updatedFiles.clear()
      this.current = r.id
    }
    try {
      const items = sources(r, e)
      if (e.type === 'reply' && replyStep(r, e)?.job === 'plan') return
      if (e.type === 'paused' && !r.events.some((x) => x.type === 'reply')) return
      const files = new Sources(project.folder, this.protectedDirs)
      const owned: Record<string, Owner> = fs.existsSync(this.index)
        ? JSON.parse(fs.readFileSync(this.index, 'utf8'))
        : {}
      this.problems.delete('folder')
      const write = (file: string, content: string) => {
        const key = hash(project.id + '\n' + project.folder + '\n' + file.toLowerCase())
        const prior = owned[key]
        const doc = files.read(file, true)
        if (
          doc.version !== null &&
          (!prior ||
            prior.hash !== doc.version ||
            (prior.mode === 'live' && r.mode !== 'live') ||
            (prior.run !== r.id && prior.started >= r.started))
        )
          return false
        const same = doc.content === content && doc.version !== null
        if (same && prior?.run === r.id) return true
        const saved = same ? doc : files.save(doc, content)
        if (!same) this.updatedFiles.add(file)
        owned[key] = { hash: saved.version!, mode: r.mode, started: r.started, run: r.id }
        atomic(this.index, JSON.stringify(owned))
        return true
      }
      const publish = ({ file, content }: Output) => {
        try {
          if (
            !content.trim() ||
            (!file.endsWith('.md') && removed.test(content)) ||
            (/\.s?v$/i.test(file) && !/\bmodule\s+\w+[\s\S]*\bendmodule\b/.test(content))
          ) {
            this.problems.set(file, 'Skipped incomplete or redacted source ' + file + '.')
            return
          }
          if (write(file, content)) {
            this.problems.delete(file)
            return
          }
          const alternative = file.replace(/(\.[^.]+)$/, '.generated$1')
          this.problems.set(
            file,
            write(alternative, content)
              ? 'Kept ' + file + '. Saved the new version as ' + alternative + '.'
              : 'Kept both versions of ' + file + '. Review the new reply in the timeline.',
          )
        } catch {
          this.problems.set(file, 'Could not save ' + file + '. Check the project folder and run history.')
        }
      }
      for (const item of items) publish(item)
      publish({ file: 'report.md', content: projectReport(r, [...this.problems.values()]) })
    } catch {
      this.problems.set('folder', 'Automatic save unavailable. Check the project folder and run history.')
    }
    this.update = {
      project: r.project,
      revision: r.id + '-' + e.seq,
      files: [...this.updatedFiles],
      notice: [...this.problems.values()].join(' '),
    }
  }
}
