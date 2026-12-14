import { createError } from 'h3';

const createKeys = ['id', 'code', 'title', 'eventType', 'source', 'url', 'thesis', 'risk', 'followUpDate', 'publishedAt', 'evidenceKind'];
const patchKeys = ['thesis', 'risk', 'followUpDate'];

function invalid(field) {
  return createError({ statusCode: 400, statusMessage: 'INVALID_REQUEST',
    data: { code: 'INVALID_REQUEST', ...(field ? { field } : {}) } });
}

function checkObject(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !allowed.includes(key))) throw invalid();
}

function text(value, field, max, required = false) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.includes('\u0000') || value.length > max) throw invalid(field);
  const result = value.trim();
  if (required && !result) throw invalid(field);
  return result;
}

function date(value, field = 'followUpDate') {
  if (value == null) return null;
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid(field);
  const instant = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 10) !== value) throw invalid(field);
  return value;
}

function sourceUrl(value) {
  const raw = text(value, 'url', 2048, true);
  if (!/^https?:\/\//i.test(raw) || /[\s\\]/.test(raw)) throw invalid('url');
  let url;
  try { url = new URL(raw); } catch { throw invalid('url'); }
  if (!url.hostname || url.username || url.password) throw invalid('url');
  // This is a source link for the reader, not a URL the server fetches.
  return raw;
}

export function normalizeNewResearch(body) {
  checkObject(body, createKeys);
  const id = text(body.id, 'id', 300, true);
  if (id !== body.id || id === '.' || id === '..' || /[\/\\\x00-\x1f\x7f]/.test(id)) throw invalid('id');
  const evidenceKind = body.evidenceKind ?? 'unknown';
  if (!['manual', 'demo', 'unknown'].includes(evidenceKind)) throw invalid('evidenceKind');
  return {
    evidenceKind, publishedAt: date(body.publishedAt, 'publishedAt'),
    id, code: text(body.code, 'code', 32) || null,
    title: text(body.title, 'title', 500, true),
    eventType: text(body.eventType, 'eventType', 100, true),
    source: text(body.source, 'source', 100, true),
    url: sourceUrl(body.url),
    thesis: text(body.thesis, 'thesis', 4000),
    risk: text(body.risk, 'risk', 4000),
    followUpDate: date(body.followUpDate),
  };
}

export function normalizeResearchPatch(body) {
  checkObject(body, patchKeys);
  if (!Object.keys(body).length) throw invalid();
  return Object.fromEntries(Object.entries(body).map(([field, value]) => [
    field, field === 'followUpDate' ? date(value) : text(value, field, 4000),
  ]));
}
