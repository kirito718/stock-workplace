import { defineEventHandler } from 'h3';
import { readResearchEntries, withResearchUser } from '../../utils/research-db.mjs';

export default defineEventHandler((event) => withResearchUser(event, readResearchEntries));
