import { readFile } from 'node:fs/promises';
import pg from 'pg';

const { Client } = pg;
const client = new Client({ connectionString: process.env.DATABASE_URL });
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const migrations = ['001_research_log.sql', '002_research_provenance.sql'];
await client.connect();
try {
  await client.query('BEGIN');
  for (const migration of migrations) {
    await client.query(await readFile(new URL('./migrations/' + migration, import.meta.url), 'utf8'));
  }
  await client.query('COMMIT');
  console.log('research-log migration: PASS');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  await client.end();
}
