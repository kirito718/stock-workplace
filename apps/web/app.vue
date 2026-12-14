<script setup lang="ts">
import type { ResearchLogEntry } from '~/types/research'

useHead({ title: '投研台 · 研究日志', htmlAttrs: { lang: 'zh-CN' } })
const route = useRoute()
const auth = ref<{ configured: boolean, signedIn: boolean } | null>(null)
const entries = ref<ResearchLogEntry[]>([])
type Draft = { id: string, title: string, code: string, eventType: string, source: string, url: string, thesis: string, risk: string, followUpDate: string, publishedAt: string, evidenceKind: 'unknown' | 'manual' | 'demo' }
const draft = ref<Draft | null>(null)
const editId = ref<string | null>(null)
const confirmDelete = ref<string | null>(null)
const writing = ref(false)
const exporting = ref(false)
let pendingExport: AbortController | null = null
const notice = ref('')
const writeError = ref('')
const recovery = ref('')
const recoveryField = ref<HTMLTextAreaElement | null>(null)
function clearRecovery() {
  recovery.value = ''
  // Also clear the DOM synchronously before page navigation or back-forward caching.
  if (recoveryField.value) recoveryField.value.value = ''
}
function selectRecovery() {
  recoveryField.value?.focus()
  recoveryField.value?.select()
}
function recoverText(form: Draft) {
  const original = editId.value
    ? []
    : [
        ['标题', form.title], ['证券代码', form.code], ['事件类型', form.eventType],
        ['来源', form.source], ['原文链接', form.url], ['披露日期', form.publishedAt],
        ['证据来源', form.evidenceKind === 'demo' ? '演示样例' : '手工录入（未核验）'],
      ]
  return [...original, ['研究假设', form.thesis], ['反证条件', form.risk], ['复核日期', form.followUpDate]]
    .filter(([, value]) => value !== '').map(([label, value]) => label + '：' + value).join('\n')
}
const busy = ref(true)
const error = ref('')
const loginFailed = computed(() => route.query.login === 'failed')
function safeSource(raw: string) {
  if (!/^https?:\/\//i.test(raw)) return null
  try {
    const url = new URL(raw)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null
  } catch { return null }
}
function closeDraft() {
  draft.value = null
  editId.value = null
  writeError.value = ''
}
function begin(entry?: ResearchLogEntry) {
  closeDraft()
  confirmDelete.value = null
  notice.value = ''
  editId.value = entry?.id ?? null
  draft.value = {
    id: entry?.id ?? crypto.randomUUID(), title: entry?.title ?? '', code: entry?.code ?? '',
    eventType: entry?.eventType ?? '', source: entry?.source ?? '', url: entry?.url ?? '',
    thesis: entry?.thesis ?? '', risk: entry?.risk ?? '', followUpDate: entry?.followUpDate?.slice(0, 10) ?? '',
    publishedAt: entry?.publishedAt ?? '', evidenceKind: entry?.evidenceKind ?? 'manual',
  }
}
const logsApi = '/api/research/logs'
const logUrl = (id: string) => logsApi + '/' + encodeURIComponent(id)
function statusOf(cause: unknown) {
  return (cause as { response?: { status?: number } })?.response?.status
}
function writeFailure(cause: unknown, fallback: string) {
  if (statusOf(cause) === 401) {
    recovery.value = draft.value ? recoverText(draft.value) : ''
    entries.value = []
    closeDraft()
    confirmDelete.value = null
    if (auth.value) auth.value = { ...auth.value, signedIn: false }
    error.value = '登录已过期，本次操作没有确认保存。'
    return
  }
  if (statusOf(cause) === 400) {
    const field = (cause as { data?: { data?: { field?: string } } })?.data?.data?.field
    const labels: Record<string, string> = { title: '标题', code: '证券代码', eventType: '事件类型', source: '来源', url: '原文链接', publishedAt: '披露日期', evidenceKind: '证据来源', thesis: '研究假设', risk: '反证条件', followUpDate: '复核日期' }
    writeError.value = field && labels[field] ? `请检查${labels[field]}。` : '请检查必填项和字段格式。'
  } else if (statusOf(cause) === 404) {
    writeError.value = '找不到这条记录，可能已在其他窗口删除。'
  } else { writeError.value = fallback }
}
async function saveDraft() {
  const form = draft.value
  if (!form || writing.value || busy.value) return
  const updating = editId.value !== null
  writeError.value = ''
  notice.value = ''
  if (!updating && !safeSource(form.url.trim())) {
    writeError.value = '原文链接需要以 https:// 或 http:// 开头，不能包含用户名或密码。'
    return
  }
  writing.value = true
  const notes = { thesis: form.thesis.trim(), risk: form.risk.trim(), followUpDate: form.followUpDate || null }
  const submission = { ...form, title: form.title.trim(), code: form.code.trim() || null, eventType: form.eventType.trim(),
    source: form.source.trim(), url: form.url.trim(), publishedAt: form.publishedAt || null, ...notes }
  try {
    const saved = updating
      ? await $fetch<ResearchLogEntry>(logUrl(form.id), { method: 'PATCH', body: notes, retry: 0 })
      : await $fetch<ResearchLogEntry>(logsApi, { method: 'POST', body: submission, retry: 0 })
    const index = entries.value.findIndex(entry => entry.id === saved.id)
    if (index < 0) entries.value.unshift(saved)
    else entries.value.splice(index, 1, saved)
    notice.value = !updating && Object.entries(submission).some(([key, value]) => saved[key as keyof ResearchLogEntry] !== value)
      ? '此记录已存在，已显示服务器保存的版本。' : '研究记录已保存。'
    closeDraft()
  } catch (cause) { writeFailure(cause, '暂未确认保存。草稿仍在，可以重试。') }
  finally { writing.value = false }
}
async function remove(id: string) {
  if (confirmDelete.value !== id || writing.value || busy.value) return
  writeError.value = ''
  notice.value = ''
  writing.value = true
  try {
    await $fetch(logUrl(id), { method: 'DELETE', retry: 0 })
    entries.value = entries.value.filter(entry => entry.id !== id)
    confirmDelete.value = null
    notice.value = '研究记录已删除。'
  } catch (cause) {
    if (statusOf(cause) === 404) {
      entries.value = entries.value.filter(entry => entry.id !== id)
      confirmDelete.value = null
      notice.value = '这条记录已不在你的列表里。'
    } else writeFailure(cause, '暂未确认删除，可以重试。')
  } finally { writing.value = false }
}
async function refresh() {
  clearRecovery()
  busy.value = true
  error.value = ''
  try {
    auth.value = await $fetch('/api/auth/status')
    entries.value = auth.value.signedIn ? await $fetch<ResearchLogEntry[]>('/api/research/logs') : []
  } catch (cause) {
    entries.value = []
    if (statusOf(cause) === 401 && auth.value) {
      auth.value = { ...auth.value, signedIn: false }
      error.value = '登录已过期，请重新登录。'
    } else error.value = '暂时无法读取研究日志，请重试。'
  } finally { busy.value = false }
}
async function exportJournal() {
  if (!auth.value?.signedIn || busy.value || writing.value || exporting.value || draft.value || confirmDelete.value) return
  const controller = new AbortController()
  pendingExport = controller
  exporting.value = true
  notice.value = ''
  error.value = ''
  try {
    const file = await $fetch<Blob>('/api/research/export', {
      responseType: 'blob', retry: 0, cache: 'no-store', signal: controller.signal,
    })
    if (controller.signal.aborted || !file.type.startsWith('application/json')) {
      if (!controller.signal.aborted) error.value = '无法读取导出文件，请重试。'
      return
    }
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = 'stock-workplace-journal.json'
    document.body.append(link)
    try { link.click() }
    finally {
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
    notice.value = '已交给浏览器下载。文件含私人研究记录，请妥善保存。'
  } catch (cause) {
    if (controller.signal.aborted) return
    if (statusOf(cause) === 401) {
      entries.value = []
      if (auth.value) auth.value = { ...auth.value, signedIn: false }
      error.value = '登录已过期，未下载文件。请重新登录。'
    } else error.value = '暂时无法导出研究日志，请重试。'
  } finally {
    if (pendingExport === controller) pendingExport = null
    exporting.value = false
  }
}
function onPageHide() {
  clearRecovery()
  pendingExport?.abort()
}
async function signOut() {
  busy.value = true
  try {
    await $fetch('/api/auth/logout', { method: 'POST' })
    entries.value = []
    closeDraft()
    confirmDelete.value = null
    notice.value = ''
    if (auth.value) auth.value = { ...auth.value, signedIn: false }
    error.value = ''
  } catch { error.value = '退出未完成，请重试。' }
  finally { busy.value = false }
}
onMounted(() => {
  window.addEventListener('pagehide', onPageHide)
  void refresh()
})
onBeforeUnmount(() => {
  if (import.meta.client) {
    window.removeEventListener('pagehide', onPageHide)
    pendingExport?.abort()
  }
})
</script>

<template>
  <main class="wrap">
    <header>
      <p class="label">STOCK WORKPLACE</p>
      <h1>研究日志</h1>
      <p>把原始披露、研究假设和反证条件留在同一条记录里。</p>
    </header>
    <p v-if="loginFailed && !auth?.signedIn" role="alert">登录没有完成，请重新发起登录。</p>
    <p v-if="busy" role="status">正在读取…</p>
    <div v-if="error" role="alert">
      {{ error }} <button v-if="!recovery && (!auth?.configured || auth.signedIn)" type="button" :disabled="busy" @click="refresh">重试</button>
    </div>
    <section v-if="recovery" class="editor" aria-labelledby="recovery-title">
      <h2 id="recovery-title">找回未确认保存的草稿</h2>
      <p>请先复制需要的内容。离开或刷新本页会清除草稿；重新登录不会自动恢复或提交。</p>
      <label>草稿内容 <textarea ref="recoveryField" :value="recovery" rows="7" readonly /></label>
      <div class="controls">
        <button type="button" @click="selectRecovery">选中草稿</button>
        <button type="button" @click="clearRecovery">清除草稿</button>
      </div>
    </section>
    <template v-if="auth">
      <p v-if="!auth.configured">当前部署还未配置登录。研究日志不会向未登录访客开放。</p>
      <a v-else-if="!auth.signedIn" class="button" href="/api/auth/login" @click="clearRecovery">登录研究日志</a>
      <section v-else aria-labelledby="records">
        <div class="toolbar">
          <h2 id="records">我的记录</h2>
          <div class="controls">
            <button type="button" :disabled="busy || writing || exporting || !!draft || !!confirmDelete" @click="begin()">新建记录</button>
            <button type="button" :disabled="busy || writing || exporting || !!draft || !!confirmDelete" @click="exportJournal">{{ exporting ? '正在导出…' : '导出 JSON' }}</button>
            <button type="button" :disabled="busy || writing || exporting || !!draft || !!confirmDelete" @click="signOut">退出</button>
          </div>
        </div>
        <p v-if="notice" role="status">{{ notice }}</p>
        <form v-if="draft" class="editor" @submit.prevent="saveDraft">
          <h3>{{ editId ? '编辑复核内容' : '新建研究记录' }}</h3>
          <fieldset :disabled="writing || busy">
            <template v-if="!editId">
              <label>标题 <input v-model="draft.title" required maxlength="500"></label>
              <label>证券代码（选填） <input v-model="draft.code" maxlength="32"></label>
              <label>事件类型 <input v-model="draft.eventType" required maxlength="100"></label>
              <label>来源 <input v-model="draft.source" required maxlength="100"></label>
              <label>证据来源
                <select v-model="draft.evidenceKind">
                  <option value="manual">手工录入（未核验）</option>
                  <option value="demo">演示样例（不计入研究证据）</option>
                </select>
              </label>
              <label>披露日期（选填） <input v-model="draft.publishedAt" type="date"></label>
              <label>原文链接 <input v-model="draft.url" type="url" required maxlength="2048" placeholder="https://"></label>
            </template>
            <p v-else>{{ draft.title }}</p>
            <label>研究假设 <textarea v-model="draft.thesis" rows="3" maxlength="4000" /></label>
            <label>反证条件 <textarea v-model="draft.risk" rows="3" maxlength="4000" /></label>
            <label>复核日期 <input v-model="draft.followUpDate" type="date"></label>
            <div class="controls">
              <button type="submit">{{ writing ? '保存中…' : '保存记录' }}</button>
              <button type="button" @click="closeDraft">取消编辑</button>
            </div>
          </fieldset>
          <p v-if="writeError" role="alert">{{ writeError }}</p>
        </form>
        <p v-if="!busy && !error && entries.length === 0">这个账号还没有研究记录。</p>
        <article v-for="entry in entries" :key="entry.id">
          <p class="label">{{ [entry.code, entry.eventType, entry.source].filter(Boolean).join(' · ') }}</p>
          <h3>{{ entry.title }}</h3>
          <p class="label">{{ entry.evidenceKind === 'demo' ? '演示样例 · 不计入研究证据' : entry.evidenceKind === 'manual' ? '手工录入 · 未核验' : '证据来源未标注 · 未核验' }}</p>
          <p v-if="entry.publishedAt"><strong>披露日期：</strong>{{ entry.publishedAt }}</p>
          <a v-if="safeSource(entry.url)" :href="safeSource(entry.url)!" target="_blank" rel="noopener noreferrer">查看原文</a>
          <p v-if="entry.thesis"><strong>研究假设：</strong>{{ entry.thesis }}</p>
          <p v-if="entry.risk"><strong>反证条件：</strong>{{ entry.risk }}</p>
          <p v-if="entry.followUpDate"><strong>复核日期：</strong>{{ entry.followUpDate.slice(0, 10) }}</p>
          <div v-if="confirmDelete === entry.id" class="controls">
            <p>确定删除这条研究记录？</p>
            <button type="button" :disabled="writing" @click="remove(entry.id)">确认删除</button>
            <button type="button" :disabled="writing" @click="confirmDelete = null; writeError = ''">取消删除</button>
            <p v-if="writeError" role="alert">{{ writeError }}</p>
          </div>
          <div v-else class="controls">
            <button type="button" :disabled="busy || writing || exporting || !!draft || !!confirmDelete" @click="begin(entry)">编辑</button>
            <button type="button" :disabled="busy || writing || exporting || !!draft || !!confirmDelete" @click="confirmDelete = entry.id; notice = ''">删除</button>
          </div>
        </article>
      </section>
    </template>
    <DisclosureStudyDemo />
  </main>
</template>

<style scoped>
.wrap { max-width: 48rem; margin: 2rem auto; padding: 0 1rem; color: #172b32; font: 16px/1.6 system-ui, sans-serif; }
header { margin-bottom: 2rem; }
.label { font-size: .875rem; color: #456972; }
h1, h2, h3 { line-height: 1.25; margin: .5rem 0; overflow-wrap: anywhere; }
article { border-top: 1px solid #d4e0e2; padding: 1rem 0; overflow-wrap: anywhere; }
.toolbar { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
button, .button { display: inline-block; padding: .4rem .8rem; border: 1px solid #24626b; color: #174652; border-radius: .3rem; background: white; font: inherit; }
a { color: #174652; }
.controls { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; }
.editor { border: 1px solid #d4e0e2; border-radius: .4rem; padding: 1rem; margin: 1rem 0; }
fieldset { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
label { display: grid; gap: .25rem; margin: .65rem 0; }
input, textarea, select { box-sizing: border-box; width: 100%; min-width: 0; font: inherit; padding: .35rem .5rem; }
button:disabled { opacity: .55; }
</style>
