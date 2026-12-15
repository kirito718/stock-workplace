import { createDbPool, requireVerifiedUserId, withUserTransaction } from '../db/runtime.mjs';

// Shared projection keeps all create/read/update paths aligned, including duplicate creates.
export const researchColumns = `id, code, title, event_type, source, url, thesis, risk,
  to_char(follow_up_date, 'YYYY-MM-DD') AS follow_up_date, evidence_kind,
  to_char(published_at, 'YYYY-MM-DD') AS published_at, created_at, updated_at`;

let pool;
export function getResearchPool() {
  pool ||= createDbPool();
  return pool;
}

export function requireResearchUser(event) {
  return requireVerifiedUserId(event);
}

export function mapResearchRow(row) {
  return {
    id: row.id,
    code: row.code ?? null,
    title: row.title,
    eventType: row.event_type,
    source: row.source,
    url: row.url,
    thesis: row.thesis,
    risk: row.risk,
    followUpDate: row.follow_up_date ?? null,
    evidenceKind: row.evidence_kind ?? 'unknown',
    publishedAt: row.published_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function withResearchUser(event, work) {
  const userId = requireResearchUser(event);
  return withUserTransaction(getResearchPool(), userId, (client) => work(client, userId));
}

export async function readResearchEntries(client) {
  const result = await client.query(
    `SELECT ${researchColumns} FROM research_entries ORDER BY created_at DESC, id ASC`,
  );
  return result.rows.map(mapResearchRow);
}
