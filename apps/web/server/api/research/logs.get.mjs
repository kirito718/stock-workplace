import { defineEventHandler } from 'h3';
import { researchColumns, mapResearchRow, withResearchUser } from '../../utils/research-db.mjs';

export default defineEventHandler(async (event) => {
  const result = await withResearchUser(event, (client) =>
    client.query(
      `SELECT ${researchColumns} FROM research_entries ORDER BY created_at DESC`,
    ),
  );
  return result.rows.map(mapResearchRow);
});
