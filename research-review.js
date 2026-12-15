(() => {
  function asEvidenceUrl(value) {
    if (typeof value !== 'string' || !/^https?:\/\//i.test(value.trim())) return '';
    try {
      const url = new URL(value);
      return !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  }

  function asEvidenceDate(value) {
    if (typeof value !== 'string') return '';
    const match = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/.exec(value.trim());
    if (!match || !Number.isFinite(Date.parse(value.trim()))) return '';
    const day = new Date(match[1] + 'T00:00:00Z');
    return day.toISOString().slice(0, 10) === match[1] ? match[1] : '';
  }

  function reviewEvidence(entry) {
    if (entry.evidenceKind === 'demo') return { state: 'demo', missing: [] };
    const hasNote = (value) => typeof value === 'string' && value.trim() !== '' && !/^待补充[：:]/.test(value.trim());
    const missing = [];
    if (!['cninfo', 'http'].includes(entry.evidenceKind)) missing.push('来源类型');
    if (!asEvidenceUrl(entry.url)) missing.push('原文链接');
    if (!asEvidenceDate(entry.publishedAt)) missing.push('披露日期');
    if (!hasNote(entry.thesis)) missing.push('研究假设');
    if (!hasNote(entry.risk)) missing.push('反证条件');
    if (!asEvidenceDate(entry.followUpDate)) missing.push('复核日期');
    return { state: missing.length ? 'incomplete' : 'ready', missing };
  }

  globalThis.TouyantaiResearchReview = Object.freeze({ asEvidenceUrl, asEvidenceDate, reviewEvidence });
})();
