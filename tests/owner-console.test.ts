import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'
import { actions } from '../src/domain.ts'
import { OwnerConsole, openConsole, consoleInput } from '../src/owner-console.ts'

test('interactive session and stream cannot be supplied as workspace commands', () => {
  const session = randomUUID(),
    project = randomUUID()
  const start = { project, session, cols: 100, rows: 20 }
  assert(openConsole.safeParse(start).success)
  for (const extra of [{ command: 'Get-Date' }, { cwd: 'C:\\Windows' }, { origin: 'agent' }, { rows: 0 }])
    assert(!openConsole.safeParse({ ...start, ...extra }).success)
  const action = { session, kind: 'input', data: 'Get-Date' }
  assert(!actions.safeParse({ op: 'workspace', project, action }).success)
  assert(!actions.safeParse({ op: 'owner-open', ...start }).success)
  assert(!consoleInput.safeParse({ ...action, origin: 'agent' }).success)
  assert(!consoleInput.safeParse({ ...action, data: 'x'.repeat(65537) }).success)
})

test(
  'interactive Windows PTY keeps state and cwd, rejects stale input, exits and disconnects',
  {
    skip: process.platform !== 'win32',
    timeout: 35000,
  },
  async (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio shell '))
    const host = path.resolve('.check', randomUUID() + '.cjs')
    const shell = new OwnerConsole(host)
    const opts = { project: randomUUID(), session: randomUUID(), cols: 180, rows: 24 }
    let output = ''
    let code: number | undefined
    t.after(async () => {
      await shell.close()
      fs.rmSync(host, { force: true })
      await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 5 })
    })
    await build({
      entryPoints: ['src/console-host.ts'],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile: host,
    })
    const start = () =>
      shell.start(temp, opts, (event) => {
        if ('exit' in event) code = event.exit
        else {
          output += event.data
          shell.receive({ session: opts.session, kind: 'ack', size: event.data.length })
        }
      })
    const wait = async (check: () => boolean) => {
      const deadline = Date.now() + 12000
      while (!check()) {
        if (code !== undefined || Date.now() > deadline)
          assert.fail('PowerShell did not respond, exit ' + code)
        await new Promise((r) => setTimeout(r, 40))
      }
    }
    const type = (data: string) => shell.receive({ session: opts.session, kind: 'input', data })
    start()
    assert.throws(start, /already running/)
    await wait(() => output.includes('PS '))
    shell.receive({ session: randomUUID(), kind: 'input', data: 'exit 93\r' })
    shell.receive({ session: opts.session, kind: 'resize', cols: 159, rows: 25 })
    type('$localNumber = 208\r')
    type('Write-Output ($localNumber * 71)\r')
    await wait(() => output.includes('14768'))
    type('Write-Output (Split-Path -Leaf (Get-Location))\r')
    await wait(() => output.includes(path.basename(temp)))
    type('exit 17\r')
    await wait(() => !shell.busy)
    assert.equal(code, 17)
    output = ''
    code = undefined
    opts.session = randomUUID()
    start()
    await wait(() => output.includes('PS '))
    await shell.close()
    assert.equal(shell.busy, false)
  },
)
