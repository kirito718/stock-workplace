import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { studyDisclosures } from './event-study.mjs';

try {
  const [, , path, rawHorizons, ...extra] = process.argv;
  if (!path || extra.length || (rawHorizons !== undefined && !/^\d+(,\d+)*$/.test(rawHorizons))) {
    throw new Error('Usage: node research/run-event-study.mjs <synthetic-fixture.json> [1,5]');
  }
  const bytes = await readFile(path);
  const report = studyDisclosures(JSON.parse(bytes), rawHorizons?.split(',').map(Number));
  const inputSha256 = createHash('sha256').update(bytes).digest('hex');
  process.stdout.write(JSON.stringify({ ...report, inputSha256 }, null, 2) + '\n');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
