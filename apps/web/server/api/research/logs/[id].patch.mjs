import { defineEventHandler, readBody, getRouterParam, createError } from 'h3';
import { mapResearchRow, requireResearchUser, withResearchUser } from '../../../utils/research-db.mjs';

import { normalizeResearchPatch } from '../../../utils/research-input.mjs';

export default defineEventHandler(async (event) => {
  requireResearchUser(event);
  const body = normalizeResearchPatch(event._body ?? await readBody(event));
  const id = getRouterParam(event, 'id');
  const row = await withResearchUser(event, async (client, userId) => {
    const updates = [];
    const values = [userId, id];
    for (const [field, value] of Object.entries(body)) {
      values.push(value);
      updates.push(`${field === 'followUpDate' ? 'follow_up_date' : field} = $${values.length}`);
    }
    updates.push('updated_at = NOW()');
    const result = await client.query(
      `UPDATE research_entries SET ${updates.join(', ')} WHERE user_id = $1 AND id = $2 RETURNING id, code, title, event_type, source, url, thesis, risk, to_char(follow_up_date, \'YYYY-MM-DD\') AS follow_up_date, created_at, updated_at`,
      values,
    );
    return result.rows[0];
  });
  if (!row) throw createError({ statusCode: 404, statusMessage: 'NOT_FOUND', data: { code: 'NOT_FOUND' } });
  return mapResearchRow(row);
});
