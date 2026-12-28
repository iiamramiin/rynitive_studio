import { ipcRenderer } from 'electron'
import { Terminal } from '../vendor/@xterm/xterm/lib/xterm.mjs'
import type { Bridge } from './domain'
import type { ConsoleOutput } from './owner-console'

// Own xterm in the isolated preload. The application API deliberately has no
// sendText, runCommand, session ID, transcript or automatic paste operation.
let current: { terminal: Terminal; dispose: () => void } | undefined

export const personalTerminal: Bridge['console'] = {
  focus: () => current?.terminal.focus(),
  clear: () => current?.terminal.clear(),
  close() {
    current?.dispose()
    current = undefined
  },
  async start(project, ended) {
    const host = document.getElementById('owner-terminal')
    if (!host || !host.clientWidth) return 'Show the PowerShell tab first.'
    personalTerminal.close()
    const session = crypto.randomUUID()
    const term = new Terminal({
      fontFamily: 'Consolas, monospace',
      fontSize: 14,
      cursorBlink: true,
      scrollback: 5000,
      theme: {
        background: '#0f141b',
        foreground: '#dce6f3',
        cursor: '#61dfc2',
        selectionBackground: '#315269',
        brightBlue: '#88b9ff',
        blue: '#80aaff',
      },
      linkHandler: { activate() {}, allowNonHttpProtocols: false },
    })
    let live = false
    let disposed = false
    let finished = false
    const send = (message: object) => ipcRenderer.send('owner-input', { session, ...message })
    const guards = new AbortController()
    for (const type of [
      'keydown',
      'keyup',
      'keypress',
      'beforeinput',
      'input',
      'compositionstart',
      'compositionend',
      'paste',
      'drop',
    ]) {
      host.addEventListener(
        type,
        (e) => {
          if (!e.isTrusted || type === 'drop') {
            e.stopImmediatePropagation()
            e.preventDefault()
          }
        },
        { capture: true, signal: guards.signal },
      )
    }
    term.open(host)
    term.attachCustomKeyEventHandler((e) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'c' && term.hasSelection()) {
        if (e.type === 'keydown') document.execCommand('copy')
        return false
      }
      return true
    })
    function fit() {
      const screen = host!.querySelector<HTMLElement>('.xterm-screen')
      if (!screen?.offsetHeight || !screen.offsetWidth || !host!.clientHeight) return
      const cols = Math.min(
        500,
        Math.max(2, Math.floor(((host!.clientWidth - 16) * term.cols) / screen.offsetWidth)),
      )
      const rows = Math.min(
        200,
        Math.max(2, Math.floor((host!.clientHeight * term.rows) / screen.offsetHeight)),
      )
      if (cols === term.cols && rows === term.rows) return
      term.resize(cols, rows)
      if (live) send({ kind: 'resize', cols, rows })
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(host)
    term.onData((data) => {
      if (!live) return
      for (let i = 0; i < data.length; i += 32768) send({ kind: 'input', data: data.slice(i, i + 32768) })
    })
    function output(_: unknown, token: string, event: ConsoleOutput) {
      if (token !== session || disposed) return
      if ('data' in event) {
        term.write(event.data, () => {
          if (!disposed && !finished) send({ kind: 'ack', size: event.data.length })
        })
      } else {
        finished = true
        live = false
        term.options.disableStdin = true
        term.write('\r\n[PowerShell exited with code ' + event.exit + ']\r\n')
        ended(event.exit)
      }
    }
    ipcRenderer.on('owner-output', output)
    current = {
      terminal: term,
      dispose() {
        disposed = true
        if (live) send({ kind: 'close' })
        live = false
        observer.disconnect()
        guards.abort()
        ipcRenderer.removeListener('owner-output', output)
        term.dispose()
      },
    }
    const error = await ipcRenderer.invoke('owner-open', {
      project,
      session,
      cols: term.cols,
      rows: term.rows,
    })
    if (disposed) {
      if (!error) send({ kind: 'close' })
      return 'Session closed.'
    }
    if (error) {
      personalTerminal.close()
      return error
    }
    if (!finished) {
      live = true
      term.focus()
    }
    return ''
  },
}
