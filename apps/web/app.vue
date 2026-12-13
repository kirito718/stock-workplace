<script setup lang="ts">
import type { ResearchLogEntry } from '~/types/research'

useHead({ title: '投研台 · 研究日志', htmlAttrs: { lang: 'zh-CN' } })
const route = useRoute()
const auth = ref<{ configured: boolean, signedIn: boolean } | null>(null)
const entries = ref<ResearchLogEntry[]>([])
const busy = ref(true)
const error = ref('')
const loginFailed = computed(() => route.query.login === 'failed')
function safeSource(raw: string) {
  try {
    const url = new URL(raw)
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null
  } catch { return null }
}
async function refresh() {
  busy.value = true
  error.value = ''
  try {
    auth.value = await $fetch('/api/auth/status')
    entries.value = auth.value.signedIn ? await $fetch<ResearchLogEntry[]>('/api/research/logs') : []
  } catch {
    entries.value = []
    error.value = '暂时无法读取研究日志，请重试。'
  } finally { busy.value = false }
}
async function signOut() {
  busy.value = true
  try {
    await $fetch('/api/auth/logout', { method: 'POST' })
    entries.value = []
    if (auth.value) auth.value = { ...auth.value, signedIn: false }
    error.value = ''
  } catch { error.value = '退出未完成，请重试。' }
  finally { busy.value = false }
}
onMounted(refresh)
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
      {{ error }} <button type="button" :disabled="busy" @click="refresh">重试</button>
    </div>
    <template v-if="auth">
      <p v-if="!auth.configured">当前部署还未配置登录。研究日志不会向未登录访客开放。</p>
      <a v-else-if="!auth.signedIn" class="button" href="/api/auth/login">登录研究日志</a>
      <section v-else aria-labelledby="records">
        <div class="toolbar">
          <h2 id="records">我的记录</h2>
          <button type="button" :disabled="busy" @click="signOut">退出</button>
        </div>
        <p v-if="!busy && !error && entries.length === 0">这个账号还没有研究记录。</p>
        <article v-for="entry in entries" :key="entry.id">
          <p class="label">{{ [entry.code, entry.eventType, entry.source].filter(Boolean).join(' · ') }}</p>
          <h3>{{ entry.title }}</h3>
          <a v-if="safeSource(entry.url)" :href="safeSource(entry.url)!" target="_blank" rel="noopener noreferrer">查看原文</a>
          <p v-if="entry.thesis"><strong>研究假设：</strong>{{ entry.thesis }}</p>
          <p v-if="entry.risk"><strong>反证条件：</strong>{{ entry.risk }}</p>
          <p v-if="entry.followUpDate"><strong>复核日期：</strong>{{ entry.followUpDate.slice(0, 10) }}</p>
        </article>
      </section>
    </template>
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
</style>
