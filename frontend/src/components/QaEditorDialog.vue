<script setup lang="ts">
/**
 * 问答素材字段编辑：平台名、问题标题、回答者、签名、正文、各路数字都在本地草稿里改。
 *
 * 改动即自动保存（短延迟），关窗前再强制提交一次，避免最后几个字符丢掉。
 */

import { computed, onBeforeUnmount, reactive, watch } from 'vue'
import { useAppStore } from '../stores/config'
import * as api from '../backend/api'
import ModalDialog from './ModalDialog.vue'
import { defaultQaMaterial, type QaMaterial } from '../types'
import { trimQaMaterial } from '../utils/qaMaterial'

const props = defineProps<{ styleName: string }>()
const emit = defineEmits<{ close: [] }>()
const store = useAppStore()

function clone(m: QaMaterial | undefined): QaMaterial {
  const src = m ?? defaultQaMaterial()
  return JSON.parse(JSON.stringify(src)) as QaMaterial
}

const draft = reactive<QaMaterial>(clone(store.qaMaterials[props.styleName]))
/** 正文是唯一必填项：空正文没有可排版的内容 */
const invalid = computed(() => !draft.body.trim())

/** 从 time 字段拆出 24 小时制的时、分 */
function timeParts(): { hour: number; minute: number } {
  const m = draft.time.trim().match(/^(\d{1,2})\s*[:：]\s*(\d{1,2})/)
  if (!m) return { hour: 9, minute: 41 }
  return {
    hour: Math.max(0, Math.min(23, Number(m[1]) || 0)),
    minute: Math.max(0, Math.min(59, Number(m[2]) || 0)),
  }
}

function setTime(hour: number, minute: number): void {
  const h = Math.max(0, Math.min(23, Math.trunc(Number.isFinite(hour) ? hour : 0)))
  const m = Math.max(0, Math.min(59, Math.trunc(Number.isFinite(minute) ? minute : 0)))
  draft.time = `${h}:${String(m).padStart(2, '0')}`
}

const timeHour = computed(() => timeParts().hour)
const timeMinute = computed(() => timeParts().minute)

function onTimePartInput(e: Event, part: 'hour' | 'minute'): void {
  const raw = (e.target as HTMLInputElement).value
  if (raw === '') return
  const n = Number(raw)
  if (!Number.isFinite(n)) return
  const max = part === 'hour' ? 23 : 59
  if (n < 0 || n > max) return
  if (part === 'hour') setTime(Math.trunc(n), timeParts().minute)
  else setTime(timeParts().hour, Math.trunc(n))
}

function syncTimePart(e: Event, part: 'hour' | 'minute'): void {
  const el = e.target as HTMLInputElement
  const n = Number(el.value)
  const max = part === 'hour' ? 23 : 59
  if (el.value === '' || !Number.isFinite(n)) {
    el.value = String(part === 'hour' ? timeParts().hour : timeParts().minute)
    return
  }
  const v = Math.max(0, Math.min(max, Math.trunc(n)))
  if (part === 'hour') setTime(v, timeParts().minute)
  else setTime(timeParts().hour, v)
  el.value = String(part === 'hour' ? timeParts().hour : timeParts().minute)
}

let lastCommittedKey = ''
let commitTimer: number | undefined

function commit(): QaMaterial | null {
  if (invalid.value) return null
  const material = trimQaMaterial(JSON.parse(JSON.stringify(draft)) as QaMaterial)
  const key = JSON.stringify(material)
  if (key !== lastCommittedKey) {
    lastCommittedKey = key
    store.setQaResult(props.styleName, material)
  }
  return material
}

function scheduleCommit(): void {
  if (commitTimer) window.clearTimeout(commitTimer)
  commitTimer = window.setTimeout(() => {
    commitTimer = undefined
    commit()
  }, 400)
}

watch(draft, scheduleCommit, { deep: true })

function closeDialog(): void {
  if (commitTimer) {
    window.clearTimeout(commitTimer)
    commitTimer = undefined
  }
  commit()
  emit('close')
}

onBeforeUnmount(() => {
  if (commitTimer) window.clearTimeout(commitTimer)
})

async function pickAvatar(): Promise<void> {
  try {
    const path = await api.pickImage()
    if (path) draft.avatarPath = path
  } catch (e) {
    store.notify(e instanceof Error ? e.message : '选择头像失败', 'error')
  }
}

function clearAvatar(): void {
  draft.avatarPath = ''
}

function resetAll(): void {
  const d = defaultQaMaterial()
  // 头像与主题属于用户资产，恢复默认时不动
  Object.assign(draft, { ...d, avatarPath: draft.avatarPath, theme: draft.theme })
}
</script>

