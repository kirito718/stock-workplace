import { createError, deleteCookie, getCookie, getRequestHeader, getRequestURL, setCookie, setResponseHeader } from 'h3';
import { EncryptJWT, jwtDecrypt } from 'jose';
import * as oidc from 'openid-client';

const cookies = { flow: '__Host-stock-login', session: '__Host-stock-session' };
const cookieOptions = { path: '/', secure: true, httpOnly: true, sameSite: 'lax' };
const flowAge = 300;
const sessionAge = 1800;
let settings;
try {
  const { RESEARCH_WEB_ORIGIN: origin, RESEARCH_WEB_OIDC_CLIENT_ID: clientId,
    RESEARCH_WEB_OIDC_CLIENT_SECRET: secret, RESEARCH_WEB_SESSION_KEY: rawKey,
    RESEARCH_OIDC_ISSUER: issuer } = process.env;
  if (origin && clientId && secret && /^[\w-]{43}$/.test(rawKey ?? '')) {
    const base = new URL(origin);
    const provider = new URL(issuer);
    const key = Buffer.from(rawKey, 'base64url');
    if (base.protocol === 'https:' && base.origin === origin && provider.protocol === 'https:' &&
      !provider.username && !provider.password && !provider.search && !provider.hash &&
      key.length === 32 && key.toString('base64url') === rawKey) {
      settings = { origin, issuer, clientId, secret, key };
    }
  }
} catch {
  // Optional UI integration fails closed if settings are incomplete.
}

let configuration;
const config = () => {
  configuration ??= oidc.discovery(
    new URL(settings.issuer),
    settings.clientId,
    { id_token_signed_response_alg: 'RS256' },
    oidc.ClientSecretBasic(settings.secret),
    { timeout: 5, execute: [oidc.enableNonRepudiationChecks] },
  ).catch((error) => { configuration = undefined; throw error; });
  return configuration;
};

async function seal(event, kind, claims, seconds) {
  const value = await new EncryptJWT(claims).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuer(settings.issuer).setAudience([settings.origin, settings.clientId, kind].join(' '))
    .setIssuedAt().setExpirationTime(Math.floor(Date.now() / 1000) + seconds).encrypt(settings.key);
  setCookie(event, cookies[kind], value, { ...cookieOptions, maxAge: seconds });
}

async function unseal(event, kind) {
  if (!settings) return null;
  const value = getCookie(event, cookies[kind]);
  if (!value || value.length > 3800) return null;
  try {
    return (await jwtDecrypt(value, settings.key, {
      issuer: settings.issuer, audience: [settings.origin, settings.clientId, kind].join(' '),
      keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'],
      requiredClaims: ['iat', 'exp'], maxTokenAge: kind === 'flow' ? flowAge : sessionAge,
    })).payload;
  } catch { return null; }
}

export function privateResponse(event) {
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  setResponseHeader(event, 'Referrer-Policy', 'no-referrer');
}

export function requireBrowserOrigin(event) {
  if (!settings || getRequestHeader(event, 'origin') !== settings.origin) {
    throw createError({ statusCode: 403, statusMessage: 'ORIGIN_NOT_ALLOWED' });
  }
}

export async function browserIdentity(event) {
  const claims = await unseal(event, 'session');
  return claims && typeof claims.sub === 'string' && claims.sub && claims.sub.length <= 255
    ? JSON.stringify([settings.issuer, claims.sub]) : null;
}

export async function browserStatus(event) {
  return { configured: Boolean(settings), signedIn: Boolean(await browserIdentity(event)) };
}

export async function startBrowserLogin(event) {
  if (!settings) throw createError({ statusCode: 503, statusMessage: 'WEB_LOGIN_UNAVAILABLE' });
  try {
    const client = await config();
    if (!client.serverMetadata().supportsPKCE()) throw new Error('S256 PKCE not advertised');
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const target = oidc.buildAuthorizationUrl(client, {
      redirect_uri: settings.origin + '/api/auth/callback', scope: 'openid',
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
      state, nonce,
    });
    await seal(event, 'flow', { verifier, state, nonce }, flowAge);
    return target.href;
  } catch {
    throw createError({ statusCode: 503, statusMessage: 'WEB_LOGIN_UNAVAILABLE' });
  }
}

export async function finishBrowserLogin(event) {
  const flow = await unseal(event, 'flow');
  deleteCookie(event, cookies.flow, cookieOptions);
  if (!flow) return false;
  try {
    const url = new URL('/api/auth/callback', settings.origin);
    url.search = getRequestURL(event).search;
    const result = await oidc.authorizationCodeGrant(await config(), url, {
      pkceCodeVerifier: flow.verifier, expectedState: flow.state, expectedNonce: flow.nonce,
    });
    const claims = result.claims();
    const remaining = Math.floor(Number(claims?.exp) - Date.now() / 1000);
    if (typeof claims?.sub !== 'string' || !claims.sub || claims.sub.length > 255 ||
        !Number.isFinite(remaining) || remaining <= 0) return false;
    await seal(event, 'session', { sub: claims.sub }, Math.min(remaining, sessionAge));
    return true;
  } catch { return false; }
}

export function endBrowserSession(event) {
  requireBrowserOrigin(event);
  deleteCookie(event, cookies.flow, cookieOptions);
  deleteCookie(event, cookies.session, cookieOptions);
  return { signedIn: false };
}
