<script setup lang="ts">
/** 文字参数：字体、字号、行高、间距、对齐、可用区边距。 */

import { computed, ref } from 'vue'
import { useAppStore } from '../../stores/config'
import FontPicker from '../FontPicker.vue'
import ParamField from '../ui/ParamField.vue'
import EyedropperButton from '../ui/EyedropperButton.vue'
import ParamSection from './ParamSection.vue'
import TextStyleDialog from '../TextStyleDialog.vue'

const props = withDefaults(defineProps<{ mode?: 'text' | 'forum' | 'chat' | 'qa' }>(), { mode: 'text' })

/** 对话模式的字号/行高/间距由「对话」分区独立控制，这里只保留字体选择 */
const isChat = computed(() => props.mode === 'chat')
const store = useAppStore()
const cfg = store.cfg

const showFonts = ref(false)
const showStyleDialog = ref(false)

const TEXT_ALIGNS = [
  { value: 'left', label: '左对齐' },
  { value: 'justify', label: '两端对齐' },
  { value: 'center', label: '居中' },
]

const WEIGHTS = [
  { value: 300, label: '细体 300' },
  { value: 400, label: '常规 400' },
  { value: 500, label: '中等 500' },
  { value: 700, label: '加粗 700' },
]

const ALIGNS = [
  { value: 'left', label: '左对齐' },
  { value: 'justify', label: '两端对齐' },
  { value: 'center', label: '居中' },
]

const fontLabel = computed(() => cfg.text.fontFamily || '未选择')

/** 当前生效字号（可能因张数约束与设定值不同） */
const appliedHint = computed(() => {
  const applied = store.diag?.applied
  if (!applied) return ''
  if (Math.abs(applied.fontSize - cfg.text.fontSize) < 0.5) return ''
  return `受张数约束影响，实际使用 ${applied.fontSize}px`
})
</script>

