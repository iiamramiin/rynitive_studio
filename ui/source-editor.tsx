import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { language, type DocumentState } from '../src/project'
import { useColumnEdit } from './use-column-edit'

const keywords = new Set(
  'module endmodule interface endinterface always_ff always_comb always_latch always begin end if else else_if for foreach assign wire reg logic integer int bit signed unsigned generate endgenerate generate parameter localparam function endfunction task endtask input output inout typedef struct enum return posedge negedge case endcase default or and not xor process is of signal downto to then when others entity architecture library use std_logic std_logic_vector port generic map rising_edge variable elsif component constant def class pass raise with import from as in while break continue yield try except finally async await true false none'.split(
    ' ',
  ),
)
function paint(value: string, lang: string) {
  if (value.length > 80000) return value + '\n'
  const comment = lang === 'Python' ? '#.*' : lang === 'VHDL' ? '--.*' : String.raw`\/\/.*|\/\*[\s\S]*?\*\/`
  const tokens = new RegExp(
    comment + String.raw`|"(?:\\.|[^"\\\n])*"|[a-zA-Z_]\w*|\d+(?:'[dDhHoObB][\da-fA-F_xXzZ]+)?`,
    'g',
  )
  const parts: React.ReactNode[] = []
  let at = 0
  for (const m of value.matchAll(tokens)) {
    const t = m[0],
      kind = /^(?:--|#|\/)/.test(t)
        ? 'comment'
        : t.startsWith('"')
          ? 'string'
          : /^\d/.test(t)
            ? 'number'
            : keywords.has(t.toLowerCase())
              ? 'key'
              : ''
    if (!kind) continue
    parts.push(
      value.slice(at, m.index),
      <span className={'syntax-' + kind} key={m.index}>
        {t}
      </span>,
    )
    at = m.index + t.length
  }
  parts.push(value.slice(at) + '\n')
  return parts
}

export function SourceEditor({
  doc,
  value,
  set,
  save,
}: {
  doc: DocumentState
  value: string
  set: (s: string) => void
  save: () => void
}) {
  const editor = useRef<HTMLTextAreaElement>(null)
  const color = useRef<HTMLPreElement>(null)
  const gutter = useRef<HTMLDivElement>(null)
  const [position, move] = useState([1, 1])
  const [search, show] = useState(false),
    [term, query] = useState(''),
    [miss, failed] = useState(false)
  const lang = language(doc.file) ?? 'Text'
  const highlighted = useMemo(() => paint(value, lang), [value, lang])
  const rows = useMemo(() => value.split('\n'), [value])
  const column = useColumnEdit(editor, rows)
  const lines = rows.length
  const nums = useMemo(() => Array.from({ length: lines }, (_, i) => i + 1).join('\n'), [lines])
  function sync() {
    const el = editor.current!
    color.current!.scrollTop = el.scrollTop
    color.current!.scrollLeft = el.scrollLeft
    gutter.current!.scrollTop = el.scrollTop
    column.syncScroll()
  }
  useLayoutEffect(sync, [value])
  function cursor() {
    const el = editor.current!
    const before = el.value.slice(0, el.selectionStart)
    move([before.split('\n').length, before.length - before.lastIndexOf('\n')])
  }
  function find() {
    const el = editor.current!
    if (!term) return
    let i = value.indexOf(term, el.selectionEnd)
    if (i < 0) i = value.indexOf(term)
    failed(i < 0)
    if (i < 0) return
    el.focus()
    el.setSelectionRange(i, i + term.length)
    const before = value.slice(0, i)
    el.scrollTop = (before.split('\n').length - 1) * 21 - el.clientHeight / 2
    el.scrollLeft = Math.max(0, (i - before.lastIndexOf('\n')) * 8 - el.clientWidth / 2)
    cursor()
  }
  return (
    <>
      <div className="text-area">
        <div aria-hidden className="line-numbers" ref={gutter}>
          {nums}
        </div>
        <div className={column.block ? 'source-layer column-active' : 'source-layer'}>
          <pre aria-hidden ref={color}>
            {highlighted}
          </pre>
          {column.style && (
            <div className="column-clip" aria-hidden>
              <div className="column-selection" style={column.style} ref={column.overlay} />
            </div>
          )}
          <textarea
            {...column.handlers}
            ref={editor}
            aria-label="Source editor"
            aria-description="Alt and drag to edit a column. Escape returns to one caret."
            autoFocus
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            wrap="off"
            value={value}
            onScroll={sync}
            onSelect={cursor}
            onChange={(e) => set(e.target.value)}
            onKeyDown={(e) => {
              column.handlers.onKeyDown(e)
              if (e.defaultPrevented) return
              if (e.ctrlKey && e.key.toLowerCase() === 's') {
                e.preventDefault()
                save()
              }
              if (e.ctrlKey && e.key.toLowerCase() === 'f') {
                e.preventDefault()
                show(true)
              }
              if (e.key === 'Tab' && !e.shiftKey) {
                e.preventDefault()
                document.execCommand('insertText', false, '  ')
              }
              if (e.key === 'Escape') show(false)
            }}
          />
        </div>
        {search && (
          <div className="find-source">
            <Search size={15} />
            <input
              aria-label="Find in source"
              autoFocus
              placeholder="Find in file"
              value={term}
              onChange={(e) => {
                query(e.target.value)
                failed(false)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') find()
                if (e.key === 'Escape') {
                  show(false)
                  editor.current?.focus()
                }
              }}
            />
            {miss ? 'No match' : ''}
            <button onClick={find}>Next</button>
            <button aria-label="Close search" onClick={() => show(false)}>
              <X />
            </button>
          </div>
        )}
      </div>
      <div className="source-info">
        <button onClick={() => show(true)}>
          <Search />
          Find · Ctrl+F
        </button>
        {column.area ? (
          <span className="column-status" role="status">
            {column.notice || `Column edit · ${column.area.bottom - column.area.top + 1} lines · Esc to exit`}
          </span>
        ) : (
          <span className="column-hint">Alt + drag for column edit</span>
        )}
        <span>{lang}</span>
        <span>
          Ln {column.block ? column.block.head.row + 1 : position[0]}, Col{' '}
          {column.block ? column.block.head.col + 1 : position[1]}
        </span>
        <span>{doc.eol}</span>
        <span>UTF-8{doc.bom ? ' BOM' : ''}</span>
      </div>
    </>
  )
}

export function Diff({ original, content }: { original: DocumentState; content: string }) {
  const left = original.version ? original.content.split('\n') : [],
    right = content.split('\n')
  let prefix = 0,
    suffix = 0
  const count = Math.min(left.length, right.length)
  while (prefix < count && left[prefix] === right[prefix]) prefix++
  while (suffix < count - prefix && left[left.length - 1 - suffix] === right[right.length - 1 - suffix])
    suffix++
  return (
    <div className="changes">
      {[left, right].map((lines, i) => {
        const end = lines.length - suffix
        return (
          <section key={i}>
            <h3>
              {i ? 'Proposed file' : original.version ? 'On disk' : 'New file'}{' '}
              <span>{lines.length} lines</span>
            </h3>
            <pre>
              {lines.slice(0, prefix).join('\n')}
              {prefix > 0 && '\n'}
              {end > prefix && <mark>{lines.slice(prefix, end).join('\n') + '\n'}</mark>}
              {lines.slice(end).join('\n')}
            </pre>
          </section>
        )
      })}
    </div>
  )
}
