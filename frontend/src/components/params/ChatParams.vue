<script setup lang="ts">
/** 对话版式参数：气泡几何、配色、元信息显隐与页面框架开关。 */

import { useAppStore } from '../../stores/config'
import { CHAT_AVATAR_ALIGNS, CHAT_INPUT_STATES, CHAT_INPUT_STYLES, CHAT_MODES, type ChatAvatarAlign, type ChatInputState, type ChatInputStyle, type ChatMode } from '../../types'
import ParamField from '../ui/ParamField.vue'
import EyedropperButton from '../ui/EyedropperButton.vue'
import ParamSection from './ParamSection.vue'

const store = useAppStore()
const cfg = store.cfg

/** 只列布尔开关；分开定义是为了让赋值落在正确的字段类型上 */
type ToggleKey =
  | 'showAvatar'
  | 'showName'
  | 'showTime'
  | 'showRead'
  | 'showTitleBar'
  | 'showStatusBar'
  | 'showInputBar'

/** ParamField 的 options 需要可变数组，这里拷一份而不是直接传只读常量 */
const INPUT_STATES = CHAT_INPUT_STATES.map((s) => ({ value: s.value, label: s.label }))
const INPUT_STYLES = CHAT_INPUT_STYLES.map((s) => ({ value: s.value, label: s.label }))
const MODES = CHAT_MODES.map((s) => ({ value: s.value, label: s.label }))
const AVATAR_ALIGNS = CHAT_AVATAR_ALIGNS.map((s) => ({ value: s.value, label: s.label }))

const TOGGLES: ReadonlyArray<{ key: ToggleKey; label: string; hint: string }> = [
  { key: 'showAvatar', label: '头像', hint: '关闭后气泡占满整行宽度' },
  { key: 'showName', label: '昵称', hint: '同一人连发时只显示第一条' },
  { key: 'showTime', label: '时间戳', hint: '消息自带时间才显示' },
  { key: 'showRead', label: '已读', hint: '只标在本人最后一条' },
  { key: 'showTitleBar', label: '会话标题栏', hint: '顶部标题与返回箭头' },
  { key: 'showStatusBar', label: '状态栏', hint: '顶部时间与信号示意' },
  { key: 'showInputBar', label: '输入条', hint: '底部装饰性输入框' },
]

function setColor(
  key:
    | 'selfBubble'
    | 'selfText'
    | 'otherBubble'
    | 'otherText'
    | 'systemBubble'
    | 'systemText'
    | 'titleColor',
  v: string,
): void {
  cfg.chat[key] = v
}

function setToggle(key: ToggleKey, on: boolean): void {
  cfg.chat[key] = on
}
</script>

