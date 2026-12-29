import fs from 'node:fs'
import path from 'node:path'
type Rule = [RegExp, string]
const privateKey: Rule = [
  /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,
  '[private key removed]',
]
// GitHub tokens never contain a separator after the prefix. RTL names such as
// ghr_checkpoint_q (global history register) do.
const github = String.raw`gh[pousr]_[A-Za-z0-9]{16,}`
const bearer: Rule = [/\bBearer\s+[^\s"',;]+/gi, 'Bearer [removed]']
const credentials: Rule[] = [
  [
    new RegExp(String.raw`\b(?:${github}|(?:sk-|github_pat_|xox[baprs]-|AKIA)[\w.-]{8,})`, 'gi'),
    '[credential removed]',
  ],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token removed]'],
  bearer,
]
const prose: Rule[] = [
  ...credentials,
  [
    /\b((?:[\w.-]*[_-])?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|token|password|secret|authorization|cookie|code_verifier|client_secret))["']?\s*[:=]\s*[^\n]+/gi,
    '$1=[removed]',
  ],
]
// In RTL, "token = req" is a net and "sk-round_key" is a subtraction. Match only
// text with the shape of an issued credential.
const rtl: Rule[] = [
  [
    new RegExp(
      String.raw`\b(?:${github}|github_pat_\w{40,}|xox[baprs]-\d[\w-]{10,}|AKIA[0-9A-Z]{16}\b|sk-(?=[\w-]*\d)(?=[\w-]*[A-Z])(?=[\w-]*[a-z])[\w-]{20,})`,
      'g',
    ),
    '[credential removed]',
  ],
  [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g, '[token removed]'],
]
const url = /(?:https?:\/\/|\/)[^\s?#]*\?\S+/gi
const query = /([?&](?:code|state|id_token_hint)=)[^&#\s]+/gi
const apply = (s: string, rules: Rule[]) => rules.reduce((text, [find, to]) => text.replace(find, to), s)
const hdl = /^(?:systemverilog|verilog|svh?|vh?|vhdl?)$/i
const unit = /^[ \t]*(?:macro)?(module|package|interface)\s+[A-Za-z_]\w*\s*[#(;][\s\S]*?\bend\1\b/gm
// Match a single expression. A plain name on the right could be a password.
const signal = String.raw`[a-z_]\w*`
const literal = String.raw`\d+'s?[bodh][0-9a-f_xz?]+`
const operand = String.raw`(?:[~!]\s*)?(?:${signal}|${literal})`
const expressions = [
  literal,
  String.raw`${operand}(?:\s*(?:&&?|\|\|?|\^)\s*${operand})+`,
  String.raw`${operand}\s*[+-]\s*${literal}`,
  String.raw`\{\s*${operand}(?:\s*,\s*${operand})+\s*\}`,
  String.raw`${operand}\s*\?\s*${operand}\s*:\s*${operand}`,
].map((body) => new RegExp('^' + body + '$', 'i'))
const condition = new RegExp(String.raw`^if\s*\(\s*${signal}\s*[!=]==?\s*${literal}\s*\)$`, 'i')
function inlineHdl(text: string) {
  if (apply(text, credentials) !== text) return false
  if (condition.test(text)) return true
  const rhs = text
    .replace(/^(?:(?:assign|localparam|parameter)\s+)?[a-z_]\w*\s*(?:=|<=)\s*/i, '')
    .replace(/;$/, '')
    .trimEnd()
  return expressions.some((pattern) => pattern.test(rhs))
}

// Find RTL in mixed text: fenced blocks labeled as an HDL, plus bare
// module ... endmodule text. A labeled fence can only open a block, so it starts a
// new one even when an earlier reply in the same prompt never closed its own.
function rtlSpans(s: string) {
  const spans: Array<[number, number]> = []
  let open: { mark: string; rtl: boolean; from: number } | undefined
  for (const m of s.matchAll(/^[ \t]*(`{3,}|~{3,})([^\n]*)$/gm)) {
    const [line, mark, rest] = m
    const label = rest.trim().split(/\s+/)[0]
    if (open && (mark[0] !== open.mark[0] || mark.length < open.mark.length)) continue
    if (open?.rtl) spans.push([open.from, m.index])
    open = open && !label ? undefined : { mark, rtl: hdl.test(label), from: m.index + line.length }
  }
  if (open?.rtl) spans.push([open.from, s.length])
  for (const m of s.matchAll(unit)) spans.push([m.index, m.index + m[0].length])
  for (const m of s.matchAll(/(?<!`)`([^`\r\n]+)`(?!`)/g)) {
    if (inlineHdl(m[1].trim())) spans.push([m.index, m.index + m[0].length])
  }
  return spans.sort((a, b) => a[0] - b[0])
}
// Set whole when the text is known to be RTL, such as an extracted candidate.
export function redact(s: string, whole = false) {
  s = s.replace(...privateKey)
  let out = '',
    at = 0
  for (const [from, to] of whole ? [[0, s.length]] : rtlSpans(s)) {
    if (to <= at) continue
    if (from > at) out += filterProse(s.slice(at, from))
    out += apply(s.slice(Math.max(from, at), to), rtl)
    at = to
  }
  return (out + filterProse(s.slice(at))).replace(
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g,
    '',
  )
}
const filterProse = (s: string) => apply(s, prose).replace(url, (link) => link.replace(query, '$1[removed]'))
// The offline worker prints signal assignments. Still strip issued credentials.
export const redactTool = (s: string) => redact(s.replace(...bearer), true)
// True when a credential was cut out of RTL, which leaves the code incomplete.
export const cutRtl = (s: string) =>
  rtlSpans(s).some(([from, to]) => /\[(?:private key|credential|token) removed\]/.test(s.slice(from, to)))
export function clean<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (key, v) => {
      if (typeof v !== 'string') return v
      // Only worker checks use the detail field in a journal entry.
      return key === 'detail' ? redactTool(v) : redact(v, key === 'code')
    }),
  )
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
    // The fence keeps the language with the text wherever the task is copied.
    const ticks = '`'.repeat(Math.max(3, ...[...input.matchAll(/`+/g)].map((m) => m[0].length + 1)))
    const label = path.extname(file).slice(1).toLowerCase()
    return redact(
      '\n\nSource excerpt — ' + path.basename(file) + '\n' + ticks + label + '\n' + input + '\n' + ticks,
    )
  } finally {
    fs.closeSync(fd)
  }
}
