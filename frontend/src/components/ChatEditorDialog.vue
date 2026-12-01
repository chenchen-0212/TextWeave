<script setup lang="ts">
/** 对话素材编辑：标题、主题、背景图、角色头像与逐条消息，改动即时保存。 */

import { computed, onBeforeUnmount, reactive, watch } from 'vue'
import { useAppStore } from '../stores/config'
import * as api from '../backend/api'
import ModalDialog from './ModalDialog.vue'
import { emptyChatMaterial } from '../utils/chatMaterial'
import type { ChatMaterial, ChatSide, ChatMessage } from '../types'

const props = defineProps<{ styleName: string }>()
const emit = defineEmits<{ close: [] }>()
const store = useAppStore()

function clone(m: ChatMaterial | undefined): ChatMaterial {
  const src = m ?? emptyChatMaterial()
  return JSON.parse(JSON.stringify(src)) as ChatMaterial
}

const draft = reactive<ChatMaterial>(clone(store.chatMaterials[props.styleName]))

/** 没有有效消息时不提交，保留上一次材料 */
const invalid = computed(() => draft.messages.every((m) => !m.text.trim()))

/** 头像按角色名匹配：人物表与消息里出现过的昵称都列出来 */
const members = computed(() => {
  const set = new Set<string>()
  for (const c of draft.characters) if (c.name) set.add(c.name)
  for (const m of draft.messages) if (m.side !== 'system' && m.author) set.add(m.author)
  return [...set]
})

let closed = false
let commitTimer: number | undefined
let lastCommittedKey = ''

function buildMaterial(): ChatMaterial | null {
  const messages = draft.messages
    .filter((m) => m.text.trim())
    .map<ChatMessage>((m) => ({
      side: m.side,
      author: m.author.trim().slice(0, 20) || (m.side === 'right' ? '我' : m.side === 'left' ? '对方' : ''),
      text: m.text.trim(),
      time: m.time.trim().slice(0, 20),
      read: m.side === 'right' && m.read === true ? true : undefined,
    }))
  if (messages.length === 0) return null
  return {
    title: draft.title.trim().slice(0, 30),
    theme: draft.theme,
    background: { ...draft.background },
    characters: draft.characters
      .filter((c) => c.name.trim())
      .map((c) => ({
        name: c.name.trim().slice(0, 20),
        role: c.role.trim().slice(0, 60),
        voice: c.voice.trim().slice(0, 80),
      })),
    events: draft.events
      .filter((e) => e.summary.trim())
      .map((e) => ({ summary: e.summary.trim(), who: e.who.trim() })),
    messages,
    avatars: { ...draft.avatars },
  }
}

function commitNow(): ChatMaterial | null {
  const material = buildMaterial()
  if (!material) return null
  const key = JSON.stringify(material)
  if (key !== lastCommittedKey) {
    lastCommittedKey = key
    store.setChatResult(props.styleName, material)
  }
  return material
}

function closeDialog(): void {
  if (closed) return
  if (commitTimer !== undefined) {
    clearTimeout(commitTimer)
    commitTimer = undefined
  }
  const material = commitNow()
  closed = true
  // 关闭时统一写历史，避免边打字边写文件
  if (material) store.updateChatHistory(props.styleName, material)
  emit('close')
}

watch(
  draft,
  () => {
    if (closed) return
    if (commitTimer !== undefined) clearTimeout(commitTimer)
    commitTimer = window.setTimeout(() => {
      commitTimer = undefined
      commitNow()
    }, 250)
  },
  { deep: true },
)

onBeforeUnmount(() => {
  if (commitTimer !== undefined) clearTimeout(commitTimer)
})

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function addMessage(): void {
  draft.messages.push({ side: 'left', author: members.value[0] ?? '对方', text: '', time: '' })
}

function removeMessage(i: number): void {
  draft.messages.splice(i, 1)
}

function moveMessage(i: number, delta: number): void {
  const j = i + delta
  if (j < 0 || j >= draft.messages.length) return
  const [item] = draft.messages.splice(i, 1)
  draft.messages.splice(j, 0, item)
}

const SIDES: ReadonlyArray<{ value: ChatSide; label: string }> = [
  { value: 'left', label: '对方' },
  { value: 'right', label: '本人' },
  { value: 'system', label: '系统' },
]

async function pickAvatar(name: string): Promise<void> {
  try {
    const path = await api.pickImage()
    if (path) draft.avatars[name] = path
  } catch (e) {
    store.notify(e instanceof Error ? e.message : '选择头像失败', 'error')
  }
}

function clearAvatar(name: string): void {
  delete draft.avatars[name]
}

async function pickBackground(): Promise<void> {
  try {
    const path = await api.pickImage()
    if (!path) return
    draft.background.path = path
    draft.background.name = fileName(path)
  } catch (e) {
    store.notify(e instanceof Error ? e.message : '选择背景图失败', 'error')
  }
}

function clearBackground(): void {
  draft.background.path = ''
  draft.background.name = ''
}
</script>

