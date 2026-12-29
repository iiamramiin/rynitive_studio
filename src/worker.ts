import { spawn, execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { validateGrade, type Verifier } from './verification.ts'
import type { Verification } from './domain.ts'

export const image = 'rynitive-rtlgym:0.3.0-2'
export const maxWorkerBytes = 384 * 1024
const windows = process.platform === 'win32'
export function desktopPaths(env: NodeJS.ProcessEnv) {
  return [
    path.win32.join(env.ProgramFiles || 'C:\\Program Files', 'Docker', 'Docker'),
    ...(env.LOCALAPPDATA ? [path.win32.join(env.LOCALAPPDATA, 'Programs', 'DockerDesktop')] : []),
  ]
    .filter((p) => /^[A-Z]:\\/i.test(p))
    .map((p) => path.win32.join(p, 'resources', 'bin', 'docker.exe'))
}
const endpoint = windows ? 'npipe:////./pipe/docker_engine' : 'unix:///var/run/docker.sock'
export class WorkerIssue extends Error {
  constructor(
    readonly kind: 'unavailable' | 'inconclusive',
    message: string,
  ) {
    super(message)
  }
}
const unavailable = () =>
  new WorkerIssue(
    'unavailable',
    'RTLGym unavailable. Start Docker Desktop in Linux mode and run Setup-RTLgym.cmd for worker 0.3.0-2. Resume to retry.',
  )
const invalid = () =>
  new WorkerIssue(
    'inconclusive',
    'RTLGym returned incomplete or mismatched evidence. Check the worker and resume.',
  )
export function sandboxArgs(name: string) {
  return [
    'run',
    '--rm',
    '--interactive',
    '--pull=never',
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--user=65534:65534',
    '--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=384m,mode=1777',
    '--memory=2g',
    '--cpus=2',
    '--pids-limit=96',
    '--log-driver=none',
    '--name',
    name,
    image,
  ]
}
export function workerEnv(dir: string) {
  const env: NodeJS.ProcessEnv = { HOME: dir, USERPROFILE: dir, TEMP: dir, TMP: dir }
  for (const key of ['SYSTEMROOT', 'WINDIR', 'SystemDrive']) if (process.env[key]) env[key] = process.env[key]
  return env
}
// Use an explicit local endpoint and empty CLI config. Never inherit remote
// contexts, proxy settings, registry credentials or the Codex environment.
export async function invoke(payload: object, signal: AbortSignal) {
  signal.throwIfAborted()
  const docker = (windows ? desktopPaths(process.env) : ['/usr/bin/docker']).find((p) => fs.existsSync(p))
  if (!docker)
    throw new WorkerIssue(
      'unavailable',
      'RTLGym unavailable. Install Docker Desktop with Linux containers, complete setup and run Setup-RTLgym.cmd. Resume to check again.',
    )
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rynitive-rtl-'))
  const name = 'rynitive-' + randomUUID()
  const options = { cwd: dir, env: workerEnv(dir), windowsHide: true, shell: false as const }
  const flags = ['--config', dir, '--host', endpoint]
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const proc = spawn(docker, [...flags, ...sandboxArgs(name)], options)
      let size = 0,
        aborted = false,
        failed = false
      const chunks: Buffer[] = []
      const stop = () => {
        if (aborted) return
        aborted = true
        proc.kill()
      }
      const abort = () => stop()
      signal.addEventListener('abort', abort, { once: true })
      proc.stdin.on('error', () => {
        failed = true
      })
      proc.stderr.resume()
      proc.stdout.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > maxWorkerBytes) stop()
        else chunks.push(chunk)
      })
      proc.on('error', () => {
        failed = true
      })
      proc.once('close', (code) => {
        signal.removeEventListener('abort', abort)
        if (aborted || failed || code !== 0) {
          const issue = signal.aborted
            ? signal.reason
            : aborted
              ? invalid()
              : code === 125 || failed
                ? unavailable()
                : new WorkerIssue('inconclusive', 'RTLGym worker exited early. Check resources and resume.')
          // The CLI can detach from a running container on Windows.
          if (aborted)
            execFile(docker, [...flags, 'rm', '-f', name], { ...options, timeout: 5000 }, () => reject(issue))
          else reject(issue)
          return
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          reject(invalid())
        }
      })
      proc.stdin.end(JSON.stringify(payload))
    })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
export class LocalWorker implements Verifier {
  constructor(private transport = invoke) {}
  private async request(body: object, signal: AbortSignal) {
    const result = (await this.transport(body, signal)) as any
    if (result?.error === 'unavailable' || result?.error === 'incompatible') throw unavailable()
    if (!result || result.error) throw invalid()
    return result
  }
  async probe(signal: AbortSignal, task: Verification = 'popcount16') {
    const data = await this.request({ op: 'probe', task }, signal)
    if (data.ready !== true || data.task !== task || data.version !== (task === 'popcount16' ? 1 : 2))
      throw invalid()
  }
  async grade(reply: string, signal: AbortSignal, task: Verification = 'popcount16', bench?: string) {
    const result = await this.request({ op: 'grade', task, reply, ...(bench ? { bench } : {}) }, signal)
    try {
      return validateGrade(result, reply, task, bench)
    } catch {
      throw invalid()
    }
  }
}
