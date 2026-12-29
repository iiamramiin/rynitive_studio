import { z } from 'zod'
import type { Entry, Run } from './domain.ts'
import { replyStep } from './plan.ts'
export const languages: Record<string, string> = {
  sv: 'SystemVerilog',
  svh: 'SystemVerilog',
  v: 'Verilog',
  vh: 'Verilog',
  vhd: 'VHDL',
  vhdl: 'VHDL',
  py: 'Python',
  md: 'Markdown',
  txt: 'Plain text',
  c: 'C',
  h: 'C',
  cpp: 'C++',
  rs: 'Rust',
  ts: 'TypeScript',
  js: 'JavaScript',
  xdc: 'Constraints',
  sdc: 'Constraints',
}
export const language = (file: string) => {
  const ext = file.split('.').at(-1)?.toLowerCase() ?? ''
  return Object.hasOwn(languages, ext) ? languages[ext] : undefined
}
const origin = z
  .object({ run: z.string().uuid(), seq: z.number().int().positive(), block: z.number().int().nonnegative() })
  .strict()
export type Origin = z.infer<typeof origin>
const file = z.string().min(1).max(400)
export const operation = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list'), dir: z.string().max(400) }).strict(),
  z.object({ kind: z.literal('read'), file }).strict(),
  z
    .object({
      kind: z.literal('edit'),
      file,
      version: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .nullable(),
      content: z.string().max(524288),
    })
    .strict(),
  z.object({ kind: z.literal('propose'), file, origin }).strict(),
  z.object({ kind: z.literal('command'), command: z.string().min(1).max(512) }).strict(),
  z.object({ kind: z.literal('suggestion'), origin }).strict(),
  z.object({ kind: z.enum(['accept', 'reject', 'stop']), ticket: z.string().uuid() }).strict(),
])
export type Operation = z.infer<typeof operation>
export type Listing = { name: string; folder: boolean }
export type DocumentState = {
  file: string
  version: string | null
  content: string
  eol: 'CRLF' | 'LF'
  bom: boolean
}
export type Review = {
  ticket: string
  by: string
  command?: string
  original?: DocumentState
  content?: string
}
export type Result = {
  listing?: Listing[]
  doc?: DocumentState
  review?: Review
  output?: string
  cancelled?: boolean
}
export type Proposal = { origin: Origin; by: string; command?: string; content?: string; file?: string }
export function proposals(run: Run | undefined, e: Entry): Proposal[] {
  if (!run || e.type !== 'reply' || !['demo', 'codex', 'fixture'].includes(e.source)) return []
  const by =
    e.source + ' · ' + (run.config.agents.find((x) => x.id === e.agent)?.name ?? e.agent) + ' #' + e.seq
  const result: Proposal[] = []
  // Use the two exact snapshots from the same successful submission. The
  // original replies (including failed attempts) remain visible in the log.
  if (run.config.verification === 'led_blinker' || run.config.verification === 'custom') {
    const event = run.events.findLast((x) => x.grade?.bench && x.grade.verdict === 'passed')
    if (event?.grade?.bench) {
      const pos = event.refs?.indexOf(e.seq)
      if (pos === 0 || pos === 1) {
        const top = event.grade.task === 'led_blinker' ? 'led_blinker' : 'project_top'
        return [
          {
            origin: { run: run.id, seq: e.seq, block: 0 },
            by: by + ' / ' + (event.source === 'demo' ? 'simulated ' : '') + 'grade #' + event.seq,
            file: (pos === 0 ? '' : 'tb_') + top + '.sv',
            content: pos === 0 ? event.grade.code : event.grade.bench.code,
          },
        ]
      }
      // Older attempts and quoted code are not proposals. Other work can add its own files.
      if (replyStep(run, e)?.job !== 'custom') return []
    }
  }
  const add = (item: Partial<Proposal>) =>
    result.push({ origin: { run: run.id, seq: e.seq, block: result.length }, by, ...item })
  const suffix: Record<string, string> = {
    sv: 'sv',
    systemverilog: 'sv',
    v: 'v',
    verilog: 'v',
    vhdl: 'vhd',
    vhd: 'vhd',
    py: 'py',
    python: 'py',
    c: 'c',
    cpp: 'cpp',
    js: 'js',
    ts: 'ts',
    javascript: 'js',
    typescript: 'ts',
  }
  const text = e.text.replace(/\r\n/g, '\n')
  function code(ext: string, content: string) {
    const name = content.match(/^\s*(?:module|entity)\s+([A-Za-z_]\w*)/im)?.[1] ?? 'proposal'
    add({ file: name + '.' + ext, content })
  }
  for (const m of text.matchAll(/^```(\w+)[ \t]*\n([\s\S]*?)^```[ \t]*$/gm)) {
    const lang = m[1].toLowerCase()
    if (['powershell', 'pwsh', 'ps1'].includes(lang)) add({ command: m[2].trim() })
    else if (Object.hasOwn(suffix, lang)) code(suffix[lang], m[2])
  }
  if (!result.length && /^(?:\s*\/\/[^\n]*\n)*\s*module\s+\w+[\s\S]*\bendmodule\s*$/.test(text))
    code('sv', text)
  return result
}
