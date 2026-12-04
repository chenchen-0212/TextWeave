<script setup lang="ts">
/** 帖子页背景颜色：套用预设颜色模板，选中即生效。 */

import { computed } from 'vue'
import { useAppStore } from '../../stores/config'
import {
  DEFAULT_FORUM_BG,
  FORUM_BG_TEMPLATES,
  forumBgColor,
  forumPageBg,
} from '../../types'
import ParamField from '../ui/ParamField.vue'
import EyedropperButton from '../ui/EyedropperButton.vue'
import ParamSection from './ParamSection.vue'

const store = useAppStore()
const cfg = store.cfg

/** 色块按当前帖子主题取色，界面上看到的就是导出时的颜色 */
const theme = computed(() => (store.forumMaterial?.theme === 'dark' ? 'dark' : 'light'))
const current = computed(() => cfg.forum.backgroundTone)
const custom = computed(() => cfg.forum.customBg)
const currentLabel = computed(() =>
  custom.value
    ? '自定义'
    : (FORUM_BG_TEMPLATES.find((t) => t.id === current.value)?.label ?? '跟随主题'),
)
/** 跟随主题时没有叠加层，不透明度调了也看不出变化 */
const themeOnly = computed(() => !custom.value && current.value === DEFAULT_FORUM_BG)

/** 取色器显示当前生效色：没启用自定义时不要默认成黑色 */
const pickerValue = computed(
  () =>
    forumPageBg(current.value, custom.value, theme.value) ??
    (theme.value === 'dark' ? '#121212' : '#FFFFFF'),
)

/** 取色器拖动时即时写入，重排由配置的 deep watch 自动触发 */
function applyCustom(e: Event): void {
  cfg.forum.customBg = (e.target as HTMLInputElement).value
}

function clearCustom(): void {
  cfg.forum.customBg = ''
}

/** 选预设即取消自定义，保证「当前生效的只有一个」 */
function apply(id: string): void {
  cfg.forum.backgroundTone = id
  cfg.forum.customBg = ''
}

function reset(): void {
  cfg.forum.backgroundTone = DEFAULT_FORUM_BG
  cfg.forum.customBg = ''
  cfg.forum.bgAlpha = 1
}

/** 默认模板没有独立颜色，用主题自带底色预览 */
function previewOf(t: { id: string; light: string; dark: string }): string {
  return forumBgColor(t.id, theme.value) ?? (theme.value === 'dark' ? t.dark : t.light)
}
</script>

<template>
  <ParamSection title="背景颜色" :badge="currentLabel">
    <div class="tone-grid">
      <button
        v-for="t in FORUM_BG_TEMPLATES"
        :key="t.id"
        class="tone"
        :class="{ active: !custom && current === t.id }"
        type="button"
        :title="`套用「${t.label}」${t.id === DEFAULT_FORUM_BG ? '（跟随浅色/暗色主题）' : ''}`"
        @click="apply(t.id)"
      >
        <span class="tone-swatch" :style="{ background: previewOf(t) }">
          <span v-if="!custom && current === t.id" class="tone-check">✓</span>
        </span>
        <span class="tone-name">{{ t.label }}</span>
      </button>
    </div>

    <div class="custom-row">
      <span class="custom-label">自定义</span>
      <input
        class="custom-picker"
        type="color"
        :value="pickerValue"
        title="拖动取色器，帖子背景即时更新"
        @input="applyCustom"
      />
      <EyedropperButton @pick="(hex) => (cfg.forum.customBg = hex)" />
      <span class="custom-value">{{ custom ? custom.toUpperCase() : '未启用' }}</span>
      <button v-if="custom" class="btn sm ghost" type="button" @click="clearCustom">
        清除
      </button>
    </div>

    <ParamField
      label="背景不透明度 %"
      :modelValue="Math.round(cfg.forum.bgAlpha * 100)"
      :min="0"
      :max="100"
      :step="5"
      @update:modelValue="(v) => (cfg.forum.bgAlpha = Number(v) / 100)"
    />
    <div v-if="themeOnly" class="field-hint">
      当前为「跟随主题」，没有叠加层，不透明度暂无可见变化；先选模板或自定义颜色。
    </div>

    <button
      class="btn sm ghost mt8"
      type="button"
      :disabled="current === DEFAULT_FORUM_BG && !custom && cfg.forum.bgAlpha === 1"
      title="回到跟随主题的默认底色，并把不透明度恢复为 100%"
      @click="reset"
    >
      恢复默认背景
    </button>

    <div class="field-hint">
      自定义颜色优先于预设模板，选中任一预设会取消自定义。不透明度把颜色与主题底色混合，
      100% 为纯色、0% 等于完全露出主题底色（画布始终不透明，不会导出透明背景）。
      底色只改页面背景，文字、卡片与标签仍跟随浅色/暗色主题；自定义色在两种主题下共用
      同一个值，请自行确认文字对比度。配置改动会自动保存，所有帖子页共用同一底色。
      帖子若有正文背景图且铺满整页，底色会被图片盖住。
    </div>
  </ParamSection>
</template>

<style scoped>
.tone-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
  gap: 8px;
}

.tone {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  cursor: pointer;
  transition: border-color 0.15s ease, transform 0.15s ease;
}

.tone:hover {
  border-color: var(--border);
  transform: translateY(-1px);
}

.tone.active {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent) inset;
}

.tone-swatch {
  position: relative;
  width: 100%;
  height: 36px;
  border: 1px solid var(--border);
  border-radius: 6px;
}

/* 勾标用实心圆底：模板里有近黑、近白两种底色，纯色文字总有一种看不清 */
.tone-check {
  position: absolute;
  right: 4px;
  bottom: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--accent);
  color: #fff;
  font-size: 11px;
  line-height: 1;
}

.tone-name {
  font-size: 11px;
  color: var(--text-2);
  white-space: nowrap;
}

.custom-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.custom-label {
  font-size: 12px;
  color: var(--text-2);
}

.custom-picker {
  width: 56px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
}

.custom-value {
  flex: 1;
  min-width: 0;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 11px;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tone.active .tone-name {
  color: var(--text);
  font-weight: 600;
}
</style>
