import { defineEventHandler, readBody } from 'h3';
import { researchColumns, mapResearchRow, requireResearchUser, withResearchUser } from '../../utils/research-db.mjs';

import { normalizeNewResearch } from '../../utils/research-input.mjs';

export default defineEventHandler(async (event) => {
  requireResearchUser(event);
  const body = normalizeNewResearch(event._body ?? await readBody(event));
  const row = await withResearchUser(event, async (client, userId) => {
    const inserted = await client.query(
      `INSERT INTO research_entries (user_id, id, code, title, event_type, source, url, thesis, risk, follow_up_date, evidence_kind, published_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (user_id, id) DO NOTHING RETURNING ${researchColumns}`,
      [userId, body.id, body.code, body.title, body.eventType, body.source, body.url, body.thesis, body.risk, body.followUpDate, body.evidenceKind, body.publishedAt],
    );
    if (inserted.rows[0]) return inserted.rows[0];
    return (await client.query(`SELECT ${researchColumns} FROM research_entries WHERE user_id = $1 AND id = $2`, [userId, body.id])).rows[0];
  });
  return mapResearchRow(row);
});
