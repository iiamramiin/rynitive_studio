// Intentionally exit one process at each durable boundary, including a crash
// while a simulated turn is pending. No Electron APIs or user profile.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { defaults } from '../src/domain.ts'
import { Demo, Workflow } from '../src/workflow.ts'
import { Store } from '../src/store.ts'
const [dir, stage] = process.argv.slice(2)
const store = new Store(dir)
const demo = new Demo(stage === 'interrupt' ? 60000 : 0)
const workflow = new Workflow(store, {
  demo,
  live: {
    execute() {
      throw Error('Live disabled')
    },
  },
})
async function idle() {
  while (workflow.busy) await new Promise((res) => setTimeout(res, 5))
}
let run = store.runs[0]
if (stage === 'begin') {
  const p = { id: randomUUID(), folder: dir, config: { ...defaults('Restart test'), manual: true } }
  store.save(p)
  run = workflow.start(p, 'demo')
  assert.equal(run.status, 'approval')
} else if (stage === 'interrupt') {
  assert.equal(run.status, 'approval')
  workflow.resume(run)
  workflow.approve(run)
  assert(run.pending.turn)
  process.exit(0)
} else if (stage === 'resume') {
  assert.equal(run.status, 'paused')
  assert(run.pending.turn)
  workflow.resume(run)
  await idle()
  assert.equal(run.status, 'approval')
  assert.equal(run.step, 1)
} else if (stage === 'pause') {
  workflow.resume(run)
  workflow.approve(run)
  workflow.pause(run)
  await idle()
  assert.equal(run.status, 'paused')
  assert.equal(run.step, 2)
} else if (stage === 'finish') {
  assert.equal(run.status, 'paused')
  workflow.resume(run)
  for (let i = 0; i < 3; i++) {
    assert.equal(run.status, 'approval')
    workflow.approve(run)
    await idle()
  }
  assert.equal(run.status, 'completed')
} else throw Error('unexpected stage')
