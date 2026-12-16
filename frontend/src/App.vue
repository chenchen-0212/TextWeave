<script setup lang="ts">
/**
 * 文织 TextWeave · 应用外壳
 *
 * 三栏布局：左侧输入 → 中间预览 → 右侧参数。
 * 参数与输入的任何变更都会触发防抖重排，界面组件只消费布局结果。
 */

import { onBeforeUnmount, onMounted } from 'vue'
import { useAppStore } from './stores/config'
import * as api from './backend/api'
import { installAgentHost } from './backend/agentHost'

import ToolBar from './components/ToolBar.vue'
import StatusBar from './components/StatusBar.vue'
import InputPanel from './components/InputPanel.vue'
import PreviewPane from './components/PreviewPane.vue'
import ThumbnailStrip from './components/ThumbnailStrip.vue'

import CanvasParams from './components/params/CanvasParams.vue'
import CoverCanvasParams from './components/params/CoverCanvasParams.vue'
import BackgroundParams from './components/params/BackgroundParams.vue'
import MaskParams from './components/params/MaskParams.vue'
import TextParams from './components/params/TextParams.vue'
import ChatParams from './components/params/ChatParams.vue'
import QaParams from './components/params/QaParams.vue'
import ForumColorParams from './components/params/ForumColorParams.vue'
import ConstraintParams from './components/params/ConstraintParams.vue'
import CoverParams from './components/params/CoverParams.vue'
import OverlayParams from './components/params/OverlayParams.vue'
import ExportParams from './components/params/ExportParams.vue'
import TemplateParams from './components/params/TemplateParams.vue'

const store = useAppStore()

const IMAGE_EXT = /\.(png|jpe?g|webp|bmp|gif)$/i
const TEXT_EXT = /\.(txt|md|markdown|text)$/i

/**
 * 全局文件拖拽导入。
 *
 * 用 Wails 的 OnFileDrop 而非 HTML5 drop 事件：浏览器安全模型下拿不到真实
 * 文件路径，而渲染背景图必须要有路径。拖到窗口任意位置都会触发。
 *
 * 分流规则：
 *   1. 落点在标了 data-drop="cover-bg" 的区域 → 设为当前封面的专属背景图
 *   2. 图片 → 正文背景图
 *   3. 文本 → 正文
 */
function onFilesDropped(x: number, y: number, paths: string[]): void {
  const coverZone = hitCoverZone(x, y)
  const coverId = store.cfg.cover.activeId

  for (const p of paths) {
    if (TEXT_EXT.test(p)) {
      void store.dropTextFile(p)
      continue
    }
    // 论坛帖子的输出是白底知乎页，背景图不参与渲染，直接拒绝拖入
    if (store.outputForm === 'forum') {
      store.notify('论坛帖子模式不使用背景图', 'info')
      continue
    }
    // 问答页同样是固定构图的截图版式，底色在「问答版式」里选，不用背景图
    if (store.outputForm === 'qa') {
      store.notify('问答模式不使用背景图，底色请在「问答版式」里选', 'info')
      continue
    }
    if (coverZone && store.activeCover() && IMAGE_EXT.test(p)) {
      void store.setCoverBackground(coverId, p)
      continue
    }
    if (IMAGE_EXT.test(p)) void store.dropBackground(p)
  }
}

/** 判断拖拽落点是否在封面背景图投放区内 */
function hitCoverZone(x: number, y: number): boolean {
  try {
    const el = document.elementFromPoint(x, y) as HTMLElement | null
    return Boolean(el?.closest('[data-drop="cover-bg"]'))
  } catch {
    return false
  }
}

/** 本地控制口的指令执行侧（外部 agent 加任务 / 查队列） */
let offAgentHost: (() => void) | null = null

onMounted(() => {
  void store.init()
  // 以 Go 侧注入的开关为准判断拖放是否真的可用，注册结果会反映到状态栏
  void api.registerFileDrop(onFilesDropped).then((ok) => {
    store.dragDropReady = ok
  })
  offAgentHost = installAgentHost()
})

onBeforeUnmount(() => {
  api.unregisterFileDrop()
  offAgentHost?.()
})
</script>

<template>
  <div class="app-shell">
    <ToolBar />

    <div class="app-body">
      <!-- 左：输入（任务队列在工具栏弹窗中） -->
      <div class="pane">
        <InputPanel />
      </div>

      <!-- 中：预览 + 缩略图条 -->
      <div class="pane preview-pane">
        <PreviewPane />
        <ThumbnailStrip />
      </div>

      <!-- 右：参数面板 -->
      <div class="pane">
        <div class="pane-scroll">
          <CanvasParams />
          <CoverCanvasParams />
          <BackgroundParams v-if="store.outputForm === 'text'" />
          <BackgroundParams
            v-else-if="store.outputForm === 'forum' && store.forumMaterial?.background.path"
            title="正文背景图"
            :target="store.forumMaterial?.background"
          />
          <BackgroundParams
            v-else-if="store.outputForm === 'chat' && store.chatMaterial?.background.path"
            title="对话背景图"
            :target="store.chatMaterial?.background"
          />
          <ForumColorParams v-if="store.outputForm === 'forum'" />
          <MaskParams v-if="store.outputForm === 'text'" />
          <TextParams v-if="store.outputForm !== 'qa'" :mode="store.outputForm" />
          <ChatParams v-if="store.outputForm === 'chat'" />
          <QaParams v-if="store.outputForm === 'qa'" />
          <ConstraintParams v-if="store.outputForm === 'text'" />
          <CoverParams />
          <OverlayParams />
          <ExportParams />
          <TemplateParams />
        </div>
      </div>
    </div>

    <StatusBar />
  </div>
</template>
