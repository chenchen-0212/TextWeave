<script setup lang="ts">
/**
 * 通用「文字样式」弹窗：正文文字与封面文本共用同一套字段。
 *
 * 直接修改传入的 model（响应式对象），所以正文与封面各自的配置都会实时生效。
 * 排列模式、换行宽度、蒙版等封面专属项仍留在封面编辑器里，不放进本弹窗。
 */

import type { FontEntry, FontSource } from '../types'
import FontPicker from './FontPicker.vue'
import ParamField from './ui/ParamField.vue'
import EyedropperButton from './ui/EyedropperButton.vue'

export interface TextStyleModel {
  fontFamily: string
  fontSource: FontSource
  fontPath: string
  fontSize: number
  fontWeight: number
  color: string
  lineHeightRatio: number
  letterSpacing: number
  paragraphSpacingRatio: number
  textIndent: number
  textAlign: string
}

const props = defineProps<{
  model: TextStyleModel
  title?: string
  /** 可选的对齐项：正文用 左/两端/居中，封面可含右对齐 */
  aligns: ReadonlyArray<{ value: string; label: string }>
}>()

const emit = defineEmits<{ (e: 'close'): void }>()

const WEIGHTS = [
  { value: 300, label: '细体 300' },
  { value: 400, label: '常规 400' },
  { value: 500, label: '中等 500' },
  { value: 700, label: '加粗 700' },
]

function onFont(f: FontEntry): void {
  props.model.fontFamily = f.family
  props.model.fontSource = f.source
  props.model.fontPath = f.path
}
</script>

<template>
  <div class="tsd-mask" @click.self="emit('close')">
    <div class="tsd-panel" role="dialog" aria-modal="true">
      <div class="tsd-head">
        <div class="tsd-title">{{ title || '文字样式' }}</div>
        <button class="btn sm ghost" type="button" @click="emit('close')">关闭</button>
      </div>

      <div class="tsd-body">
        <div class="field">
          <div class="field-label">字体</div>
          <div class="field-control">
            <button
              class="btn sm grow"
              type="button"
              style="justify-content: space-between; overflow: hidden"
            >
              <span style="overflow: hidden; text-overflow: ellipsis">{{ model.fontFamily || '跟随正文' }}</span>
            </button>
          </div>
        </div>
        <FontPicker
          :family="model.fontFamily"
          :source="model.fontSource"
          :path="model.fontPath"
          @select="onFont"
        />

        <ParamField
          label="字号"
          :modelValue="model.fontSize"
          :min="12"
          :max="300"
          unit="px"
          @update:modelValue="(v) => (model.fontSize = Number(v))"
        />
        <ParamField
          label="字重"
          type="select"
          :modelValue="model.fontWeight"
          :options="WEIGHTS"
          @update:modelValue="(v) => (model.fontWeight = Number(v))"
        />

        <div class="field">
          <div class="field-label">文字颜色</div>
          <div class="field-control color-row">
            <input
              type="color"
              :value="model.color || '#121212'"
              @input="model.color = ($event.target as HTMLInputElement).value"
            />
            <EyedropperButton @pick="(hex) => (model.color = hex)" />
          </div>
        </div>

        <ParamField
          label="行高"
          :modelValue="model.lineHeightRatio"
          :min="0.8"
          :max="3"
          :step="0.05"
          :decimals="2"
          @update:modelValue="(v) => (model.lineHeightRatio = Number(v))"
        />
        <ParamField
          label="字间距"
          :modelValue="model.letterSpacing"
          :min="-5"
          :max="20"
          :step="0.5"
          :decimals="1"
          unit="px"
          @update:modelValue="(v) => (model.letterSpacing = Number(v))"
        />
        <ParamField
          label="段间距"
          :modelValue="model.paragraphSpacingRatio"
          :min="0"
          :max="3"
          :step="0.05"
          :decimals="2"
          @update:modelValue="(v) => (model.paragraphSpacingRatio = Number(v))"
        />
        <ParamField
          label="首行缩进"
          :modelValue="model.textIndent"
          :min="0"
          :max="10"
          unit="字"
          @update:modelValue="(v) => (model.textIndent = Number(v))"
        />
        <ParamField
          label="对齐方式"
          type="select"
          :modelValue="model.textAlign"
          :options="[...aligns]"
          @update:modelValue="(v) => (model.textAlign = String(v))"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.tsd-mask {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(0, 0, 0, 0.38);
  display: flex;
  align-items: center;
  justify-content: center;
}

.tsd-panel {
  width: min(460px, calc(100vw - 48px));
  max-height: calc(100vh - 80px);
  overflow: auto;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: var(--shadow-lg);
}

.tsd-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
  position: sticky;
  top: 0;
  background: var(--panel);
  z-index: 1;
}

.tsd-title {
  font-weight: 600;
  font-size: 14px;
}

.tsd-body {
  padding: 12px 16px 18px;
}
</style>
