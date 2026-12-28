import { fork, type ChildProcess, type ForkOptions } from 'node:child_process'
import path from 'node:path'
import { z } from 'zod'

const dimensions = { cols: z.number().int().min(2).max(500), rows: z.number().int().min(2).max(200) }
const session = z.string().uuid()
export const openConsole = z.object({ project: z.string().uuid(), session, ...dimensions }).strict()
export const consoleInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('input'), session, data: z.string().max(65536) }).strict(),
  z.object({ kind: z.literal('resize'), session, ...dimensions }).strict(),
  z.object({ kind: z.literal('ack'), session, size: z.number().int().positive().max(1048576) }).strict(),
  z.object({ kind: z.literal('close'), session }).strict(),
])
export type ConsoleInput = z.infer<typeof consoleInput>
export type ConsoleOutput = { data: string } | { exit: number }

// A new host for each approved session keeps PTY resources out of Electron's
// main process. The child has no access to Studio's IPC or account objects.
export class OwnerConsole {
  constructor(private host = path.join(__dirname, 'console-host.cjs')) {}
  private active?: { process: ChildProcess; session: string }
  get busy() {
    return !!this.active
  }

  start(folder: string, options: z.infer<typeof openConsole>, send: (output: ConsoleOutput) => void) {
    if (this.active) throw Error('PowerShell is already running.')
    const settings: ForkOptions & { windowsHide: boolean } = {
      cwd: folder,
      windowsHide: true,
      execArgv: [],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    }
    const child = fork(this.host, [String(options.cols), String(options.rows)], settings)
    this.active = { process: child, session: options.session }
    const finish = (exit: number) => {
      if (this.active?.process !== child) return
      this.active = undefined
      send({ exit })
    }
    child.once('error', () => finish(-1))
    child.once('exit', () => finish(-1))
    child.on('message', (event: ConsoleOutput) => {
      if (this.active?.process !== child) return
      if ('exit' in event) finish(event.exit)
      else send(event)
    })
  }

  receive(input: ConsoleInput) {
    if (!this.active || input.session !== this.active.session) return
    if (input.kind === 'close') return this.close()
    if (this.active.process.connected) this.active.process.send(input)
  }

  async close() {
    const child = this.active?.process
    this.active = undefined
    if (!child) return
    if (child.connected) child.disconnect()
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill()
    }, 4000)
    timer.unref()
    await new Promise<void>((resolve) => child.once('exit', () => resolve()))
    clearTimeout(timer)
  }
}
