// Runs in a dedicated Node process. The only executable we launch is the
// system Windows PowerShell. The terminal stream never enters a Studio run.
import path from 'node:path'
import { createRequire } from 'node:module'
import type { ConsoleInput } from './owner-console'

interface Pty {
  write(data: string): void
  resize(cols: number, rows: number): void
  pause(): void
  resume(): void
  kill(): void
  onData(fn: (data: string) => void): void
  onExit(fn: (info: { exitCode: number }) => void): void
  on(event: 'error', fn: () => void): void
}

const native = createRequire(__filename)(path.join(__dirname, '../vendor/node-pty')) as {
  spawn(file: string, args: string[], options: object): Pty
}
const system = process.env.SystemRoot || 'C:\\Windows'
const file = path.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const env = { ...process.env }
for (const key of Object.keys(env)) {
  if (
    /^(?:ELECTRON_|NODE_CHANNEL_|NODE_OPTIONS$|NODE_EXTRA_CA_CERTS$|OPENAI_|CODEX_|CHATGPT_|RYNITIVE_)/i.test(
      key,
    )
  )
    delete env[key]
}
const term = native.spawn(file, ['-NoLogo', '-NoProfile'], {
  cwd: process.cwd(),
  cols: Number(process.argv[2]),
  rows: Number(process.argv[3]),
  env: { ...env, TERM: 'xterm-256color' },
})
let closing = false
let pending = 0
function stop() {
  if (closing) return
  closing = true
  try {
    term.kill()
  } finally {
    setTimeout(() => process.exit(0), 1500)
  }
}
process.on('disconnect', stop)
term.on('error', stop)
term.onExit(({ exitCode }) => {
  if (closing || !process.connected) process.exit(0)
  process.send!({ exit: exitCode ?? -1 }, () => process.exit(0))
})
term.onData((data) => {
  if (!process.connected || closing) return
  pending += data.length
  if (pending >= 256 * 1024) term.pause()
  process.send!({ data })
})
process.on('message', (msg: ConsoleInput) => {
  if (closing) return
  switch (msg.kind) {
    case 'input':
      term.write(msg.data)
      break
    case 'resize':
      // ConPTY can finish before its remaining output has drained.
      try {
        term.resize(msg.cols, msg.rows)
      } catch {
        /* wait for onExit */
      }
      break
    case 'ack':
      pending = Math.max(0, pending - msg.size)
      if (pending < 64 * 1024) term.resume()
      break
    case 'close':
      stop()
      break
  }
})
