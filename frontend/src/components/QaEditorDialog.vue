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
            v-model="draft.platform"
            type="text"
            maxlength="10"
            placeholder="知乎"
            title="显示在「平台 · N 个回答 · N 个关注」里；换成自家产品名可以降低仿冒审核风险"
          />
        </div>
      </div>

      <div class="field">
        <div class="field-label">问题标题</div>
        <div class="field-control">
          <input
            v-model="draft.title"
            type="text"
            maxlength="120"
            placeholder="不烧心的追妻火葬场是什么样？"
            title="最多两行，超出部分自动省略"
          />
        </div>
      </div>

      <div class="field">
        <div class="field-label">回答 / 关注</div>
        <div class="field-control num-row">
          <input v-model="draft.answers" type="text" maxlength="12" placeholder="991" />
          <span class="num-sep">个回答</span>
          <input v-model="draft.followers" type="text" maxlength="12" placeholder="1702" />
          <span class="num-sep">个关注</span>
        </div>
      </div>

      <div class="field">
        <div class="field-label">用户名</div>
        <div class="field-control avatar-row">
          <input v-model="draft.author" type="text" maxlength="30" placeholder="雪糕" style="flex: 1; min-width: 0" />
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
            v-model="draft.bio"
            type="text"
            maxlength="60"
            placeholder="用户名下面那行小字，留空则不显示"
          />
        </div>
      </div>

      <div class="field">
        <div class="field-label">关注按钮</div>
        <div class="field-control">
          <label class="check-row">
            <input v-model="draft.followed" type="checkbox" />
            <span>显示「已关注」（不勾选则显示强调色的「关注」）</span>
          </label>
        </div>
      </div>

      <div class="field">
        <div class="field-label">赞同 / 在看</div>
        <div class="field-control num-row">
          <input v-model="draft.votes" type="text" maxlength="12" placeholder="45" />
          <span class="num-sep">人赞同</span>
          <input v-model="draft.viewers" type="text" maxlength="60" placeholder="1 人正在看" />
        </div>
      </div>

      <div class="field-label block-label">正文</div>
      <textarea
        v-model="draft.body"
        class="body-input"
        rows="10"
        spellcheck="false"
        placeholder="一段一行，空行分段。塞不下时会自动缩小字号。"
      ></textarea>
      <div class="field-hint" :class="{ warn: invalid }">
        {{
          invalid
            ? '正文不能为空，否则没有可排版的内容'
            : '正文区高度固定：超长时先缩字号，缩到下限还超就裁掉末尾并在预览下方提示'
        }}
      </div>

      <div class="field">
        <div class="field-label">底栏数字</div>
        <div class="field-control num-row">
          <input v-model="draft.up" type="text" maxlength="12" placeholder="45" title="赞同数" />
          <input v-model="draft.star" type="text" maxlength="12" placeholder="33" title="收藏数" />
          <input v-model="draft.comment" type="text" maxlength="12" placeholder="14" title="评论数" />
        </div>
      </div>

      <div class="field">
        <div class="field-label">导航文案</div>
        <div class="field-control num-row">
          <input v-model="draft.navInvite" type="text" maxlength="10" placeholder="邀请回答" />
          <input v-model="draft.navWrite" type="text" maxlength="10" placeholder="写回答" />
        </div>
      </div>

      <div class="field">
        <div class="field-label">状态栏</div>
        <div class="field-control num-row">
          <input v-model="draft.time" type="text" maxlength="8" placeholder="5:16" title="时间" />
          <input v-model="draft.battery" type="text" maxlength="12" placeholder="85" title="剩余电量" />
          <select v-model="draft.theme" title="浅色 / 暗色主题">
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
