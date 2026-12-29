// Acceptance requires the real image. Fail explicitly when its runtime is unavailable.
import assert from 'node:assert/strict'
import { LocalWorker, WorkerIssue } from '../src/worker.ts'
import fixtures from '../src/pilot-fixtures.json' with { type: 'json' }
import { digest, type Grade } from '../src/verification.ts'
import { Workflow, Demo } from '../src/workflow.ts'
import { defaults } from '../src/domain.ts'
import { Store, markdown } from '../src/store.ts'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { blinker, brokenBlinker, blinkBench, svFence } from '../src/blinker.ts'

// These designs simulate the requested function. The incomplete unique cases
// let synthesis fold each output to a constant. Static rejection is insufficient.
function expectZeroCellFailure(g: Grade) {
  const detail = JSON.stringify(g.checks)
  assert.equal(g.graderVersion, '13')
  assert.equal(g.checks.simulation.status, 'passed', detail)
  assert.equal(g.checks.synthesis.status, 'passed', detail)
  assert.match(g.checks.synthesis.detail, /\bcells 0\b.*\bflops 0\b/)
  assert.equal(g.checks.formal.status, 'failed', detail)
  assert.equal(g.accepted, false)
  assert.equal(g.verdict, 'failed', detail)
  assert(g.testEscape)
  console.log('PASS', g.task, 'zero-cell design failed formal comparison')
}

