<script setup lang="ts">
/**
 * 左侧输入区：背景图 + 文本。
 *
 * 输入区实时给出「字数 / 预计张数」，让用户在写作阶段就建立对产出量的预期。
 * 文件拖拽由 App.vue 的全局 OnFileDrop 统一处理（能拿到真实文件路径），
 * 这里的 @dragover.prevent 只用于阻止浏览器直接把文件当页面打开。
 */

import { computed, ref } from 'vue'
import { useAppStore } from '../stores/config'
import { useAIStore } from '../stores/ai'
import { formatBytes } from '../utils/bytes'
import { OUTPUT_FORMS, type OutputForm } from '../types'
import { ORIGINAL_STYLE, TEXT_STYLES } from '../utils/textStyle'
import ForumEditorDialog from './ForumEditorDialog.vue'
import ChatEditorDialog from './ChatEditorDialog.vue'
import QaEditorDialog from './QaEditorDialog.vue'

const store = useAppStore()
const ai = useAIStore()

const editorOpen = ref(false)
const chatEditorOpen = ref(false)
const qaEditorOpen = ref(false)

/**
 * 形式/风格切换只换版式与缓存键，绝不请求模型。
 * 帖子与对话的材料只能由用户点「生成」或「手动填写」产生。
 */
function onFormChange(e: Event): void {
  store.outputForm = (e.target as HTMLSelectElement).value as OutputForm
  // 图文素材风格仍是「选中即改写正文」的既有行为，保持不动
  if (store.outputForm === 'text') void ai.optimizeText(store.textStyle)
}

function onStyleChange(e: Event): void {
  store.textStyle = (e.target as HTMLSelectElement).value
  if (store.outputForm === 'text') void ai.optimizeText(store.textStyle)
}

/** 还没有材料时也要能打开：用户可从头手动填写 */
function openEditor(): void {
  editorOpen.value = true
}

function openChatEditor(): void {
  chatEditorOpen.value = true
}

function openQaEditor(): void {
  qaEditorOpen.value = true
}

const bgMeta = computed(() => {
  const info = store.bgInfo
  if (!info) return ''
  return `${info.width} × ${info.height} · ${info.aspect} · ${formatBytes(info.bytes)}`
})

const pageHint = computed(() => {
  if (store.outputForm === 'forum' && !store.forumMaterial) {
    return store.forumLoading[store.textStyle]
      ? '正在生成论坛素材…'
      : '未生成：点「生成」或「手动填写」'
  }
  if (store.outputForm === 'chat' && !store.chatMaterial) {
    return store.chatLoading[store.textStyle]
      ? '正在生成对话素材…'
      : '未生成：点「生成」或「手动填写」'
  }
  if (store.outputForm === 'qa' && !store.qaMaterial) {
    return store.qaLoading[store.textStyle]
      ? '正在生成问答素材…'
      : '未生成：点「生成」或「手动填写」'
  }
  if (store.charCount === 0) return '输入文本后自动计算张数'
  if (store.rebuilding) return '正在排版…'
  if (!store.hasContent) return '尚未生成有效页面'
  const n = store.totalPages
  const covers = store.enabledCoverCount
  const suffix = covers > 0 ? `（含封面 ${covers} 张）` : ''
  return `预计 ${n} 张${suffix}`
})
</script>

