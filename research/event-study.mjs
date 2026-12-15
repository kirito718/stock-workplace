const marketZone = 'Asia/Shanghai';
const dateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: marketZone, year: 'numeric', month: '2-digit', day: '2-digit' });
const dayPattern = /^(?!0000)\d{4}-\d{2}-\d{2}$/;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const label = value => typeof value === 'string' && value.length > 0 && value.length <= 160 && value.trim() === value;
const positivePrice = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const fail = field => { throw new Error('Invalid fixture field: ' + field); };
function isDay(value) {
  if (typeof value !== 'string' || !dayPattern.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function validate(data) {
  if (!object(data) || data.schemaVersion !== 1) fail('schemaVersion');
  if (data.mode !== 'synthetic') fail('mode (only synthetic fixtures are supported)');
  if (!label(data.datasetId) || data.timeZone !== marketZone || !label(data.benchmark)) fail('datasetId/timeZone/benchmark');
  if (!Array.isArray(data.sessions) || data.sessions.length === 0 ||
      data.sessions.some((day, i) => !isDay(day) || (i > 0 && day <= data.sessions[i - 1]))) fail('sessions (strictly increasing, unique local dates)');
  if (!object(data.bars) || !Object.hasOwn(data.bars, data.benchmark)) fail('bars.benchmark');
  const calendar = new Set(data.sessions);
  for (const [symbol, bars] of Object.entries(data.bars)) {
    if (!label(symbol) || !object(bars)) fail('bars.' + symbol);
    for (const [day, bar] of Object.entries(bars)) {
      if (!calendar.has(day) || !object(bar)) fail('bars.' + symbol + '.' + day);
      for (const field of ['open', 'close']) {
        if (bar[field] != null && !positivePrice(bar[field])) fail('bars.' + symbol + '.' + day + '.' + field);
      }
    }
  }
  if (!Array.isArray(data.events)) fail('events');
  const ids = new Set();
  for (const event of data.events) {
    if (!object(event) || !label(event.id) || !label(event.symbol) || event.symbol === data.benchmark || ids.has(event.id)) fail('events.id/symbol');
    ids.add(event.id);
    const t = event.publishedAt;
    if (event.availability === 'timestamp') {
      if (typeof t !== 'string' || !timestampPattern.test(t) || !isDay(t.slice(0, 10)) || !Number.isFinite(Date.parse(t))) fail('events.publishedAt');
    } else if (event.availability === 'date') {
      if (!isDay(t)) fail('events.publishedAt');
    } else if (event.availability !== 'unknown' || t !== null) fail('events.availability');
  }
}

const skip = reason => ({ status: 'excluded', reason });
function change(eventStart, eventEnd, benchmarkStart, benchmarkEnd) {
  const difference = ((eventEnd / eventStart) - (benchmarkEnd / benchmarkStart)) * 100;
  if (!Number.isFinite(difference)) return skip('UNDEFINED_NUMERIC_RESULT');
  return { status: 'included', changePp: Number(difference.toFixed(8)) || 0 };
}
function bothExcluded(event, reason, firstSession = null) {
  return { id: event.id, symbol: event.symbol, firstSession, endSession: null, reaction: skip(reason), postOpen: skip(reason) };
}
const lookup = (data, symbol, day) => Object.hasOwn(data.bars, symbol) ? data.bars[symbol][day] : undefined;

function measure(data, event, horizon) {
  if (event.availability !== 'timestamp') return bothExcluded(event, 'TIMESTAMP_REQUIRED');
  const t = Date.parse(event.publishedAt);
  const localDay = dateFormat.format(new Date(t));
  if (localDay < data.sessions[0]) return bothExcluded(event, 'EVENT_BEFORE_CALENDAR');
  // The explicit local calendar, never a weekday guess, determines entry and horizon.
  const pivot = data.sessions.findIndex(day => day > localDay);
  if (pivot < 0) return bothExcluded(event, 'NO_NEXT_SESSION');
  const start = data.sessions[pivot];
  const end = data.sessions[pivot + horizon - 1];
  if (!end) return bothExcluded(event, 'WINDOW_OUT_OF_RANGE', start);
  const baseline = data.sessions.slice(0, pivot).findLast(day => Date.parse(day + 'T15:00:00+08:00') < t);
  const eventEnd = lookup(data, event.symbol, end)?.close;
  const benchmarkEnd = lookup(data, data.benchmark, end)?.close;
  const stockEntry = lookup(data, event.symbol, start);
  const indexEntry = lookup(data, data.benchmark, start);
  const endReason = !positivePrice(eventEnd) ? 'MISSING_EVENT_END_CLOSE'
    : !positivePrice(benchmarkEnd) ? 'MISSING_BENCHMARK_END_CLOSE' : null;
  let reaction;
  if (endReason) {
    reaction = skip(endReason);
  } else {
    const stockBaseline = baseline && lookup(data, event.symbol, baseline)?.close;
    const indexBaseline = baseline && lookup(data, data.benchmark, baseline)?.close;
    reaction = !baseline ? skip('NO_PRE_DISCLOSURE_CLOSE')
      : !positivePrice(stockBaseline) ? skip('MISSING_EVENT_BASELINE_CLOSE')
      : !positivePrice(indexBaseline) ? skip('MISSING_BENCHMARK_BASELINE_CLOSE')
      : { baselineSession: baseline, ...change(stockBaseline, eventEnd, indexBaseline, benchmarkEnd) };
  }
  const postOpen = !stockEntry ? skip('MISSING_EVENT_ENTRY_BAR')
    : !positivePrice(stockEntry.open) ? skip('MISSING_EVENT_OPEN')
    : !positivePrice(indexEntry?.open) ? skip('MISSING_BENCHMARK_OPEN')
    : endReason ? skip(endReason)
    : change(stockEntry.open, eventEnd, indexEntry.open, benchmarkEnd);
  return { id: event.id, symbol: event.symbol, firstSession: start, endSession: end, reaction, postOpen };
}
function counts(events, metric) {
  const included = events.filter(event => event[metric].status === 'included').length;
  const reasons = new Map();
  for (const event of events) {
    const reason = event[metric].reason;
    if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  return { included, excluded: events.length - included, excludedByReason: Object.fromEntries(reasons) };
}

export function studyDisclosures(data, horizons = [1, 5]) {
  validate(data);
  if (!Array.isArray(horizons) || !horizons.length || new Set(horizons).size !== horizons.length ||
      horizons.some(horizon => !Number.isInteger(horizon) || horizon < 1 || horizon > 60)) fail('horizons (unique integers 1–60)');
  return {
    reportVersion: 1, datasetId: data.datasetId, mode: 'synthetic', timeZone: marketZone,
    benchmark: data.benchmark, sampleCount: data.events.length,
    executionModel: 'none',
    windows: horizons.map(sessionCount => {
      const events = data.events.map(event => measure(data, event, sessionCount));
      return { sessionCount, reaction: counts(events, 'reaction'), postOpen: counts(events, 'postOpen'), events };
    }),
  };
}
