import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createDbPool, withUserTransaction } from './runtime.mjs';
import { studyDisclosures } from '../../../../research/event-study.mjs';

if (!process.env.DB_APP_ROLE) throw new Error('Set DB_APP_ROLE to the non-superuser research runtime role');
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const wrongKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'fixture', alg: 'RS256', use: 'sig' };
const audience = 'stock-workplace-api';
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const tlsDir = mkdtempSync(join(tmpdir(), 'stock-oidc-'));
const cert = join(tlsDir, 'cert.pem');
const key = join(tlsDir, 'key.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
  '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1',
  '-keyout', key, '-out', cert], { stdio: 'ignore' });
let jwksAvailable = false;
const clientId = 'fixtureBrowser';
const secret = 'fixtureSecret';
const publicOrigin = 'https://workbench.example.test';
const grants = new Map();
const sendJson = (res, value, status = 200) =>
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
const issuerServer = createHttpsServer({ cert: readFileSync(cert), key: readFileSync(key) }, async (req, res) => {
  if (req.url === '/.well-known/openid-configuration') return sendJson(res, {
    issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
    jwks_uri: issuer + '/jwks', response_types_supported: ['code'], subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'], code_challenge_methods_supported: ['S256'],
  });
  if (req.url === '/token' && req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const form = new URLSearchParams(Buffer.concat(chunks).toString());
    const grant = grants.get(form.get('code'));
    if (!grant || req.headers.authorization !== 'Basic ' + Buffer.from(clientId + ':' + secret).toString('base64') ||
        form.get('grant_type') !== 'authorization_code' || form.get('redirect_uri') !== publicOrigin + '/api/auth/callback' ||
        !form.get('code_verifier') || createHash('sha256').update(form.get('code_verifier')).digest('base64url') !== grant.challenge) {
      return sendJson(res, { error: 'invalid_grant' }, 400);
    }
    grants.delete(form.get('code'));
    const now = Math.floor(Date.now() / 1000);
    const content = encode({ alg: 'RS256', kid: 'fixture', typ: 'JWT' }) + '.' +
      encode({ iss: issuer, sub: grant.sub, aud: clientId, nonce: grant.nonce, iat: now, exp: now + 120 });
    const token = content + '.' + sign('RSA-SHA256', Buffer.from(content), keys.privateKey).toString('base64url');
    return sendJson(res, { access_token: 'unused-fixture-token', token_type: 'Bearer', id_token: token });
  }
  if (req.url !== '/jwks') { res.writeHead(404).end(); return; }
  if (!jwksAvailable) { res.writeHead(503).end(); return; }
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ keys: [jwk] }));
});
issuerServer.listen(0, '127.0.0.1');
await once(issuerServer, 'listening');
const issuer = `https://127.0.0.1:${issuerServer.address().port}`;
const makeToken = (sub, claims = {}, header = {}, signingKey = keys.privateKey) => {
  const now = Math.floor(Date.now() / 1000);
  const data = encode({ alg: 'RS256', kid: 'fixture', typ: 'at+jwt', ...header }) + '.' +
    encode({ iss: issuer, aud: audience, sub, exp: now + 120, iat: now, jti: randomUUID(), client_id: 'fixture-ui', ...claims });
  return data + '.' + sign('RSA-SHA256', Buffer.from(data), signingKey).toString('base64url');
};

