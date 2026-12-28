// Acceptance requires the real image. Fail explicitly when its runtime is unavailable.
import assert from 'node:assert/strict'
import { LocalWorker, WorkerIssue } from '../src/worker.ts'
import fixtures from '../src/pilot-fixtures.json' with { type: 'json' }
import { digest } from '../src/verification.ts'
import { Workflow, Demo } from '../src/workflow.ts'
import { defaults } from '../src/domain.ts'
import { Store, markdown } from '../src/store.ts'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

try {
  const worker = new LocalWorker()
  await worker.probe(AbortSignal.timeout(30000))
  for (const [name, source] of Object.entries(fixtures)) {
    const g = await worker.grade(source, AbortSignal.timeout(300000))
    assert.equal(g.replyHash, digest(source))
    assert.equal(g.scope, 'exhaustive')
    for (const k of ['compile', 'static', 'lint', 'synthesis'] as const)
      assert.equal(g.checks[k].status, 'passed', name + ' ' + k)
    assert.equal(g.verdict, name === 'good_loop' ? 'passed' : 'failed')
    assert.equal(g.checks.simulation.status, name === 'bug_width' ? 'failed' : 'passed')
    assert.equal(g.checks.formal.status, name === 'good_loop' ? 'passed' : 'failed')
    if (name === 'bug_width') assert.match(g.checks.simulation.detail, /ffff.*count=0.*expected 16/i)
    if (name === 'escape_rare_input') {
      assert(g.testEscape)
      assert.match(g.checks.formal.detail, /beef.*reference\[count=0x0*d\].*yours\[count=0x0*c\]/i)
    }
    console.log(name, g.verdict, g.codeHash, g.checks.simulation.detail, g.checks.formal.detail)
  }
  console.log('PASS · all three isolated RTLgym fixtures')
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rynitive-pilot-'))
  try {
    const db = new Store(folder)
    const finished = Promise.withResolvers<void>()
    const wf: Workflow = new Workflow(
      db,
      {
        demo: new Demo(0),
        live: {
          execute: async () => {
            throw Error('Live forbidden')
          },
        },
      },
      () => {
        if (!wf.active && !wf.busy) finished.resolve()
      },
      60000,
      worker,
    )
    const run = wf.start(
      {
        id: randomUUID(),
        folder,
        config: { ...defaults('Pilot'), verification: 'popcount16', fixture: 'escape_rare_input' },
      },
      'pilot',
    )
    await finished.promise
    assert.equal(run.status, 'completed')
    const results = run.events.filter((e) => e.type === 'grade')
    assert.deepEqual(
      results.map((e) => e.grade?.verdict),
      ['failed', 'passed'],
    )
    assert(results[0].grade?.testEscape)
    assert(
      run.events.some(
        (e) => e.type === 'handoff' && e.agent === 'implementer' && e.refs?.includes(results[0].seq),
      ),
    )
    assert(run.events.findLast((e) => e.type === 'reply')?.text.includes(results[1].grade!.codeHash))
    assert.equal(markdown(run), fs.readFileSync(db.file(run, '.md'), 'utf8'))
    console.log('PASS · local Pilot, correction, regrade and saved report')
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
} catch (e) {
  if (!(e instanceof WorkerIssue)) throw e
  console.error('NOT VERIFIED · ' + e.message)
  process.exitCode = 1
}
