import { createError, defineEventHandler, getMethod, getRequestHeader, getRequestURL, setResponseHeader } from 'h3';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { browserIdentity, requireBrowserOrigin } from '../utils/browser-auth.mjs';

const issuer = process.env.RESEARCH_OIDC_ISSUER;
const audience = process.env.RESEARCH_OIDC_AUDIENCE;
const jwksUrl = process.env.RESEARCH_OIDC_JWKS_URL;

function checkedUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Invalid research auth URL');
  return url;
}

let keyset;
try {
  if (issuer && audience && jwksUrl && !checkedUrl(issuer).search) {
    keyset = createRemoteJWKSet(checkedUrl(jwksUrl), { timeoutDuration: 3000 });
  }
} catch {
  // Invalid startup configuration never authorizes a request. Public APIs remain available.
}

const rejected = new Set([
  'ERR_JWT_EXPIRED', 'ERR_JWT_INVALID', 'ERR_JWT_CLAIM_VALIDATION_FAILED',
  'ERR_JWS_INVALID', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
  'ERR_JOSE_ALG_NOT_ALLOWED', 'ERR_JWKS_NO_MATCHING_KEY',
]);
const unavailable = () => createError({ statusCode: 503, statusMessage: 'RESEARCH_AUTH_UNAVAILABLE' });
const nonempty = (value) => typeof value === 'string' && value.trim() !== '';
const invalid = (event, hasToken = false) => {
  setResponseHeader(event, 'WWW-Authenticate', hasToken ? 'Bearer error="invalid_token"' : 'Bearer');
  return createError({ statusCode: 401, statusMessage: 'UNAUTHORIZED' });
};

export default defineEventHandler(async (event) => {
  const path = getRequestURL(event).pathname;
  if (path !== '/api/research' && !path.startsWith('/api/research/')) return;

  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  const authorization = getRequestHeader(event, 'authorization');
  if (authorization === undefined) {
    const userId = await browserIdentity(event);
    if (userId) {
      if (!['GET', 'HEAD'].includes(getMethod(event))) requireBrowserOrigin(event);
      event.context.auth = { userId };
      return;
    }
  }
  const match = /^Bearer +([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(authorization ?? '');
  if (!match) throw invalid(event, Boolean(authorization));
  if (!keyset) throw unavailable();

  let payload;
  try {
    ({ payload } = await jwtVerify(match[1], keyset, {
      issuer,
      audience,
      algorithms: ['RS256'],
      typ: 'at+jwt',
      requiredClaims: ['sub', 'iat', 'exp', 'jti', 'client_id'],
      clockTolerance: 5,
    }));
  } catch (error) {
    if (rejected.has(error?.code)) throw invalid(event, true);
    throw unavailable();
  }
  if (!nonempty(payload.sub) || !nonempty(payload.jti) || !nonempty(payload.client_id) ||
      !Number.isFinite(payload.iat) || payload.iat > Date.now() / 1000 + 5) {
    throw invalid(event, true);
  }

  // Scope research data to an issuer/subject pair, not an email or caller-supplied ID.
  event.context.auth = { userId: JSON.stringify([payload.iss, payload.sub]) };
});
