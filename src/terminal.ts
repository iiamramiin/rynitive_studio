import { execFile } from 'node:child_process'
import path from 'node:path'
import { Sources, ProjectError, hash } from './sources.ts'
import { redact } from './safety.ts'

// No interpolated script, user PATH, profile, implicit imports, or project file execution.
// Send only the validated snapshot through stdin. Even the reviewed command is data.
const script = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$inputBytes = [Convert]::FromBase64String([Console]::ReadLine())
$request = [System.Text.Encoding]::UTF8.GetString($inputBytes) | ConvertFrom-Json
switch ($request.op) {
 'Get-Location' { [Console]::WriteLine((Get-Location).Path) }
 'Get-ChildItem' { foreach($name in $request.names){[Console]::WriteLine($name)} }
 'Get-FileHash' {
    $sha = [Security.Cryptography.SHA256]::Create()
    $sum = $sha.ComputeHash([Convert]::FromBase64String($request.bytes))
    [Console]::WriteLine([BitConverter]::ToString($sum).Replace('-','').ToLowerInvariant())
 }
 'Get-Content' { [Console]::Write($request.text) }
 'Measure-Object' {
    $m = $request.text | Measure-Object -Line -Word -Character
    [Console]::WriteLine(('Lines {0}    Words {1}    Characters {2}' -f $m.Lines,$m.Words,$m.Characters))
 }
 default { exit 2 }
}
`
export function prepareCommand(files: Sources, command: string) {
  if (command.length > 512 || /[\r\n\0]/.test(command))
    throw new ProjectError('Only one project command at a time.')
  const match = command
    .trim()
    .match(
      /^(Get-Location|Get-ChildItem|Get-Content|Get-FileHash|Measure-Object)(?: +(?:"([^"]+)"|([^"]+)))?$/i,
    )
  const op = match?.[1].toLowerCase()
  const target = (match?.[2] ?? match?.[3] ?? '').replaceAll('\\', '/')
  let input: object
  if (op === 'get-location' && !target) input = { op: 'Get-Location', folder: files.dir }
  else if (op === 'get-childitem')
    input = { op: 'Get-ChildItem', names: files.list(target).map((i) => i.name + (i.folder ? '/' : '')) }
  else if (target && ['get-content', 'get-filehash', 'measure-object'].includes(op!)) {
    const doc = files.read(target)
    input =
      op === 'get-filehash'
        ? { op: 'Get-FileHash', bytes: files.bytes(doc).toString('base64') }
        : {
            op: op === 'get-content' ? 'Get-Content' : 'Measure-Object',
            text: doc.content,
            version: doc.version,
          }
  } else
    throw new ProjectError(
      'Allowed commands are Get-Location, Get-ChildItem [folder], Get-Content file, Get-FileHash file and Measure-Object file.',
    )
  const data = JSON.stringify(input)
  return { fingerprint: hash(data), data }
}
export async function runCommand(folder: string, data: string, signal: AbortSignal) {
  if (process.platform !== 'win32')
    throw new ProjectError('The project terminal requires Windows PowerShell.')
  const system = process.env.SystemRoot || 'C:\\Windows'
  const home = path.join(system, 'System32', 'WindowsPowerShell', 'v1.0')
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      path.join(home, 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      {
        shell: false,
        cwd: folder,
        windowsHide: true,
        timeout: 15000,
        signal,
        maxBuffer: 1024 * 1024,
        env: {
          SystemRoot: system,
          WINDIR: system,
          Path: path.join(system, 'System32'),
          PSModulePath: path.join(home, 'Modules'),
        },
        encoding: 'utf8',
      },
      (err, out) => {
        if (err)
          reject(
            new ProjectError(
              signal.aborted
                ? 'Command stopped.'
                : err.killed
                  ? 'Command timed out after 15 seconds.'
                  : 'PowerShell failed. Check Windows PowerShell availability and local policy.',
            ),
          )
        else resolve(redact(out.slice(0, 32000)) + (out.length > 32000 ? '\n[Output truncated]' : ''))
      },
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(Buffer.from(data).toString('base64') + '\r\n')
  })
}
