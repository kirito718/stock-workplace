import assert from 'node:assert/strict';
import { normalizeNewResearch, normalizeResearchPatch } from '../utils/research-input.mjs';

const base = { id: 'pub:123', title: '2026 年年度报告', eventType: 'earnings',
  source: '巨潮资讯', url: 'https://example.test/report.pdf' };
assert.deepEqual(normalizeNewResearch({ ...base, title: '  2026 年年度报告  ' }),
  { ...base, code: null, thesis: '', risk: '', evidenceKind: 'unknown', publishedAt: null, followUpDate: null });
assert.equal(normalizeNewResearch({ ...base, followUpDate: '2028-02-29' }).followUpDate, '2028-02-29');

assert.equal(normalizeNewResearch({ ...base, evidenceKind: 'manual', publishedAt: '2028-02-29' }).publishedAt, '2028-02-29');
assert.equal(normalizeNewResearch({ ...base, evidenceKind: 'demo' }).evidenceKind, 'demo');

const invalid = error => error.statusCode === 400 && error.data?.code === 'INVALID_REQUEST';
for (const changes of [
  { url: 'javascript:alert(1)' }, { url: 'https://u:p@example.test/x' }, { url: '/report' },
  { url: 'https:example.test' }, { id: '../a' }, { title: ' ' }, { thesis: 'x'.repeat(4001) },
  { followUpDate: '2026-02-29' }, { followUpDate: '0000-01-01' },
  { followUpDate: '2026-13-01' }, { publishedAt: '2026-02-29' }, { evidenceKind: 'official' }, { evidenceVerified: true }, { risk: 'a\u0000b' }, { userId: 'unexpected' },
]) assert.throws(() => normalizeNewResearch({ ...base, ...changes }), invalid);
assert.deepEqual(normalizeResearchPatch({ thesis: null, risk: null, followUpDate: null }),
  { thesis: '', risk: '', followUpDate: null });
assert.deepEqual(normalizeResearchPatch({ risk: ' watch 🧭 ' }), { risk: 'watch 🧭' });
for (const input of [null, [], {}, { title: 'other' }, { publishedAt: '2027-02-12' }, { evidenceKind: 'manual' }, { followUpDate: '2028-02-30' }, { thesis: 12 }]) {
  assert.throws(() => normalizeResearchPatch(input), invalid);
}
console.log('Research input: bounded fields, dates, source links and clearing a note passed');