try {
  const worker = new LocalWorker()
  const limit = () => AbortSignal.timeout(300000)
  await worker.probe(AbortSignal.timeout(30000), 'led_blinker')
  const led = (rtl: string, tb = blinkBench) =>
    worker.grade(svFence(rtl), limit(), 'led_blinker', svFence(tb))
  const passed = await led(blinker)
  assert.equal(passed.graderVersion, '13')
  assert.equal(passed.verdict, 'passed', JSON.stringify(passed.checks) + ' ' + passed.bench?.check.detail)
  assert.equal(passed.scope, 'bounded')
  assert.equal(passed.depth, 16)
  assert.equal(passed.bench?.check.status, 'passed')
  assert.equal(passed.bench?.codeHash, digest(blinkBench))
  // Reset still clears the counter, but an arbitrary initial LED value
  // must remain observable in the proof after the first reset edge.
  const missingReset = blinker.replace('            led <= 0;\n', '')
  assert.notEqual(missingReset, blinker)
  assert.match(missingReset, /if \(!rst_n\) begin\s+count <= 0;\s+end/)
  const unreset = await led(missingReset)
  assert.equal(unreset.graderVersion, '13')
  assert.equal(unreset.accepted, false)
  assert.equal(unreset.verdict, 'failed', JSON.stringify(unreset.checks))
  assert.equal(unreset.checks.formal.status, 'failed', unreset.checks.formal.detail)
  assert.equal(unreset.scope, 'bounded')
  assert.equal(unreset.depth, 16)
  console.log('PASS LED without an output reset failed the 16-cycle proof')
  const qualified = await led(blinker.replace('if (!rst_n)', 'unique if (!rst_n)'))
  assert.equal(qualified.verdict, 'passed', JSON.stringify(qualified.bench?.check))
  assert.equal(qualified.bench?.check.status, 'passed')
  console.log(
    'PASS LED',
    passed.codeHash,
    passed.checks.simulation.detail,
    passed.checks.formal.detail,
    passed.bench.check.detail,
  )
  const paused = await led(brokenBlinker)
  assert.equal(paused.verdict, 'failed')
  assert.equal(paused.checks.simulation.status, 'failed')
  assert.equal(paused.checks.formal.status, 'failed')
  const internalLed = blinker.replace(/\bled\b/g, 'led_i').replace('output logic led_i', 'output logic led')
  const constantLed = internalLed.replace(
    '    localparam',
    `    logic led_i;
    always_comb begin
        led = 1'b0;
        unique case (led_i)
            1'b1: led = 1'b1;
        endcase
    end
    localparam`,
  )
  expectZeroCellFailure(await led(constantLed))
  const lateBug = internalLed.replace(
    '    localparam',
    `    logic led_i;
    logic [12:0] age;
    always_ff @(posedge clk) begin
        if (!rst_n) age <= 0;
        else age <= age + 1'b1;
    end
    assign led = led_i ^ (age >= 13'd4000);
    localparam`,
  )
  const late = await led(lateBug)
  assert.equal(late.verdict, 'failed')
  assert.equal(late.checks.simulation.status, 'failed')
  assert.match(late.checks.simulation.detail, /varied_enable/)
  assert.equal(late.checks.formal.status, 'passed')
  console.log('PASS LED simulation caught inversion after 4000 clocks beyond the formal bound')
  const weak = await led(
    blinker,
    blinkBench.replace('if (a !==', 'if (0 && (a !==').replace(' / 4) % 2)', ' / 4) % 2))'),
  )
  assert.equal(weak.bench?.repair, 'tester')
  assert.match(weak.bench!.check.detail, /ignored enable/)
  console.log('PASS LED rejected a broken design and a testbench that ignored the defect')
  await worker.probe(AbortSignal.timeout(30000), 'custom')
  const directed = internalLed.replaceAll('led_blinker', 'project_top').replace(
    '    localparam',
    `    logic led_i;
    assign led = 1'b0
    // synthesis translate_off
      | led_i
    // synthesis translate_on
    ;
    localparam`,
  )
  const rejected = await worker.grade(
    svFence(directed),
    limit(),
    'custom',
    svFence(blinkBench.replaceAll('led_blinker', 'project_top')),
  )
  assert.equal(rejected.verdict, 'failed')
  assert.equal(rejected.checks.static.status, 'failed')
  assert.match(rejected.checks.static.detail, /translate_off.*write the full logic instead/i)
  assert.equal(rejected.checks.synthesis.status, 'skipped')
  const commented = directed
    .replace('synthesis translate_off', 'a unique case')
    .replace('synthesis translate_on', 'end of expression')
  const synthesized = await worker.grade(
    svFence(commented),
    limit(),
    'custom',
    svFence(blinkBench.replaceAll('led_blinker', 'project_top')),
  )
  assert.equal(synthesized.verdict, 'passed', JSON.stringify(synthesized.checks))
  assert.equal(synthesized.code, commented)
  assert.equal(synthesized.codeHash, digest(commented))
  assert.match(synthesized.checks.synthesis.detail, /\bflops [1-9]\d*\b/)
  console.log(
    'PASS translate_off rejected and ordinary comments retained flops',
    synthesized.checks.synthesis.detail,
  )
  const custom = await worker.grade(
    svFence(blinker.replaceAll('led_blinker', 'project_top')),
    limit(),
    'custom',
    svFence(blinkBench.replaceAll('led_blinker', 'project_top')),
  )
  assert.equal(custom.verdict, 'passed', JSON.stringify(custom.checks))
  assert.equal(custom.scope, 'none')
  assert.equal(custom.checks.formal.status, 'skipped')
  console.log('PASS custom testbench, no formal proof')
  await worker.probe(AbortSignal.timeout(30000))
  const constantCount = `module popcount16(input logic [15:0] x, output logic [4:0] count);
    logic [4:0] sum;
    always_comb begin
        sum = '0;
        for (int i = 0; i < 16; i++) sum = sum + {4'b0, x[i]};
        count = '0;
        for (int j = 0; j < 5; j++) begin
            unique case (sum[j])
                1'b1: count[j] = 1'b1;
            endcase
        end
    end
endmodule
`
  expectZeroCellFailure(await worker.grade(svFence(constantCount), limit(), 'popcount16'))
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
  console.log('PASS · all three isolated RTLGym fixtures')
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
