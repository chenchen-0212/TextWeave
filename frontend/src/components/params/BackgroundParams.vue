<script setup lang="ts">
/**
 * 背景图参数（对应决策 D-09：手动调参，不做自动分析）。
 *
 * 同一张背景图在所有页使用完全相同的目标矩形与滤镜，这是系列视觉一致性的前提。
 */

import { computed } from 'vue'
import { useAppStore } from '../../stores/config'
import ParamField from '../ui/ParamField.vue'
import ParamSection from './ParamSection.vue'
import type { BackgroundConfig } from '../../types'

const props = withDefaults(
  defineProps<{ target?: BackgroundConfig; title?: string }>(),
  { title: '背景图' },
)
const store = useAppStore()
const cfg = store.cfg

/** target 用于论坛正文背景；不传时编辑图文的全局背景 */
const bg = computed(() => props.target ?? cfg.background)

function resetOffset(): void {
  bg.value.offsetX = 0
  bg.value.offsetY = 0
}

const FILL_MODES = [
  { value: 'cover', label: '填充裁剪' },
  { value: 'contain', label: '完整显示' },
  { value: 'stretch', label: '拉伸' },
]
</script>

<template>
  <ParamSection :title="props.title">
    <ParamField
      label="填充方式"
      type="select"
      :modelValue="bg.fillMode"
      :options="FILL_MODES"
      @update:modelValue="(v) => (bg.fillMode = v as 'cover' | 'contain' | 'stretch')"
    />
    <ParamField
      label="亮度"
      :modelValue="bg.brightness"
      :min="0.3"
      :max="2"
      :step="0.01"
      :decimals="2"
      @update:modelValue="(v) => (bg.brightness = Number(v))"
    />
    <ParamField
      label="对比度"
      :modelValue="bg.contrast"
      :min="0.3"
      :max="2"
      :step="0.01"
      :decimals="2"
      @update:modelValue="(v) => (bg.contrast = Number(v))"
    />
    <ParamField
      label="饱和度"
      :modelValue="bg.saturate"
      :min="0"
      :max="2"
      :step="0.01"
      :decimals="2"
      @update:modelValue="(v) => (bg.saturate = Number(v))"
    />
    <ParamField
      label="模糊"
      :modelValue="bg.blur"
      :min="0"
      :max="40"
      :step="1"
      unit="px"
      @update:modelValue="(v) => (bg.blur = Number(v))"
    />
    <ParamField
      label="暗角"
      :modelValue="bg.vignette"
      :min="0"
      :max="1"
      :step="0.01"
      :decimals="2"
      @update:modelValue="(v) => (bg.vignette = Number(v))"
    />

    <div class="field">
      <div class="field-label">取景微调</div>
      <div class="field-control">
        <button
          class="btn sm ghost"
          type="button"
          title="恢复默认"
          @click="resetOffset"
        >
          重置
        </button>
      </div>
    </div>
    <ParamField
      label="水平偏移"
      :modelValue="bg.offsetX"
      :min="-1"
      :max="1"
      :step="0.01"
      :decimals="2"
      @update:modelValue="(v) => (bg.offsetX = Number(v))"
    />
    <ParamField
      label="垂直偏移"
      :modelValue="bg.offsetY"
      :min="-1"
      :max="1"
      :step="0.01"
      :decimals="2"
      @update:modelValue="(v) => (bg.offsetY = Number(v))"
    />

    <div class="field-hint">
      取景微调只在「填充裁剪」模式下生效，用于主体偏离画面中心时把构图挪回来。
    </div>
  </ParamSection>
</template>
