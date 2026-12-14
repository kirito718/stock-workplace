<script setup lang="ts">
type Measure = { status: 'included', changePp: number, baselineSession?: string } | { status: 'excluded', reason: string }
type Counts = { included: number, excluded: number }
type EventRow = { id: string, symbol: string, firstSession: string | null, endSession: string | null, reaction: Measure, postOpen: Measure }
type Window = { sessionCount: number, reaction: Counts, postOpen: Counts, events: EventRow[] }
type Report = { mode: 'synthetic', datasetId: string, timeZone: string, benchmark: string, sampleCount: number, windows: Window[] }

const report = ref<Report | null>(null)
const windowSize = ref(1)
const loading = ref(false)
const error = ref('')
const selected = computed(() => report.value?.windows.find(item => item.sessionCount === windowSize.value))
const names: Record<string, string> = {
  'after-close': '收盘后披露', 'date-only': '只有披露日期', 'missing-open': '缺少开盘价', 'unknown-time': '披露时间未知',
}
const reasons: Record<string, string> = {
  TIMESTAMP_REQUIRED: '缺少精确披露时间',
  WINDOW_OUT_OF_RANGE: '日历未覆盖完整窗口',
  MISSING_EVENT_OPEN: '缺少标的开盘价',
  MISSING_EVENT_ENTRY_BAR: '缺少标的首日行情',
  MISSING_BENCHMARK_OPEN: '缺少基准开盘价',
  MISSING_EVENT_END_CLOSE: '缺少标的末日收盘价',
  MISSING_BENCHMARK_END_CLOSE: '缺少基准末日收盘价',
  NO_PRE_DISCLOSURE_CLOSE: '没有披露前的收盘时点',
  MISSING_EVENT_BASELINE_CLOSE: '缺少标的基线收盘价',
  MISSING_BENCHMARK_BASELINE_CLOSE: '缺少基准基线收盘价',
  EVENT_BEFORE_CALENDAR: '披露早于样例日历',
  NO_NEXT_SESSION: '样例中没有下一交易日',
  UNDEFINED_NUMERIC_RESULT: '不能计算有效数值',
}

async function showReport() {
  if (loading.value || report.value) return
  loading.value = true
  error.value = ''
  try {
    const data = await $fetch<Report>('/api/research-demo/disclosures')
    if (data.mode !== 'synthetic') throw new Error('Unexpected report mode')
    report.value = data
  } catch {
    error.value = '暂时无法读取研究样例，请重试。'
  } finally { loading.value = false }
}
function valueText(measure: Measure) {
  if (measure.status === 'excluded') return '排除：' + (reasons[measure.reason] ?? measure.reason)
  const value = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4, signDisplay: 'exceptZero' }).format(measure.changePp)
  return value + ' 个百分点'
}
</script>

<template>
  <section class="study" aria-labelledby="study-heading">
    <h2 id="study-heading">公告事件研究样例</h2>
    <p><strong>合成数据。</strong>它只验证计算规则，不代表真实行情、回测绩效或可成交收益。</p>
    <button v-if="!report" type="button" :disabled="loading" @click="showReport">{{ loading ? '读取中…' : '打开研究样例' }}</button>
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-if="report && selected">
      <label>交易日窗口
        <select v-model.number="windowSize">
          <option v-for="item in report.windows" :key="item.sessionCount" :value="item.sessionCount">{{ item.sessionCount }} 个交易日</option>
        </select>
      </label>
      <p>披露周围的价格反应可以含隔夜跳空；下一交易日开盘后的价格变化不含这段跳空。两项都减去同期基准变化。</p>
      <p role="status">共 {{ report.sampleCount }} 个事件。描述性反应纳入 {{ selected.reaction.included }}，排除 {{ selected.reaction.excluded }}；开盘后变化纳入 {{ selected.postOpen.included }}，排除 {{ selected.postOpen.excluded }}。</p>
      <ul class="rows">
        <li v-for="event in selected.events" :key="event.id">
          <h3>{{ names[event.id] ?? event.id }} <small>{{ event.symbol }}</small></h3>
          <p v-if="event.firstSession">首个交易日：{{ event.firstSession }}<span v-if="event.endSession"> · 窗口结束：{{ event.endSession }}</span></p>
          <dl>
            <div><dt>描述性价格反应</dt><dd>{{ valueText(event.reaction) }}</dd></div>
            <div><dt>开盘后价格变化</dt><dd>{{ valueText(event.postOpen) }}</dd></div>
          </dl>
        </li>
      </ul>
      <p class="meta">样例：{{ report.datasetId }} · {{ report.timeZone }} · 基准：{{ report.benchmark }}</p>
    </template>
  </section>
</template>

<style scoped>
.study { border-top: 1px solid #d4e0e2; margin: 2rem 0; padding-top: 1rem; }
.rows { padding: 0; display: grid; gap: .6rem; list-style: none; }
.rows li { border: 1px solid #d4e0e2; border-radius: .4rem; padding: .65rem .9rem; }
h2, h3 { margin: .2rem 0; } small, .meta { color: #456972; }
dl { margin: 0; display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,14rem),1fr)); gap: .5rem; }
dd { margin: 0; font-weight: 600; }
select, button { margin-left: .3rem; font: inherit; padding: .25rem .5rem; }
p, dd { overflow-wrap: anywhere; }
</style>
