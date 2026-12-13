import { defineEventHandler, readBody } from 'h3';
import { mapResearchRow, requireResearchUser, withResearchUser } from '../../utils/research-db.mjs';

import { normalizeNewResearch } from '../../utils/research-input.mjs';

export default defineEventHandler(async (event) => {
  requireResearchUser(event);
  const body = normalizeNewResearch(event._body ?? await readBody(event));
  const row = await withResearchUser(event, async (client, userId) => {
    const inserted = await client.query(
      'INSERT INTO research_entries (user_id, id, code, title, event_type, source, url, thesis, risk, follow_up_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (user_id, id) DO NOTHING RETURNING id, code, title, event_type, source, url, thesis, risk, to_char(follow_up_date, \'YYYY-MM-DD\') AS follow_up_date, created_at, updated_at',
      [userId, body.id, body.code, body.title, body.eventType, body.source, body.url, body.thesis, body.risk, body.followUpDate],
    );
    if (inserted.rows[0]) return inserted.rows[0];
    return (await client.query('SELECT id, code, title, event_type, source, url, thesis, risk, to_char(follow_up_date, \'YYYY-MM-DD\') AS follow_up_date, created_at, updated_at FROM research_entries WHERE user_id = $1 AND id = $2', [userId, body.id])).rows[0];
  });
  return mapResearchRow(row);
});
