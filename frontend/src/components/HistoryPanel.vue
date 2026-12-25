<script setup lang="ts">
/** 历史记录：按分组游标分页加载轻量摘要，触底加载下一页；点复现再按 id 读取完整快照。 */

import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAppStore } from '../stores/config'

const store = useAppStore()
const emit = defineEmits<{ restored: [] }>()

type HistSummary = (typeof store.exportHistory)[number]
type HistGroup = { key: string; entries: HistSummary[] }

const loadMoreEl = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null

onMounted(() => {
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) void store.loadMoreHistory()
    },
    { rootMargin: '80px' },
  )
  if (loadMoreEl.value) observer.observe(loadMoreEl.value)
})

// 首屏分页返回前 historyHasMore 还是 false，哨兵元素后挂载时需补注册观察
watch(loadMoreEl, (el, prev) => {
  if (prev) observer?.unobserve(prev)
  if (el) observer?.observe(el)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})

/** 复现后关闭弹窗，让用户直接看到工作区 */
async function restore(id: string): Promise<void> {
  await store.restoreHistory(id)
  emit('restored')
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

type HistForm = 'text' | 'forum' | 'chat' | 'qa'

function formOf(entry: HistSummary): HistForm {
  return entry.form === 'forum'
    ? 'forum'
    : entry.form === 'chat'
      ? 'chat'
      : entry.form === 'qa'
        ? 'qa'
        : 'text'
}

/** 同一分组里每种形式只展示最新一次快照（entries 已按 ts 倒序） */
function latestOf(entries: HistSummary[], form: HistForm): HistSummary | null {
  return entries.find((e) => formOf(e) === form) ?? null
}

function groupTitle(entries: HistSummary[]): string {
  const forum = latestOf(entries, 'forum')
  if (forum?.title) return forum.title
  const chat = latestOf(entries, 'chat')
  if (chat?.title) return chat.title
  const qa = latestOf(entries, 'qa')
  if (qa?.title) return qa.title
  const text = latestOf(entries, 'text')
  if (text?.title) return text.title
  return '（无书名）'
}

function groupMeta(group: HistGroup): string {
  const { entries } = group
  const ts = Math.max(...entries.map((e) => e.ts))
  const work = entries.find((e) => e.book.trim())?.book.trim() ?? ''
  // groupKey = 作品名 + '\u0000' + sourceHash；同名作品显示短哈希便于区分
  const hash = (group.key.split('\u0000')[1] || '').slice(0, 6)
  return `${work ? `${work} · ` : ''}${hash ? `#${hash} · ` : ''}${formatTime(ts)} · ${
    entries.length
  } 次快照`
}

function modes(
  entries: HistSummary[],
): Array<{ entry: HistSummary; label: string; meta: string }> {
  const out: Array<{ entry: HistSummary; label: string; meta: string }> = []
  const text = latestOf(entries, 'text')
  if (text) {
    out.push({
      entry: text,
      label: '图文',
      meta: `${text.pages} 张${text.sizeLabel ? ` · ${text.sizeLabel}` : ''}${
        text.channel ? ` · ${text.channel}` : ''
      } · ${formatTime(text.ts)}`,
    })
  }
  const forum = latestOf(entries, 'forum')
  if (forum) {
    out.push({
      entry: forum,
      label: `帖子${forum.style ? ` · ${forum.style}` : ''}`,
      meta: `${forum.itemCount} 条书评 · ${formatTime(forum.ts)}`,
    })
  }
  const chat = latestOf(entries, 'chat')
  if (chat) {
    out.push({
      entry: chat,
      label: `对话${chat.style ? ` · ${chat.style}` : ''}`,
      meta: `${chat.itemCount} 条消息 · ${formatTime(chat.ts)}`,
    })
  }
  const qa = latestOf(entries, 'qa')
  if (qa) {
    out.push({
      entry: qa,
      label: `问答${qa.style ? ` · ${qa.style}` : ''}`,
      meta: `${qa.itemCount} 字 · ${formatTime(qa.ts)}`,
    })
  }
  return out
}

function removeGroup(group: HistGroup): void {
  store.removeHistoryGroup(group.key)
}
</script>

<template>
  <div>
    <div class="field-hint" style="margin-left: 0">
      历史按「作品名 + 原文全文哈希」分组：同一部作品的图文、帖子、对话与问答合并在一条记录里，分别复现。
      作品名在右侧导出设置的「作品名 / 书名标签」里填写。
    </div>

    <div v-if="store.historyGroups.length === 0" class="field-hint" style="margin-left: 0">
      暂无历史记录，完成一次导出或生成帖子/对话后会出现在这里。
    </div>

    <div v-for="group in store.historyGroups" :key="group.key" class="his-item">
      <div class="row between" style="gap: 6px">
        <span class="his-title" :title="group.entries[0]?.outDir">
          {{ groupTitle(group.entries) }}
        </span>
        <button class="btn sm ghost" type="button" @click="removeGroup(group)">删</button>
      </div>
      <div class="his-meta">{{ groupMeta(group) }}</div>

      <div class="mode-list">
        <div v-for="mode in modes(group.entries)" :key="mode.entry.id" class="mode-row">
          <span class="mode-name">{{ mode.label }}</span>
          <span class="mode-meta" :title="mode.meta">{{ mode.meta }}</span>
          <button class="btn sm primary" type="button" @click="restore(mode.entry.id)">
            复现
          </button>
        </div>
      </div>
    </div>

    <div
      v-if="store.historyGroups.length > 0 && (store.historyHasMore || store.historyLoading)"
      ref="loadMoreEl"
      class="load-more"
    >
      {{ store.historyLoading ? '正在加载…' : '下滑加载更多' }}
    </div>
  </div>
</template>

<style scoped>
.his-item {
  padding: 7px 8px;
  margin-bottom: 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm, 6px);
}

.his-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
}

.his-meta {
  margin-top: 3px;
  font-size: 10.5px;
  color: var(--text-3, #8a8f99);
}

.mode-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 5px;
}

.mode-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 4px;
  background: var(--panel-alt);
}

.mode-name {
  flex: none;
  font-size: 11px;
  font-weight: 600;
  color: var(--text);
}

.mode-meta {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  color: var(--text-3, #8a8f99);
}

.load-more {
  padding: 6px 0;
  text-align: center;
  font-size: 11px;
  color: var(--text-3, #8a8f99);
}
</style>