<template>
  <ModalDialog
    title="编辑对话素材"
    :subtitle="styleName"
    :close-on-backdrop="false"
    @close="closeDialog"
  >
    <div class="field-stack">
      <div class="field">
        <div class="field-label">会话标题（顶部标题栏）</div>
        <div class="field-control">
          <input
            :value="draft.title"
            type="text"
            maxlength="30"
            placeholder="可留空"
            @input="draft.title = ($event.target as HTMLInputElement).value"
          />
        </div>
      </div>

      <div class="field">
        <div class="field-label">页面主题</div>
        <div class="field-control">
          <select
            :value="draft.theme"
            @change="draft.theme = ($event.target as HTMLSelectElement).value as 'light' | 'dark'"
          >
            <option value="light">浅色</option>
            <option value="dark">暗色</option>
          </select>
        </div>
      </div>

      <div class="sub-head">
        <span>页面背景图</span>
        <span class="grow" />
        <button class="btn sm ghost" type="button" @click="pickBackground">
          {{ draft.background.path ? '更换图片' : '选择图片' }}
        </button>
        <button
          v-if="draft.background.path"
          class="btn sm ghost"
          type="button"
          @click="clearBackground"
        >
          移除
        </button>
      </div>
      <div class="field-hint">{{ fileName(draft.background.path) }}</div>
      <div v-if="draft.background.path" class="field-hint">
        背景图的填充、滤镜与取景在右侧「对话背景图」区调整。
      </div>

      <div class="sub-head"><span>角色头像</span></div>
      <div v-if="members.length === 0" class="field-hint">还没有角色，先在下方添加消息。</div>
      <div v-for="name in members" :key="`av-${name}`" class="avatar-row">
        <span class="avatar-name" :title="draft.avatars[name]">
          {{ draft.avatars[name] ? fileName(draft.avatars[name]) : `未选择（用「${name}」首字）` }}
        </span>
        <button class="btn sm ghost" type="button" @click="pickAvatar(name)">选择图片</button>
        <button
          v-if="draft.avatars[name]"
          class="btn sm ghost"
          type="button"
          @click="clearAvatar(name)"
        >
          移除
        </button>
      </div>

      <template v-if="draft.characters.length > 0 || draft.events.length > 0">
        <div class="sub-head"><span>从原文提取</span></div>
        <div v-for="(c, i) in draft.characters" :key="`ch${i}`" class="field-hint">
          {{ c.name }}<template v-if="c.role"> · {{ c.role }}</template>
          <template v-if="c.voice"> · {{ c.voice }}</template>
        </div>
        <div v-for="(e, i) in draft.events" :key="`ev${i}`" class="field-hint">
          {{ i + 1 }}. {{ e.summary }}<template v-if="e.who">（{{ e.who }}）</template>
        </div>
      </template>

      <div class="sub-head">
        <span>消息（{{ draft.messages.length }}）</span>
        <span class="grow" />
        <button class="btn sm ghost" type="button" @click="addMessage">添加一条</button>
      </div>

      <div class="msg-list">
        <div v-for="(m, i) in draft.messages" :key="`m${i}`" class="msg-item">
          <div class="msg-head">
            <select
              :value="m.side"
              @change="m.side = ($event.target as HTMLSelectElement).value as ChatSide"
            >
              <option v-for="s in SIDES" :key="s.value" :value="s.value">{{ s.label }}</option>
            </select>
            <input
              class="msg-author"
              :value="m.author"
              type="text"
              maxlength="20"
              placeholder="昵称"
              @input="m.author = ($event.target as HTMLInputElement).value"
            />
            <input
              class="msg-time"
              :value="m.time"
              type="text"
              maxlength="20"
              placeholder="时间"
              @input="m.time = ($event.target as HTMLInputElement).value"
            />
            <label v-if="m.side === 'right'" class="msg-read" title="在气泡上方标注「已读」">
              <input
                type="checkbox"
                :checked="m.read === true"
                @change="m.read = ($event.target as HTMLInputElement).checked"
              />
              已读
            </label>
            <span class="grow" />
            <button class="btn sm ghost" type="button" title="上移" @click="moveMessage(i, -1)">
              ↑
            </button>
            <button class="btn sm ghost" type="button" title="下移" @click="moveMessage(i, 1)">
              ↓
            </button>
            <button class="btn sm ghost" type="button" @click="removeMessage(i)">删除</button>
          </div>
          <textarea
            :value="m.text"
            rows="2"
            spellcheck="false"
            placeholder="这一条说的话"
            @input="m.text = ($event.target as HTMLTextAreaElement).value"
          ></textarea>
        </div>
      </div>

      <div class="field-hint">
        修改即时生效并按新内容重新分页；只影响当前这份素材，不会改原文。
        系统消息居中显示，用于场景或时间切换。
      </div>
    </div>

    <template #footer>
      <div class="editor-footer">
        <span class="footer-hint" :class="{ warn: invalid }">
          {{ invalid ? '至少需要一条非空消息，修改暂未生效' : '修改即时生效，关闭后写入历史记录' }}
        </span>
        <button class="btn primary" type="button" @click="closeDialog">完成</button>
      </div>
    </template>
  </ModalDialog>
</template>

<style scoped>
.sub-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-2);
}

.avatar-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}

.avatar-name {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.msg-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 46vh;
  margin-top: 6px;
  overflow-y: auto;
}

.msg-item {
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}

.msg-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
}

.msg-author {
  width: 110px;
  flex: none;
}

.msg-time {
  width: 80px;
  flex: none;
}

.msg-read {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--text-3);
  white-space: nowrap;
}

.msg-item textarea {
  width: 100%;
  min-height: 44px;
}

.editor-footer {
  display: flex;
  align-items: center;
  gap: 8px;
}

.footer-hint {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  color: var(--text-3);
}

.footer-hint.warn {
  color: var(--danger, #d9534f);
}
</style>
