<script setup lang="ts">
/** 问答页版式参数：字体排版、字号、边距、颜色与各区块开关。 */

import { computed, ref } from 'vue'
import { useAppStore } from '../../stores/config'
import {
  DEFAULT_FORUM_BG,
  FORUM_BG_TEMPLATES,
  forumBgColor,
  type QaConfig,
} from '../../types'
import FontPicker from '../FontPicker.vue'
import ParamField from '../ui/ParamField.vue'
import EyedropperButton from '../ui/EyedropperButton.vue'
import ParamSection from './ParamSection.vue'

const store = useAppStore()
const cfg = store.cfg
const showFonts = ref(false)

const WEIGHTS = [
  { value: 300, label: '细体 300' },
  { value: 400, label: '常规 400' },
  { value: 500, label: '中等 500' },
  { value: 700, label: '加粗 700' },
]

const fontLabel = computed(() => cfg.text.fontFamily || '未选择')

/**
 * 字号、缩进与边距都以 704×1566 的参考稿为基准，实际渲染时按画布宽度等比放大。
 * 界面上显示的是参考稿上的等效像素，换画布不会让用户看到跳变的数值。
 */
const qa = computed<QaConfig>(() => cfg.qa)
const theme = computed(() => (store.qaMaterial?.theme === 'dark' ? 'dark' : 'light'))
const scaleTip = computed(() => {
  const k = cfg.canvas.width / 704
  return k === 1 ? '当前画布即参考尺寸' : `按画布宽等比放大 ×${k.toFixed(2)}`
})

const currentTone = computed(() => cfg.qa.backgroundTone)
const customBg = computed(() => cfg.qa.customBg)
const toneLabel = computed(() =>
  customBg.value
    ? '自定义'
    : (FORUM_BG_TEMPLATES.find((t) => t.id === currentTone.value)?.label ?? '跟随主题'),
)
const pickerValue = computed(
  () =>
    forumBgColor(currentTone.value, theme.value) ?? (theme.value === 'dark' ? '#121212' : '#FFFFFF'),
)

function applyTone(id: string): void {
  cfg.qa.backgroundTone = id
  cfg.qa.customBg = ''
}

function resetBg(): void {
  cfg.qa.backgroundTone = DEFAULT_FORUM_BG
  cfg.qa.customBg = ''
  cfg.qa.bgAlpha = 1
}

function resetAll(): void {
  resetBg()
  cfg.qa.bodyFontSize = 30.25
  cfg.qa.titleFontSize = 33.4
  cfg.qa.paragraphIndent = 8
  cfg.qa.lineHeightRatio = 47 / 30.25
  cfg.qa.paragraphSpacingRatio = 34 / 30.25
  cfg.qa.bodyGap = 28
  cfg.qa.padding = { top: 64, right: 30, bottom: 30, left: 30 }
  cfg.qa.textColor = ''
  cfg.qa.secondaryColor = ''
  cfg.qa.accentColor = ''
  cfg.qa.showStatusBar = true
  cfg.qa.showNavBar = true
  cfg.qa.showQuestionTitle = true
  cfg.qa.showAuthorBlock = true
}
</script>

