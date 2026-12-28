import { Rpc, binary } from '../src/server.ts'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rynitive-studio-probe-'))
const rpc = new Rpc(binary(process.cwd()), home, 'offline-placeholder')
try {
  await rpc.init()
  console.log('initialize / initialized OK')
  const thread = await rpc.thread('gpt-6.1-sol')
  console.log('thread/start, ID, provider and read-only policy OK:', !!thread.id)
  try {
    const history = await rpc.call('thread/turns/list', {
      threadId: thread.id,
      itemsView: 'full',
      limit: 16,
      sortDirection: 'desc',
    })
    if (!Array.isArray(history.data) || history.data.length) throw Error('Unexpected new thread history.')
    console.log('thread/turns/list with full items returned an empty history.')
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'No persisted thread history available. No replay.')
      throw error
    console.log('New thread has no persisted history before first turn. Recovery must stop here.')
  }
  console.log('No user authorization, turn/start or inference.')
} finally {
  await rpc.finish()
  rpc.stop()
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