<template>
  <div class="pane-scroll">
    <!-- 背景图：论坛帖子体是白底知乎页，不提供背景设置 -->
    <div v-if="store.outputForm === 'text'" class="input-block">
      <div class="input-block-title">
        <span>背景图</span>
        <span v-if="store.bgName" class="grow" />
        <button
          v-if="store.bgName"
          class="btn sm ghost"
          type="button"
          @click="store.clearBackground()"
        >
          移除
        </button>
      </div>

      <div class="bg-drop" @click="store.chooseBackground()" @dragover.prevent @drop.prevent>
        <img v-if="store.bgPreviewUrl" :src="store.bgPreviewUrl" alt="背景图预览" />
        <div v-else class="placeholder">
          {{ store.dragDropReady ? '点击选择或拖入背景图' : '点击选择背景图' }}<br />
          <span style="font-size: 11px">PNG / JPG / WebP / BMP / GIF</span>
        </div>
      </div>

      <div v-if="bgMeta" class="bg-meta">
        <span class="name" :title="store.bgPath">{{ store.bgName }}</span>
        <span>{{ bgMeta }}</span>
      </div>
    </div>

    <!-- 文本 -->
    <div class="input-block">
      <div class="input-block-title">
        <span>文本</span>
        <span class="grow" />
        <button
          v-if="store.outputForm !== 'qa'"
          class="btn sm"
          type="button"
          :disabled="!ai.activeGenerating && !store.text.trim()"
          :title="
            ai.activeGenerating
              ? '取消这次封面生成'
              : '把正文交给 AI，生成一张新的封面（约 1 分钟）'
          "
          @click="ai.toggle()"
        >
          {{ ai.activeGenerating ? '取消生成' : '生成封面' }}
        </button>
        <button class="btn sm ghost" type="button" @click="store.importTextFile()">
          导入 txt
        </button>
        <button
          v-if="store.text"
          class="btn sm ghost"
          type="button"
          @click="store.clearText()"
        >
          清空
        </button>
      </div>

      <div class="style-row">
        <label for="output-form">输出形式</label>
        <select id="output-form" :value="store.outputForm" @change="onFormChange">
          <option v-for="f in OUTPUT_FORMS" :key="f.value" :value="f.value">{{ f.label }}</option>
        </select>
      </div>

      <div class="style-row">
        <label for="text-style">素材风格</label>
        <select id="text-style" :value="store.textStyle" @change="onStyleChange">
          <option :value="ORIGINAL_STYLE">原文</option>
          <option v-for="s in TEXT_STYLES" :key="s.name" :value="s.name">{{ s.name }}</option>
        </select>
      </div>

      <div class="text-area-wrap">
        <textarea
          v-model="store.text"
          class="content-input"
          :placeholder="
            store.dragDropReady
              ? '在此粘贴或输入正文，也可以把 .txt / .md 文件直接拖进来。\n\n空行分隔段落；段落过长时会自动按句末标点拆分，保证不断句。'
              : '在此粘贴或输入正文，或用上方「导入 txt」按钮载入文件。\n\n空行分隔段落；段落过长时会自动按句末标点拆分，保证不断句。'
          "
          spellcheck="false"
          @dragover.prevent
          @drop.prevent
        ></textarea>
      </div>

      <div class="style-block">
        <div class="style-head">
          <span class="style-name">女频细节</span>
          <span class="grow" />
          <button
            v-if="store.storyDetails"
            class="btn sm ghost"
            type="button"
            @click="store.setStoryDetails('')"
          >
            清空
          </button>
          <button
            class="btn sm ghost"
            type="button"
            :disabled="ai.detailsLoading || !store.text.trim()"
            :title="
              !store.text.trim()
                ? '先在下方输入原文'
                : '从原文抽取称谓、物件、时间、动作与旁人反应，注入后续生成'
            "
            @click="ai.extractDetails()"
          >
            {{ ai.detailsLoading ? '抽取中…' : store.storyDetails ? '重新抽取' : '抽取细节' }}
          </button>
        </div>
        <textarea
          v-model="store.storyDetails"
          class="content-input style-content detail-content"
          spellcheck="false"
          placeholder="点「抽取细节」从原文提取称谓、物件、时间、动作、旁人反应；也可以自己写。留空则不注入。"
        ></textarea>
        <div class="style-hint">
          只写原文已有的事实；抽取或修改后需重新生成素材才会生效。换原文后需重新抽取。
        </div>
      </div>

      <div
        v-if="store.outputForm === 'text' && store.textStyle !== ORIGINAL_STYLE"
        class="style-block"
      >
        <div class="style-head">
          <span class="style-name">{{ store.textStyle }}</span>
          <span class="grow" />
          <button
            class="btn sm ghost"
            type="button"
            :disabled="store.styleTexts[store.textStyle].loading"
            title="用原文重新生成这份素材"
            @click="ai.optimizeText(store.textStyle, true)"
          >
            {{ store.styleTexts[store.textStyle].loading ? '生成中…' : '重新生成' }}
          </button>
        </div>
        <textarea
          v-model="store.styleTexts[store.textStyle].text"
          class="content-input style-content"
          :disabled="store.styleTexts[store.textStyle].loading"
          :placeholder="
            store.styleTexts[store.textStyle].loading
              ? '正在生成…'
              : '选择风格后自动生成素材正文'
          "
          spellcheck="false"
        ></textarea>
      </div>

      <div v-else-if="store.outputForm === 'forum'" class="style-block">
        <div class="style-head">
          <span class="style-name">论坛帖子 · {{ store.textStyle }}</span>
          <span class="grow" />
          <button
            class="btn sm ghost"
            type="button"
            :title="store.forumMaterial ? '修改标题、主帖与书评' : '不调用模型，手动填写标题与主帖'"
            @click="openEditor"
          >
            {{ store.forumMaterial ? '编辑内容' : '手动填写' }}
          </button>
          <button
            class="btn sm ghost"
            type="button"
            :disabled="store.forumLoading[store.textStyle] || !store.text.trim()"
            :title="
              !store.text.trim()
                ? '先在下方输入原文'
                : store.forumMaterial
                  ? '丢弃当前内容，用原文重新生成一份帖子'
                  : '用原文生成帖子标题与主帖'
            "
            @click="ai.generateForum(store.textStyle, true)"
          >
            {{
              store.forumLoading[store.textStyle]
                ? '生成中…'
                : store.forumMaterial
                  ? '重新生成'
                  : '生成'
            }}
          </button>
        </div>

        <div class="forum-summary">
          <template v-if="store.forumMaterial">
            <div class="forum-title">{{ store.forumMaterial.titles.join(' · ') }}</div>
            <div class="forum-meta">
              {{
                store.forumMaterial.comments.length > 0
                  ? `${store.forumMaterial.comments.length} 条书评`
                  : '尚未生成书评'
              }}
            </div>
          </template>
          <div v-else class="forum-meta">
            {{
              store.forumLoading[store.textStyle]
                ? '正在生成论坛素材…'
                : '尚未生成：点「生成」自动写，或点「手动填写」自己写'
            }}
          </div>
        </div>
      </div>

      <div v-else-if="store.outputForm === 'chat'" class="style-block">
        <div class="style-head">
          <span class="style-name">对话 · {{ store.textStyle }}</span>
          <span class="grow" />
          <button
            class="btn sm ghost"
            type="button"
            :title="store.chatMaterial ? '修改标题、头像与逐条消息' : '不调用模型，手动填写标题与消息'"
            @click="openChatEditor"
          >
            {{ store.chatMaterial ? '编辑对话' : '手动填写' }}
          </button>
          <button
            class="btn sm ghost"
            type="button"
            :disabled="store.chatLoading[store.textStyle] || !store.text.trim()"
            :title="
              !store.text.trim()
                ? '先在下方输入原文'
                : store.chatMaterial
                  ? '丢弃当前内容，用原文重新生成一份对话'
                  : '用原文生成对话标题与消息'
            "
            @click="ai.generateChat(store.textStyle, true)"
          >
            {{
              store.chatLoading[store.textStyle]
                ? '生成中…'
                : store.chatMaterial
                  ? '重新生成'
                  : '生成'
            }}
          </button>
        </div>

        <div class="forum-summary">
          <template v-if="store.chatMaterial">
            <div class="forum-title">{{ store.chatMaterial.title || '（无标题）' }}</div>
            <div class="forum-meta">
              {{ store.chatMaterial.messages.length }} 条消息 ·
              {{ store.chatMaterial.characters.length }} 位角色
            </div>
          </template>
          <div v-else class="forum-meta">
            {{
              store.chatLoading[store.textStyle]
                ? '正在生成对话素材…'
                : '尚未生成：点「生成」自动写，或点「手动填写」自己写'
            }}
          </div>
        </div>
      </div>

      <div v-else-if="store.outputForm === 'qa'" class="style-block">
        <div class="style-head">
          <span class="style-name">问答 · {{ store.textStyle }}</span>
          <span class="grow" />
          <button
            class="btn sm ghost"
            type="button"
            :title="store.qaMaterial ? '改标题、用户名、描述、正文与各路数字' : '不调用模型，手动填写问答内容'"
            @click="openQaEditor"
          >
            {{ store.qaMaterial ? '编辑内容' : '手动填写' }}
          </button>
          <button
            class="btn sm ghost"
            type="button"
            :disabled="store.qaLoading[store.textStyle] || !store.text.trim()"
            :title="
              !store.text.trim()
                ? '先在下方输入原文'
                : store.qaMaterial
                  ? '丢弃当前内容，用原文重新生成一条问答'
                  : '用原文生成问题标题与回答'
            "
            @click="ai.generateQa(store.textStyle, true)"
          >
            {{
              store.qaLoading[store.textStyle]
                ? '生成中…'
                : store.qaMaterial
                  ? '重新生成'
                  : '生成'
            }}
          </button>
          <button
            class="btn sm"
            type="button"
            :disabled="!ai.activeGenerating && !store.qaMaterial"
            :title="
              ai.activeGenerating
                ? '取消这次封面生成'
                : store.qaMaterial
                  ? '用问答素材与原文生成一张 AI 封面（沿用当前 AI 配置）'
                  : '先生成或填写问答素材'
            "
            @click="ai.toggle()"
          >
            {{ ai.activeGenerating ? '取消生成' : 'AI生成封面' }}
          </button>
        </div>

        <div class="forum-summary">
          <template v-if="store.qaMaterial">
            <div class="forum-title">{{ store.qaMaterial.title || '（无标题）' }}</div>
            <div class="forum-meta">
              {{ store.qaMaterial.answers }} 个回答 ·
              {{ store.qaMaterial.votes }} 人赞同
            </div>
          </template>
          <div v-else class="forum-meta">
            {{
              store.qaLoading[store.textStyle]
                ? '正在生成问答素材…'
                : '尚未生成：点「生成」自动写，或点「手动填写」自己写'
            }}
          </div>
        </div>
      </div>

      <div class="input-stats">
        <span>{{ store.charCount }} 字</span>
        <span>·</span>
        <span class="strong">{{ pageHint }}</span>
      </div>
    </div>
  </div>

  <ForumEditorDialog v-if="editorOpen" :style-name="store.textStyle" @close="editorOpen = false" />
  <ChatEditorDialog
    v-if="chatEditorOpen"
    :style-name="store.textStyle"
    @close="chatEditorOpen = false"
  />
  <QaEditorDialog v-if="qaEditorOpen" :style-name="store.textStyle" @close="qaEditorOpen = false" />
</template>

<style scoped>
.style-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--text-2);
}

.style-row label {
  white-space: nowrap;
}

.style-row select {
  flex: 1;
}

.style-block {
  margin-top: 8px;
}

.style-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.style-name {
  font-size: 12px;
  color: var(--text-2);
}

textarea.style-content {
  min-height: 140px;
}

textarea.detail-content {
  min-height: 96px;
}

.style-hint {
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-3);
}

.forum-summary {
  padding: 9px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--panel-alt);
}

.forum-title {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--text);
  display: -webkit-box;
  line-clamp: 2;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.forum-meta {
  margin-top: 4px;
  font-size: 11px;
  color: var(--text-3);
}
</style>
