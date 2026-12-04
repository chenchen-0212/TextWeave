<script setup lang="ts">
/** 屏幕吸管按钮：环境不支持时整体不渲染。 */
import { ref } from 'vue'
import { canPickScreenColor, pickScreenColor } from '../../utils/pickColor'

const emit = defineEmits<{ pick: [hex: string] }>()
const supported = canPickScreenColor()
const busy = ref(false)

async function onClick(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const hex = await pickScreenColor()
    if (hex) emit('pick', hex)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <button
    v-if="supported"
    class="btn sm ghost"
    type="button"
    title="从屏幕吸取颜色"
    :disabled="busy"
    @click="onClick"
  >
    {{ busy ? '取色中…' : '吸管' }}
  </button>
</template>
