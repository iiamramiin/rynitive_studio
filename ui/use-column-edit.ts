import { useLayoutEffect, useRef, useState, type RefObject, type PointerEvent } from 'react'
import { bounds, caretOffset, copyBlock, editBlock, type Block } from './column-edit'

export function useColumnEdit(editor: RefObject<HTMLTextAreaElement | null>, lines: string[]) {
  const [block, select] = useState<Block | null>(null)
  const [notice, notify] = useState('')
  const drag = useRef<number | null>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const grid = useRef({ width: 0, height: 0, x: 0, y: 0 })
  const area = block && bounds(block)

  function clear() {
    drag.current = null
    select(null)
    notify('')
  }

  function syncScroll() {
    const el = editor.current!
    if (!overlay.current) return
    overlay.current.style.transform = `translate(${-el.scrollLeft}px, ${-el.scrollTop}px)`
  }
  useLayoutEffect(syncScroll, [block])

  function point(e: PointerEvent<HTMLTextAreaElement>) {
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const { width, height, x, y } = grid.current
    return {
      row: Math.max(
        0,
        Math.min(lines.length - 1, Math.floor((e.clientY - rect.top + el.scrollTop - y) / height)),
      ),
      col: Math.max(0, Math.round((e.clientX - rect.left + el.scrollLeft - x) / width)),
    }
  }

  function start(e: PointerEvent<HTMLTextAreaElement>) {
    const el = e.currentTarget
    clear()
    if (
      !e.altKey ||
      e.button !== 0 ||
      e.nativeEvent.offsetX >= el.clientWidth ||
      e.nativeEvent.offsetY >= el.clientHeight
    )
      return
    e.preventDefault()
    el.focus({ preventScroll: true })
    el.setPointerCapture(e.pointerId)
    drag.current = e.pointerId
    const style = getComputedStyle(el)
    const context = document.createElement('canvas').getContext('2d')!
    context.font = style.fontSize + ' ' + style.fontFamily
    grid.current = {
      width: context.measureText('0').width,
      height: parseFloat(style.lineHeight),
      x: parseFloat(style.paddingLeft),
      y: parseFloat(style.paddingTop),
    }
    const anchor = point(e)
    const pos = caretOffset(lines, anchor)
    el.setSelectionRange(pos, pos)
    select({ anchor, head: anchor })
  }

  function extend(e: PointerEvent<HTMLTextAreaElement>) {
    if (drag.current !== e.pointerId) return
    const el = e.currentTarget
    const rect = el.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    el.scrollTop += Math.min(0, y) + Math.max(0, y - el.clientHeight)
    el.scrollLeft += Math.min(0, x) + Math.max(0, x - el.clientWidth)
    const head = point(e)
    select((current) => current && { ...current, head })
    if (e.type === 'pointerup') {
      drag.current = null
      const pos = caretOffset(lines, head)
      el.setSelectionRange(pos, pos)
    }
  }

  // Replace one contiguous span through Chromium's editing command so native
  // undo/redo treats every affected row as a single draft change.
  function edit(text: string, backwards = false) {
    if (!block) return
    const el = editor.current!
    const result = editBlock(lines, block, text, backwards)
    if (result.error) {
      notify(result.error)
      return
    }
    const { start, end, replacement, block: next } = result
    const { scrollTop, scrollLeft } = el
    if (el.value.slice(start, end) !== replacement) {
      el.setSelectionRange(start, end)
      if (!document.execCommand(replacement ? 'insertText' : 'delete', false, replacement)) {
        clear()
        return
      }
    }
    if (next) {
      const pos = caretOffset(result.lines, next.head)
      el.setSelectionRange(pos, pos)
    }
    el.scrollTop = scrollTop
    el.scrollLeft = scrollLeft
    notify('')
    select(next)
  }

  useLayoutEffect(() => {
    if (!block) return
    const el = editor.current!
    function input(e: InputEvent) {
      if (e.inputType === 'insertText' && e.data && e.cancelable && !e.isComposing) {
        e.preventDefault()
        edit(e.data)
      } else clear()
    }
    el.addEventListener('beforeinput', input)
    return () => el.removeEventListener('beforeinput', input)
  })

  const { width, height, x, y } = grid.current
  return {
    syncScroll,
    block,
    notice,
    area,
    overlay,
    style: area && {
      top: y + area.top * height,
      left: x + area.left * width,
      width: (area.right - area.left) * width + 2,
      height: (area.bottom - area.top + 1) * height,
      backgroundSize: `2px ${height}px`,
    },
    handlers: {
      onPointerDown: start,
      onPointerMove: extend,
      onPointerUp: extend,
      onPointerCancel: clear,
      onBlur: clear,
      onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
        if (!block) return
        if (!e.ctrlKey && !e.altKey && !e.shiftKey && ['Backspace', 'Delete', 'Tab'].includes(e.key)) {
          e.preventDefault()
          edit(e.key === 'Tab' ? '  ' : '', e.key === 'Backspace')
        } else if (
          /^(Escape|Arrow.*|Home|End|PageUp|PageDown|Enter|Tab)$/.test(e.key) ||
          (e.ctrlKey && ['a', 'f', 's', 'z', 'y'].includes(e.key.toLowerCase()))
        )
          clear()
      },
      onPaste(e: React.ClipboardEvent) {
        if (!block) return
        e.preventDefault()
        const text = e.clipboardData.getData('text/plain')
        if (text) edit(text)
      },
      onCopy(e: React.ClipboardEvent) {
        if (!block || !area || area.left === area.right) return
        e.preventDefault()
        e.clipboardData.setData('text/plain', copyBlock(lines, block))
      },
      onCut(e: React.ClipboardEvent) {
        if (!block || !area || area.left === area.right) return
        e.preventDefault()
        e.clipboardData.setData('text/plain', copyBlock(lines, block))
        edit('')
      },
    },
  }
}
