import assert from 'node:assert/strict';
import { test } from 'node:test';
import './research-review.js';

const { reviewEvidence, asEvidenceDate, asEvidenceUrl } = globalThis.TouyantaiResearchReview;
const complete = {
  evidenceKind: 'cninfo', url: 'https://example.test/filing.pdf', publishedAt: '2026-11-26T00:00:00+08:00',
  thesis: '核验收入与利润的变化', risk: '渠道补库存可能扭曲同比', followUpDate: '2026-12-01',
};
test('a reviewable entry needs traceable evidence and a falsifiable note', () => {
  assert.deepEqual(reviewEvidence(complete), { state: 'ready', missing: [] });
  assert.deepEqual(reviewEvidence({ ...complete, thesis: '待补充：自动生成问题', risk: '', followUpDate: '' }), {
    state: 'incomplete', missing: ['研究假设', '反证条件', '复核日期'],
  });
  assert.deepEqual(reviewEvidence({ ...complete, evidenceKind: undefined }), {
    state: 'incomplete', missing: ['来源类型'],
  });
  assert.equal(reviewEvidence({ ...complete, evidenceKind: 'demo' }).state, 'demo');
});
test('publication date must be absolute and original link must be an HTTP(S) URL', () => {
  assert.equal(asEvidenceDate('2026-11-26T00:00:00+08:00'), '2026-11-26');
  assert.equal(asEvidenceDate('2024-02-29'), '2024-02-29');
  for (const value of ['2026-02-29', '今天', '09:35', '2026-11-26 yesterday', '2026-11-26T10:00:00']) {
    assert.equal(asEvidenceDate(value), '');
  }
  assert.equal(asEvidenceUrl('javascript:void(0)'), '');
  assert.equal(asEvidenceUrl('https://user:pw@example.test/file'), '');
  assert.equal(asEvidenceUrl('//example.test/file'), '');
  assert.equal(asEvidenceUrl('https://example.test/file'), 'https://example.test/file');
});
