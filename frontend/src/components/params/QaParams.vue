<script setup lang="ts">
/** 问答页版式参数：字体排版、字号、边距、颜色与各区块开关。 */

import { computed, ref, watch } from 'vue'
import { useAppStore } from '../../stores/config'
import { QA_HEADER_BASE_FONT_SIZE } from '../../core/qaLayout'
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
const statusMinHeight = computed(() =>
  Math.ceil((27 * qa.value.headerFontSize) / QA_HEADER_BASE_FONT_SIZE),
)
watch(
  () => cfg.qa.headerFontSize,
  () => {
    if (cfg.qa.statusBarHeight < statusMinHeight.value) {
      cfg.qa.statusBarHeight = statusMinHeight.value
    }
  },
)
function setStatusBarHeight(v: string | number | boolean): void {
  const n = Number(v)
  cfg.qa.statusBarHeight = Math.max(
    statusMinHeight.value,
    Number.isFinite(n) ? n : statusMinHeight.value,
  )
}
function setStatusTimeLeft(v: string | number | boolean): void {
  const n = Number(v)
  cfg.qa.statusTimeLeft = Math.max(0, Math.min(500, Number.isFinite(n) ? n : 46))
}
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
  cfg.qa.headerFontSize = 23
  cfg.qa.headerLetterSpacing = 0
  cfg.qa.headerLineHeightRatio = 1.35
  cfg.qa.headerTitleColor = ''
  cfg.qa.statusBarHeight = 64
  cfg.qa.statusTimeLeft = 46
  cfg.qa.headerPadding = { top: 36, right: 30, bottom: 0, left: 30 }
  cfg.qa.bodyGap = 28
  cfg.qa.padding = { top: 64, right: 30, bottom: 30, left: 30 }
  cfg.qa.textColor = ''
  cfg.qa.secondaryColor = ''
  cfg.qa.accentColor = ''
  cfg.qa.showStatusBar = true
  cfg.qa.showNavBar = true
  cfg.qa.showBackIcon = true
  cfg.qa.showSearchIcon = true
  cfg.qa.backIconScale = 1
  cfg.qa.searchIconScale = 1
  cfg.qa.navActionsOffset = 0
  cfg.qa.navActionsGap = 26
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
    <div class="field-hint">
      顶部区域：控制状态栏、导航栏、作者信息、赞同行字号，以及整个顶部的字间距、行间距和颜色。
    </div>
    <ParamField
      label="顶部字号"
      :modelValue="qa.headerFontSize"
      :min="10"
      :max="60"
      :step="0.5"
      unit="px"
      @update:modelValue="(v) => (cfg.qa.headerFontSize = Number(v))"
    />
    <ParamField
      label="顶部字间距"
      :modelValue="qa.headerLetterSpacing"
      :min="-2"
      :max="12"
      :step="0.5"
      :decimals="1"
      unit="px"
      @update:modelValue="(v) => (cfg.qa.headerLetterSpacing = Number(v))"
    />
    <ParamField
      label="顶部行间距"
      :modelValue="qa.headerLineHeightRatio"
      :min="1"
      :max="3"
      :step="0.05"
      :decimals="2"
      @update:modelValue="(v) => (cfg.qa.headerLineHeightRatio = Number(v))"
    />
    <div class="field-hint">
      顶部区域（导航栏 → 赞同行）有独立的上下左右边距；状态栏高度最低不小于当前状态栏图标与文字高度，时间位置控制时间左右移动。
    </div>
    <ParamField
      label="顶部上边距"
      :modelValue="qa.headerPadding.top"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.qa.headerPadding.top = Number(v))"
    />
    <ParamField
      label="顶部右边距"
      :modelValue="qa.headerPadding.right"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.qa.headerPadding.right = Number(v))"
    />
    <ParamField
      label="顶部下边距"
      :modelValue="qa.headerPadding.bottom"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.qa.headerPadding.bottom = Number(v))"
    />
    <ParamField
      label="顶部左边距"
      :modelValue="qa.headerPadding.left"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.qa.headerPadding.left = Number(v))"
    />
    <ParamField
      label="状态栏高度"
      :modelValue="Math.max(qa.statusBarHeight, statusMinHeight)"
      :min="statusMinHeight"
      :max="300"
      :step="1"
      unit="px"
      @update:modelValue="setStatusBarHeight"
    />
    <ParamField
      label="时间左右位置"
      :modelValue="qa.statusTimeLeft"
      :min="0"
      :max="500"
      :step="1"
      unit="px"
      @update:modelValue="setStatusTimeLeft"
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
      :min="0"
      :max="5"
      unit="行"
      @update:modelValue="(v) => (cfg.text.minOrphanLines = Number(v))"
    />

    <div class="field-hint">
      第一页为问答页固定构图，正文放不下时自动续到下一页；「正文间距」控制赞同行与正文之间距离，
      上边距作用于续页正文顶部，左右与下边距作用于正文区。字号、缩进与边距按 704×1566 参考稿计，换画布时整体等比缩放；孤寡行保护设为 0 表示关闭。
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
      <div v-if="cfg.qa.showNavBar" class="nav-icon-block">
        <label class="switch-row">
          <input
            :checked="cfg.qa.showBackIcon"
            type="checkbox"
            @change="cfg.qa.showBackIcon = ($event.target as HTMLInputElement).checked"
          />
          <span>显示返回图标</span>
        </label>
        <ParamField
          label="返回图标大小"
          :modelValue="qa.backIconScale"
          :min="0.5"
          :max="2"
          :step="0.05"
          :decimals="2"
          unit="×"
          @update:modelValue="(v) => (cfg.qa.backIconScale = Number(v))"
        />
        <label class="switch-row">
          <input
            :checked="cfg.qa.showSearchIcon"
            type="checkbox"
            @change="cfg.qa.showSearchIcon = ($event.target as HTMLInputElement).checked"
          />
          <span>显示搜索图标</span>
        </label>
        <ParamField
          label="搜索图标大小"
          :modelValue="qa.searchIconScale"
          :min="0.5"
          :max="2"
          :step="0.05"
          :decimals="2"
          unit="×"
          @update:modelValue="(v) => (cfg.qa.searchIconScale = Number(v))"
        />
        <ParamField
          label="邀请/写回答整体位移"
          :modelValue="qa.navActionsOffset"
          :min="-200"
          :max="200"
          :step="1"
          unit="px"
          title="邀请回答与写回答两组一起左右移动；隐藏搜索图标时会先自动向右补位"
          @update:modelValue="(v) => (cfg.qa.navActionsOffset = Number(v))"
        />
        <ParamField
          label="邀请与写回答间距"
          :modelValue="qa.navActionsGap"
          :min="0"
          :max="200"
          :step="1"
          unit="px"
          title="邀请回答文字右缘到写回答图标左缘的距离"
          @update:modelValue="(v) => (cfg.qa.navActionsGap = Number(v))"
        />
        <div v-if="!qa.showSearchIcon" class="field-hint">
          已隐藏搜索图标：两组已自动向右补位，可用「整体位移」微调。
        </div>
      </div>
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
      <span class="color-label">顶部文字颜色</span>
      <input
        class="tone-picker"
        type="color"
        :value="cfg.qa.headerTitleColor || (theme === 'dark' ? '#EDEDED' : '#181818')"
        title="问题标题、作者昵称、状态栏时间与导航返回/搜索图标；留空跟随主题"
        @input="cfg.qa.headerTitleColor = ($event.target as HTMLInputElement).value"
      />
      <button class="btn sm ghost" type="button" @click="cfg.qa.headerTitleColor = ''">清除</button>
      <span class="color-label">次要文字</span>
      <input
        class="tone-picker"
        type="color"
        :value="cfg.qa.secondaryColor || (theme === 'dark' ? '#8B919C' : '#95949A')"
        title="作者签名与赞同行；留空跟随主题"
        @input="cfg.qa.secondaryColor = ($event.target as HTMLInputElement).value"
      />
      <button class="btn sm ghost" type="button" @click="cfg.qa.secondaryColor = ''">清除</button>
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

.nav-icon-block {
  margin-left: 20px;
  padding-left: 8px;
  border-left: 2px solid var(--border);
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