<template>
  <ParamSection title="对话" :badge="`${cfg.chat.fontSize}px`">
    <ParamField
      label="对话模式"
      type="select"
      :modelValue="cfg.chat.mode"
      :options="MODES"
      @update:modelValue="(v) => (cfg.chat.mode = v as ChatMode)"
    />
    <ParamField
      label="字号"
      :modelValue="cfg.chat.fontSize"
      :min="12"
      :max="200"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.fontSize = Number(v))"
    />
    <ParamField
      label="行高"
      :modelValue="cfg.chat.lineHeightRatio"
      :min="1.1"
      :max="2.5"
      :step="0.05"
      :decimals="2"
      @update:modelValue="(v) => (cfg.chat.lineHeightRatio = Number(v))"
    />
    <ParamField
      label="气泡圆角"
      :modelValue="cfg.chat.bubbleRadius"
      :min="0"
      :max="200"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.bubbleRadius = Number(v))"
    />
    <ParamField
      label="尾巴长度"
      :modelValue="cfg.chat.tailLength"
      :min="0"
      :max="150"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.tailLength = Number(v))"
    />
    <ParamField
      label="尾巴上下位置"
      :modelValue="cfg.chat.tailOffset"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.tailOffset = Number(v))"
    />
    <ParamField
      label="气泡左右内边距"
      :modelValue="cfg.chat.bubblePadX"
      :min="0"
      :max="200"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.bubblePadX = Number(v))"
    />
    <ParamField
      label="气泡上下内边距"
      :modelValue="cfg.chat.bubblePadY"
      :min="0"
      :max="200"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.bubblePadY = Number(v))"
    />
    <ParamField
      label="气泡最大宽度"
      :modelValue="cfg.chat.bubbleMaxWidth * 100"
      :min="30"
      :max="95"
      unit="%"
      @update:modelValue="(v) => (cfg.chat.bubbleMaxWidth = Number(v) / 100)"
    />
    <ParamField
      label="消息间距"
      :modelValue="cfg.chat.gapRatio"
      :min="0"
      :max="3"
      :step="0.1"
      :decimals="1"
      unit="字"
      @update:modelValue="(v) => (cfg.chat.gapRatio = Number(v))"
    />

    <div class="field">
      <div class="field-label">本人气泡</div>
      <div class="field-control color-row">
        <input
          type="color"
          :value="cfg.chat.selfBubble || '#0B84FF'"
          @input="setColor('selfBubble', ($event.target as HTMLInputElement).value)"
        />
        <EyedropperButton @pick="(hex) => (cfg.chat.selfBubble = hex)" />
        <button
          v-if="cfg.chat.selfBubble"
          class="btn sm ghost"
          type="button"
          @click="cfg.chat.selfBubble = ''"
        >
          跟随主题
        </button>
      </div>
    </div>
    <div class="field">
      <div class="field-label">本人文字</div>
      <div class="field-control color-row">
        <input
          type="color"
          :value="cfg.chat.selfText || '#FFFFFF'"
          @input="setColor('selfText', ($event.target as HTMLInputElement).value)"
        />
        <EyedropperButton @pick="(hex) => (cfg.chat.selfText = hex)" />
        <button
          v-if="cfg.chat.selfText"
          class="btn sm ghost"
          type="button"
          @click="cfg.chat.selfText = ''"
        >
          跟随主题
        </button>
      </div>
    </div>
    <div class="field">
      <div class="field-label">对方气泡</div>
      <div class="field-control color-row">
        <input
          type="color"
          :value="cfg.chat.otherBubble || '#E9EDF2'"
          @input="setColor('otherBubble', ($event.target as HTMLInputElement).value)"
        />
        <EyedropperButton @pick="(hex) => (cfg.chat.otherBubble = hex)" />
        <button
          v-if="cfg.chat.otherBubble"
          class="btn sm ghost"
          type="button"
          @click="cfg.chat.otherBubble = ''"
        >
          跟随主题
        </button>
      </div>
    </div>
    <div class="field">
      <div class="field-label">对方文字</div>
      <div class="field-control color-row">
        <input
          type="color"
          :value="cfg.chat.otherText || '#121212'"
          @input="setColor('otherText', ($event.target as HTMLInputElement).value)"
        />
        <EyedropperButton @pick="(hex) => (cfg.chat.otherText = hex)" />
        <button
          v-if="cfg.chat.otherText"
          class="btn sm ghost"
          type="button"
          @click="cfg.chat.otherText = ''"
        >
          跟随主题
        </button>
      </div>
    </div>
    <div class="field">
      <div class="field-label">系统气泡</div>
      <div class="field-control color-row">
        <input
          type="color"
          :value="cfg.chat.systemBubble || '#6B7280'"
          @input="setColor('systemBubble', ($event.target as HTMLInputElement).value)"
        />
        <EyedropperButton @pick="(hex) => (cfg.chat.systemBubble = hex)" />
        <button
          v-if="cfg.chat.systemBubble"
          class="btn sm ghost"
          type="button"
          @click="cfg.chat.systemBubble = ''"
        >
          跟随主题
        </button>
      </div>
    </div>
    <div class="field">
      <div class="field-label">系统文字</div>
      <div class="field-control color-row">
        <input
          type="color"
          :value="cfg.chat.systemText || '#FFFFFF'"
          @input="setColor('systemText', ($event.target as HTMLInputElement).value)"
        />
        <EyedropperButton @pick="(hex) => (cfg.chat.systemText = hex)" />
        <button
          v-if="cfg.chat.systemText"
          class="btn sm ghost"
          type="button"
          @click="cfg.chat.systemText = ''"
        >
          跟随主题
        </button>
      </div>
    </div>
    <ParamField
      label="系统气泡圆角"
      :modelValue="cfg.chat.systemBubbleRadius"
      :min="0"
      :max="200"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.systemBubbleRadius = Number(v))"
    />
    <ParamField
      label="系统气泡水平位置"
      :modelValue="cfg.chat.systemOffsetX"
      :min="-400"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.systemOffsetX = Number(v))"
    />

    <template v-if="cfg.chat.showInputBar">
      <ParamField
        label="输入框样式"
        type="select"
        :modelValue="cfg.chat.inputStyle"
        :options="INPUT_STYLES"
        @update:modelValue="(v) => (cfg.chat.inputStyle = v as ChatInputStyle)"
      />
      <ParamField
        v-if="cfg.chat.inputStyle === 'qq'"
        label="输入框行数"
        :modelValue="cfg.chat.inputLines"
        :min="1"
        :max="4"
        unit="行"
        @update:modelValue="(v) => (cfg.chat.inputLines = Number(v))"
      />
      <ParamField
        v-if="cfg.chat.inputStyle !== 'none'"
        label="输入框状态"
        type="select"
        :modelValue="cfg.chat.inputState"
        :options="INPUT_STATES"
        @update:modelValue="(v) => (cfg.chat.inputState = v as ChatInputState)"
      />
    </template>

    <ParamField
      label="头像尺寸"
      :modelValue="cfg.chat.avatarSize"
      :min="24"
      :max="200"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.avatarSize = Number(v))"
    />
    <ParamField
      label="头像间距"
      :modelValue="cfg.chat.avatarGap"
      :min="0"
      :max="200"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.avatarGap = Number(v))"
    />
    <ParamField
      label="头像对齐"
      type="select"
      :modelValue="cfg.chat.avatarAlign"
      :options="AVATAR_ALIGNS"
      @update:modelValue="(v) => (cfg.chat.avatarAlign = v as ChatAvatarAlign)"
    />
    <ParamField
      label="标题字号"
      :modelValue="cfg.chat.titleFontSize"
      :min="12"
      :max="120"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.titleFontSize = Number(v))"
    />
    <div class="field">
      <div class="field-label">标题颜色</div>
      <div class="field-control color-row">
        <input
          type="color"
          :value="cfg.chat.titleColor || '#121212'"
          @input="setColor('titleColor', ($event.target as HTMLInputElement).value)"
        />
        <EyedropperButton @pick="(hex) => (cfg.chat.titleColor = hex)" />
        <button
          v-if="cfg.chat.titleColor"
          class="btn sm ghost"
          type="button"
          @click="cfg.chat.titleColor = ''"
        >
          跟随主题
        </button>
      </div>
    </div>

    <div class="toggle-list">
      <label v-for="t in TOGGLES" :key="t.key" class="toggle-row" :title="t.hint">
        <input
          type="checkbox"
          :checked="cfg.chat[t.key]"
          @change="setToggle(t.key, ($event.target as HTMLInputElement).checked)"
        />
        {{ t.label }}
      </label>
    </div>

    <ParamField
      label="上边距"
      :modelValue="cfg.chat.padding.top"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.padding.top = Number(v))"
    />
    <ParamField
      label="右边距"
      :modelValue="cfg.chat.padding.right"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.padding.right = Number(v))"
    />
    <ParamField
      label="下边距"
      :modelValue="cfg.chat.padding.bottom"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.padding.bottom = Number(v))"
    />
    <ParamField
      label="左边距"
      :modelValue="cfg.chat.padding.left"
      :min="0"
      :max="400"
      unit="px"
      @update:modelValue="(v) => (cfg.chat.padding.left = Number(v))"
    />

    <div class="field-hint">
      对话页按可用高度自然分页：普通气泡整体移到下一页，只有单条高过整页时才拆行并标注「续」。
      标题栏、状态栏与输入条都参与可用高度计算，开关切换后立即重排。
    </div>
  </ParamSection>
</template>

<style scoped>
.color-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.color-row input[type='color'] {
  width: 56px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: transparent;
}

.toggle-list {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 10px;
  margin: 8px 0;
}

.toggle-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-2);
  cursor: pointer;
}
</style>
