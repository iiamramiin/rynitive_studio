import { createRoot } from 'react-dom/client'
import { Fragment, useEffect, useRef, useState } from 'react'
import {
  Activity,
  ChevronRight,
  Clock3,
  FileText,
  Folder,
  FolderPlus,
  GitFork,
  History,
  List,
  Play,
  Plus,
  SlidersHorizontal,
  Square,
  ArrowRight,
  ShieldCheck,
  LogOut,
  X,
  Check,
  Network,
  Pause,
  Cpu,
  PanelRight,
  MessageSquareText,
  ExternalLink,
  Radio,
  RotateCcw,
  Files,
} from 'lucide-react'
import {
  appName,
  appVersion,
  eventText,
  graderLabel,
  taskFor,
  type Action,
  type Bridge,
  type Snapshot,
  type Mode,
  type Entry,
  label,
  agentModel,
  statusOf,
  edges,
} from '../src/domain.ts'
import { Graph, Icon, clock, kindOf } from './graph'
import { compile, editableSteps, inheritedAssignments, jobs, stepsOf, tidy } from '../src/plan.ts'
import { Settings } from './settings'
import '@xyflow/react/dist/style.css'
import './style.css'
import { ProjectFiles } from './workspace'
import { proposals, type Proposal } from '../src/project'

