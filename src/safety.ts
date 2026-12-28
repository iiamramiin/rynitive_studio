import fs from 'node:fs'
import path from 'node:path'
export function redact(s: string) {
  return s
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,
      '[private key removed]',
    )
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[\w.-]{8,}/gi, '[credential removed]')
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token removed]')
    .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer [removed]')
    .replace(
      /\b((?:[\w.-]*[_-])?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|token|password|secret|authorization|cookie|code_verifier|client_secret))["']?\s*[:=]\s*[^\n]+/gi,
      '$1=[removed]',
    )
    .replace(/([?&](?:code|state|id_token_hint)=)[^&\s]+/gi, '$1[removed]')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g, '')
}
export function clean<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_, v) => (typeof v === 'string' ? redact(v) : v)))
}
export function atomic(file: string, data: string | Buffer) {
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, data, { mode: 0o600, flush: true })
  fs.renameSync(tmp, file)
}
export function root(folder: string) {
  if (!path.isAbsolute(folder) || folder.startsWith('\\\\') || fs.lstatSync(folder).isSymbolicLink())
    throw Error('Choose a local project directory without a link.')
  const dir = fs.realpathSync.native(folder)
  if (path.parse(dir).root === dir || !fs.statSync(dir).isDirectory())
    throw Error('Select a project folder below a drive root.')
  return dir
}
export function source(folder: string, file: string) {
  if (
    !/\.(?:svh?|vh?|vhdl?|py|txt|md|c|cpp|h|rs|ts|js)$/i.test(file) ||
    path.basename(file).includes(':') ||
    path.basename(file).startsWith('.')
  )
    throw Error('Choose a supported source file.')
  const dir = root(folder),
    real = fs.realpathSync.native(file),
    rel = path.relative(dir, real)
  if (
    dir !== folder ||
    path.isAbsolute(rel) ||
    rel.split(path.sep).includes('..') ||
    real !== path.resolve(file) ||
    fs.lstatSync(file).isSymbolicLink()
  )
    throw Error('Source must be inside the selected folder without links.')
  const fd = fs.openSync(real, 'r')
  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 12000)
      throw Error('Use one plain source file up to 12 KB without hard links.')
    const input = fs.readFileSync(fd, 'utf8')
    if (input.includes('\0')) throw Error('Expected UTF-8 text.')
    return redact('\n\nSource excerpt — ' + path.basename(file) + '\n' + input)
  } finally {
    fs.closeSync(fd)
  }
}
