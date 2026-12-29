import { useState } from 'react'
import { ArrowDown, ArrowUp, Cpu, Plus, Trash2 } from 'lucide-react'
import { label, type Config } from '../src/domain.ts'
import {
  addStep,
  applyPreset,
  chain,
  compile,
  depends,
  explicit,
  isChain,
  jobs,
  maxSteps,
  presets,
  withoutStep,
  type Job,
  type Step,
} from '../src/plan.ts'
import { Icon } from './graph'

export function Steps({ config: c, change }: { config: Config; change: (c: Config) => void }) {
  const base = explicit(c),
    steps = base.steps
  const [linear, setLinear] = useState(() => isChain(steps, c.verification))
  const apply = (next: Step[], inOrder = linear) =>
    change({ ...base, steps: inOrder ? chain(next, c.verification) : next })
  const edit = (id: string, patch: Partial<Step>) =>
    apply(steps.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  const swap = (i: number, by: number) => {
    const next = [...steps]
    ;[next[i], next[i + by]] = [next[i + by], next[i]]
    apply(next)
  }
  let plan: ReturnType<typeof compile> = [],
    problem = ''
  try {
    plan = compile(base)
  } catch (e) {
    problem = (e as Error).message
  }
  const name = (s: Step) => steps.indexOf(s) + 1 + ' ' + label(c, s.agent) + ' · ' + jobs[s.job]
  // Steps that finish before this one. Only those can receive its corrections.
  const before = (s: Step) => {
    const stage = plan.find((x) => x.id === s.id)
    return stage ? steps.filter((x) => depends(plan, stage, x.id)).map((x) => x.id) : []
  }
  const input = plan.find((s) => s.job === 'check')?.after[0]
  return (
    <div className="plan">
      <label>
        Start from a template
        <select
          aria-label="Workflow template"
          className="verify-select"
          value=""
          onChange={(e) => {
            if (!e.target.value) return
            const reuse = e.target.value === 'delivery-team'
            change(applyPreset(c, reuse ? 'delivery' : e.target.value, reuse))
            setLinear(true)
          }}
        >
          <option value="">Keep my team</option>
          {c.agents.length === presets.delivery.team.length && (
            <option value="delivery-team">
              Design, verify, review, document · use my agents in list order
            </option>
          )}
          {Object.entries(presets).map(([key, preset]) => (
            <option key={key} value={key}>
              {preset.name} ({preset.about})
            </option>
          ))}
        </select>
      </label>
      <div className={'flow' + (problem ? ' error' : '')} role="status" aria-label="Execution order">
        {problem ||
          plan.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ' → '}
              <b>{label(c, s.agent)}</b>
              {s.job !== 'check' && ' ' + jobs[s.job]}
            </span>
          ))}
      </div>
      <div className="checks">
        <label>
          <input
            type="checkbox"
            checked={linear}
            onChange={(e) => {
              setLinear(e.target.checked)
              if (e.target.checked) apply(steps, true)
            }}
          />
          Run the steps one after another, in this order
        </label>
      </div>
      <ol>
        {steps.map((s, i) => (
          <li key={s.id}>
            <div className="step">
              <div className="step-main">
                <Icon job={s.job} size={16} />
                <b>{i + 1}</b>
                <select
                  aria-label={'Responsibility of step ' + (i + 1)}
                  value={s.job}
                  onChange={(e) => {
                    const job = e.target.value as Job
                    edit(s.id, { job, ...(job === 'review' ? {} : { revise: undefined }) })
                  }}
                >
                  {Object.entries(jobs).map(([key, text]) => (
                    <option key={key} value={key}>
                      {text}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={'Agent for step ' + (i + 1)}
                  value={s.agent}
                  onChange={(e) => edit(s.id, { agent: e.target.value })}
                >
                  {c.agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <button aria-label={'Move step ' + (i + 1) + ' up'} disabled={!i} onClick={() => swap(i, -1)}>
                  <ArrowUp />
                </button>
                <button
                  aria-label={'Move step ' + (i + 1) + ' down'}
                  disabled={i === steps.length - 1}
                  onClick={() => swap(i, 1)}
                >
                  <ArrowDown />
                </button>
                <button
                  aria-label={'Remove step ' + (i + 1)}
                  disabled={steps.length === 1}
                  onClick={() => apply(withoutStep(steps, s.id))}
                >
                  <Trash2 />
                </button>
              </div>
              {!linear && (
                <fieldset aria-label={'Step ' + (i + 1) + ' waits for'}>
                  <legend>Waits for</legend>
                  {[
                    ...steps.filter((x) => x !== s).map((x) => [x.id, name(x)]),
                    ...(c.verification || s.after.includes('rtlgym') ? [['rtlgym', 'RTLGym checks']] : []),
                  ].map(([id, text]) => (
                    <label key={id}>
                      <input
                        type="checkbox"
                        checked={s.after.includes(id)}
                        onChange={(e) =>
                          edit(s.id, {
                            after: e.target.checked ? [...s.after, id] : s.after.filter((x) => x !== id),
                          })
                        }
                      />
                      {text}
                    </label>
                  ))}
                </fieldset>
              )}
              {s.job === 'review' && (
                <label className="step-line">
                  Send corrections to
                  <select
                    aria-label={'Corrections from step ' + (i + 1)}
                    value={s.revise ?? ''}
                    onChange={(e) => edit(s.id, { revise: e.target.value || undefined })}
                  >
                    <option value="">Whoever made the faulty work</option>
                    {steps
                      .filter((x) => x.id === s.revise || (x !== s && before(s).includes(x.id)))
                      .map((x) => (
                        <option key={x.id} value={x.id}>
                          {name(x)}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <details>
                <summary>{s.instructions ? 'Step instructions' : 'Add step instructions'}</summary>
                <textarea
                  aria-label={'Instructions for step ' + (i + 1)}
                  rows={2}
                  spellCheck
                  maxLength={2400}
                  placeholder="Extra guidance for this step only"
                  value={s.instructions ?? ''}
                  onChange={(e) => edit(s.id, { instructions: e.target.value || undefined })}
                />
              </details>
            </div>
            {s.id === input && (
              <div className="step tool">
                <Cpu />
                <span>
                  <b>RTLGym</b> compiles, lints, simulates and synthesizes. A failed check goes back to the
                  agent whose file is wrong.
                </span>
              </div>
            )}
          </li>
        ))}
      </ol>
      <button disabled={steps.length >= maxSteps} onClick={() => change(addStep(c, c.agents.at(-1)!.id))}>
        <Plus />
        Add step
      </button>
      {!c.verification && (
        <p>
          RTLGym is off for this project, so no tools check the files. Turn it on under Project & task →
          Verification.
        </p>
      )}
    </div>
  )
}
