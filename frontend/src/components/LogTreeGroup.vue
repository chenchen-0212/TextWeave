<script setup lang="ts">
/** AI 日志的树形分组节点：图片生成 / 帖子生成，可折叠。 */

import { ref } from 'vue'

const props = withDefaults(
  defineProps<{ title: string; count: number; defaultOpen?: boolean }>(),
  { defaultOpen: true },
)
const open = ref(props.defaultOpen)
</script>

<template>
  <div class="tree-node">
    <button class="tree-head" type="button" :aria-expanded="open" @click="open = !open">
      <span class="tree-caret" :class="{ open }">▸</span>
      <span class="tree-title">{{ title }}</span>
      <span class="tree-count">{{ count }}</span>
    </button>
    <div v-show="open" class="tree-body">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.tree-node {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tree-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-2);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}

.tree-caret {
  display: inline-block;
  font-size: 10px;
  transition: transform 0.15s ease;
}

.tree-caret.open {
  transform: rotate(90deg);
}

.tree-title {
  flex: 1;
  min-width: 0;
}

.tree-count {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--panel-sunken);
  color: var(--text-3);
  font-size: 10.5px;
  font-weight: 500;
}

.tree-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-left: 4px;
  padding-left: 12px;
  border-left: 1px solid var(--border);
}
</style>
