import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createDbPool, withUserTransaction } from './runtime.mjs';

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
const issuerServer = createHttpsServer({ cert: readFileSync(cert), key: readFileSync(key) }, (req, res) => {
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
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const exited = once(server, 'exit');
const logs = '/api/research/logs';
const request = (path, { token, body, method = 'GET', headers = {} } = {}) => fetch(base + path, {
  method,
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
  assert.equal((await res.json()).title, 'Fixture A');
  assert.deepEqual(await (await request(logs, { token: tokenB })).json(), []);
  assert.equal((await request(logs + '/' + id, { token: tokenB, method: 'PATCH', body: { thesis: 'Not permitted' } })).status, 404);
  res = await request(logs, { token: tokenB, method: 'POST', body: { ...payload, title: 'Fixture B' } });
  assert.ok(res.ok);
  res = await request(logs + '/' + id, { token: tokenA, method: 'PATCH', body: { thesis: 'Edited A' } });
  assert.ok(res.ok);
  assert.equal((await res.json()).thesis, 'Edited A');
  res = await request(logs + '/' + id, { token: tokenA, method: 'PATCH', body: { thesis: null, followUpDate: '2028-02-29' } });
  assert.ok(res.ok, `clearing a note should succeed, got HTTP ${res.status}`);
  assert.equal((await res.json()).thesis, '');
  res = await request(logs + '/' + id, { token: tokenA, method: 'PATCH', body: { followUpDate: '2026-02-29' } });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).data.field, 'followUpDate');
  res = await request(logs, { token: tokenA, method: 'POST', body: { ...payload, id: randomUUID(), url: 'javascript:alert(1)' } });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).data.field, 'url');
  res = await request(logs + '/' + id, { token: tokenA, method: 'DELETE' });
  assert.ok(res.ok);
  assert.deepEqual((await (await request(logs, { token: tokenB })).json()).map(row => row.title), ['Fixture B']);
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