const portPicker = createServer();
portPicker.listen(0, '127.0.0.1');
await once(portPicker, 'listening');
const port = portPicker.address().port;
await new Promise((resolve, reject) => portPicker.close(error => error ? reject(error) : resolve()));
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['.output/server/index.mjs'], {
  env: {
    ...process.env,
    NODE_EXTRA_CA_CERTS: cert,
    NITRO_HOST: '127.0.0.1',
    NITRO_PORT: String(port),
    RESEARCH_OIDC_ISSUER: issuer,
    RESEARCH_OIDC_AUDIENCE: audience,
    RESEARCH_OIDC_JWKS_URL: issuer + '/jwks',
    RESEARCH_WEB_ORIGIN: publicOrigin, RESEARCH_WEB_OIDC_CLIENT_ID: clientId,
    RESEARCH_WEB_OIDC_CLIENT_SECRET: secret, RESEARCH_WEB_SESSION_KEY: randomBytes(32).toString('base64url'),
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const exited = once(server, 'exit');
const logs = '/api/research/logs';
const request = (path, { token, body, method = 'GET', headers = {} } = {}) => fetch(base + path, {
  method, redirect: 'manual',
  headers: {
    ...(token ? { Authorization: 'Bearer ' + token } : {}),
    ...(body ? { 'Content-Type': 'application/json' } : {}),
    ...headers,
  },
  body: body ? JSON.stringify(body) : undefined,
  signal: AbortSignal.timeout(5000),
});
const a = randomUUID();
const b = randomUUID();
const id = randomUUID();
const pool = createDbPool();
try {
  let started = false;
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw new Error('Nuxt failed to start');
    if (await request('/api/health').then(r => r.ok, () => false)) { started = true; break; }
    await delay(100);
  }
  assert.ok(started, 'Nuxt server did not become healthy');
  const fixture = JSON.parse(readFileSync(new URL('../../../../research/fixtures/disclosure-timing.json', import.meta.url), 'utf8'));
  const sample = await request('/api/research-demo/disclosures');
  assert.equal(sample.status, 200);
  assert.deepEqual(await sample.json(), studyDisclosures(fixture));
  assert.equal((await request(logs, { headers: { 'x-user-id': a } })).status, 401);
  assert.equal((await request(logs, { token: makeToken(a) })).status, 503);
  jwksAvailable = true;
  assert.equal((await request(logs, { token: makeToken(a, { aud: 'other-api' }) })).status, 401);
  assert.equal((await request(logs, { token: makeToken(a, { iss: issuer + '/other' }) })).status, 401);
  assert.equal((await request(logs, { token: makeToken(a, { exp: 10 }) })).status, 401);
  assert.equal((await request(logs, { token: makeToken(a, {}, { typ: 'JWT' }) })).status, 401);
  assert.equal((await request(logs, { token: makeToken(a, {}, {}, wrongKeys.privateKey) })).status, 401);

  const tokenA = makeToken(a);
  const tokenB = makeToken(b);
  const payload = { id, title: 'Fixture A', eventType: 'earnings', source: 'fixture', url: 'https://example.test/report' };
  let res = await request(logs, { token: tokenA, method: 'POST', body: payload });
  assert.ok(res.ok, `valid signed request should create a row; got HTTP ${res.status}`);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  const original = await res.json();
  assert.equal(original.title, 'Fixture A');
  assert.equal(original.evidenceKind, 'unknown');
  assert.equal(original.publishedAt, null);
  assert.deepEqual(await (await request(logs, { token: tokenB })).json(), []);
  assert.equal((await request(logs + '/' + id, { token: tokenB, method: 'PATCH', body: { thesis: 'Not permitted' } })).status, 404);
  res = await request(logs, { token: tokenB, method: 'POST', body: { ...payload, title: 'Fixture B' } });
  assert.ok(res.ok);
  res = await request(logs + '/' + id, { token: tokenA, method: 'PATCH', body: { thesis: 'Edited A' } });
  assert.ok(res.ok);
  assert.equal((await res.json()).thesis, 'Edited A');
  res = await request(logs + '/' + id, { token: tokenA, method: 'PATCH', body: { thesis: null, followUpDate: '2028-02-29' } });
  assert.ok(res.ok, `clearing a note should succeed, got HTTP ${res.status}`);
  const cleared = await res.json();
  assert.equal(cleared.thesis, '');
  assert.equal(cleared.followUpDate, '2028-02-29');
  res = await request(logs + '/' + id, { token: tokenA, method: 'PATCH', body: { followUpDate: '2026-02-29' } });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).data.field, 'followUpDate');
  res = await request(logs, { token: tokenA, method: 'POST', body: { ...payload, id: randomUUID(), url: 'javascript:alert(1)' } });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).data.field, 'url');
  const exportUrl = '/api/research/export';
  const exportedA = await request(exportUrl, { token: tokenA });
  assert.equal(exportedA.status, 200);
  assert.match(exportedA.headers.get("content-disposition") ?? "", /^attachment;/);
  assert.deepEqual((await exportedA.json()).entries.map(row => row.title), ['Fixture A']);
  assert.equal((await request(exportUrl, { token: makeToken(a, { exp: 10 }) })).status, 401);
  res = await request(logs + '/' + id, { token: tokenA, method: 'DELETE' });
  assert.ok(res.ok);
  assert.deepEqual((await (await request(logs, { token: tokenB })).json()).map(row => row.title), ['Fixture B']);
  const auth = '/api/auth';
  const readCookie = (response, name) => response.headers.getSetCookie().find(c => c.startsWith(name + '='));
  assert.deepEqual(await (await request(auth + '/status')).json(), { configured: true, signedIn: false });
  const login = await request(auth + '/login');
  assert.equal(login.status, 302, await login.clone().text());
  const authorize = new URL(login.headers.get('location'));
  assert.equal(authorize.origin, issuer);
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  const flowSet = readCookie(login, '__Host-stock-login');
  assert.match(flowSet, /Secure/i);
  assert.match(flowSet, /HttpOnly/i);
  const flow = flowSet.split(';')[0];
  const code = randomUUID();
  grants.set(code, { sub: b, nonce: authorize.searchParams.get('nonce'), challenge: authorize.searchParams.get('code_challenge') });
  const callback = auth + '/callback?' + new URLSearchParams({ code, state: authorize.searchParams.get('state') });
  const failed = await request(auth + '/callback?' + new URLSearchParams({ code, state: 'invalid' }), { headers: { Cookie: flow } });
  assert.equal(failed.headers.get('location'), '/?login=failed');
  assert.equal((await request(callback)).headers.get('location'), '/?login=failed');
  const successful = await request(callback, { headers: { Cookie: flow } });
  assert.equal(successful.headers.get('location'), '/');
  const sessionSet = readCookie(successful, '__Host-stock-session');
  assert.match(sessionSet, /HttpOnly/i);
  assert.match(sessionSet, /Secure/i);
  assert.match(sessionSet, /SameSite=Lax/i);
  const cookie = sessionSet.split(';')[0];
  const cookieOnly = { Cookie: cookie };
  assert.deepEqual(await (await request(auth + '/status', { headers: cookieOnly })).json(), { configured: true, signedIn: true });
  assert.deepEqual((await (await request(logs, { headers: cookieOnly })).json()).map(row => row.title), ['Fixture B']);
  assert.equal((await request(logs, { method: 'POST', headers: { ...cookieOnly, Origin: 'https://other.test' }, body: payload })).status, 403);
  assert.equal((await request(logs, { method: 'POST', headers: { ...cookieOnly, Origin: publicOrigin }, body: payload })).status, 200);
  const createdId = randomUUID();
  const sameOrigin = { ...cookieOnly, Origin: publicOrigin };
  const newEntry = { ...payload, id: createdId, title: 'Created from browser', followUpDate: '2028-03-01',
    source: '交易所公告', evidenceKind: 'manual', publishedAt: '2028-02-29' };
  const demoId = randomUUID();
  assert.equal((await request(logs, { method: 'POST', headers: sameOrigin,
    body: { ...newEntry, id: demoId, evidenceKind: 'official' } })).status, 400);
  assert.equal((await request(logs, { method: 'POST', headers: sameOrigin,
    body: { ...newEntry, id: demoId, evidenceKind: 'demo', publishedAt: null } })).status, 200);
  assert.equal((await request(logs, { method: 'POST', headers: sameOrigin, body: newEntry })).status, 200);
  assert.equal((await request(logs, { method: 'POST', headers: sameOrigin, body: newEntry })).status, 200);
  const journal = await (await request(logs, { headers: cookieOnly })).json();
  assert.equal(journal.filter(row => row.id === createdId).length, 1);
  assert.deepEqual(journal.filter(row => [createdId, demoId].includes(row.id)).map(row => [row.evidenceKind, row.publishedAt]).sort(),
    [['demo', null], ['manual', '2028-02-29']]);
  assert.equal((await request(exportUrl)).status, 401);
  const exported = await request(exportUrl + '?userId=' + encodeURIComponent(a), { headers: cookieOnly });
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('cache-control'), /private.*no-store/);
  assert.match(exported.headers.get('content-disposition'), /^attachment; filename="stock-workplace-journal[.]json"$/);
  assert.match(exported.headers.get('content-type'), /^application[/]json/);
  assert.deepEqual(await exported.json(), { schemaVersion: 1, entries: journal });
  const browserEntry = logs + '/' + createdId;
  const edited = await request(browserEntry, { method: 'PATCH', headers: sameOrigin, body: { risk: 'Updated in browser' } });
  assert.equal(edited.status, 200);
  const editedEntry = await edited.json();
  assert.equal(editedEntry.risk, 'Updated in browser');
  assert.equal(editedEntry.evidenceKind, 'manual');
  assert.equal(editedEntry.publishedAt, '2028-02-29');
  assert.equal((await request(browserEntry, { method: 'PATCH', headers: sameOrigin, body: { evidenceKind: 'demo' } })).status, 400);
  assert.equal((await request(logs + '/' + demoId, { method: 'DELETE', headers: sameOrigin })).status, 200);
  assert.equal((await request(browserEntry, { method: 'DELETE', headers: cookieOnly })).status, 403);
  assert.equal((await request(browserEntry, { method: 'DELETE', headers: sameOrigin })).status, 200);
  assert.ok(!(await (await request(logs, { headers: cookieOnly })).json()).some(row => row.id === createdId));
  const freshExport = await request(exportUrl, { headers: cookieOnly });
  assert.equal(freshExport.status, 200);
  assert.deepEqual((await freshExport.json()).entries.map(row => row.title), ['Fixture B']);
  const emptyExport = await request(exportUrl, { token: tokenA });
  assert.equal(emptyExport.status, 200);
  assert.deepEqual(await emptyExport.json(), { schemaVersion: 1, entries: [] });
  assert.equal((await request(logs, { headers: { Cookie: cookie + 'x' } })).status, 401);
  assert.equal((await request(auth + '/logout', { method: 'POST', headers: cookieOnly })).status, 403);
  const logout = await request(auth + '/logout', { method: 'POST', headers: { ...cookieOnly, Origin: publicOrigin } });
  assert.equal(logout.status, 200);
  assert.match(readCookie(logout, '__Host-stock-session'), /(?:Max-Age=0|Expires=Thu, 01 Jan 1970)/i);
  assert.equal((await request(logs)).status, 401);
  console.log('Browser OIDC HTTP: PKCE, state, session, origin checks, logout and journal scope passed');
  console.log('OIDC HTTP: signed requests, rejected claims, CRUD and two-user isolation passed');
} finally {
  server.kill();
  issuerServer.close();
  await exited;
  try {
    for (const sub of [a, b]) {
      await withUserTransaction(pool, JSON.stringify([issuer, sub]), client =>
        client.query('DELETE FROM research_entries WHERE id = $1', [id]));
    }
  } finally {
    await pool.end();
    rmSync(tlsDir, { recursive: true, force: true });
  }
}
