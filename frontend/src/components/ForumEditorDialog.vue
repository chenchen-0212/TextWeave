<script setup lang="ts">
/** 论坛素材字段编辑：页面标签、标题、主帖、书评，都在本地草稿里改。 */

import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useAppStore } from '../stores/config'
import { useAIStore } from '../stores/ai'
import * as api from '../backend/api'
import ModalDialog from './ModalDialog.vue'
import { defaultForumBackground } from '../types'
import type { ForumMaterial } from '../types'
import { normalizeTitles } from '../utils/forumMaterial'

const props = defineProps<{ styleName: string }>()
const emit = defineEmits<{ close: [] }>()
const store = useAppStore()
const ai = useAIStore()
const reviewLoading = ref(false)
/** 保存前记下原标题，用来匹配生成日志（用户可能改过标题） */
const originalTitle = store.forumMaterials[props.styleName]?.titles?.[0] ?? ''

function clone(m: ForumMaterial | undefined): ForumMaterial {
  const src: ForumMaterial = m ?? {
    site: store.cfg.forum.defaultSite,
    theme: 'light',
    background: defaultForumBackground(),
    author: store.cfg.forum.defaultAuthor ?? '匿名用户',
    avatarPath: store.cfg.forum.defaultAvatarPath ?? '',
    titles: [],
    post: '',
    comments: [],
  }
  const out = JSON.parse(JSON.stringify(src)) as ForumMaterial
  // 兼容旧材料：只有 title 字符串时按单行标题导入
  if (!Array.isArray(out.titles)) out.titles = normalizeTitles(out)
  out.background = { ...defaultForumBackground(), ...(out.background ?? {}) }
  return out
}

const draft = reactive<ForumMaterial>(clone(store.forumMaterials[props.styleName]))
/** 标题与页面标签允许为空，只有主帖是必填 */
const invalid = computed(() => !draft.post.trim())

/** 自动保存：草稿改动后短延迟提交，主帖为空时保留上一次有效内容 */
let closed = false
let commitTimer: number | undefined
let lastCommittedKey = ''

function buildMaterial(): ForumMaterial | null {
  const titles = draft.titles.map((t) => t.trim().slice(0, 120)).filter(Boolean).slice(0, 10)
  const post = draft.post.trim()
  if (!post) return null
  return {
    site: draft.site.trim().slice(0, 20),
    theme: draft.theme,
    background: { ...draft.background },
    // 空昵称是合法值：渲染层据此隐藏整个发帖人一行
    author: draft.author.trim().slice(0, 30),
    avatarPath: draft.avatarPath,
    titles,
    post,
    comments: draft.comments
      .filter((c) => c.content.trim())
      .map((c) => ({
        author: c.author.trim().slice(0, 30) || '书友',
        content: c.content.trim(),
      })),
  }
}

