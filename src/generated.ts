import fs from 'node:fs'
import { type Entry, type Project, type Run, type Snapshot, withBench } from './domain.ts'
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
  if (e.type !== 'reply' || e.agent === 'manager' || e.agent === 'reviewer') return []
  if (withBench(task) && (e.agent === 'implementer' || e.agent === 'tester')) {
    const top = task === 'custom' ? 'project_top' : 'led_blinker'
    const name = (e.agent === 'tester' ? 'tb_' : '') + top
    const content = sourceBlock(e.text)
    const matches = new RegExp('\\bmodule\\s+' + name + '\\b').test(content)
    return [{ file: name + '.sv', content: matches ? content : '' }]
  }
  const result: Output[] = []
  for (const p of proposals(r, e)) {
    if (!p.file || !p.content) continue
    const content = p.content
    const ext = p.file.split('.').at(-1)!
    const hdl = ['sv', 'v', 'vhd'].includes(ext)
    const file =
      hdl && !p.file.startsWith('proposal.') ? p.file : e.agent + '-' + (p.origin.block + 1) + '.' + ext
    result.push({ file, content })
  }
  return result
}

function documentText(text: string) {
  return text.match(/^```(?:markdown|md)\s*\n([\s\S]*?)\n```\s*$/i)?.[1] ?? text
}
function projectReport(r: Run, problems: string[]) {
  const last = r.events.at(-1)!
  const latest = (id: string) => r.events.findLast((e) => e.type === 'reply' && e.agent === id)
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
  const review = latest('reviewer')
  if (review && review.seq > (latest('implementer')?.seq ?? 0)) {
    lines.push('', '## Design review', '', review.text)
    const note = r.events.findLast((e) => e.type === 'review-note' && e.refs?.includes(review.seq))
    if (note) lines.push('', note.text)
  }
  if (r.config.verification) {
    lines.push('', '## RTLGym', '')
    const current =
      grade?.refs?.[0] === latest('implementer')?.seq &&
      (!withBench(r.config.verification) || grade?.refs?.[1] === latest('tester')?.seq)
    if (grade?.grade && current)
      lines.push(
        'Recorded submission · grade #' + grade.seq,
        '',
        ...grade.text.split('\n').map((s) => '    ' + s),
      )
    else lines.push('No RTLGym grade recorded for the current revision.')
  } else lines.push('', 'Text review only. No RTLGym checks.')
  for (const a of r.config.agents) {
    const reply = latest(a.id)
    if (!reply) continue
    if (a.id === 'manager') {
      if (r.events.some((e) => e.type === 'reply' && e.agent === 'manager' && e.seq < reply.seq))
        lines.push('', '## Manager summary', '', documentText(reply.text))
    } else if (
      !['implementer', 'reviewer', 'tester'].includes(a.id) &&
      (/report|document|writer/i.test(a.name + ' ' + a.role) || /^```(?:md|markdown)\b/i.test(reply.text))
    ) {
      lines.push('', '## ' + a.name, '', documentText(reply.text))
    }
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
      if (
        e.type === 'reply' &&
        !items.length &&
        (e.agent === 'reviewer' ||
          (e.agent === 'manager' &&
            !r.events.some((x) => x.seq < e.seq && x.agent === 'manager' && x.type === 'reply')))
      )
        return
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
            (file !== 'report.md' && removed.test(content)) ||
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