<template>
  <ModalDialog
    title="编辑问答素材"
    :subtitle="styleName"
    :close-on-backdrop="false"
    @close="closeDialog"
  >
    <div class="field-stack">
      <div class="field">
        <div class="field-label">平台</div>
        <div class="field-control">
          <input
            :value="draft.platform"
            type="text"
            maxlength="10"
            placeholder="知乎"
            title="仅用于左侧素材摘要，不显示在问答页上"
            @input="draft.platform = ($event.target as HTMLInputElement).value"
          />
        </div>
      </div>

      <div class="field">
        <div class="field-label">问题标题</div>
        <div class="field-control">
          <input
            :value="draft.title"
            type="text"
            maxlength="120"
            placeholder="不烧心的追妻火葬场是什么样？"
            title="最多两行，超出部分自动省略"
            @input="draft.title = ($event.target as HTMLInputElement).value"
          />
        </div>
      </div>

      <div class="field">
        <div class="field-label">用户名</div>
        <div class="field-control avatar-row">
          <input
            :value="draft.author"
            type="text"
            maxlength="30"
            placeholder="雪糕"
            style="flex: 1; min-width: 0"
            @input="draft.author = ($event.target as HTMLInputElement).value"
          />
          <button class="btn sm ghost" type="button" title="选一张本机图片作为回答者头像" @click="pickAvatar">
            选头像
          </button>
          <button
            v-if="draft.avatarPath"
            class="btn sm ghost"
            type="button"
            title="清除头像，回退成昵称首字"
            @click="clearAvatar"
          >
            清除
          </button>
        </div>
      </div>

      <div class="field">
        <div class="field-label">用户描述</div>
        <div class="field-control">
          <input
            :value="draft.bio"
            type="text"
            maxlength="60"
            placeholder="用户名下面那行小字，留空则不显示"
            @input="draft.bio = ($event.target as HTMLInputElement).value"
          />
        </div>
      </div>

      <div class="field">
        <div class="field-label">关注按钮</div>
        <div class="field-control">
          <label class="check-row">
            <input
              :checked="draft.followed"
              type="checkbox"
              @change="draft.followed = ($event.target as HTMLInputElement).checked"
            />
            <span>显示「已关注」（不勾选则显示强调色的「关注」）</span>
          </label>
        </div>
      </div>

      <div class="field">
        <div class="field-label">赞同 / 在看</div>
        <div class="field-control num-row">
          <input
            :value="draft.votes"
            type="text"
            maxlength="12"
            placeholder="45"
            @input="draft.votes = ($event.target as HTMLInputElement).value"
          />
          <span class="num-sep">人赞同</span>
          <input
            :value="draft.viewers"
            type="text"
            maxlength="60"
            placeholder="1 人正在看"
            @input="draft.viewers = ($event.target as HTMLInputElement).value"
          />
        </div>
      </div>

      <div class="field-label block-label">正文</div>
      <textarea
        :value="draft.body"
        class="body-input"
        rows="10"
        spellcheck="false"
        placeholder="一段一行，空行分段。超出第一页时自动续页。"
        @input="draft.body = ($event.target as HTMLTextAreaElement).value"
      ></textarea>
      <div class="field-hint" :class="{ warn: invalid }">
        {{
          invalid
            ? '正文不能为空，否则没有可排版的内容'
            : '正文超出第一页时会自动续到后续页，沿用同样的底色、边距与正文字号'
        }}
      </div>

      <div class="field">
        <div class="field-label">导航文案</div>
        <div class="field-control num-row">
          <input
            :value="draft.navInvite"
            type="text"
            maxlength="10"
            placeholder="邀请回答"
            @input="draft.navInvite = ($event.target as HTMLInputElement).value"
          />
          <input
            :value="draft.navWrite"
            type="text"
            maxlength="10"
            placeholder="写回答"
            @input="draft.navWrite = ($event.target as HTMLInputElement).value"
          />
        </div>
      </div>

      <div class="field">
        <div class="field-label">时间</div>
        <div class="field-control num-row">
          <input
            :value="timeHour"
            class="time-input"
            type="number"
            min="0"
            max="23"
            step="1"
            title="小时（24 小时制 0–23）"
            @input="onTimePartInput($event, 'hour')"
            @change="syncTimePart($event, 'hour')"
          />
          <span class="num-sep">时</span>
          <input
            :value="timeMinute"
            class="time-input"
            type="number"
            min="0"
            max="59"
            step="1"
            title="分钟（0–59）"
            @input="onTimePartInput($event, 'minute')"
            @change="syncTimePart($event, 'minute')"
          />
          <span class="num-sep">分</span>
          <span class="num-sep time-preview">{{ draft.time }}</span>
        </div>
      </div>

      <div class="field">
        <div class="field-label">电量 / 主题</div>
        <div class="field-control num-row">
          <input
            :value="draft.battery"
            class="time-input"
            type="number"
            min="0"
            max="100"
            step="1"
            placeholder="85"
            title="剩余电量（0–100）"
            @input="draft.battery = ($event.target as HTMLInputElement).value"
          />
          <span class="num-sep">%</span>
          <select
            :value="draft.theme"
            title="浅色 / 暗色主题"
            @change="draft.theme = ($event.target as HTMLSelectElement).value === 'dark' ? 'dark' : 'light'"
          >
            <option value="light">浅色</option>
            <option value="dark">暗色</option>
          </select>
        </div>
      </div>
    </div>

    <template #footer>
      <button class="btn ghost" type="button" title="把平台、标题、正文与数字恢复成样例" @click="resetAll">
        恢复样例
      </button>
      <button class="btn primary" type="button" @click="closeDialog">完成</button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.num-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.num-row > input {
  flex: 1;
  min-width: 0;
}

.num-row > input.time-input {
  flex: 0 0 62px;
}

.time-preview {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}

.num-sep {
  flex: none;
  font-size: 12px;
  color: var(--text-3);
}

.check-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-2);
  cursor: pointer;
}

.block-label {
  display: block;
  width: auto;
  margin: 10px 0 6px;
}

.body-input {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--panel);
  color: var(--text);
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.7;
  resize: vertical;
}

.body-input:focus {
  outline: none;
  border-color: var(--accent);
}

.field-hint.warn {
  color: var(--danger, #d9534f);
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