<template>
  <ParamSection title="文字" :badge="`${cfg.text.fontSize}px`">
    <button
      v-if="props.mode === 'text'"
      class="btn sm mb8"
      type="button"
      @click="showStyleDialog = true"
    >
      文字样式…
    </button>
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
      v-if="!isChat"
      label="字号"
      :modelValue="cfg.text.fontSize"
      :min="16"
      :max="200"
      unit="px"
      @update:modelValue="(v) => (cfg.text.fontSize = Number(v))"
    />
    <div v-if="!isChat && appliedHint" class="field-hint">{{ appliedHint }}</div>

    <ParamField
      label="字重"
      type="select"
      :modelValue="cfg.text.fontWeight"
      :options="WEIGHTS"
      @update:modelValue="(v) => (cfg.text.fontWeight = Number(v))"
    />
    <div v-if="props.mode === 'forum'" class="field">
      <div class="field-label">正文颜色</div>
      <div class="field-control forum-color-row">
        <input
          type="color"
          :value="cfg.forum.textColor || '#121212'"
          @input="cfg.forum.textColor = ($event.target as HTMLInputElement).value"
        />
        <EyedropperButton @pick="(hex) => (cfg.forum.textColor = hex)" />
        <button
          v-if="cfg.forum.textColor"
          class="btn sm ghost"
          type="button"
          @click="cfg.forum.textColor = ''"
        >
          跟随主题
        </button>
      </div>
    </div>
    <ParamField
      v-if="props.mode === 'text'"
      label="文字颜色"
      type="color"
      :modelValue="cfg.text.color"
      @update:modelValue="(v) => (cfg.text.color = String(v))"
    />
    <ParamField
      v-if="!isChat"
      label="行高"
      :modelValue="cfg.text.lineHeightRatio"
      :min="1.2"
      :max="2.5"
      :step="0.05"
      :decimals="2"
      @update:modelValue="(v) => (cfg.text.lineHeightRatio = Number(v))"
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
      v-if="!isChat"
      label="段间距"
      :modelValue="cfg.text.paragraphSpacingRatio"
      :min="0"
      :max="2"
      :step="0.05"
      :decimals="2"
      @update:modelValue="(v) => (cfg.text.paragraphSpacingRatio = Number(v))"
    />
    <ParamField
      v-if="props.mode === 'text'"
      label="对齐方式"
      type="select"
      :modelValue="cfg.text.textAlign"
      :options="ALIGNS"
      @update:modelValue="(v) => (cfg.text.textAlign = v as 'left' | 'justify' | 'center')"
    />
    <ParamField
      v-if="!isChat"
      label="首行缩进"
      :modelValue="cfg.text.textIndent"
      :min="0"
      :max="4"
      unit="字"
      @update:modelValue="(v) => (cfg.text.textIndent = Number(v))"
    />
    <ParamField
      v-if="props.mode === 'text'"
      label="区边距"
      :modelValue="cfg.text.padding"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.text.padding = Number(v))"
    />

    <template v-if="props.mode === 'forum'">
      <ParamField
        label="上边距"
        :modelValue="cfg.forum.padding.top"
        :min="0"
        :max="400"
        unit="px"
        @update:modelValue="(v) => (cfg.forum.padding.top = Number(v))"
      />
      <ParamField
        label="右边距"
        :modelValue="cfg.forum.padding.right"
        :min="0"
        :max="400"
        unit="px"
        @update:modelValue="(v) => (cfg.forum.padding.right = Number(v))"
      />
      <ParamField
        label="下边距"
        :modelValue="cfg.forum.padding.bottom"
        :min="0"
        :max="400"
        unit="px"
        @update:modelValue="(v) => (cfg.forum.padding.bottom = Number(v))"
      />
      <ParamField
        label="左边距"
        :modelValue="cfg.forum.padding.left"
        :min="0"
        :max="400"
        unit="px"
        @update:modelValue="(v) => (cfg.forum.padding.left = Number(v))"
      />
      <template v-if="store.forumMaterial?.titles?.some((t) => t.trim())">
        <ParamField
          label="标题字号"
          :modelValue="cfg.forum.titleFontSize"
          :min="12"
          :max="400"
          unit="px"
          @update:modelValue="(v) => (cfg.forum.titleFontSize = Number(v))"
        />
        <div class="field">
          <div class="field-label">标题颜色</div>
          <div class="field-control forum-color-row">
            <input
              type="color"
              :value="cfg.forum.titleColor || '#121212'"
              @input="cfg.forum.titleColor = ($event.target as HTMLInputElement).value"
            />
            <EyedropperButton @pick="(hex) => (cfg.forum.titleColor = hex)" />
            <button
              v-if="cfg.forum.titleColor"
              class="btn sm ghost"
              type="button"
              @click="cfg.forum.titleColor = ''"
            >
              跟随正文
            </button>
          </div>
        </div>
        <ParamField
          label="标题粗体"
          type="check"
          :modelValue="cfg.forum.titleEffects.bold"
          @update:modelValue="(v) => (cfg.forum.titleEffects.bold = Boolean(v))"
        />
        <ParamField
          label="标题斜体"
          type="check"
          :modelValue="cfg.forum.titleEffects.italic"
          @update:modelValue="(v) => (cfg.forum.titleEffects.italic = Boolean(v))"
        />
        <ParamField
          label="标题下划线"
          type="check"
          :modelValue="cfg.forum.titleEffects.underline"
          @update:modelValue="(v) => (cfg.forum.titleEffects.underline = Boolean(v))"
        />
        <ParamField
          label="标题删除线"
          type="check"
          :modelValue="cfg.forum.titleEffects.strike"
          @update:modelValue="(v) => (cfg.forum.titleEffects.strike = Boolean(v))"
        />
        <ParamField
          label="标题上边距"
          :modelValue="cfg.forum.titleMarginTop"
          :min="0"
          :max="3"
          :step="0.1"
          :decimals="1"
          unit="字"
          @update:modelValue="(v) => (cfg.forum.titleMarginTop = Number(v))"
        />
        <ParamField
          label="标题下边距"
          :modelValue="cfg.forum.titleMarginBottom"
          :min="0"
          :max="3"
          :step="0.1"
          :decimals="1"
          unit="字"
          @update:modelValue="(v) => (cfg.forum.titleMarginBottom = Number(v))"
        />
        <ParamField
          label="标题间距"
          :modelValue="cfg.forum.titleGap"
          :min="0"
          :max="3"
          :step="0.1"
          :decimals="1"
          unit="字"
          @update:modelValue="(v) => (cfg.forum.titleGap = Number(v))"
        />
      </template>
      <ParamField
        label="标签字号"
        :modelValue="cfg.forum.siteFontSize"
        :min="8"
        :max="100"
        unit="px"
        @update:modelValue="(v) => (cfg.forum.siteFontSize = Number(v))"
      />
      <div class="field">
        <div class="field-label">标签颜色</div>
        <div class="field-control forum-color-row">
          <input
            type="color"
            :value="cfg.forum.siteColor || '#0066FF'"
            @input="cfg.forum.siteColor = ($event.target as HTMLInputElement).value"
          />
          <EyedropperButton @pick="(hex) => (cfg.forum.siteColor = hex)" />
          <button
            v-if="cfg.forum.siteColor"
            class="btn sm ghost"
            type="button"
            @click="cfg.forum.siteColor = ''"
          >
            跟随主题
          </button>
        </div>
      </div>
      <ParamField
        label="标签斜体"
        type="check"
        :modelValue="cfg.forum.siteEffects.italic"
        @update:modelValue="(v) => (cfg.forum.siteEffects.italic = Boolean(v))"
      />
      <ParamField
        label="标签下划线"
        type="check"
        :modelValue="cfg.forum.siteEffects.underline"
        @update:modelValue="(v) => (cfg.forum.siteEffects.underline = Boolean(v))"
      />
      <ParamField
        label="标签删除线"
        type="check"
        :modelValue="cfg.forum.siteEffects.strike"
        @update:modelValue="(v) => (cfg.forum.siteEffects.strike = Boolean(v))"
      />
      <ParamField
        label="标签左右位置"
        :modelValue="cfg.forum.siteInset * 100"
        :min="0"
        :max="80"
        unit="%"
        @update:modelValue="(v) => (cfg.forum.siteInset = Number(v) / 100)"
      />
    </template>

    <ParamField
      v-if="!isChat"
      label="孤寡行保护"
      :modelValue="cfg.text.minOrphanLines"
      :min="0"
      :max="5"
      unit="行"
      @update:modelValue="(v) => (cfg.text.minOrphanLines = Number(v))"
    />

    <div v-if="props.mode === 'forum'" class="field-hint">
      论坛页：字号、行高、段距、字重、字间距、首行缩进、上下左右边距与孤寡行保护都直接生效；
      正文背景图在「编辑内容」里选择，填充与滤镜在右侧「正文背景图」区调整。
      边距只作用于正文，不移动左上角页面标签；首行缩进 0 即不缩进，标题边距仅标题非空时生效。
      多个标题时按「标题间距」上下排列，只有一个标题时该间距不生效。
      正文颜色只作用于主帖正文；标题、标签各有独立颜色，未自定义时跟随主题。
    </div>
    <div v-else-if="isChat" class="field-hint">
      对话页：这里只控制字体与字重，字号、行高、气泡与边距在下方「对话」分区调整；
      页面背景图在「编辑对话」里选择。
    </div>
    <div v-else class="field-hint">
      「区边距」是文字区到画布边缘的距离；使用圆角卡片蒙版时，背景图会在该边距之外露出。
    </div>

    <TextStyleDialog
      v-if="showStyleDialog"
      :model="cfg.text"
      title="正文文字样式"
      :aligns="TEXT_ALIGNS"
      @close="showStyleDialog = false"
    />
  </ParamSection>
</template>

<style scoped>
.forum-color-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.forum-color-row input[type='color'] {
  width: 56px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: transparent;
}
</style>
