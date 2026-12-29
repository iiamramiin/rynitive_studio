import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import { clientInfo } from './auth.ts'
import { modelFor } from './domain.ts'
import { type Adapter, type Request, Stop, Disconnected } from './workflow.ts'

export const provider = 'openai_chatgpt_plan'
const options = [
  'model_provider="' + provider + '"',
  ...[
    'name="ChatGPT plan"',
    'base_url="https://api.openai.com/v1"',
    'env_key="ACCESS_TOKEN"',
    'wire_api="responses"',
    'requires_openai_auth=false',
    'supports_websockets=false',
    'request_max_retries=0',
    'stream_max_retries=0',
  ].map((s) => 'model_providers.' + provider + '.' + s),
  'sandbox_mode="read-only"',
  'approval_policy="never"',
  'web_search="disabled"',
  'shell_environment_policy.inherit="none"',
  'shell_environment_policy.exclude=["ACCESS_TOKEN","*KEY*","*TOKEN*"]',
  'project_doc_max_bytes=0',
  'analytics.enabled=false',
  'check_for_update_on_startup=false',
  'history.persistence="none"',
  'features.skip_host_skill_discovery=true',
  ...[
    'shell_tool',
    'multi_agent',
    'multi_agent_v2',
    'hooks',
    'plugins',
    'apps',
    'memories',
    'external_agent_memory_import',
    'shell_snapshot',
    'skill_mcp_dependency_install',
    'unified_exec',
  ].map((x) => 'features.' + x + '=false'),
]
export const args = ['app-server', '--listen', 'stdio://', ...options.flatMap((x) => ['-c', x])]
export function binary(base: string) {
  const windows = process.platform === 'win32'
  return path.join(
    base,
    'node_modules',
    '@openai',
    'codex-' + process.platform + '-' + process.arch,
    'vendor',
    (process.arch === 'x64' ? 'x86_64' : 'aarch64') + (windows ? '-pc-windows-msvc' : '-unknown-linux-musl'),
    'bin',
    windows ? 'codex.exe' : 'codex',
  )
}
export function environment(home: string, token: string) {
  const e: NodeJS.ProcessEnv = {}
  for (const key of ['SYSTEMROOT', 'WINDIR', 'COMSPEC', 'SystemDrive', 'TEMP', 'TMP', 'TMPDIR', 'LANG'])
    if (process.env[key]) e[key] = process.env[key]
  const dirs =
    process.platform === 'win32'
      ? [path.join(e.SYSTEMROOT ?? 'C:\\Windows', 'System32')]
      : ['/usr/bin', '/bin']
  return {
    ...e,
    PATH: dirs.join(path.delimiter),
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    CODEX_HOME: home,
    RUST_LOG: 'off',
    ACCESS_TOKEN: token,
  }
}
export function diagnostic(error: unknown) {
  const s = JSON.stringify(error) ?? ''
  if (
    /not (?:yet )?materialized|before (?:the )?first (?:user )?(?:turn|message)|no rollout|not persisted|no persisted|thread not found/i.test(
      s,
    )
  )
    return new Stop('No persisted thread history available. No replay.')
  if (/usage_limit_exceeded|usageLimitExceeded|rate.?limit|429|quota|usage limit/i.test(s))
    return new Stop('Usage or rate limit reached (429). Check ChatGPT Settings → Usage. No further turns.')
  if (/usage_unavailable|503|user_unavailable/i.test(s))
    return new Stop('ChatGPT plan availability cannot be confirmed (503). Try later.')
  if (/user_not_eligible/i.test(s))
    return new Stop('Selected account or workspace is ineligible for plan usage.')
  if (/401|invalid_user|unauthorized|token.?expired/i.test(s))
    return new Stop('ChatGPT authorization failed (401). Sign in again.')
  if (/403|scope_not_authorized|invalid_authorization_context|forbidden|permission.?denied/i.test(s))
    return new Stop('Permission denied. Check ChatGPT plan consent, workspace policy and region.')
  if (/unsupported|400|model.+not found/i.test(s))
    return new Stop(
      'Unsupported model, tool or preview capability. Check the configured model and App Server version.',
    )
  if (/sandbox|bubblewrap/i.test(s))
    return new Stop(
      'Codex could not establish the read-only sandbox. Check the bundled Windows runtime and local policy.',
    )
  if (/interrupt/i.test(s)) return new Stop('Codex interrupted the turn. No handoff.')
  return new Stop(
    'Codex rejected or failed the request. Check the model, network, permissions and saved thread.',
  )
}
type Packet = { id?: number | string; method?: string; params?: any; result?: any; error?: any }
type Waiter = { resolve: (v: any) => void; reject: (e: Error) => void }
export class Rpc {
  private child: ChildProcessWithoutNullStreams
  private next = 1
  private waiting = new Map<number, Waiter>()
  private ended?: Error
  async finish() {
    if (this.ended) return
    const finished = new Promise<void>((resolve) => this.child.once('close', () => resolve()))
    this.child.stdin.end()
    const timer = setTimeout(() => this.stop(), 1500)
    try {
      await finished
    } finally {
      clearTimeout(timer)
    }
  }
  observe: (p: Packet) => void = () => {}
  lost: (e: Error) => void = () => {}
  constructor(executable: string, home: string, token: string, argv = args) {
    const cwd = path.join(home, 'empty')
    fs.mkdirSync(cwd, { recursive: true, mode: 0o700 })
    const c = (this.child = spawn(executable, argv, {
      shell: false,
      windowsHide: true,
      cwd,
      env: environment(home, token),
      stdio: 'pipe',
    }))
    c.stderr.resume()
    c.on('error', () =>
      this.stop(new Stop('Cannot start the bundled Codex App Server. Check the installation.')),
    )
    c.stdin.on('error', () => this.stop())
    c.stdout.on('error', () => this.stop())
    c.on('exit', () => this.stop())
    createInterface({ input: c.stdout, crlfDelay: Infinity }).on('line', (line) => {
      if (this.ended) return
      try {
        const msg: Packet = JSON.parse(line)
        if (msg.method) {
          if (msg.id !== undefined) {
            if (
              ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(
                msg.method,
              )
            )
              this.send({ id: msg.id, result: { decision: 'decline' } })
            else if (msg.method === 'item/permissions/requestApproval')
              this.send({ id: msg.id, result: { permissions: {}, scope: 'turn' } })
            else this.send({ id: msg.id, error: { code: -32601, message: 'Disabled by local policy' } })
            this.observe(msg)
            this.stop(new Stop('Tool or permission request denied by local policy.'))
            return
          }
          this.observe(msg)
        } else if (typeof msg.id === 'number') {
          const w = this.waiting.get(msg.id)
          this.waiting.delete(msg.id)
          if (msg.error) w?.reject(diagnostic(msg.error))
          else w?.resolve(msg.result)
        }
      } catch (e) {
        this.stop(e instanceof Stop ? e : new Stop('Unexpected App Server message. Run stopped.'))
      }
    })
  }
  send(p: Packet) {
    if (this.ended) throw this.ended
    this.child.stdin.write(JSON.stringify(p) + '\n')
  }
  async call(method: string, params: any) {
    if (this.ended) throw this.ended
    const id = this.next++,
      w = Promise.withResolvers<any>()
    this.waiting.set(id, w)
    const timer = setTimeout(
      () => this.stop(new Disconnected('App Server RPC timed out. Resume checks existing history.')),
      30000,
    )
    try {
      this.send({ id, method, params })
      return await w.promise
    } finally {
      clearTimeout(timer)
      this.waiting.delete(id)
    }
  }
  async init() {
    await this.call('initialize', { clientInfo, capabilities: { experimentalApi: false } })
    this.send({ method: 'initialized', params: {} })
  }
  async thread(model: string, threadId?: string) {
    const result = await this.call(threadId ? 'thread/resume' : 'thread/start', {
      ...(threadId ? { threadId } : {}),
      model,
      modelProvider: provider,
      sandbox: 'read-only',
      approvalPolicy: 'never',
      developerInstructions:
        'Text-only review workspace. Use no tools or commands. Only discuss text in this thread. Supply a concise public answer.',
    })
    if (
      result?.modelProvider !== provider ||
      result?.sandbox?.type !== 'readOnly' ||
      result.sandbox.networkAccess !== false ||
      result?.approvalPolicy !== 'never' ||
      !result?.thread?.id ||
      (threadId && threadId !== result.thread.id)
    )
      throw new Stop(
        'App Server did not confirm the plan provider, read-only policy or expected thread. Stopped.',
      )
    if (result.model !== model)
      throw new Stop('App Server changed the selected model. Choose a supported ChatGPT model.')
    return result.thread
  }
  stop(
    e: Error = new Disconnected('Lost App Server connection. Resume to check the last turn.'),
    interrupt?: { threadId: string; turnId: string },
  ) {
    if (this.ended) return
    if (interrupt && !this.child.stdin.writableEnded)
      this.send({ method: 'turn/interrupt', id: this.next++, params: interrupt })
    this.ended = e
    this.waiting.forEach((w) => w.reject(e))
    this.waiting.clear()
    this.lost(e)
    if (!this.child.stdin.writableEnded) this.child.stdin.end()
    if (interrupt) setTimeout(() => this.child.kill(), 600).unref()
    else this.child.kill()
  }
}
const restricted = new Set([
  'commandExecution',
  'fileChange',
  'mcpToolCall',
  'webSearch',
  'collabAgentToolCall',
  'dynamicToolCall',
  'imageGeneration',
  'imageView',
  'functionCallOutput',
  'subAgentActivity',
  'hookPrompt',
])
function finalText(turn: any, items: Map<string, any>) {
  if (turn?.status !== 'completed') throw diagnostic(turn?.error ?? turn?.status)
  if (turn.items?.some((i: any) => restricted.has(i.type)))
    throw new Stop('Non-text activity detected. No further handoffs.')
  for (const item of turn.items ?? []) if (item.type === 'agentMessage') items.set(item.id, item)
  const messages = [...items.values()].filter((v) => v.type === 'agentMessage' && typeof v.text === 'string')
  const last =
    messages.findLast((v) => v.phase === 'final_answer') ?? messages.findLast((v) => v.phase == null)
  if (!last) throw new Stop('Codex completed without a final public message.')
  return last.text as string
}
// Read full items from the exact local thread. A lost acknowledgement is
// recoverable only through a unique client ID. Never infer from prompt text.
async function reconcile(rpc: Rpc, q: Request, threadId: string) {
  const pending = q.run.pending!
  if (pending.thread !== threadId || q.thread !== threadId || !pending.clientId)
    throw new Stop('Saved thread mismatch. No replay.')
  let cursor: string | undefined
  const matches = []
  for (let page = 0; page < 8; page++) {
    const result = await rpc.call('thread/turns/list', {
      threadId,
      cursor,
      itemsView: 'full',
      limit: 16,
      sortDirection: 'desc',
    })
    if (!Array.isArray(result?.data)) throw new Stop('Missing saved history. No replay.')
    for (const turn of result.data) {
      if (
        !turn?.id ||
        (turn.itemsView !== undefined && turn.itemsView !== 'full') ||
        !Array.isArray(turn.items)
      )
        throw new Stop('Incomplete saved history. No replay.')
      const clients = turn.items
        .filter((i: any) => i.type === 'userMessage' && i.clientId)
        .map((i: any) => i.clientId)
      if (pending.turn && turn.id === pending.turn && clients.length && !clients.includes(pending.clientId))
        throw new Stop('Saved client ID mismatch. No replay.')
      if (pending.turn ? turn.id === pending.turn : clients.includes(pending.clientId)) matches.push(turn)
    }
    cursor = result.nextCursor
    if (!cursor) break
  }
  if (cursor || matches.length !== 1)
    throw new Stop('Cannot uniquely verify the interrupted turn. No request was repeated. Check the report.')
  const saved = matches[0]
  if (saved.status === 'inProgress')
    throw new Disconnected(
      'Saved turn is still in progress. Resume checks again without sending a new request.',
    )
  if (!pending.turn) q.started(saved.id)
  return finalText(saved, new Map())
}
export class Live implements Adapter {
  constructor(
    private getToken: () => Promise<string>,
    private exe: string,
    private home: string,
    private factory = (exe: string, home: string, token: string) => new Rpc(exe, home, token),
  ) {}
  async execute(q: Request) {
    const token = await this.getToken()
    q.signal.throwIfAborted()
    const rpc = this.factory(this.exe, path.join(this.home, q.run.project), token)
    let threadId = '',
      turnId = ''
    const interrupt = () =>
      rpc.stop(new Stop('Turn stopped.'), threadId && turnId ? { threadId, turnId } : undefined)
    q.signal.addEventListener('abort', interrupt, { once: true })
    try {
      await rpc.init()
      const thread = await rpc.thread(modelFor(q.run.config, q.step), q.thread)
      threadId = thread.id
      q.threadReady(threadId)
      if (q.run.pending) return await reconcile(rpc, q, threadId)
      const done = Promise.withResolvers<string>()
      void done.promise.catch(() => {})
      rpc.lost = (e) => done.reject(e)
      const early: Packet[] = [],
        items = new Map<string, any>()
      const drafts = new Map<string, string>()
      let updated = 0
      rpc.observe = (msg) => {
        const p = msg.params
        if (!p || p.threadId !== threadId) return
        if (msg.id !== undefined) {
          q.tool('Restricted tool request declined.')
          return
        }
        if (!turnId) {
          if (early.length > 256) throw new Stop('Uncorrelated App Server notifications.')
          early.push(msg)
          return
        }
        if ((msg.method === 'turn/completed' ? p.turn?.id : p.turnId) !== turnId) return
        if (msg.method === 'error') throw diagnostic(p.error)
        if (msg.method === 'item/agentMessage/delta' && typeof p.delta === 'string') {
          const text = (drafts.get(p.itemId) ?? '') + p.delta
          if (text.length > 32000) throw new Stop('Stream exceeded the public message limit.')
          drafts.set(p.itemId, text)
          if (Date.now() - updated > 120) {
            q.stream(text)
            updated = Date.now()
          }
        }
        if (msg.method === 'item/completed') {
          const i = p.item
          if (i.type === 'agentMessage' && typeof i.text === 'string') {
            if (!items.has(i.id) && (i.phase === 'commentary' || i.phase === 'partial_answer'))
              q.message(i.text)
            items.set(i.id, i)
          }
          if (restricted.has(i.type)) {
            q.tool('Unexpected tool event: ' + i.type + '. Stopped.')
            throw new Stop('Non-text activity detected. No further handoffs.')
          }
        }
        if (msg.method === 'turn/completed') done.resolve(finalText(p.turn, items))
      }
      const clientUserMessageId = randomUUID()
      q.dispatch(clientUserMessageId)
      const resp = await rpc.call('turn/start', {
        threadId,
        clientUserMessageId,
        input: [{ type: 'text', text: q.prompt, text_elements: [] }],
      })
      turnId = resp?.turn?.id
      if (!turnId) throw new Stop('Missing Codex turn ID. No replay.')
      q.started(turnId)
      for (const msg of early) rpc.observe(msg)
      const answer = await done.promise
      await rpc.finish()
      return answer
    } finally {
      q.signal.removeEventListener('abort', interrupt)
      rpc.stop()
    }
  }
}
