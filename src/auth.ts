import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import fs from 'node:fs'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { setTimeout as delay } from 'node:timers/promises'
import { atomic } from './safety.ts'
import { Stop } from './workflow.ts'
import metadata from '../package.json' with { type: 'json' }
import { appName, type Session } from './domain.ts'
import { z } from 'zod'

const issuer = 'https://auth.openai.com',
  resource = 'https://api.openai.com/v1'
const authorize = issuer + '/api/accounts/authorize',
  endpoint = issuer + '/api/accounts/oauth/token'
const direct = 'chatgpt.tokens.use.direct',
  scopes = 'openid profile email offline_access resource.invoke ' + direct
const dynamic = 'dynamic_agent_client'
const random = () => randomBytes(32).toString('base64url')
export const clientInfo = { name: metadata.name, title: appName, version: metadata.version }
export type Vault = {
  available: () => boolean
  encrypt: (s: string) => Buffer
  decrypt: (b: Buffer) => string
}
type Tokens = {
  access: string
  refresh: string
  id: string
  scope: string
  expires: number
  renewedAt?: string
}
type RecordData = { host: string; client?: string; sub?: string; binding?: string; tokens?: Tokens }
const savedSession = z
  .object({
    host: z.string().regex(/^urn:uuid:[a-f0-9-]{36}$/i),
    client: z.string().min(1).optional(),
    sub: z.string().min(1).optional(),
    binding: z.string().uuid().optional(),
    tokens: z
      .object({
        access: z.string().min(1),
        refresh: z.string().min(1),
        id: z.string().min(1),
        scope: z.string(),
        expires: z.number().positive(),
        renewedAt: z.string().datetime().optional(),
      })
      .optional(),
  })
  .refine((d) => !d.tokens || (d.client && d.sub && d.binding))
const usable = (t?: Tokens) =>
  !!t && [direct, 'resource.invoke', 'offline_access'].every((x) => t.scope.split(/\s+/).includes(x))