<template>
  <ParamSection title="问答版式" :badge="scaleTip">
    <div class="field">
      <div class="field-label">字体</div>
      <div class="field-control">
        <button
          class="btn sm grow"
          type="button"
          style="justify-content: space-between; overflow: hidden"
          @click="showFonts = !showFonts"
        >
          <span style="overflow: hidden; text-overflow: ellipsis">{{ fontLabel }}</span>
          <span class="muted">{{ showFonts ? '收起' : '更换' }}</span>
        </button>
      </div>
    </div>
    <div v-show="showFonts" class="mb8">
      <FontPicker />
    </div>
    <div v-if="store.fontWarning" class="notice warn">{{ store.fontWarning }}</div>

    <ParamField
      label="正文字号"
      :modelValue="qa.bodyFontSize"
      :min="8"
      :max="80"
      :step="0.25"
      @update:modelValue="(v) => (cfg.qa.bodyFontSize = Number(v))"
    />
    <ParamField
      label="标题字号"
      :modelValue="qa.titleFontSize"
      :min="8"
      :max="80"
      :step="0.2"
      @update:modelValue="(v) => (cfg.qa.titleFontSize = Number(v))"
    />
    <ParamField
      label="字重"
      type="select"
      :modelValue="cfg.text.fontWeight"
      :options="WEIGHTS"
      @update:modelValue="(v) => (cfg.text.fontWeight = Number(v))"
    />
    <ParamField
      label="行高"
      :modelValue="qa.lineHeightRatio"
      :min="1.1"
      :max="3"
      :step="0.05"
      :decimals="2"
      @update:modelValue="(v) => (cfg.qa.lineHeightRatio = Number(v))"
    />
    <ParamField
      label="字间距"
      :modelValue="cfg.text.letterSpacing"
      :min="-2"
      :max="10"
      :step="0.5"
      :decimals="1"
      unit="px"
      @update:modelValue="(v) => (cfg.text.letterSpacing = Number(v))"
    />
    <ParamField
      label="段间距"
      :modelValue="qa.paragraphSpacingRatio"
      :min="0"
      :max="3"
      :step="0.05"
      :decimals="2"
      @update:modelValue="(v) => (cfg.qa.paragraphSpacingRatio = Number(v))"
    />
    <ParamField
      label="段首缩进"
      :modelValue="qa.paragraphIndent"
      :min="0"
      :max="60"
      :step="1"
      @update:modelValue="(v) => (cfg.qa.paragraphIndent = Number(v))"
    />

    <ParamField
      label="正文间距"
      :modelValue="qa.bodyGap"
      :min="0"
      :max="200"
      :step="1"
      unit="px"
      @update:modelValue="(v) => (cfg.qa.bodyGap = Number(v))"
    />
    <ParamField
      label="上边距"
      :modelValue="qa.padding.top"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.qa.padding.top = Number(v))"
    />
    <ParamField
      label="右边距"
      :modelValue="qa.padding.right"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.qa.padding.right = Number(v))"
    />
    <ParamField
      label="下边距"
      :modelValue="qa.padding.bottom"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.qa.padding.bottom = Number(v))"
    />
    <ParamField
      label="左边距"
      :modelValue="qa.padding.left"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.qa.padding.left = Number(v))"
    />
    <ParamField
      label="孤寡行保护"
      :modelValue="cfg.text.minOrphanLines"
      :min="1"
      :max="5"
      unit="行"
      @update:modelValue="(v) => (cfg.text.minOrphanLines = Number(v))"
    />

    <div class="field-hint">
      第一页为问答页固定构图，正文放不下时自动续到下一页；「正文间距」控制赞同行与正文之间距离，
      上边距作用于续页正文顶部，左右与下边距作用于正文区。字号、缩进与边距按 704×1566 参考稿计，换画布时整体等比缩放。
    </div>

    <div class="switch-list">
      <label class="switch-row">
        <input
          :checked="cfg.qa.showStatusBar"
          type="checkbox"
          @change="cfg.qa.showStatusBar = ($event.target as HTMLInputElement).checked"
        />
        <span>显示状态栏（时间 / 信号 / 电量）</span>
      </label>
      <label class="switch-row">
        <input
          :checked="cfg.qa.showNavBar"
          type="checkbox"
          @change="cfg.qa.showNavBar = ($event.target as HTMLInputElement).checked"
        />
        <span>显示导航栏（返回 / 邀请回答 / 写回答 / 搜索）</span>
      </label>
      <label class="switch-row">
        <input
          :checked="cfg.qa.showQuestionTitle"
          type="checkbox"
          @change="cfg.qa.showQuestionTitle = ($event.target as HTMLInputElement).checked"
        />
        <span>显示问题标题</span>
      </label>
      <label class="switch-row">
        <input
          :checked="cfg.qa.showAuthorBlock"
          type="checkbox"
          @change="cfg.qa.showAuthorBlock = ($event.target as HTMLInputElement).checked"
        />
        <span>显示作者信息与赞同行</span>
      </label>
    </div>

    <div class="tone-row">
      <span class="tone-label">页面底色 {{ toneLabel }}</span>
      <button
        v-for="t in FORUM_BG_TEMPLATES"
        :key="t.id"
        class="tone-dot"
        :class="{ active: !customBg && currentTone === t.id }"
        type="button"
        :title="t.label"
        :style="{ background: forumBgColor(t.id, theme) ?? (theme === 'dark' ? t.dark : t.light) }"
        @click="applyTone(t.id)"
      ></button>
      <input
        class="tone-picker"
        type="color"
        :value="pickerValue"
        title="自定义页面底色"
        @input="cfg.qa.customBg = ($event.target as HTMLInputElement).value"
      />
      <EyedropperButton @pick="(hex) => (cfg.qa.customBg = hex)" />
    </div>

    <div class="color-row">
      <span class="color-label">正文颜色</span>
      <input
        class="tone-picker"
        type="color"
        :value="cfg.qa.textColor || (theme === 'dark' ? '#E4E4E4' : '#1B1B1B')"
        title="留空跟随主题；选过颜色后点「清除」回到主题色"
        @input="cfg.qa.textColor = ($event.target as HTMLInputElement).value"
      />
      <button class="btn sm ghost" type="button" @click="cfg.qa.textColor = ''">清除</button>
      <span class="color-label">强调色</span>
      <input
        class="tone-picker"
        type="color"
        :value="cfg.qa.accentColor || (theme === 'dark' ? '#6E9BFF' : '#4870C4')"
        title="导航栏动作、耳机图标与「关注」按钮"
        @input="cfg.qa.accentColor = ($event.target as HTMLInputElement).value"
      />
      <button class="btn sm ghost" type="button" @click="cfg.qa.accentColor = ''">清除</button>
    </div>

    <button class="btn sm ghost mt8" type="button" @click="resetAll">恢复问答版式默认值</button>

    <div class="field-hint">
      标题、用户名、描述、正文与时间 / 电量都在「编辑内容」里改。
    </div>
  </ParamSection>
</template>

<style scoped>
.switch-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 8px 0;
}

.switch-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-2);
  cursor: pointer;
}

.tone-row,
.color-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.tone-label,
.color-label {
  font-size: 12px;
  color: var(--text-3);
}

.tone-dot {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 50%;
  cursor: pointer;
}

.tone-dot.active {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent) inset;
}

.tone-picker {
  width: 44px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
}

.mt8 {
  margin-top: 8px;
}
</style>
