<script setup lang="ts">
/** 历史记录：按原文合并图文/帖子/对话/问答快照，一条记录里分别复现。 */

import { useAppStore } from '../stores/config'

const store = useAppStore()
const emit = defineEmits<{ restored: [] }>()

type HistEntry = (typeof store.exportHistory)[number]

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

function formOf(entry: HistEntry): HistForm {
  return entry.form === 'forum'
    ? 'forum'
    : entry.form === 'chat'
      ? 'chat'
      : entry.form === 'qa'
        ? 'qa'
        : 'text'
}

/** 同一分组里每种形式只展示最新一次快照 */
function latestOf(entries: HistEntry[], form: HistForm): HistEntry | null {
  return entries.find((e) => formOf(e) === form) ?? null
}

function groupTitle(entries: HistEntry[]): string {
  const forum = latestOf(entries, 'forum')
  const fm = forum?.forum as { titles?: string[]; title?: string } | undefined
  const forumTitle = fm?.titles?.[0] ?? fm?.title
  if (forumTitle) return forumTitle
  const chat = latestOf(entries, 'chat')
  if (chat?.chat?.title) return chat.chat.title
  const qa = latestOf(entries, 'qa')
  if (qa?.qa?.title) return qa.qa.title
  const text = latestOf(entries, 'text')
  if (text?.book) return text.book
  if (text?.channel) return text.channel
  const src = (entries[0]?.sourceText || entries[0]?.text || '').trim()
  return src ? `${src.slice(0, 14)}…` : '（无书名）'
}

function groupMeta(entries: HistEntry[]): string {
  const ts = Math.max(...entries.map((e) => e.ts))
  const work = entries.find((e) => e.book.trim())?.book.trim() ?? ''
  // 同名作品可能对应不同原文：显示短哈希，便于区分同名记录
  const hash = entries[0]?.sourceHash?.slice(0, 6) ?? ''
  return `${work ? `${work} · ` : ''}${hash ? `#${hash} · ` : ''}${formatTime(ts)} · ${
    entries.length
  } 次快照`
}

function modes(entries: HistEntry[]): Array<{ entry: HistEntry; label: string; meta: string }> {
  const out: Array<{ entry: HistEntry; label: string; meta: string }> = []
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
      meta: `${forum.forum?.comments.length ?? 0} 条书评 · ${formatTime(forum.ts)}`,
    })
  }
  const chat = latestOf(entries, 'chat')
  if (chat) {
    out.push({
      entry: chat,
      label: `对话${chat.style ? ` · ${chat.style}` : ''}`,
      meta: `${chat.chat?.messages.length ?? 0} 条消息 · ${formatTime(chat.ts)}`,
    })
  }
  const qa = latestOf(entries, 'qa')
  if (qa) {
    out.push({
      entry: qa,
      label: `问答${qa.style ? ` · ${qa.style}` : ''}`,
      meta: `${qa.qa?.body.trim().length ?? 0} 字 · ${formatTime(qa.ts)}`,
    })
  }
  return out
}

function removeGroup(entries: HistEntry[]): void {
  store.removeHistoryGroup(entries.map((e) => e.id))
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
        <button class="btn sm ghost" type="button" @click="removeGroup(group.entries)">删</button>
      </div>
      <div class="his-meta">{{ groupMeta(group.entries) }}</div>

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

    <button
      v-if="store.historyGroups.length > 0"
      class="btn sm ghost mt8"
      type="button"
      @click="store.clearHistory()"
    >
      清空历史
    </button>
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
</style>