declare global {
  interface Window {
    desk: Bridge
  }
}
function App() {
  const [s, set] = useState<Snapshot>(),
    [project, tab] = useState(''),
    [mode, switchMode] = useState<Mode>('demo')
  const [agent, inspect] = useState(''),
    [seq, focus] = useState<number>(),
    [modal, show] = useState(''),
    [name, rename] = useState('')
  const [error, alert] = useState(''),
    [log, change] = useState(false),
    [follow, auto] = useState(true)
  const scroll = useRef<HTMLDivElement>(null)
  const [workspace, showFiles] = useState<{ initial?: Proposal }>()
  async function call(a: Action) {
    alert('')
    try {
      const result = await window.desk.call(a)
      if (result.snapshot) set(result.snapshot)
      if (result.error) alert(result.error)
      return result
    } catch {
      alert(`Desktop connection lost. Restart ${appName}.`)
      return { error: 'Connection lost.' }
    }
  }
  useEffect(() => {
    const off = window.desk.subscribe(set)
    void call({ op: 'load' }).then((x) => {
      const snap = x.snapshot
      if (snap) tab(snap.current?.project ?? snap.projects[0].id)
    })
    return off
  }, [])
  const p = s?.projects.find((p) => p.id === project),
    r = s?.current?.project === project ? s?.current : undefined
  useEffect(() => {
    if (scroll.current && follow) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [r?.events.length, log, follow, r?.id, workspace])
  if (!s || !p) return <main className="boot">{error || 'Opening workspace…'}</main>
  if (workspace)
    return (
      <ProjectFiles
        project={p}
        run={r}
        generated={s.generated}
        blocked={!!s.active}
        initial={workspace.initial}
        close={() => showFiles(undefined)}
      />
    )
  const sess = s.session,
    config = r?.config ?? p.config,
    events = r?.events ?? [],
    history = s.runs.filter((x) => x.project === project)
  const historical =
    !!r && JSON.stringify(r.config) !== JSON.stringify({ ...p.config, task: taskFor(p.config) })
  const task = r?.config.task ?? taskFor(config)
  const custom = p.config.verification === 'custom'
  const nextMode = mode === 'pilot' && (!p.config.verification || custom) ? 'demo' : mode
  const inherited = inheritedAssignments(p.config)
  const start = async () => {
    show('')
    if (nextMode === 'live' && !sess.allowed) {
      alert('Continue with ChatGPT before launching a live workflow.')
      return
    }
    inspectAgent()
    auto(true)
    await call({ op: 'start', project, mode: nextMode })
  }
  const lastGrade = events.findLast((e) => e.type === 'grade')
  const live = r?.mode === 'live',
    watching = !!r && s.active === r.id
  const selected = events.find((e) => e.seq === seq)
  const agentConfig = config.agents.find((a) => a.id === agent)
  const message =
    selected ??
    (!agent
      ? events.findLast((e) =>
          ['approval', 'reply', 'message', 'failed', 'paused', 'handoff', 'submit', 'grade'].includes(e.type),
        )
      : undefined)
  const recent = events.at(-1)
  const inspectAgent = (a = '') => {
    inspect(a)
    focus(undefined)
  }
  const pick = (n: number) => {
    inspect('')
    focus(n)
  }
  const open = async (id: string, run?: string) => {
    const out = await call({ op: 'open', project: id, run })
    if (!out.error) {
      tab(id)
      if (id !== project) switchMode('demo')
      inspectAgent()
      auto(true)
    }
  }
  const filtered = events.filter(
    (e) =>
      log ||
      [
        'start',
        'approval',
        'approved',
        'handoff',
        'reply',
        'revision',
        'grade',
        'submit',
        'preflight',
        'pause-request',
        'message',
        'tool',
        'failed',
        'completed',
        'paused',
        'resumed',
        'cancelled',
        'review-note',
        'decision',
      ].includes(e.type),
  )
  const route = (e: Entry) => (
    <>
      {label(config, e.from)} <ArrowRight size={13} /> {label(config, e.to)}
    </>
  )
  const detail = (e: Entry) => (
    <>
      <div className="eyebrow">
        {e.source === 'rtlgym' ? <span style={{ textTransform: 'none' }}>RTLGym</span> : e.source} · #{e.seq}{' '}
        · {e.type}
      </div>
      <h3 className="route">{route(e)}</h3>
      <time>{e.time}</time>
      {e.grade ? (
        <div className="evidence">
          <strong className={e.grade.verdict}>
            {e.source === 'demo' ? 'Simulated · ' : ''}
            {e.grade.task} · {e.grade.verdict}
          </strong>
          <small>{e.grade.engine}</small>
          <small>{graderLabel(e.grade)}</small>
          {e.grade.bench && (
            <section>
              <b>
                {label(config, events[(e.refs?.[1] ?? 0) - 1]?.agent ?? 'tester')} testbench{' '}
                <span className={e.grade.bench.check.status}>{e.grade.bench.check.status}</span>
              </b>
              <pre>{e.grade.bench.check.detail}</pre>
              <small>Testbench SHA-256 · {e.grade.bench.codeHash}</small>
              <details>
                <summary>Tested source</summary>
                <pre>{e.grade.bench.code}</pre>
              </details>
            </section>
          )}
          {Object.entries(e.grade.checks).map(([k, c]) => (
            <section key={k}>
              <b>
                {k}
                <span className={c.status}>{c.status}</span>
              </b>
              <pre>{c.detail}</pre>
            </section>
          ))}
          {e.grade.testEscape && <p>Simulation passed. Formal comparison found a mismatch.</p>}
          <small>RTL SHA-256 · {e.grade.codeHash}</small>
          <details>
            <summary>Extracted candidate</summary>
            <pre>{e.grade.code}</pre>
          </details>
        </div>
      ) : (
        <pre>{eventText(e, events)}</pre>
      )}
      {proposals(r, e).map((initial, i) => (
        <button key={i} className="review-link" disabled={!!s.active} onClick={() => showFiles({ initial })}>
          <Files />
          {initial.command ? 'Review command' : 'Review source'}
        </button>
      ))}
      {!!e.refs?.length && (
        <>
          <div className="eyebrow">Input results</div>
          <div className="refs">
            {e.refs.map((n) => (
              <button key={n} onClick={() => pick(n)}>
                #{n} {label(config, events[n - 1].agent)}
              </button>
            ))}
          </div>
        </>
      )}
      <dl>
        <dt>At event</dt>
        <dd>{e.status}</dd>
        <dt>Agent status</dt>
        <dd>{e.state}</dd>
        {e.artifact && (
          <>
            <dt>Result</dt>
            <dd>{e.artifact}</dd>
          </>
        )}
        {e.thread && (
          <>
            <dt>Thread</dt>
            <dd>{e.thread}</dd>
          </>
        )}
        {e.turn && (
          <>
            <dt>Turn</dt>
            <dd>{e.turn}</dd>
          </>
        )}
      </dl>
    </>
  )
  return (
    <main>
      <header className="top">
        <div className="brand">
          <span className="logo">
            <GitFork size={20} />
          </span>
          {appName}
        </div>
        <div className="tabs">
          {s.projects.map((x) => (
            <button
              className={p.id === x.id ? 'tab active' : 'tab'}
              key={x.id}
              title={x.folder}
              onClick={() => open(x.id, s.runs.find((y) => y.project === x.id)?.id)}
            >
              <Folder /> <span>{x.config.name}</span>
              {s.active && s.runs.some((y) => y.project === x.id && y.id === s.active) && (
                <i className="dot running" />
              )}
            </button>
          ))}
          <button
            aria-label="New project"
            title="New project"
            onClick={() => {
              rename('')
              show('create')
            }}
          >
            <Plus />
          </button>
        </div>
        <button onClick={() => showFiles({})}>
          <Files />
          Project files
        </button>
        <div
          className="connection"
          title={
            sess.renewedAt
              ? 'Last plan renewal · ' + new Date(sess.renewedAt).toLocaleString()
              : 'No token renewal recorded for this session'
          }
        >
          <span className={'dot ' + (sess.allowed ? 'completed' : '')} />
          {sess.connecting
            ? 'Connecting'
            : sess.allowed
              ? 'Plan authorized'
              : sess.signed
                ? 'Grant missing'
                : 'Disconnected'}
        </div>
        {sess.connecting ? (
          <button onClick={() => call({ op: 'cancelAuth' })}>Cancel sign-in</button>
        ) : (
          <button onClick={() => call({ op: 'auth' })} disabled={!!s.active}>
            {sess.allowed ? 'Reconnect' : 'Continue with ChatGPT'}
          </button>
        )}
        {sess.signed && (
          <button aria-label="Sign out" disabled={!!s.active} onClick={() => call({ op: 'logout' })}>
            <LogOut />
          </button>
        )}
      </header>
      <div className="toolbar">
        <div className="heading">
          <h1>Agent workspace</h1>
          <span className="count">{config.agents.length} agents</span>
        </div>
        <select
          aria-label="Run history"
          value={r?.id ?? ''}
          onChange={(e) => open(project, e.target.value || undefined)}
        >
          <option value="">New workflow</option>
          {history.map((x, i) => (
            <option key={x.id} value={x.id}>
              #{history.length - i} · {x.mode} · {x.status} · {new Date(x.started).toLocaleString()}
            </option>
          ))}
        </select>
        <button
          onClick={() => show('config')}
          disabled={s.runs.some((x) => x.project === project && x.id === s.active)}
        >
          <SlidersHorizontal />
          Configure
        </button>
        <div className="switch" title="Mode for the next run">
          {(['demo', 'pilot', 'live'] as const)
            .filter((m) => m !== 'pilot' || (p.config.verification && !custom))
            .map((m) => (
              <button
                key={m}
                className={nextMode === m ? 'active ' + m : ''}
                disabled={!!s.active}
                onClick={() => switchMode(m)}
              >
                {m === 'demo' ? 'Demo' : m === 'pilot' ? 'Pilot' : 'Live'}
              </button>
            ))}
        </div>
        {watching && r.status === 'running' && (
          <button
            aria-label="Pause after step"
            title="Pause after the current step"
            disabled={!!r.pauseRequested}
            onClick={() => call({ op: 'pause', run: r.id })}
          >
            <Pause />
            {r.pauseRequested ? 'Pausing' : ''}
          </button>
        )}
        {watching ? (
          <button className="stop" onClick={() => call({ op: 'cancel', run: r.id })}>
            <Square />
            Cancel
          </button>
        ) : historical ? (
          <button className="primary" onClick={() => open(project)}>
            View current task
          </button>
        ) : (
          <button
            className="primary"
            disabled={!!s.active || sess.connecting || (custom && nextMode !== 'live')}
            onClick={() => (nextMode === 'live' && inherited ? show('assignments') : void start())}
          >
            <Play fill="currentColor" />
            {custom && nextMode !== 'live' ? 'Select Live' : 'Run ' + nextMode}
          </button>
        )}
      </div>
      {nextMode === 'live' && !p.config.verification && !s.active && !r?.recoveryCheck && (
        <div className="banner">
          Check recovery with one Manager turn. Uses Plus allowance. No project source or RTLGym.
          <button
            disabled={!sess.allowed || sess.connecting}
            onClick={() => {
              inspectAgent()
              void call({ op: 'checkRecovery', project })
            }}
          >
            Check Live recovery
          </button>
        </div>
      )}
      {(error || s.notice || s.generated?.notice) && (
        <div role="alert" className="alert">
          {error || s.notice || s.generated?.notice}
          {error && (
            <button aria-label="Dismiss" onClick={() => alert('')}>
              <X />
            </button>
          )}
        </div>
      )}
      {s.active && !watching && (
        <div className="banner">
          Another run is active.
          <button onClick={() => open(s.runs.find((x) => x.id === s.active)!.project, s.active)}>
            Show active run
          </button>
        </div>
      )}
      {r && (r.status === 'approval' || r.status === 'paused') && (
        <div className="banner">
          {r.decision
            ? 'Review #' + r.decision + ' has no clear verdict. Read it, then choose PASS or REVISE.'
            : r.status === 'approval'
              ? 'Awaiting approval for ' + label(config, recent!.agent)
              : recent?.text}
          <button onClick={() => pick(r.decision ?? recent!.seq)}>Inspect</button>
          {!watching && (
            <button disabled={!!s.active} onClick={() => call({ op: 'cancel', run: r.id })}>
              Cancel run
            </button>
          )}
          {r.decision && !watching ? (
            (['PASS', 'REVISE'] as const).map((verdict) => (
              <button
                key={verdict}
                className="primary"
                disabled={!!s.active}
                onClick={() => {
                  inspectAgent()
                  call({ op: 'decide', run: r.id, verdict })
                }}
              >
                {verdict === 'PASS' ? <Check /> : <RotateCcw />}
                Choose {verdict}
              </button>
            ))
          ) : (
            <button
              className="primary"
              disabled={!!s.active && !watching}
              onClick={() => {
                inspectAgent()
                call({ op: watching ? 'approve' : 'resume', run: r.id })
              }}
            >
              <Check />
              {watching ? 'Approve handoff' : 'Resume'}
            </button>
          )}
        </div>
      )}
      {r?.status === 'failed' && (
        <div className="alert">
          {recent?.text}
          {recent?.text.startsWith('Review requested changes') ? (
            <button disabled={!!s.active} onClick={() => show('steps')}>
              Review workflow
            </button>
          ) : (
            live && (
              <button onClick={() => call({ op: 'usage' })}>
                Usage settings <ExternalLink />
              </button>
            )
          )}
        </div>
      )}
      <div className="work">
        <section className="graph">
          <div className="panelhead">
            <Network />
            <h2>Communication map</h2>
            <span className={'badge ' + (r?.mode ?? mode)}>
              {r
                ? live
                  ? r.recoveryCheck
                    ? 'LIVE · RECOVERY CHECK'
                    : 'LIVE · CODEX'
                  : r.mode === 'pilot'
                    ? 'PILOT · SCRIPTED ROLES'
                    : 'DEMO · SIMULATED'
                : 'PLANNED'}
            </span>
            <div className="legend">
              {r ? (
                <>
                  <i className="send" />
                  Handoff
                  <i className="receive" />
                  Reply
                </>
              ) : (
                <>Dashed lines show prerequisites</>
              )}
            </div>
          </div>
          <div className="canvas">
            <Graph
              config={config}
              run={r}
              agent={agent}
              seq={seq ?? message?.seq}
              select={inspectAgent}
              pick={pick}
            />
          </div>
        </section>
        <section className="timeline">
          <div className="panelhead">
            <button className={!log ? 'active' : ''} onClick={() => change(false)}>
              <Activity />
              Timeline <span>{!log ? filtered.length : ''}</span>
            </button>
            <button className={log ? 'active' : ''} onClick={() => change(true)}>
              <List />
              Event log <span>{events.length}</span>
            </button>
            <button className={'follow ' + (follow ? 'enabled' : '')} onClick={() => auto(!follow)}>
              <Radio />
              Follow
            </button>
            <button disabled={!r} onClick={() => r && call({ op: 'report', run: r.id })}>
              <FileText />
              Report
            </button>
          </div>
          <div
            className="entries"
            ref={scroll}
            onWheel={(e) => {
              if (e.deltaY < 0) auto(false)
            }}
          >
            {filtered.map((e) => (
              <button
                className={'entry ' + e.type + (message?.seq === e.seq ? ' selected' : '')}
                key={e.seq}
                onClick={() => {
                  pick(e.seq)
                  auto(false)
                }}
              >
                <time>{clock(e.time)}</time>
                <span className="sequence">#{e.seq}</span>
                <span className="kind">{e.type}</span>
                <span className="path">{route(e)}</span>
                <span className="preview">
                  {e.type === 'handoff'
                    ? 'Sent task' + (e.refs?.length ? ' with ' + e.refs.length + ' result(s)' : '')
                    : eventText(e, events)}
                </span>
                <ChevronRight />
              </button>
            ))}
            {!events.length && (
              <div className="empty">
                <History size={26} />
                <b>No activity yet</b>
                <span>
                  {mode === 'demo'
                    ? 'Run the demo to see simulated handoffs.'
                    : nextMode === 'pilot'
                      ? 'Run the selected fixture locally. No plan usage.'
                      : 'A live workflow requires plan authorization and confirmation.'}
                </span>
              </div>
            )}
          </div>
        </section>
        <aside>
          <div className="panelhead">
            <PanelRight />
            <h2>Inspector</h2>
            {r && (
              <button className="right" onClick={() => inspectAgent()}>
                <Activity />
                Latest
              </button>
            )}
          </div>
          <div className="inspector" key={agent || message?.seq || 'brief'}>
            <div className="eyebrow">{historical ? 'Saved task · historical run' : 'Task brief'}</div>
            <p className={config.verification ? 'task benchmark-task' : 'task'}>{task}</p>
            {(!config.verification || config.verification === 'custom') && task.length > 220 && (
              <button onClick={() => show('task')}>View full task</button>
            )}
            {config.verification && (
              <button
                className="grade-link"
                disabled={!lastGrade}
                onClick={() => lastGrade && pick(lastGrade.seq)}
              >
                <Cpu />
                RTLGym ·{' '}
                {lastGrade
                  ? 'Latest #' + lastGrade.seq + ' · ' + (lastGrade.grade?.verdict ?? 'check worker')
                  : config.verification}
              </button>
            )}
            <div className="facts">
              <span>
                <Clock3 />
                {config.minutes} min / turn
              </span>
              <span>
                <GitFork />
                {config.retries} {config.retries === 1 ? 'retry' : 'retries'}
              </span>
            </div>
            <hr />
            {agent ? (
              <>
                <div className="who">
                  <Icon job={kindOf(config, agent)} size={26} />
                  <div>
                    <h3>{label(config, agent)}</h3>
                    <small>
                      {agentConfig?.role ??
                        (agent === 'rtlgym' ? config.verification + ' verification' : 'Local workspace')}
                    </small>
                  </div>
                </div>
                <p>{agentConfig?.prompt}</p>
                {agentConfig && (
                  <dl>
                    <dt>Status</dt>
                    <dd>{statusOf(r, agent)}</dd>
                    <dt>Live model</dt>
                    <dd>{agentModel(config, agent)}</dd>
                    {tidy(editableSteps(config))
                      .filter((x) => x.agent === agent)
                      .map((x) => (
                        <Fragment key={x.id}>
                          <dt>{jobs[x.job]}</dt>
                          <dd>
                            Waits for{' '}
                            {x.after
                              .map((id) =>
                                id === 'rtlgym'
                                  ? 'RTLGym'
                                  : label(config, editableSteps(config).find((y) => y.id === id)!.agent),
                              )
                              .join(', ') || 'your task'}
                          </dd>
                        </Fragment>
                      ))}
                    <dt>Thread</dt>
                    <dd>{r?.threads[agent] ?? '—'}</dd>
                  </dl>
                )}
                <div className="eyebrow">History</div>
                {events
                  .filter((e) => [e.from, e.to, e.agent].includes(agent))
                  .map((e) => (
                    <button key={e.seq} className="history" onClick={() => pick(e.seq)}>
                      <time>{clock(e.time)}</time>#{e.seq} {e.type}
                      <ChevronRight />
                    </button>
                  ))}
              </>
            ) : message ? (
              <>
                {s.stream && watching && !seq && (
                  <>
                    <div className="eyebrow">Streaming · provisional</div>
                    <pre>{s.stream}</pre>
                  </>
                )}
                {detail(message)}
              </>
            ) : (
              <>
                <div className="eyebrow">Team</div>
                {config.agents.map((a) => (
                  <button key={a.id} className="member" onClick={() => inspectAgent(a.id)}>
                    <Icon job={kindOf(config, a.id)} />
                    <div>
                      <b>{a.name}</b>
                      <small>
                        {stepsOf(config, a.id)
                          .map((x) => jobs[x.job])
                          .join(', ') || 'Not used'}
                      </small>
                    </div>
                    <ChevronRight />
                  </button>
                ))}
                <hr />
                <div className="safety">
                  <ShieldCheck />
                  <div>
                    <b>
                      {nextMode === 'demo'
                        ? 'Demo mode'
                        : nextMode === 'pilot'
                          ? 'Local pilot'
                          : 'ChatGPT Plus only'}
                    </b>
                    <p>
                      {nextMode === 'demo'
                        ? 'Scripted roles and simulated checks. No sign-in, worker or plan usage.'
                        : nextMode === 'pilot'
                          ? 'Scripted roles. Real RTLGym checks in an offline Linux container. No sign-in or plan usage.'
                          : 'Verify Plus and disable app credits in ChatGPT Settings → Usage before running.'}
                    </p>
                  </div>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
      <footer className="status">
        <i className={'dot ' + (r?.status ?? '')} />
        {r?.status ?? 'Ready'}
        <span className="folder" title={p.folder}>
          <Folder />
          {p.folder}
        </span>
        <span aria-label="Studio version">v{appVersion}</span>
        {r && (
          <span>
            <MessageSquareText />
            {edges(events).length} {edges(events).length === 1 ? 'message' : 'messages'}
          </span>
        )}
        <span>
          <ShieldCheck />
          {config.verification
            ? (r?.mode ?? nextMode) === 'demo'
              ? 'Simulated RTLGym'
              : 'Isolated RTLGym'
            : 'Text only'}
        </span>
        <button onClick={() => call({ op: 'usage' })}>
          ChatGPT usage <ExternalLink />
        </button>
      </footer>
      {modal === 'assignments' && inherited && (
        <div className="cover">
          <section className="modal short" role="dialog" aria-label="Check assignments">
            <header>
              <h2>Check assignments</h2>
              <button aria-label="Cancel run" onClick={() => show('')}>
                <X />
              </button>
            </header>
            <p>
              This project uses the original workflow. <b>{label(p.config, inherited.review)}</b> reviews the
              design before <b>{label(p.config, inherited.bench)}</b> writes the testbench. Renaming agents
              leaves their assignments unchanged.
            </p>
            {inherited.proposed && (
              <p>
                <b>Verify before review</b>
                <br />
                {compile(inherited.proposed)
                  .map((step) =>
                    step.job === 'check' ? 'RTLGym' : label(p.config, step.agent) + ' · ' + jobs[step.job],
                  )
                  .join(' → ')}
              </p>
            )}
            <p>Check the steps before saving. Your agents, prompts and models stay with the project.</p>
            <footer>
              <button onClick={() => show('')}>Cancel</button>
              <button disabled={!!s.active || sess.connecting} onClick={start}>
                Run current order
              </button>
              <button className="primary" onClick={() => show(inherited.proposed ? 'delivery' : 'steps')}>
                {inherited.proposed ? 'Review new order' : 'Edit steps'}
              </button>
            </footer>
          </section>
        </div>
      )}
      {['config', 'delivery', 'steps'].includes(modal) && (
        <Settings
          project={modal === 'delivery' && inherited?.proposed ? { ...p, config: inherited.proposed } : p}
          startOnSteps={modal !== 'config'}
          close={() => show('')}
          save={async (config) => {
            const result = await call({ op: 'save', project, config })
            if (!result.error) inspectAgent()
            return !result.error
          }}
          importFile={async () => (await call({ op: 'import', project })).text}
        />
      )}
      {modal === 'task' && (
        <div className="cover">
          <section className="modal short">
            <header>
              <h2>Full task</h2>
              <button onClick={() => show('')}>
                <X />
              </button>
            </header>
            <pre>{task}</pre>
          </section>
        </div>
      )}
      {modal === 'create' && (
        <div className="cover">
          <section className="modal short">
            <header>
              <h2>New project</h2>
              <button onClick={() => show('')}>
                <X />
              </button>
            </header>
            <label>
              Project name
              <input
                autoFocus
                maxLength={48}
                placeholder="e.g. UART controller"
                value={name}
                onChange={(e) => rename(e.target.value)}
              />
            </label>
            <p>
              Choose a separate folder for this project. In Rynitive Projects, use New folder and select the
              folder you created. Source files stay private until you append text to the task.
            </p>
            <footer>
              <button onClick={() => show('')}>Cancel</button>
              <button
                disabled={!name.trim()}
                className="primary"
                onClick={async () => {
                  const result = await call({ op: 'create', name })
                  if (result.text) {
                    tab(result.text)
                    inspectAgent()
                    show('config')
                  }
                }}
              >
                <FolderPlus />
                Choose folder
              </button>
            </footer>
          </section>
        </div>
      )}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
