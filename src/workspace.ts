import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { type Project, type Run } from './domain.ts'
import { proposals, type Review, type Result, type Operation, type Origin } from './project.ts'
import { ProjectError, Sources, hash } from './sources.ts'
import { prepareCommand, runCommand } from './terminal.ts'
import { redact } from './safety.ts'

type Pending = {
  project: string
  folder: string
  review: Review
  origin?: Origin
  digest: string
  expires: number
}
export class Workspace {
  private pending?: Pending
  private running?: { ticket: string; project: string; ctrl: AbortController }
  get busy() {
    return !!this.running
  }
  clear() {
    this.pending = undefined
  }
  shutdown() {
    this.clear()
    this.running?.ctrl.abort()
  }
  constructor(
    private log: string,
    private approve: (message: string, detail: string) => boolean,
    private protectedDirs: string[] = [],
  ) {}
  private record(p: Pending, outcome: string) {
    const { original, command, ticket } = p.review
    const row = {
      time: new Date().toISOString(),
      project: p.project,
      ticket,
      origin: p.origin,
      action: command ? command.split(' ')[0] : original?.version ? 'replace' : 'create',
      before: original?.version,
      reviewed: p.digest,
      outcome,
    }
    fs.appendFileSync(this.log, JSON.stringify(row) + '\n', { mode: 0o600, flush: true })
  }
  async handle(project: Project, action: Operation, run?: Run, blocked = false): Promise<Result> {
    if (action.kind === 'stop') {
      if (this.running?.ticket !== action.ticket || this.running.project !== project.id)
        throw new ProjectError('No matching command is running.')
      this.running.ctrl.abort()
      return {}
    }
    const files = new Sources(project.folder, this.protectedDirs)
    if (action.kind === 'list') return { listing: files.list(action.dir) }
    if (action.kind === 'read') return { doc: files.read(action.file) }
    if (this.running) throw new ProjectError('Finish the running command first.')
    if ('ticket' in action) {
      const p = this.pending
      if (
        !p ||
        p.project !== project.id ||
        p.folder !== project.folder ||
        p.review.ticket !== action.ticket ||
        p.expires < Date.now()
      )
        throw new ProjectError('Review expired or project changed. Preview again.')
      this.clear()
      if (action.kind === 'reject') {
        this.record(p, 'rejected')
        return { cancelled: true }
      }
      if (blocked)
        throw new ProjectError('Finish the active run before applying changes or running commands.')
      const { original, content, command, by } = p.review
      const description = original
        ? original.version
          ? 'Replace the entire file'
          : 'Create a new file'
        : 'Run this read-only command'
      const detail = [
        by,
        project.folder,
        original?.file ?? command,
        '',
        original
          ? 'Full replacement · ' +
            files.bytes(original, content).length +
            ' bytes. Review the complete change in Studio first.'
          : 'Read-only PowerShell on the reviewed project snapshot. No output is sent to agents.',
        'Review SHA-256 ' + p.digest,
      ].join('\n')
      if (!this.approve(description + '?', detail)) {
        this.record(p, 'declined')
        return { cancelled: true }
      }
      this.record(p, 'approved')
      let result: Result
      try {
        if (original && content !== undefined) result = { doc: files.save(original, content) }
        else if (command) {
          const checked = prepareCommand(files, command)
          if (checked.fingerprint !== p.digest)
            throw new ProjectError('Input changed. Review this command again.')
          const ctrl = new AbortController()
          this.running = { project: project.id, ticket: action.ticket, ctrl }
          try {
            result = { output: await runCommand(project.folder, checked.data, ctrl.signal) }
          } finally {
            this.running = undefined
          }
        } else throw new ProjectError('Invalid review.')
      } catch (e) {
        this.record(p, 'failed')
        throw e
      }
      try {
        this.record(p, original ? 'saved' : 'completed')
      } catch {
        throw new ProjectError(
          'Action completed but the audit record failed. Check the file before retrying.',
        )
      }
      return result
    }
    if (blocked) throw new ProjectError('Finish the active run before reviewing changes or commands.')
    this.clear()
    const origin = 'origin' in action ? action.origin : undefined
    const event =
      origin && run?.id === origin.run && run.project === project.id ? run.events[origin.seq - 1] : undefined
    const suggestion =
      origin && event && event.seq === origin.seq ? proposals(run, event)[origin.block] : undefined
    if (origin && !suggestion)
      throw new ProjectError('Choose a suggestion from the selected project and run.')
    const review: Review = { ticket: randomUUID(), by: redact(suggestion?.by ?? 'You') }
    let digest: string
    if (action.kind === 'edit' || action.kind === 'propose') {
      const original = files.read(action.file, true)
      if (action.kind === 'edit' && original.version !== action.version)
        throw new ProjectError('File changed on disk or already exists. Open it and review again.')
      const content = action.kind === 'edit' ? action.content : suggestion?.content
      if (content === undefined || (origin && (!content.trim() || /\[.*removed\]/i.test(content))))
        throw new ProjectError('Choose a complete source proposal without redactions.')
      if (original.version && original.content === content && origin) return { doc: original }
      if (original.version && original.content === content)
        throw new ProjectError('This file already matches the proposed text.')
      review.original = original
      review.content = content
      digest = hash(files.bytes(original, content))
    } else {
      const command = action.kind === 'command' ? action.command.trim() : suggestion?.command
      if (!command) throw new ProjectError('Select a supported command.')
      review.command = command
      digest = prepareCommand(files, command).fingerprint
    }
    this.pending = {
      project: project.id,
      folder: project.folder,
      review,
      origin,
      digest,
      expires: Date.now() + 600000,
    }
    return { review }
  }
}