function commitNow(): ForumMaterial | null {
  const material = buildMaterial()
  if (!material) return null
  const key = JSON.stringify(material)
  if (key !== lastCommittedKey) {
    lastCommittedKey = key
    store.setForumResult(props.styleName, material)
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
  if (material) {
    // 关闭时统一写入历史与 AI 日志，避免边打字边写文件
    store.updateForumHistory(props.styleName, material)
    ai.updateForumLogReviews(props.styleName, material.titles[0] ?? '', material.comments)
    if (originalTitle && originalTitle !== (material.titles[0] ?? '')) {
      ai.updateForumLogReviews(props.styleName, originalTitle, material.comments)
    }
  }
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

function addComment(): void {
  draft.comments.push({ author: `书友 ${draft.comments.length + 1}`, content: '' })
}

async function pickAvatar(): Promise<void> {
  try {
    const path = await api.pickImage()
    if (path) draft.avatarPath = path
  } catch (e) {
    store.notify(e instanceof Error ? e.message : '选择头像失败', 'error')
  }
}

/** 把当前标签写进配置默认值，之后新生成的帖子沿用 */
function setDefaultSite(): void {
  store.cfg.forum.defaultSite = draft.site.trim()
  // 当前预览与默认值保持一致，不等防抖
  draft.site = store.cfg.forum.defaultSite
  commitNow()
  store.notify('已设为默认页面标签', 'success')
}

/** 昵称留空也允许设为默认：新帖据此隐藏发帖人一行。 */
function setDefaultAuthor(): void {
  const author = draft.author.trim().slice(0, 30)
  store.cfg.forum.defaultAuthor = author
  // 与页面标签一致：写默认值的同时让当前预览立即按这个值重排
  draft.author = author
  commitNow()
  store.notify(
    author ? '已设为默认发帖人昵称' : '默认昵称已清空，新帖将不显示发帖人一行',
    'success',
  )
}

function setDefaultAvatar(): void {
  if (!draft.avatarPath) return
  store.cfg.forum.defaultAvatarPath = draft.avatarPath
  // 当前预览同步使用这个头像
  draft.avatarPath = store.cfg.forum.defaultAvatarPath
  commitNow()
  store.notify('已设为默认发帖人头像', 'success')
}

function avatarName(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

async function pickBackground(): Promise<void> {
  try {
    const path = await api.pickImage()
    if (!path) return
    draft.background.path = path
    draft.background.name = avatarName(path)
  } catch (e) {
    store.notify(e instanceof Error ? e.message : '选择背景图失败', 'error')
  }
}

function clearBackground(): void {
  draft.background.path = ''
  draft.background.name = ''
}

function removeComment(i: number): void {
  draft.comments.splice(i, 1)
}

/** 书评默认不生成，由用户在这里按需生成；结果先落草稿，保存时才提交。 */
async function generateReviews(): Promise<void> {
  if (reviewLoading.value) return
  const title = draft.titles.map((t) => t.trim()).filter(Boolean).join('\n')
  const post = draft.post.trim()
  if (!post) {
    store.notify('先填写主帖正文', 'error')
    return
  }

  reviewLoading.value = true
  try {
    const list = await ai.generateForumReviews({ title, post })
    if (closed) return
    if (list) {
      draft.comments.splice(0, draft.comments.length, ...list)
      store.notify(`已生成 ${list.length} 条书评`, 'success')
    }
  } finally {
    reviewLoading.value = false
  }
}

</script>

<template>
  <ModalDialog
    title="编辑论坛素材"
    :subtitle="styleName"
    :close-on-backdrop="false"
    @close="closeDialog"
  >
    <div class="field-stack">
      <div class="field">
        <div class="field-label">页面标签（预览左上角）</div>
        <div class="field-control avatar-row">
          <input
            :value="draft.site"
            type="text"
            maxlength="20"
            placeholder="小说"
            style="flex: 1; min-width: 0"
            @input="draft.site = ($event.target as HTMLInputElement).value"
          />
          <button
            class="btn sm ghost"
            type="button"
            title="之后新生成的帖子默认使用这个标签"
            @click="setDefaultSite"
          >
            设为默认
          </button>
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
        <span>正文背景图</span>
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
      <div class="field-hint bg-name">
        {{ draft.background.path ? draft.background.name : '未选择时使用页面主题底色' }}
      </div>
      <div v-if="draft.background.path" class="field-hint">
        背景图的填充、滤镜与取景在右侧「背景图」区调整。
      </div>

      <div class="field">
        <div class="field-label">发帖人昵称</div>
        <div class="field-control avatar-row">
          <input
            :value="draft.author"
            type="text"
            maxlength="30"
            placeholder="留空则不显示发帖人一行"
            style="flex: 1; min-width: 0"
            @input="draft.author = ($event.target as HTMLInputElement).value"
          />
          <button
            class="btn sm ghost"
            type="button"
            title="之后新生成的帖子默认使用这个昵称；留空则新帖不显示发帖人一行"
            @click="setDefaultAuthor"
          >
            设为默认
          </button>
        </div>
        <div class="field-hint">
          默认昵称：{{ store.cfg.forum.defaultAuthor || '不显示发帖人' }}
        </div>
      </div>

      <div class="field">
        <div class="field-label">发帖人头像</div>
        <div class="field-control avatar-row">
          <span class="avatar-name" :title="draft.avatarPath">
            {{ draft.avatarPath ? avatarName(draft.avatarPath) : '未选择（用昵称首字）' }}
          </span>
          <button class="btn sm ghost" type="button" @click="pickAvatar">选择图片</button>
          <button
            v-if="draft.avatarPath"
            class="btn sm ghost"
            type="button"
            title="之后新生成的帖子默认使用这个头像"
            @click="setDefaultAvatar"
          >
            设为默认
          </button>
          <button
            v-if="draft.avatarPath"
            class="btn sm ghost"
            type="button"
            @click="draft.avatarPath = ''"
          >
            移除
          </button>
        </div>
        <div class="field-hint">
          默认头像：{{
            store.cfg.forum.defaultAvatarPath
              ? avatarName(store.cfg.forum.defaultAvatarPath)
              : '昵称首字'
          }}
        </div>
      </div>

      <div class="field relative_position">
        <div class="field-label">帖子标题</div>
        <div class="field-control">
          <textarea
            :value="draft.titles.join('\n')"
            rows="3"
            spellcheck="false"
            placeholder="一行一个标题，可填多个"
            @input="draft.titles = ($event.target as HTMLTextAreaElement).value.split('\n')"
          ></textarea>
        </div>
        <div class="field-hint abs_position">一行一个标题，多个标题按顺序显示在帖子上（最多 10 个）。</div>
      </div>

      <div class="field">
        <div class="field-label">主帖正文</div>
        <div class="field-control">
          <textarea
            :value="draft.post"
            rows="8"
            spellcheck="false"
            @input="draft.post = ($event.target as HTMLTextAreaElement).value"
          ></textarea>
        </div>
      </div>

      <div class="sub-head">
        <span>书评</span>
        <span class="grow" />
        <button
          class="btn sm ghost"
          type="button"
          :disabled="reviewLoading"
          @click="generateReviews"
        >
          {{ reviewLoading ? '生成中…' : '生成书评' }}
        </button>
        <button class="btn sm ghost" type="button" @click="addComment">添加一条</button>
      </div>
      <div class="field-hint">默认不生成书评，点「生成书评」才会调用文本模型。</div>
      <div v-for="(c, i) in draft.comments" :key="`c${i}`" class="review-item">
        <div class="review-head">
          <input
            class="review-author"
            :value="c.author"
            type="text"
            maxlength="30"
            placeholder="读者昵称"
            @input="c.author = ($event.target as HTMLInputElement).value"
          />
          <span class="grow" />
          <button class="btn sm ghost" type="button" @click="removeComment(i)">删除</button>
        </div>
        <textarea
          :value="c.content"
          rows="2"
          spellcheck="false"
          @input="c.content = ($event.target as HTMLTextAreaElement).value"
        ></textarea>
      </div>

      <div class="field-hint">
        修改即时生效并按新内容重新分页；只影响当前这份素材，不会改原文。标题与页面标签可留空。
      </div>
    </div>

    <template #footer>
      <div class="editor-footer">
        <span class="footer-hint" :class="{ warn: invalid }">
          {{
            invalid
              ? '主帖不能为空，修改暂未生效'
              : '修改即时生效，关闭后写入历史记录'
          }}
        </span>
        <button class="btn primary" type="button" @click="closeDialog">完成</button>
      </div>
    </template>
  </ModalDialog>
</template>

<style scoped>
.relative_position{
  position: relative;
  padding-bottom: 10px;
}

.abs_position{
  position: absolute;
  bottom: -17px;
  left: 0;
}

.sub-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-2);
}

.list-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 6px;
}

.list-item textarea {
  min-height: 44px;
  flex: 1;
}

.list-item button {
  flex: none;
}

.avatar-row {
  display: flex;
  align-items: center;
  gap: 8px;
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

.review-item {
  margin-top: 6px;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}

.review-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
}

.review-author {
  width: 140px;
  flex: none;
}

.review-item textarea {
  width: 100%;
  min-height: 44px;
}

.bg-name {
  word-break: break-all;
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
