import assert from 'node:assert/strict'
import test from 'node:test'
import { caretOffset, copyBlock, editBlock, type Block } from '../ui/column-edit.ts'

const block = (start: number, end = start): Block => ({
  anchor: { row: 1, col: start },
  head: { row: 0, col: end },
})

function apply(lines: string[], selection: Block, text: string, backspace = false) {
  const result = editBlock(lines, selection, text, backspace)
  if (result.error) assert.fail(result.error)
  const original = lines.join('\n')
  assert.equal(
    original.slice(0, result.start) + result.replacement + original.slice(result.end),
    result.lines.join('\n'),
  )
  return result
}

test('column edit inserts before aligned ports and advances both carets', () => {
  const initial = ['    input', '    output', ');']
  const first = apply(initial, block(4), 'h')
  assert.deepEqual(first.block, block(5))
  const next = apply(first.lines, first.block!, 'i')
  assert.deepEqual(next.lines, ['    hiinput', '    hioutput', ');'])
  assert.deepEqual(apply(next.lines, block(6, 4), '').lines, initial)
  assert.deepEqual(apply(initial, block(0), '', true).lines, initial)
})

test('short rows are padded only on insertion, and deletion never joins lines', () => {
  const lines = ['a', '', 'last']
  assert.deepEqual(apply(lines, block(4), 'hi').lines, ['a   hi', '    hi', 'last'])
  assert.deepEqual(apply(lines, block(1), '').lines, lines)
  assert.equal(caretOffset(lines, { row: 1, col: 20 }), 2)
})

test('tabs use visual columns and a split tab retains its unselected spaces', () => {
  const lines = ['\tinput', '  output']
  assert.deepEqual(apply(lines, block(2), 'hi').lines, ['\thiinput', '  hioutput'])
  assert.deepEqual(apply(lines, block(1), '!').lines, [' ! input', ' ! output'])
  assert.equal(copyBlock(lines, block(3, 1)), ' i\n o')
  assert.deepEqual(apply(lines, block(3, 1), 'X').lines, [' Xnput', ' Xutput'])
})

test('column paste maps Windows clipboard rows, refuses mismatches and limits expansion', () => {
  const lines = ['ab', 'cd']
  assert.deepEqual(apply(lines, block(0, 1), 'x\r\ny\r\n').lines, ['xb', 'yd'])
  assert.equal(apply(lines, block(1), 'x\nyy').block, null)
  assert.ok(editBlock(lines, block(0), 'one\ntwo\nthree').error)
  assert.ok(editBlock(lines, block(0), 'x'.repeat(300000)).error)
})
