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

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const appSource = readFileSync(new URL('./app.js', import.meta.url), 'utf8');

test('CNINFO query follows the Shanghai date on both sides of UTC midnight', async () => {
  const source = appSource.slice(appSource.indexOf('const marketDate ='), appSource.indexOf('function normalizeHttpStock'));
  for (const [at, range] of [
    ['2026-12-15T07:59:59+08:00', '2026-11-15~2026-12-15'],
    ['2026-12-15T08:00:00+08:00', '2026-11-15~2026-12-15'],
    ['2027-01-01T00:00:00+08:00', '2026-12-02~2027-01-01'],
  ]) {
    let query;
    class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : [at])); } }
    const load = runInNewContext(source + '\nproviders.cninfo.load', {
      normalizeCninfoNews: (row) => row, stocks: [{ code: '600519', reasons: [], filter: [] }], httpConfig: {}, Date: FixedDate, URLSearchParams,
      fetch: async (url, options) => {
        if (url.endsWith('/stocks')) return { ok: true, json: async () => ({ stockList: [{ code: '600519', orgId: 'example' }] }) };
        query = options.body;
        return { ok: true, json: async () => ({ announcements: [] }) };
      },
    });
    await load();
    assert.equal(query.get('seDate'), range);
    assert.equal(query.get('pageSize'), '30');
  }
});

test('first announcement failure never preserves samples, and stale data is provider-scoped', async () => {
  const displayed = [];
  let fail = true;
  const valid = { stocks: [{ code: '600519' }], news: [{ title: 'upstream fixture' }], source: '巨潮资讯' };
  const providers = {
    cninfo: { label: '巨潮', load: async () => { if (fail) throw Error('unavailable'); return valid; } },
    http: { label: 'HTTP API', load: async () => { throw Error('unavailable'); } },
  };
  const a = appSource.indexOf('async function refreshData(');
  const b = appSource.indexOf('function openPortfolioModal(', a);
  const refresh = runInNewContext(`let currentProvider = 'demo', refreshVersion = 0, dataUpdatedAt = 'sample';
    let newsSnapshot = null, quoteProvider = null, activeMetric, activeFilter;
    ` + appSource.slice(a, b) + '\nrefreshData', {
    providers, stocks: [{ code: '600519' }], els: { providerSelect: {}, metricFilter: {} },
    document: { documentElement: { dataset: {} }, querySelectorAll: () => [] }, closeNewsModal() {},
    setDataStatus() {}, persistWorkspace() {}, renderWatchlist() {}, renderPortfolio() {}, selectStock() {}, showToast() {},
    renderNewsItems: (items, label, provider, info = {}) => displayed.push({ items, label, provider, info }),
  });
  await refresh('cninfo');
  assert.equal(displayed.at(-1)?.items.length, 0);
  assert.match(displayed.at(-1).info.empty, /不可用/);
  fail = false;
  await refresh('cninfo');
  assert.equal(displayed.at(-1).items[0].title, 'upstream fixture');
  fail = true;
  await refresh('cninfo');
  assert.equal(displayed.at(-1).items[0].title, 'upstream fixture');
  assert.match(displayed.at(-1).info.time, /上次成功/);
  await refresh('http');
  assert.equal(displayed.at(-1).items.length, 0);
  await refresh('cninfo');
  assert.equal(displayed.at(-1).items.length, 0);
});
