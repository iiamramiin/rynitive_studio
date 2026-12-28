import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge, Snapshot } from './domain.ts'
import { personalTerminal } from './terminal-view.ts'
const bridge: Bridge = {
  console: personalTerminal,
  call: (a) => ipcRenderer.invoke('intent', a),
  subscribe(fn) {
    const handle = (_: unknown, s: Snapshot) => fn(s)
    ipcRenderer.on('state', handle)
    return () => {
      ipcRenderer.removeListener('state', handle)
    }
  },
}
contextBridge.exposeInMainWorld('desk', bridge)
