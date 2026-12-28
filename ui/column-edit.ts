// The editor uses a fixed-width grid with two-column tabs. Coordinates are zero-based.
export type Point = { row: number; col: number }
export type Block = { anchor: Point; head: Point }

export function bounds({ anchor, head }: Block) {
  return {
    top: Math.min(anchor.row, head.row),
    bottom: Math.max(anchor.row, head.row),
    left: Math.min(anchor.col, head.col),
    right: Math.max(anchor.col, head.col),
  }
}

// A boundary can land in a tab or past the end of a short line. Keep the
// untouched part of a split tab as spaces, without expanding other tabs.
function boundary(line: string, target: number) {
  let offset = 0
  let col = 0
  for (const ch of line) {
    if (col === target) break
    const next = col + (ch === '\t' ? 2 - (col % 2) : 1)
    if (next > target) return { offset, split: true, gap: 0 }
    offset += ch.length
    col = next
  }
  return { offset, split: false, gap: target - col }
}

export function caretOffset(lines: string[], point: Point) {
  let offset = boundary(lines[point.row], point.col).offset
  for (let i = 0; i < point.row; i++) offset += lines[i].length + 1
  return offset
}

export function copyBlock(lines: string[], block: Block) {
  const { top, bottom, left, right } = bounds(block)
  return lines
    .slice(top, bottom + 1)
    .map((line) => {
      const a = boundary(line, left)
      const b = boundary(line, right)
      if (a.gap || left === right) return ''
      return (a.split ? ' ' : '') + line.slice(a.offset + Number(a.split), b.offset) + (b.split ? ' ' : '')
    })
    .join('\n')
}

export function editBlock(lines: string[], block: Block, text: string, backwards = false) {
  let { top, bottom, left, right } = bounds(block)
  if (!text && left === right) {
    if (backwards) left = Math.max(0, left - 1)
    else right++
  }
  const limit = 512 * 1024
  if (text.length > limit) return { error: 'Column edit exceeds 512 KiB' } as const
  const inserts = text.replace(/\r\n?/g, '\n').split('\n')
  if (inserts.length === bottom - top + 2 && inserts.at(-1) === '') inserts.pop()
  // Never silently drop clipboard lines or repeat a multi-line file per caret.
  if (inserts.length !== 1 && inserts.length !== bottom - top + 1)
    return { error: 'Paste one line or one per selected row' } as const
  const next = lines.slice()
  let size = lines.reduce((sum, line) => sum + line.length + 1, -1)
  let col = left
  let aligned = true
  for (let row = top; row <= bottom; row++) {
    const line = lines[row]
    const insert = inserts.length === 1 ? inserts[0] : inserts[row - top]
    let end = left
    for (const ch of insert) end += ch === '\t' ? 2 - (end % 2) : 1
    if (row > top && col !== end) aligned = false
    col = end
    const a = boundary(line, left)
    const b = boundary(line, right)
    if (!insert && (a.gap || left === right)) continue
    next[row] =
      line.slice(0, a.offset) +
      ' '.repeat(a.split ? 1 : a.gap) +
      insert +
      (b.split ? ' ' : '') +
      line.slice(b.offset + Number(b.split))
    size += next[row].length - line.length
    if (size > limit) return { error: 'Column edit exceeds 512 KiB' } as const
  }
  return {
    lines: next,
    block: aligned ? { anchor: { row: block.anchor.row, col }, head: { row: block.head.row, col } } : null,
    start: caretOffset(lines, { row: top, col: 0 }),
    end: caretOffset(lines, { row: bottom, col: 0 }) + lines[bottom].length,
    replacement: next.slice(top, bottom + 1).join('\n'),
  }
}
