import { useState } from 'react'
import { X, Plus, Trash2, FilePlus2, Check, Workflow } from 'lucide-react'
import { maxRetries, order, type Agent, type Project, type Config, settings, taskFor } from '../src/domain.ts'
import { addAgent, explicit, jobs, mainJob, withVerification, withoutAgent } from '../src/plan.ts'
import { Icon } from './graph'
import { Steps } from './steps'
export function Settings({
  project,
  startOnSteps = false,
  close,
  save,
  importFile,
}: {
  project: Project
  startOnSteps?: boolean
  close: () => void
  save: (c: Config) => Promise<boolean>
  importFile: () => Promise<string | undefined>
}) {
  const [c, change] = useState(project.config),
    [page, choose] = useState(startOnSteps ? 'workflow' : 'project'),
    [error, warn] = useState('')
  const set = (next: Config) => {
    change(next)
    warn('')
  }
  const a = c.agents.find((x) => 'agent/' + x.id === page)
  const duties = a ? explicit(c).steps.flatMap((s, i) => (s.agent === a.id ? [{ ...s, at: i + 1 }] : [])) : []
  const fixed = c.verification === 'popcount16' || c.verification === 'led_blinker'
  const update = (patch: Partial<Config>) => set({ ...c, ...patch })
  const edit = (patch: Partial<Agent>) =>
    update({ agents: c.agents.map((agent) => (agent === a ? { ...agent, ...patch } : agent)) })
  async function submit() {
    try {
      const parsed = settings.safeParse(c)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        if (issue.path[0] === 'agents' && issue.path[2] === 'model') {
          const position = Number(issue.path[1])
          choose('agent/' + c.agents[position].id)
          throw Error(c.agents[position].name + ' · ' + issue.message)
        }
        throw Error('Check ' + issue.path.join(' / ') + '. ' + issue.message)
      }
      order(parsed.data)
      if (await save(parsed.data)) close()
    } catch (e) {
      warn((e as Error).message)
    }
  }
  return (
    <div className="cover">
      <section role="dialog" aria-label="Workflow settings" className="modal settings">
        <header>
          <h2>Workflow settings</h2>
          <button aria-label="Close settings" onClick={close}>
            <X />
          </button>
        </header>
        <div className="fields">
          <nav>
            <button className={page === 'project' ? 'on' : ''} onClick={() => choose('project')}>
              Project & task
            </button>
            <button className={page === 'workflow' ? 'on' : ''} onClick={() => choose('workflow')}>
              <Workflow />
              Workflow steps
            </button>
            <small>AGENTS</small>
            {c.agents.map((b) => (
              <button
                key={b.id}
                className={b === a ? 'on' : ''}
                onClick={() => choose('agent/' + b.id)}
                title={b.name}
              >
                <Icon job={mainJob(c, b.id)} size={16} />
                <span>{b.name}</span>
              </button>
            ))}
            <button
              disabled={c.agents.length >= 8}
              onClick={() => {
                const next = addAgent(c)
                set(next)
                choose('agent/' + next.agents.at(-1)!.id)
              }}
            >
              <Plus />
              Add agent
            </button>
          </nav>
          <div className="form" key={page}>
            {a ? (
              <>
                <label>
                  Agent name
                  <input value={a.name} maxLength={48} onChange={(e) => edit({ name: e.target.value })} />
                </label>
                <label>
                  Role description
                  <input value={a.role} maxLength={48} onChange={(e) => edit({ role: e.target.value })} />
                </label>
                <div className="agent-model">
                  <label>
                    Live model
                    <input
                      spellCheck={false}
                      autoComplete="off"
                      placeholder={c.model}
                      maxLength={68}
                      value={a.model ?? ''}
                      onChange={(e) => edit({ model: e.target.value.trim() || undefined })}
                    />
                  </label>
                  <button disabled={!a.model} onClick={() => edit({ model: undefined })}>
                    Use default
                  </button>
                </div>
                <small>Leave blank to use the project default ({c.model}).</small>
                <label>
                  Prompt
                  <textarea
                    value={a.prompt}
                    spellCheck
                    maxLength={2400}
                    onChange={(e) => edit({ prompt: e.target.value })}
                  />
                </label>
                <b>Assigned steps</b>
                <ul className="duties">
                  {duties.map((s) => (
                    <li key={s.id}>
                      {s.at} · {jobs[s.job]}
                    </li>
                  ))}
                  {!duties.length && <li>None. This agent does not take part yet.</li>}
                </ul>
                <div className="spread">
                  <button onClick={() => choose('workflow')}>
                    <Workflow />
                    Change steps
                  </button>
                  <button
                    disabled={c.agents.length === 1}
                    onClick={() => {
                      set(withoutAgent(c, a.id))
                      choose('workflow')
                    }}
                  >
                    <Trash2 />
                    Remove agent{duties.length ? ' and its steps' : ''}
                  </button>
                </div>
                <p>
                  The steps decide what this agent does. The name and role description only add context to the
                  prompt.
                </p>
              </>
            ) : page === 'workflow' ? (
              <Steps config={c} change={set} />
            ) : (
              <>
                <label>
                  Project name
                  <input maxLength={48} value={c.name} onChange={(e) => update({ name: e.target.value })} />
                </label>
                <small>{project.folder}</small>
                <div className="verification-fields">
                  <label>
                    Verification
                    <select
                      aria-label="Verification"
                      className="verify-select"
                      value={c.verification ? 'rtlgym' : ''}
                      onChange={(e) =>
                        set(withVerification(c, e.target.value ? (c.verification ?? 'custom') : undefined))
                      }
                    >
                      <option value="">Text review only</option>
                      <option value="rtlgym">RTLGym verification</option>
                    </select>
                  </label>
                  <label>
                    Example Projects
                    <select
                      aria-label="Example Projects"
                      className="verify-select"
                      value={fixed ? c.verification : ''}
                      onChange={(e) => {
                        const value = e.target.value
                        if (value === 'popcount16' || value === 'led_blinker') set(withVerification(c, value))
                        else if (fixed) set(withVerification(c, 'custom'))
                      }}
                    >
                      <option value="">My own task</option>
                      <option value="popcount16">Popcount16</option>
                      <option value="led_blinker">LED Blinker</option>
                    </select>
                  </label>
                </div>
                {c.verification === 'led_blinker' && (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={c.revisionDemo}
                        onChange={(e) => update({ revisionDemo: e.target.checked })}
                      />{' '}
                      Start Demo or Pilot with a pause bug
                    </label>
                    <p>
                      Live agents write the design and testbench. Pilot uses scripted files. The worker checks
                      timing, reset and pause, then compares 16 cycles at HALF_PERIOD=4. Demo simulates all
                      checks.
                    </p>
                  </>
                )}
                {c.verification === 'custom' && (
                  <p>
                    Live only. Describe the ports and behavior of project_top below. Agents write the RTL and
                    tb_project_top. The isolated worker compiles, lints, synthesizes and runs the testbench.
                    No independent reference or formal proof.
                  </p>
                )}
                {c.verification === 'popcount16' && (
                  <>
                    <label>
                      Demo and Pilot starting design
                      <select
                        aria-label="Demo and Pilot starting design"
                        className="verify-select"
                        value={c.fixture ?? (c.revisionDemo ? 'bug_width' : 'good_loop')}
                        onChange={(e) => update({ fixture: e.target.value as Config['fixture'] })}
                      >
                        <option value="good_loop">Correct accumulator</option>
                        <option value="bug_width">Width bug · fails at FFFF</option>
                        <option value="escape_rare_input">Rare input · formal mismatch at BEEF</option>
                      </select>
                    </label>
                    <p>
                      Demo simulates all checks. Pilot uses scripted roles and a real local worker. Live
                      grades Codex proposals. Pilot and Live require the local Docker image.
                    </p>
                  </>
                )}
                <label>
                  {fixed ? 'Fixed benchmark task' : 'Task'}
                  <textarea
                    rows={5}
                    maxLength={16000}
                    readOnly={fixed}
                    spellCheck={!fixed}
                    value={taskFor(c)}
                    onChange={(e) => update({ task: e.target.value })}
                  />
                </label>
                {!fixed && (
                  <div className="spread">
                    <button
                      onClick={async () => {
                        const text = await importFile()
                        if (text) update({ task: c.task + text })
                      }}
                    >
                      <FilePlus2 />
                      Append project source
                    </button>
                    <small>{c.task.length} / 16,000</small>
                  </div>
                )}
                <p>
                  {fixed
                    ? 'Select My own task to restore your text. Live sends the benchmark, role prompts, replies and public diagnostics to OpenAI.'
                    : c.verification === 'custom'
                      ? 'Live sends this task, appended source, replies and diagnostics to OpenAI. Review for secrets.'
                      : 'Live sends this text to OpenAI. Review it for secrets. Demo uses the counter example.'}
                </p>
                <div className="nums">
                  <label>
                    Minutes per turn
                    <input
                      type="number"
                      min="1"
                      max="120"
                      value={c.minutes}
                      onChange={(e) => update({ minutes: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    Correction retries
                    <input
                      type="number"
                      min="0"
                      max={maxRetries}
                      value={c.retries}
                      onChange={(e) => update({ retries: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    Default Live model
                    <input
                      spellCheck={false}
                      maxLength={68}
                      value={c.model}
                      onChange={(e) => update({ model: e.target.value.trim() })}
                    />
                  </label>
                </div>
                <small>
                  Choose an agent on the left to set its own Live model. Studio automatically saves generated
                  files and report.md in this folder. Manual edits are preserved.
                </small>
                <div className="checks">
                  <label>
                    <input
                      type="checkbox"
                      checked={c.manual}
                      onChange={(e) => update({ manual: e.target.checked })}
                    />
                    Approve every handoff
                  </label>
                  {!c.verification && (
                    <label>
                      <input
                        type="checkbox"
                        checked={c.revisionDemo}
                        onChange={(e) => update({ revisionDemo: e.target.checked })}
                      />
                      Demo requests a correction
                    </label>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
        <footer>
          <span className="error">{error}</span>
          <button onClick={close}>Cancel</button>
          <button className="primary" onClick={submit}>
            <Check />
            Save workflow
          </button>
        </footer>
      </section>
    </div>
  )
}
