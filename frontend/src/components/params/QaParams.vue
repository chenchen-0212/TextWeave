<script setup lang="ts">
/** 问答页版式参数：正文字号、标题字号、缩进、颜色与各区块开关。 */

import { computed } from 'vue'
import { useAppStore } from '../../stores/config'
import {
  DEFAULT_FORUM_BG,
  FORUM_BG_TEMPLATES,
  forumBgColor,
  type QaConfig,
} from '../../types'
import ParamField from '../ui/ParamField.vue'
import EyedropperButton from '../ui/EyedropperButton.vue'
import ParamSection from './ParamSection.vue'

const store = useAppStore()
const cfg = store.cfg

/**
 * 字号与缩进都以 704×1566 的参考稿为基准，实际渲染时按画布宽度等比放大。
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
  cfg.qa.minBodyFontSize = 18
  cfg.qa.titleFontSize = 33.4
  cfg.qa.paragraphIndent = 8
  cfg.qa.textColor = ''
  cfg.qa.secondaryColor = ''
  cfg.qa.accentColor = ''
  cfg.qa.showStatusBar = true
  cfg.qa.showNavBar = true
  cfg.qa.showFooterBar = true
  cfg.qa.showFloatButton = false
}
</script>

<template>
  <ParamSection title="问答版式" :badge="scaleTip">
    <ParamField
      label="正文字号"
      :modelValue="qa.bodyFontSize"
      :min="8"
      :max="80"
      :step="0.25"
      @update:modelValue="(v) => (cfg.qa.bodyFontSize = Number(v))"
    />
    <ParamField
      label="最小字号"
      :modelValue="qa.minBodyFontSize"
      :min="6"
      :max="60"
      :step="1"
      @update:modelValue="(v) => (cfg.qa.minBodyFontSize = Number(v))"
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
      label="段首缩进"
      :modelValue="qa.paragraphIndent"
      :min="0"
      :max="60"
      :step="1"
      @update:modelValue="(v) => (cfg.qa.paragraphIndent = Number(v))"
    />
    <div class="field-hint">
      正文塞不进正文区时先按比例缩字号，缩到「最小字号」还塞不下才裁掉末尾行，并在预览下方提示裁了几行。
      字号以 704×1566 的手机截图（9:20）为基准，换画布预设时整体等比缩放。
    </div>

    <div class="switch-list">
      <label class="switch-row">
        <input v-model="cfg.qa.showStatusBar" type="checkbox" />
        <span>显示状态栏（时间 / 信号 / 电量）</span>
      </label>
      <label class="switch-row">
        <input v-model="cfg.qa.showNavBar" type="checkbox" />
        <span>显示导航栏（返回 / 邀请回答 / 写回答 / 搜索）</span>
      </label>
      <label class="switch-row">
        <input v-model="cfg.qa.showFooterBar" type="checkbox" />
        <span>显示互动底栏（头像胶囊 / 赞同 / 收藏 / 评论）</span>
      </label>
      <label class="switch-row">
        <input v-model="cfg.qa.showFloatButton" type="checkbox" />
        <span>显示右下角「收起」浮层（真机截图里会挡住赞同行，默认关闭）</span>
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
      问答页是单页固定构图：状态栏、导航栏、作者栏、互动底栏的位置与真机截图一致，
      正文区只占中间那一段。平台名、标题、用户名、描述、正文与所有数字都在「编辑内容」里改，
      数字留空则不显示那一段。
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