const invalid = [
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]
function form(body: Record<string, string>): RequestInit {
  return { method: 'POST', body: new URLSearchParams(body) }
}
export class Auth {
  private data: RecordData = { host: 'urn:uuid:' + randomUUID() }
  private rotate?: Promise<string>
  private abort?: AbortController
  private blocked = false
  constructor(
    private file: string,
    private vault: Vault,
    private browser: (url: string) => Promise<void>,
    private http: typeof fetch = fetch,
  ) {
    if (fs.existsSync(file)) {
      try {
        if (!vault.available()) throw Error()
        this.data = savedSession.parse(JSON.parse(vault.decrypt(fs.readFileSync(file))))
      } catch {
        this.blocked = true
      }
    }
  }
  get state(): Session {
    const d = this.data
    return {
      registered: !!d.client,
      renewedAt: d.tokens?.renewedAt,
      signed: !!d.tokens,
      allowed: usable(d.tokens) && !this.blocked && this.vault.available(),
      secure: !this.blocked && this.vault.available(),
      connecting: !!this.abort,
    }
  }
  get binding() {
    return this.state.allowed ? this.data.binding : undefined
  }
  private persist(d: RecordData) {
    if (!this.state.secure) throw new Stop('Windows protected storage is unavailable. Live access is locked.')
    try {
      atomic(this.file, this.vault.encrypt(JSON.stringify(d)))
      this.data = d
    } catch {
      this.blocked = true
      throw new Stop('Unable to secure credentials. Stop and check Windows user storage.')
    }
  }
  private async request(url: string, init: RequestInit = {}) {
    try {
      return await this.http(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) })
    } catch {
      throw new Stop('Cannot reach OpenAI sign-in. Check connectivity. No turn sent.')
    }
  }
  private async discover() {
    const res = await this.request(issuer + '/.well-known/openid-configuration')
    const d = await res.json()
    if (
      !res.ok ||
      d.issuer !== issuer ||
      d.authorization_endpoint !== authorize ||
      d.token_endpoint !== endpoint ||
      d.jwks_uri !== issuer + '/.well-known/jwks.json'
    )
      throw new Stop('OpenAI identity metadata check failed.')
    return d
  }
  private async verify(token: string, client: string, nonce?: string) {
    const d = await this.discover()
    const keys = await this.request(d.jwks_uri)
    try {
      if (!keys.ok) throw Error()
      const { payload: p } = await jwtVerify(token, createLocalJWKSet(await keys.json()), {
        issuer,
        audience: client,
        algorithms: ['RS256'],
        requiredClaims: ['exp', 'sub', 'iat'],
      })
      if (
        !p.sub ||
        (nonce && p.nonce !== nonce) ||
        (p.azp && p.azp !== client) ||
        (Array.isArray(p.aud) && p.aud.length > 1 && p.azp !== client) ||
        (this.data.sub && p.sub !== this.data.sub)
      )
        throw Error()
      return p.sub
    } catch {
      throw new Stop('Invalid ID token, nonce or account identity. Sign in to the original account.')
    }
  }
  private async exchange(client: string, fields: Record<string, string>, nonce?: string) {
    const refresh = fields.grant_type === 'refresh_token'
    const res = await this.request(endpoint, form({ client_id: client, resource, ...fields }))
    const j = await res.json().catch(() => ({}))
    if (!res.ok) {
      const code = typeof j.error === 'string' ? j.error : j.error?.code
      if (refresh && invalid.includes(code)) {
        this.persist({ ...this.data, tokens: undefined })
        throw new Stop('Refresh grant expired or revoked. Sign in again.')
      }
      throw new Stop(
        'OpenAI rejected ' +
          (refresh ? 'renewal' : 'sign-in') +
          ' (HTTP ' +
          res.status +
          '). Check permissions and sign in again.',
      )
    }
    const prev = refresh ? this.data.tokens : undefined
    if (
      typeof j.access_token !== 'string' ||
      !j.access_token ||
      typeof j.refresh_token !== 'string' ||
      !j.refresh_token ||
      !/^bearer$/i.test(j.token_type) ||
      !Number.isFinite(j.expires_in) ||
      j.expires_in <= 0 ||
      (!refresh && !j.id_token)
    )
      throw new Stop('Incomplete OAuth token response. Check offline access and sign in again.')
    const sub = j.id_token ? await this.verify(j.id_token, client, nonce) : this.data.sub
    if (refresh && sub !== this.data.sub) {
      this.persist({ ...this.data, tokens: undefined })
      throw new Stop('Account changed during renewal. Sign in with the original account.')
    }
    if (!sub) throw new Stop('Missing verified user identity.')
    const t: Tokens = {
      access: j.access_token,
      refresh: j.refresh_token,
      id: j.id_token ?? prev?.id,
      scope: typeof j.scope === 'string' ? j.scope : (prev?.scope ?? ''),
      expires: Date.now() + j.expires_in * 1000,
      renewedAt: refresh ? new Date().toISOString() : undefined,
    }
    if (nonce && this.abort?.signal.aborted) throw new Stop('Sign-in cancelled. No credentials saved.')
    this.persist({ ...this.data, client, sub, binding: this.data.binding ?? randomUUID(), tokens: t })
    if (!usable(t)) throw new Stop('ChatGPT plan permission is missing. Sign in again to enable plan use.')
    return t.access
  }
  cancel() {
    this.abort?.abort()
  }
  async login() {
    if (this.abort || this.rotate) throw new Stop('Another sign-in operation is in progress.')
    this.persist(this.data)
    const ac = (this.abort = new AbortController())
    const state = random(),
      nonce = random(),
      verifier = random()
    const server = createServer()
    const timer = setTimeout(() => ac.abort(), 180000)
    try {
      const { promise, resolve, reject } = Promise.withResolvers<URLSearchParams>()
      ac.signal.addEventListener('abort', () => reject(new Stop('Sign-in cancelled or timed out.')), {
        once: true,
      })
      server.once('error', () => reject(new Stop('Could not open the 127.0.0.1 sign-in callback.')))
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (!address || typeof address === 'string') return reject(new Stop('Invalid callback listener.'))
        const host = '127.0.0.1:' + address.port,
          redirect_uri = 'http://' + host + '/auth/callback'
        server.on('request', (req, res) => {
          res.setHeader('Cache-Control', 'no-store')
          res.setHeader('Referrer-Policy', 'no-referrer')
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          const u = new URL('http://' + host + (req.url ?? ''))
          const q = u.searchParams
          if (
            req.method !== 'GET' ||
            req.headers.host !== host ||
            u.pathname !== '/auth/callback' ||
            q.get('state') !== state ||
            ['code', 'state', 'client_id', 'error'].some((k) => q.getAll(k).length > 1)
          ) {
            res.writeHead(400)
            res.end('Invalid callback.')
            return
          }
          res.end(`Return to ${appName} to check sign-in. You may close this tab.`)
          q.set('redirect_uri', redirect_uri)
          resolve(q)
        })
        const query = new URLSearchParams({
          client_id: this.data.client ?? dynamic,
          ext_agent_host_id: this.data.host,
          response_type: 'code',
          redirect_uri,
          scope: scopes,
          resource,
          state,
          nonce,
          code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        })
        if (!this.data.client) query.set('agent_name_hint', clientInfo.title)
        else if (this.data.tokens && !usable(this.data.tokens)) query.set('prompt', 'consent')
        this.browser(authorize + '?' + query).catch(() =>
          reject(new Stop('Could not open the system browser.')),
        )
      })
      const q = await promise
      if (q.has('error')) throw new Stop('ChatGPT authorization declined or unavailable. No run started.')
      const client = q.get('client_id') ?? this.data.client,
        code = q.get('code')
      if (ac.signal.aborted) throw new Stop('Sign-in cancelled.')
      if (
        !client ||
        client === dynamic ||
        !code ||
        (this.data.client && client !== this.data.client) ||
        !/^[-\w.]{1,256}$/.test(client)
      )
        throw new Stop('Missing or mismatched ChatGPT registration. Sign in again.')
      if (!this.data.client) this.persist({ ...this.data, client })
      await this.exchange(
        client,
        {
          grant_type: 'authorization_code',
          code,
          redirect_uri: q.get('redirect_uri')!,
          code_verifier: verifier,
        },
        nonce,
      )
    } finally {
      clearTimeout(timer)
      this.abort = undefined
      server.close()
      server.closeAllConnections()
    }
  }
  async access() {
    const { client, tokens } = this.data
    if (!this.state.allowed || !tokens || !client || this.abort)
      throw new Stop('ChatGPT plan access is unavailable. Sign in again.')
    if (tokens.expires > Date.now() + 120000) return tokens.access
    return (this.rotate ??= this.exchange(client, {
      grant_type: 'refresh_token',
      refresh_token: tokens.refresh,
    }).finally(() => {
      this.rotate = undefined
    }))
  }
  async logout() {
    if (this.abort || this.rotate) throw new Stop('Wait for the current sign-in operation to finish.')
    const { client, tokens } = this.data
    if (!client || !tokens) return
    let ok = false
    for (const ms of [0, 500]) {
      if (ms) await delay(ms)
      try {
        const url = new URL((await this.discover()).revocation_endpoint)
        if (url.origin !== issuer) break
        const res = await this.request(
          url.href,
          form({ client_id: client, token: tokens.refresh, token_type_hint: 'refresh_token' }),
        )
        ok = res.status === 200
        if (res.status < 500) break
      } catch {}
    }
    this.persist({ ...this.data, tokens: undefined })
    if (!ok)
      throw new Stop(
        `Signed out locally. Remote revocation unconfirmed. Disconnect ${appName} in ChatGPT Settings.`,
      )
  }
}
