import { defineEventHandler, setResponseHeader } from 'h3';
import { readResearchEntries, withResearchUser } from '../../utils/research-db.mjs';

export default defineEventHandler(async (event) => {
  const entries = await withResearchUser(event, readResearchEntries);
  setResponseHeader(event, 'Content-Disposition', 'attachment; filename="stock-workplace-journal.json"');
  return { schemaVersion: 1, entries };
});
