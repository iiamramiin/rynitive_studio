import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  CodeXml,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  RefreshCw,
  Save,
  ShieldCheck,
  Square,
  Terminal,
  X,
  GitPullRequest,
  Maximize2,
  Minimize2,
  SquareTerminal,
} from 'lucide-react'
import {
  proposals,
  type Proposal,
  type Listing,
  type Operation,
  type Review,
  type DocumentState,
} from '../src/project'
import type { Project, Run, Snapshot } from '../src/domain'
import { SourceEditor, Diff } from './source-editor'
import '../vendor/@xterm/xterm/css/xterm.css'
import './workspace.css'

const parent = (file: string) => file.split('/').slice(0, -1).join('/')
const blank = (file: string): DocumentState => ({ file, version: null, content: '', bom: false, eol: 'LF' })
export function ProjectFiles({
  project,
  run,
  generated,
  initial,
  close,
  blocked,
}: {
  project: Project
  run?: Run
  generated?: Snapshot['generated']
  initial?: Proposal
  close: () => void
  blocked: boolean
}) {
  const [dir, directory] = useState(''),
    [files, update] = useState<Listing[]>([])
  const [doc, open] = useState<DocumentState>(),
    [value, edit] = useState(''),
    [review, show] = useState<Review>()
  const [proposal, choose] = useState<Proposal | undefined>(initial?.file ? initial : undefined)
  const [target, path] = useState<string | undefined>(initial?.file)
  const [command, input] = useState('Get-Location'),
    [consoleOpen, toggle] = useState(true)
  const [output, print] = useState(''),
    [error, warn] = useState(''),
    [status, note] = useState('Local only')
  const [busy, wait] = useState(false),
    [executing, job] = useState(''),
    terminal = useRef<HTMLPreElement>(null)
  const running = useRef(false)
  const [personal, switchPanel] = useState(false)
  const [expanded, expand] = useState(false)
  const [shell, state] = useState<'idle' | 'starting' | 'running' | 'ended'>('idle')
  const [shellMessage, message] = useState('')
  const [launch, start] = useState(0)
  const dirty = !!doc && (doc.version === null || doc.content !== value)
  const ideas = run?.events.flatMap((e) => proposals(run, e)).reverse() ?? []
  const canLeave = () => !dirty || window.confirm('Discard your unsaved source changes?')
  const join = (name: string) => (dir ? dir + '/' + name : name)
  const freeze = busy || !!review || shell === 'starting'
  useEffect(() => () => window.desk.console.close(), [])
  useEffect(() => {
    if (!launch) return
    state('starting')
    message('')
    void window.desk.console
      .start(project.id, (code) => {
        state('ended')
        message(
          code === -1 ? 'PowerShell could not start. Check the installation.' : 'Exited with code ' + code,
        )
      })
      .then((error) => {
        if (error) {
          state('idle')
          message(error)
        } else state((s) => (s === 'starting' ? 'running' : s))
      })
      .catch(() => {
        window.desk.console.close()
        state('idle')
        message('PowerShell could not open. Check the installation.')
      })
  }, [launch, project.id])
  useEffect(() => {
    if (personal && consoleOpen && shell === 'running') window.desk.console.focus()
  }, [personal, consoleOpen, shell])
  function interactive() {
    switchPanel(true)
    if (shell === 'idle' || shell === 'ended') start((n) => n + 1)
    else window.desk.console.focus()
  }
  function endShell() {
    if (shell === 'running' && !window.confirm('End PowerShell and its running commands?')) return false
    window.desk.console.close()
    state('idle')
    message('')
    switchPanel(false)
    expand(false)
    return true
  }
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (dirty || shell === 'running') {
        e.preventDefault()
        e.returnValue = true
      }
    }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [dirty, shell])
  useEffect(() => {
    if (terminal.current) terminal.current.scrollTop = terminal.current.scrollHeight
  }, [output, consoleOpen, personal])

  async function request(action: Operation) {
    if (running.current) return
    running.current = true
    wait(true)
    warn('')
    note('')
    try {
      const result = await window.desk.call({ op: 'workspace', project: project.id, action })
      if (result.error || !result.work) {
        warn(result.error ?? 'No response. Reopen Project files.')
        return
      }
      const { work } = result
      if (work.listing && action.kind === 'list') {
        directory(action.dir)
        update(work.listing)
      }
      if (work.doc) {
        open(work.doc)
        edit(work.doc.content)
        choose(undefined)
        path(undefined)
        note(
          action.kind === 'accept'
            ? 'Saved and verified'
            : action.kind === 'propose'
              ? 'Already saved'
              : 'Local only',
        )
      }
      if (work.review) show(work.review)
      if (work.cancelled) note('Cancelled · no changes')
      if (work.output !== undefined) {
        print((s) =>
          (s + 'PS > ' + review?.command + '\n' + (work.output?.trimEnd() || '(empty)') + '\nExit 0\n').slice(
            -65000,
          ),
        )
        note('Command finished')
      }
      return work
    } catch {
      warn('Studio lost its connection. Check the file before retrying.')
    } finally {
      running.current = false
      wait(false)
    }
  }
  const list = (dir: string) => request({ kind: 'list', dir })
  useEffect(() => {
    void list('').then(() => {
      if (initial?.command) void request({ kind: 'suggestion', origin: initial.origin })
    })
  }, [])
  // Refresh in the background without interrupting an edit, review or terminal.
  const refreshed = useRef(generated?.revision)
  useEffect(() => {
    if (!generated || generated.project !== project.id || refreshed.current === generated.revision || busy)
      return
    const { revision, files: changed } = generated
    let stale = false
    async function refresh() {
      const listing = await window.desk.call({
        op: 'workspace',
        project: project.id,
        action: { kind: 'list', dir },
      })
      if (stale) return
      if (listing.work?.listing) update(listing.work.listing)
      if (listing.error) warn(listing.error)
      if (doc && !dirty && !proposal && !review && changed.includes(doc.file)) {
        const result = await window.desk.call({
          op: 'workspace',
          project: project.id,
          action: { kind: 'read', file: doc.file },
        })
        if (stale) return
        if (result.work?.doc && result.work.doc.version !== doc.version) {
          open(result.work.doc)
          edit(result.work.doc.content)
          note('Updated by workflow')
        }
      }
      refreshed.current = revision
    }
    void refresh().catch(() => {
      if (!stale) warn('Could not refresh the project. Use Refresh files.')
    })
    return () => {
      stale = true
    }
  }, [generated?.revision, project.id, dir, busy, doc, dirty, proposal, review])
  function save() {
    if (doc && dirty && !freeze && !blocked)
      void request({ kind: 'edit', file: doc.file, version: doc.version, content: value })
  }
  function suggest(item: Proposal) {
    if (item.command) {
      switchPanel(false)
      expand(false)
      toggle(true)
      void request({ kind: 'suggestion', origin: item.origin })
      return
    }
    if (dirty) {
      warn('Save or discard your edits before opening an agent proposal.')
      return
    }
    choose(item)
    const paired = run?.config.verification === 'led_blinker' || run?.config.verification === 'custom'
    path((!paired && doc?.file) || join(item.file!))
    warn('')
  }
  async function decision(accept: boolean) {
    if (!review || busy) return
    if (accept && review.command) job(review.ticket)
    const result = await request({ kind: accept ? 'accept' : 'reject', ticket: review.ticket })
    show(undefined)
    job('')
    if (result?.doc) {
      const folder = parent(result.doc.file)
      await list(folder)
      note('Saved and verified')
    }
  }
  const closeDraft = () => {
    if (canLeave()) {
      open(undefined)
      edit('')
      note('')
      warn('')
    }
  }
  return (
    <div className="studio-files" role="dialog" aria-modal="true" aria-label="Project files">
      <div className="files-header">
        <button
          disabled={freeze}
          onClick={() => {
            if (canLeave() && endShell()) close()
          }}
        >
          <ArrowLeft />
          Agents
        </button>
        <FolderOpen size={17} />
        <strong>{project.config.name}</strong>
        <span className="disk-path" title={project.folder}>
          {project.folder}
        </span>
        <span className="files-note" role="status">
          {status}
        </span>
        <button onClick={() => toggle(!consoleOpen)} className={consoleOpen ? 'chosen' : ''}>
          <Terminal />
          Terminal
        </button>
      </div>
      {(error || generated?.notice || blocked) && (
        <div className="file-warning" role="alert">
          {error ||
            generated?.notice ||
            'Generated files update automatically. Your open drafts are preserved. Finish the run before saving or executing commands.'}
          {error && (
            <button aria-label="Dismiss workspace error" onClick={() => warn('')}>
              <X />
            </button>
          )}
        </div>
      )}
      <div className="panes">
        <div className="explorer">
          <div className="files-bar">
            <strong>Explorer</strong>
            <button
              className="edge"
              title="New source"
              aria-label="New source"
              disabled={freeze || blocked}
              onClick={() => {
                if (canLeave()) {
                  choose(undefined)
                  path(join(''))
                  warn('')
                }
              }}
            >
              <FilePlus2 />
            </button>
            <button
              aria-label="Refresh files"
              title="Refresh files"
              disabled={freeze}
              onClick={() => list(dir)}
            >
              <RefreshCw />
            </button>
          </div>
          <div className="crumb">
            <button
              title="Parent folder"
              aria-label="Parent folder"
              disabled={freeze || !dir}
              onClick={() => list(parent(dir))}
            >
              <ArrowUp />
            </button>
            <span title={dir}>/{dir}</span>
          </div>
          <div className="file-list">
            {files.map((f) => {
              const file = join(f.name)
              return (
                <button
                  key={file}
                  title={file}
                  disabled={freeze}
                  className={doc?.file === file ? 'chosen' : ''}
                  onClick={() => {
                    if (f.folder) void list(file)
                    else if (proposal) path(file)
                    else if (file !== doc?.file && canLeave()) void request({ kind: 'read', file })
                  }}
                >
                  {f.folder ? <Folder /> : <FileCode2 />}
                  <span>{f.name}</span>
                </button>
              )
            })}
            {!files.length && !busy && <p>No supported sources in this folder.</p>}
          </div>
          <div className="suggestions">
            <div className="files-bar">
              <GitPullRequest size={15} />
              <strong>Run proposals</strong>
              <span className="edge">{ideas.length}</span>
            </div>
            <div className="suggested">
              {ideas.map((item, i) => (
                <button key={i} disabled={freeze || blocked} onClick={() => suggest(item)}>
                  {item.command ? <Terminal /> : <CodeXml />}
                  <span>
                    {item.file || item.command}
                    <small>{item.by}</small>
                  </span>
                </button>
              ))}
              {!ideas.length && <p>Open a run with a source or PowerShell reply to review it here.</p>}
            </div>
          </div>
        </div>
        <div className="edit-column">
          {target !== undefined && !review && (
            <form
              className="target-line"
              onSubmit={(e) => {
                e.preventDefault()
                if (!target || freeze) return
                if (proposal) void request({ kind: 'propose', file: target, origin: proposal.origin })
                else if (files.some((f) => join(f.name).toLowerCase() === target.toLowerCase()))
                  warn('This name is already in use. Open the file from Explorer.')
                else if (!/\.[a-z0-9]+$/i.test(target))
                  warn('Include the source extension, for example top.sv.')
                else {
                  open(blank(target))
                  edit('')
                  path(undefined)
                  warn('')
                  note('Unsaved file')
                }
              }}
            >
              <span>{proposal?.by ?? 'New file'}</span>
              <input
                autoFocus
                aria-label="Project-relative file"
                disabled={freeze}
                placeholder="rtl/top.sv"
                value={target}
                onChange={(e) => path(e.target.value)}
              />
              <button className="primary" disabled={!target || freeze}>
                {proposal ? 'Preview change' : 'Create draft'}
              </button>
              <button
                type="button"
                aria-label="Close file prompt"
                disabled={freeze}
                onClick={() => {
                  path(undefined)
                  choose(undefined)
                  warn('')
                }}
              >
                <X />
              </button>
            </form>
          )}
          {review ? (
            <div className="review-box">
              <div className="files-bar">
                <ShieldCheck size={18} />
                <strong>
                  {review.command
                    ? 'Review command'
                    : review.original?.version
                      ? 'Review full replacement'
                      : 'Review new file'}
                </strong>
                <span>{review.by}</span>
                <button className="edge" disabled={busy} onClick={() => decision(false)}>
                  Reject
                </button>
                {executing ? (
                  <button
                    className="stop"
                    onClick={() =>
                      window.desk.call({
                        op: 'workspace',
                        project: project.id,
                        action: { kind: 'stop', ticket: executing },
                      })
                    }
                  >
                    <Square />
                    Stop
                  </button>
                ) : (
                  <button className="primary" disabled={busy || blocked} onClick={() => decision(true)}>
                    <Check />
                    {review.command ? 'Approve command' : 'Approve change'}
                  </button>
                )}
              </div>
              {review.original ? (
                <>
                  <div className="review-path">{review.original.file}</div>
                  <Diff original={review.original} content={review.content!} />
                </>
              ) : (
                <div className="command-preview">
                  <Terminal size={25} />
                  <h2>{review.command}</h2>
                  <p>Read-only PowerShell · {project.config.name}</p>
                  <p>Runs against saved project data. Output stays in this window.</p>
                </div>
              )}
            </div>
          ) : doc ? (
            <div className="editing">
              <div className="files-bar">
                <FileCode2 size={16} />
                <strong title={doc.file}>{doc.file}</strong>
                {dirty && <span className="unsaved">Unsaved</span>}
                <button
                  className="edge"
                  title="Reload from disk"
                  disabled={!doc.version || busy}
                  onClick={() => {
                    if (canLeave()) void request({ kind: 'read', file: doc.file })
                  }}
                >
                  <RefreshCw />
                  Reload
                </button>
                <button className="primary" disabled={!dirty || busy || blocked} onClick={save}>
                  <Save />
                  Review save
                </button>
                <button aria-label="Close source" disabled={busy} onClick={closeDraft}>
                  <X />
                </button>
              </div>
              <SourceEditor key={doc.file} doc={doc} value={value} set={edit} save={save} />
            </div>
          ) : (
            <div className="source-empty">
              <div>
                <CodeXml size={34} />
                <h2>{proposal ? 'Choose where to save the proposal' : 'Open a project source'}</h2>
                <p>
                  {proposal
                    ? 'Select an existing file in Explorer or type a new relative path above. Review the full file before applying.'
                    : 'Select a file from Explorer, create a source, or review a proposal from this run.'}
                </p>
                {target === undefined && (
                  <button disabled={freeze || blocked} onClick={() => path(join(''))}>
                    <FilePlus2 />
                    New source file
                  </button>
                )}
              </div>
            </div>
          )}
          <div
            className={
              'project-console' +
              (!consoleOpen ? ' terminal-hidden' : '') +
              (expanded && !review ? ' terminal-expanded' : '')
            }
          >
            <div className="files-bar">
              <button
                className="console-tab"
                aria-pressed={!personal}
                disabled={freeze}
                onClick={() => switchPanel(false)}
              >
                <ShieldCheck size={15} /> Read-only
              </button>
              <button
                className="console-tab"
                aria-label="PowerShell"
                aria-pressed={personal}
                disabled={freeze || blocked}
                onClick={interactive}
              >
                <SquareTerminal size={15} /> PowerShell
                {shell === 'running' && <i className="shell-dot" aria-label="Session active" />}
              </button>
              {personal ? (
                <>
                  <span className="session-info">
                    {shell === 'starting'
                      ? 'Starting…'
                      : shell === 'running'
                        ? 'Interactive · your Windows account'
                        : shellMessage}
                  </span>
                  {(shell === 'ended' || shell === 'idle') && (
                    <button className="primary edge" disabled={blocked || freeze} onClick={interactive}>
                      Start PowerShell
                    </button>
                  )}
                  {shell === 'running' && (
                    <>
                      <button
                        className="edge"
                        onClick={() => {
                          window.desk.console.clear()
                          window.desk.console.focus()
                        }}
                      >
                        Clear
                      </button>
                      <button onClick={endShell}>End session</button>
                    </>
                  )}
                </>
              ) : (
                <>
                  <span className="session-info">Saved files only</span>
                  <select
                    className="edge"
                    aria-label="Command examples"
                    value=""
                    disabled={freeze}
                    onChange={(e) => input(e.target.value)}
                  >
                    <option value="" disabled>
                      Commands
                    </option>
                    {[
                      'Get-Location',
                      'Get-ChildItem' + (dir ? ' "' + dir + '"' : ''),
                      ...['Get-Content', 'Get-FileHash', 'Measure-Object'].map(
                        (c) => c + ' "' + (doc?.file || 'top.sv') + '"',
                      ),
                    ].map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                  <button onClick={() => print('')}>Clear</button>
                </>
              )}
              <button
                aria-label={expanded ? 'Restore terminal' : 'Expand terminal'}
                disabled={!!review}
                onClick={() => expand(!expanded)}
              >
                {expanded ? <Minimize2 /> : <Maximize2 />}
              </button>
              <button aria-label="Hide terminal" onClick={() => toggle(false)}>
                {consoleOpen ? <ChevronDown /> : <ChevronUp />}
              </button>
            </div>
            <div className="shell-surface" hidden={!personal}>
              <div id="owner-terminal" aria-label="Interactive Windows PowerShell" />
            </div>
            {!personal && (
              <>
                <pre aria-label="Terminal output" ref={terminal}>
                  {output ||
                    'Review a saved-file command below, or select PowerShell for an interactive session.'}
                </pre>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!freeze && !blocked && command.trim()) void request({ kind: 'command', command })
                  }}
                >
                  <span>PS &gt;</span>
                  <input
                    aria-label="PowerShell command"
                    value={command}
                    maxLength={512}
                    disabled={freeze}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => input(e.target.value)}
                  />
                  <button disabled={freeze || blocked || !command.trim()}>Review command</button>
                </form>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
