import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { Auth } from '../src/auth.ts'

const issuer = 'https://auth.openai.com',
  client = 'oaiapp_test'
const keys = await generateKeyPair('RS256')
const jwk = await exportJWK(keys.publicKey)
async function setup(t: any, mode = 'ok') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oauth-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'record')
  let q: URLSearchParams,
    exchanges = 0,
    refreshes = 0,
    host = ''
  const browser = async (url: string) => {
    const u = new URL(url)
    q = u.searchParams
    assert.equal(u.origin, issuer)
    assert.equal(q.get('code_challenge_method'), 'S256')
    if (host) {
      assert.equal(q.get('ext_agent_host_id'), host)
      assert.equal(q.get('client_id'), client)
      assert(!q.has('agent_name_hint'))
    } else {
      host = q.get('ext_agent_host_id')!
      assert.match(host, /^urn:uuid:/)
      assert.equal(q.get('client_id'), 'dynamic_agent_client')
      assert.equal(q.get('agent_name_hint'), 'Rynitive Studio')
    }
    const cb = new URL(q.get('redirect_uri')!)
    assert.equal(cb.hostname, '127.0.0.1')
    assert.equal((await fetch(cb)).status, 400)
    cb.searchParams.set('state', q.get('state')!)
    if (mode === 'denied') cb.searchParams.set('error', 'access_denied')
    else {
      cb.searchParams.set('code', 'test_code')
      cb.searchParams.set('client_id', client)
    }
    await fetch(cb)
  }
  const http: typeof fetch = async (url, init) => {
    const route = String(url)
    if (route.endsWith('openid-configuration'))
      return Response.json({
        issuer,
        authorization_endpoint: issuer + '/api/accounts/authorize',
        token_endpoint: issuer + '/api/accounts/oauth/token',
        jwks_uri: issuer + '/.well-known/jwks.json',
        revocation_endpoint: issuer + '/revoke',
      })
    if (route.endsWith('jwks.json')) return Response.json({ keys: [jwk] })
    const b = init!.body as URLSearchParams
    assert.equal(b.get('client_id'), client)
    if (route.endsWith('/revoke')) {
      assert.equal(b.get('token'), 'rotated')
      return new Response('')
    }
    exchanges++
    assert.equal(b.get('resource'), 'https://api.openai.com/v1')
    if (b.get('grant_type') === 'refresh_token') {
      refreshes++
      assert(!b.has('scope'))
      assert.equal(b.get('refresh_token'), 'refresh')
      if (mode === 'revoke') return Response.json({ error: 'invalid_grant' }, { status: 400 })
      return Response.json({
        access_token: 'renewed',
        refresh_token: 'rotated',
        expires_in: 3600,
        token_type: 'Bearer',
      })
    }
    assert.equal(b.get('redirect_uri'), q.get('redirect_uri'))
    assert.equal(
      createHash('sha256').update(b.get('code_verifier')!).digest('base64url'),
      q.get('code_challenge'),
    )
    const jwt = await new SignJWT({ nonce: mode === 'nonce' ? 'wrong' : q.get('nonce') })
      .setIssuer(issuer)
      .setAudience(client)
      .setSubject('test-sub')
      .setIssuedAt()
      .setExpirationTime('1h')
      .setProtectedHeader({ alg: 'RS256' })
      .sign(keys.privateKey)
    return Response.json({
      token_type: 'Bearer',
      access_token: 'access',
      id_token: jwt,
      refresh_token: 'refresh',
      expires_in: 30,
      scope: mode === 'scope' ? 'openid' : q.get('scope'),
    })
  }
  const open = () =>
    new Auth(
      file,
      { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() },
      browser,
      http,
    )
  return { open, count: () => ({ exchanges, refreshes }) }
}
test('synthetic OIDC via actual loopback, PKCE, restart, serialized rotation, revocation and registration reuse', async (t) => {
  const { open, count } = await setup(t)
  const a = open()
  await a.login()
  assert(a.state.allowed)
  const b = open()
  assert.equal(a.binding, b.binding)
  assert.deepEqual(await Promise.all([b.access(), b.access()]), ['renewed', 'renewed'])
  assert.deepEqual(count(), { exchanges: 2, refreshes: 1 })
  const c = open()
  assert.equal(await c.access(), 'renewed')
  assert.match(c.state.renewedAt!, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(c.binding, a.binding)
  assert.equal(count().refreshes, 1)
  await b.logout()
  assert(!open().state.signed)
  await b.login()
})
for (const mode of ['denied', 'nonce', 'scope', 'revoke'])
  test('fail closed on ' + mode, async (t) => {
    const { open, count } = await setup(t, mode)
    const a = open()
    if (mode === 'revoke') {
      await a.login()
      await assert.rejects(a.access(), /revoked/)
    } else await assert.rejects(a.login(), /declined|Invalid ID|permission/)
    if (mode === 'denied') assert.equal(count().exchanges, 0)
    assert(!a.state.allowed)
    await assert.rejects(a.access())
  })
test('invalid or unreadable stored session stays locked and unchanged', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'locked-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'vault')
  fs.writeFileSync(file, '{"tokens":{"scope":7}}')
  for (const available of [true, false]) {
    const auth = new Auth(
      file,
      { available: () => available, encrypt: () => Buffer.from('new'), decrypt: (b) => b.toString() },
      async () => {
        throw Error()
      },
    )
    assert(!auth.state.secure && !auth.state.allowed && !auth.binding)
    await assert.rejects(auth.access())
    await assert.rejects(auth.login(), /locked/)
    assert.equal(fs.readFileSync(file, 'utf8'), '{"tokens":{"scope":7}}')
  }
})
