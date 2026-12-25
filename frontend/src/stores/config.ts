import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef, watch } from 'vue'

import type {
  ChatMaterial,
  CoverItem,
  Diagnostics,
  ExportSizeEntry,
  FontEntry,
  ForumMaterial,
  Geometry,
  ImageInfo,
  MaskType,
  OutputForm,
  Page,
  PyStatus,
  QaMaterial,
  StyleConfig,
} from '../types'
import {
  CANVAS_PRESETS,
  MAX_COVERS,
  MAX_COVER_TEXTS,
  MAX_COVER_IMAGES,
  MAX_OVERLAY_ITEMS,
  defaultConfig,
  defaultCoverImage,
  defaultCoverItem,
  defaultCoverText,
  defaultCoverTextMask,
  defaultMaskOfType,
  defaultOverlayImageItem,
  defaultOverlayTextItem,
} from '../types'
import { buildLayout, type LayoutOutput } from '../core/layout'
import { computeGeometry } from '../core/layout'
import { buildForumLayout } from '../core/formLayout'
import { buildChatLayout } from '../core/chatLayout'
import { buildQaLayout } from '../core/qaLayout'
import { FontMetrics } from '../core/FontMetrics'
import { countChars } from '../core/normalizer'
import * as api from '../backend/api'
import { base64ToBlob } from '../utils/bytes'
import { sanitizeConfig } from '../utils/templateCodec'
import { ORIGINAL_STYLE, TEXT_STYLES } from '../utils/textStyle'
import { forumCharCount, normalizeForumMaterial } from '../utils/forumMaterial'
import { chatCharCount, normalizeChatMaterial } from '../utils/chatMaterial'
import { qaCharCount, normalizeQaMaterial } from '../utils/qaMaterial'
import { joinDir, renderSubfolder } from '../utils/filename'
import { notify as pushToast, type ToastKind } from '../utils/toast'
import { ensureFontLoaded, waitForFonts } from '../utils/fontLoader'
import type { BackgroundSource, RenderContext } from '../render/CanvasRenderer'
import { CanvasRenderer } from '../render/CanvasRenderer'
import { exportPages, exportSinglePage } from '../render/exporters'

/**
 * 应用状态编排：参数 → 重排 → 预览。
 *
 * 参数变更一律走「防抖 → 重排 → 发布布局树」的链路，界面组件只消费
 * 布局树与诊断信息，不参与任何排版计算。
 */

// 度量用的离屏 canvas。与绘制 canvas 分离，但字体设置完全一致，
// 因此两者的 measureText 结果相同。
let measureCtx: CanvasRenderingContext2D | null = null
let metrics: FontMetrics | null = null

/**
 * 历史分组用的同步原文哈希。
 *
 * 用 cyrb53 变体 + 原文长度，避免为每次分组走异步 SHA；
 * 64 位空间足以区分不同小说，长度一并参与可进一步降低碰撞概率。
 */
function hashSourceText(input: string): string {
  const text = input || ''
  let h1 = 0xdeadbeef ^ text.length
  let h2 = 0x41c6ce57 ^ text.length
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const high = (h2 >>> 0).toString(16).padStart(8, '0')
  const low = (h1 >>> 0).toString(16).padStart(8, '0')
  return `${high}${low}-${text.length.toString(36)}`
}

function getMetrics(): FontMetrics {
  if (!metrics) {
    const canvas = document.createElement('canvas')
    canvas.width = 8
    canvas.height = 8
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建字体度量上下文')
    measureCtx = ctx
    metrics = new FontMetrics(ctx)
  }
  return metrics
}

export const useAppStore = defineStore('app', () => {
  // ------------------------------------------------------------ 配置

  const cfg = reactive<StyleConfig>(defaultConfig())

  // ------------------------------------------------------------ 输入

  /** 用户输入的原文：始终保留，优化结果不会覆盖它。 */
  const text = ref('')
  /** 当前选中的素材风格；「原文」表示不优化。 */
  const textStyle = ref(ORIGINAL_STYLE)
  /**
   * 女频细节卡：用户抽取或手写后，作为所有生成的补充事实。
   * 只存内存，不随模板与分享码外传；换原文时清空。
   */
  const storyDetails = ref('')
  /** 各风格的优化正文与生成态；键固定，模板里可直接 v-model */
  const styleTexts = reactive<Record<string, { text: string; loading: boolean }>>(
    Object.fromEntries(TEXT_STYLES.map((s) => [s.name, { text: '', loading: false }])),
  )
  /** 真正参与排版、张数与导出的正文：选原文用原文，否则用该风格结果。 */
  const activeText = computed(() => {
    if (textStyle.value === ORIGINAL_STYLE) return text.value
    // 生成中或结果为空时回退原文，避免预览与张数闪成空白
    return styleTexts[textStyle.value]?.text || text.value
  })

  /** 输出形式：图文沿用 activeText，论坛用结构化材料另行排版。 */
  const outputForm = ref<OutputForm>('text')
  /** 各风格的论坛材料；键与 TEXT_STYLES 的 name 对齐 */
  const forumMaterials = reactive<Record<string, ForumMaterial>>({})
  /** 各风格的论坛生成态；由 ai store 写入，供界面与页数提示读取 */
  const forumLoading = reactive<Record<string, boolean>>({})
  /** 当前风格对应的论坛材料；未选论坛或还没生成时为 null */
  const forumMaterial = computed<ForumMaterial | null>(() =>
    outputForm.value === 'forum' ? (forumMaterials[textStyle.value] ?? null) : null,
  )

  /** 各风格的对话材料与生成态；键与 TEXT_STYLES 的 name 对齐 */
  const chatMaterials = reactive<Record<string, ChatMaterial>>({})
  const chatLoading = reactive<Record<string, boolean>>({})
  /** 当前风格对应的对话材料；未选对话或还没生成时为 null */
  const chatMaterial = computed<ChatMaterial | null>(() =>
    outputForm.value === 'chat' ? (chatMaterials[textStyle.value] ?? null) : null,
  )

  /** 各风格的问答材料与生成态；键与 TEXT_STYLES 的 name 对齐 */
  const qaMaterials = reactive<Record<string, QaMaterial>>({})
  const qaLoading = reactive<Record<string, boolean>>({})
  const qaMaterial = computed<QaMaterial | null>(() =>
    outputForm.value === 'qa' ? (qaMaterials[textStyle.value] ?? null) : null,
  )
  const bgPath = ref('')
  const bgName = ref('')
  const bgInfo = ref<ImageInfo | null>(null)
  const bgBitmap = shallowRef<ImageBitmap | null>(null)
  const bgError = ref('')
  /** 背景图预览用的 object URL，切换背景时需回收 */
  const bgPreviewUrl = ref('')
  /** 封面专属背景图的操作错误（与正文背景的错误分开，避免互相覆盖） */
  const coverBackgroundError = ref('')

  /**
   * 封面专属背景图的位图缓存，key 为文件绝对路径。
   *
   * 用 Map 而不是逐个 ref：同一张图可能被多张封面引用，按路径去重可以避免
   * 重复解码；替换整个 Map 引用才能触发 shallowRef 的响应式更新。
   */
  const coverImages = shallowRef<Map<string, BackgroundSource>>(new Map())

  /**
   * 引导元素图片（二维码/logo/水印）的位图缓存，结构与 coverImages 相同。
   * 多个元素可引用同一张图（如每页同一枚二维码），按路径去重。
   */
  const overlayImages = shallowRef<Map<string, BackgroundSource>>(new Map())

  /** 论坛发帖人头像（本机图片）；空表示用昵称首字兜底 */
  const forumAvatar = shallowRef<BackgroundSource | null>(null)
  /** 论坛正文背景图（本机图片）；空表示纯色主题底 */
  const forumBg = shallowRef<BackgroundSource | null>(null)

  /** 对话头像位图缓存，key 为文件绝对路径（同一张图可被多个角色引用） */
  const chatAvatarCache = shallowRef<Map<string, BackgroundSource>>(new Map())
  /** 对话页背景图（本机图片）；空表示纯色主题底 */
  const chatBg = shallowRef<BackgroundSource | null>(null)
  /** 问答页回答者头像（本机图片）；空表示用昵称首字兜底 */
  const qaAvatar = shallowRef<BackgroundSource | null>(null)
  /** 渲染用头像映射：角色名 → 位图；没解码成功的角色由渲染层用首字兜底 */
  const chatAvatars = computed<Map<string, BackgroundSource>>(() => {
    const out = new Map<string, BackgroundSource>()
    const m = chatMaterial.value
    if (!m) return out
    const cache = chatAvatarCache.value
    for (const [name, path] of Object.entries(m.avatars)) {
      const src = path ? cache.get(path) : undefined
      if (src) out.set(name, src)
    }
    return out
  })

  /** 正在生成 AI 封面的封面 id。渲染画占位图、导出据此拦截。 */
  const generatingCovers = shallowRef<Set<string>>(new Set())

  function setCoverGenerating(id: string, on: boolean): void {
    if (generatingCovers.value.has(id) === on) return
    // 整体换新 Set 才能触发 shallowRef 更新
    const next = new Set(generatingCovers.value)
    if (on) next.add(id)
    else next.delete(id)
    generatingCovers.value = next
  }

  const coverGenerating = computed(() => generatingCovers.value.size > 0)

  // ------------------------------------------------------------ 字体

  const fonts = ref<FontEntry[]>([])
  const fontsLoading = ref(false)
  const fontWarning = ref('')

  /** 外部 agent 改动的提示：配置被别的进程改过，必须让用户看见 */
  function notifyAgentChange(text: string): void {
    notify(text, 'warning', 8000)
  }

  /** 轻提示统一走 vue-toastification（utils/toast 里已挂好容器） */
  function notify(text: string, kind: ToastKind = 'info', timeout?: number): void {
    pushToast(text, kind, timeout)
  }

  // ------------------------------------------------------------ 布局结果

  const pages = shallowRef<Page[]>([])
  const diag = ref<Diagnostics | null>(null)
  const geometry = shallowRef<Geometry | null>(null)
  const layoutMessage = ref('')
  const layoutViolated = ref(false)
  const rebuilding = ref(false)
  const currentPage = ref(0)

  // ------------------------------------------------------------ 导出

  const exporting = ref(false)
  const exportDone = ref(0)
  const exportTotal = ref(0)
  const exportPhase = ref('')
  const exportError = ref('')
  const exportSuccess = ref('')
  let cancelRequested = false

  // 这些状态既被界面逻辑读取，也要作为 toast 弹出来。
  // 放在 store 里监听而不是组件里：批量队列、外部 agent 在弹窗关闭时也会触发它们。
  watch(bgError, (v) => v && notify(v, 'error'))
  watch(coverBackgroundError, (v) => v && notify(v, 'error'))
  watch(exportError, (v) => v && notify(v, 'error'))
  watch(exportSuccess, (v) => v && notify(v, 'success'))

  // ------------------------------------------------------------ 环境信息

  const py = ref<PyStatus | null>(null)
  const appVersion = ref('')
  const configDir = ref('')
  /** 文件拖拽是否注册成功。注册失败时界面上要给出提示，否则用户会以为拖拽坏了。 */
  const dragDropReady = ref(false)

  // ------------------------------------------------------------ 派生

  const charCount = computed(() => {
    if (outputForm.value === 'forum') return forumCharCount(forumMaterial.value)
    if (outputForm.value === 'chat') return chatCharCount(chatMaterial.value)
    if (outputForm.value === 'qa') return qaCharCount(qaMaterial.value)
    return countChars(activeText.value)
  })
  const totalPages = computed(() => pages.value.length)
  const current = computed<Page | null>(() => pages.value[currentPage.value] ?? null)
  const hasContent = computed(() => pages.value.length > 0)

  const geometryResolved = computed<Geometry>(
    () => geometry.value ?? computeGeometry(cfg, cfg.text.fontSize, 1),
  )

  /**
   * 配置版本号。
   *
   * 预览需要响应**任意**参数变化（包括亮度、蒙版浓度这类纯视觉参数），
   * 但 renderCtx 内部只引用了 cfg 对象本身，不会追踪其嵌套属性。
   * 因此用一个深度 watch 驱动的计数器作为显式依赖。
   */
  const cfgVersion = ref(0)

  /** 渲染上下文：所有预览与导出共用，保证像素一致。 */
  const renderCtx = computed<RenderContext>(() => {
    // 显式读取版本号，建立依赖关系
    void cfgVersion.value
    const info = bgInfo.value
    const bmp = bgBitmap.value
    return {
      cfg: cfg as StyleConfig,
      geo: geometryResolved.value,
      background:
        bmp && info ? { image: bmp, width: info.width, height: info.height } : null,
      // 封面专属背景图缓存（Map 整体替换以触发更新）
      coverImages: coverImages.value,
      // 引导元素图片缓存
      overlayImages: overlayImages.value,
      // 正在生成 AI 封面的封面（整页画占位图）
      generatingCovers: generatingCovers.value,
      // 论坛发帖人头像
      forumAvatar: forumAvatar.value,
      // 论坛正文背景图
      forumBg: forumBg.value,
      // 对话头像与对话页背景图
      chatAvatars: chatAvatars.value,
      chatBg: chatBg.value,
      // 问答页回答者头像
      qaAvatar: qaAvatar.value,
    }
  })

  let forumAvatarToken = 0

  /** 论坛头像换路径时重新解码；失败就回退首字头像，不阻断生成。 */
  async function syncForumAvatar(path: string): Promise<void> {
    const token = ++forumAvatarToken
    const prev = forumAvatar.value
    forumAvatar.value = null
    if (prev) (prev.image as ImageBitmap).close?.()

    if (path) {
      try {
        const info = await api.probeImage(path)
        if (!info) throw new Error('无法识别的头像图片')
        const b64 = await api.readFileBase64(path)
        if (!b64) throw new Error('读取头像失败')
        const bitmap = await createImageBitmap(base64ToBlob(b64, info.mime))
        if (token !== forumAvatarToken) {
          bitmap.close?.()
          return
        }
        forumAvatar.value = { image: bitmap, width: info.width, height: info.height }
      } catch {
        // 图片被删/格式不支持：保持 null，渲染层用昵称首字
      }
    }
    if (token === forumAvatarToken) cfgVersion.value++
  }

  let forumBgToken = 0

  /** 论坛正文背景换路径时重新解码；失败就退回纯色主题底。 */
  async function syncForumBg(path: string): Promise<void> {
    const token = ++forumBgToken
    const prev = forumBg.value
    forumBg.value = null
    if (prev) (prev.image as ImageBitmap).close?.()

    if (path) {
      try {
        const info = await api.probeImage(path)
        if (!info) throw new Error('无法识别的背景图片')
        const b64 = await api.readFileBase64(path)
        if (!b64) throw new Error('读取背景图失败')
        const bitmap = await createImageBitmap(base64ToBlob(b64, info.mime))
        if (token !== forumBgToken) {
          bitmap.close?.()
          return
        }
        forumBg.value = { image: bitmap, width: info.width, height: info.height }
      } catch {
        // 图片被删/格式不支持：保持 null，渲染层只画主题底色
      }
    }
    if (token === forumBgToken) cfgVersion.value++
  }

  watch(
    () => forumMaterial.value?.avatarPath ?? '',
    (path) => {
      void syncForumAvatar(path)
    },
    { immediate: true },
  )

  let qaAvatarToken = 0

  /** 问答头像换路径时重新解码；失败就回退昵称首字，不阻断生成。 */
  async function syncQaAvatar(path: string): Promise<void> {
    const token = ++qaAvatarToken
    const prev = qaAvatar.value
    qaAvatar.value = null
    if (prev) (prev.image as ImageBitmap).close?.()

    if (path) {
      try {
        const info = await api.probeImage(path)
        if (!info) throw new Error('无法识别的头像图片')
        const b64 = await api.readFileBase64(path)
        if (!b64) throw new Error('读取头像失败')
        const bitmap = await createImageBitmap(base64ToBlob(b64, info.mime))
        if (token !== qaAvatarToken) {
          bitmap.close?.()
          return
        }
        qaAvatar.value = { image: bitmap, width: info.width, height: info.height }
      } catch {
        // 图片被删/格式不支持：保持 null，渲染层用昵称首字
      }
    }
    if (token === qaAvatarToken) cfgVersion.value++
  }

  watch(
    () => qaMaterial.value?.avatarPath ?? '',
    (path) => {
      void syncQaAvatar(path)
    },
    { immediate: true },
  )

  watch(
    () => forumMaterial.value?.background?.path ?? '',
    (path) => {
      void syncForumBg(path)
    },
    { immediate: true },
  )

  let chatBgToken = 0

  /** 对话页背景图换路径时重新解码；失败就退回纯色主题底。 */
  async function syncChatBg(path: string): Promise<void> {
    const token = ++chatBgToken
    const prev = chatBg.value
    chatBg.value = null
    if (prev) (prev.image as ImageBitmap).close?.()
    if (!path) {
      if (token === chatBgToken) cfgVersion.value++
      return
    }

    try {
      const info = await api.probeImage(path)
      if (!info) throw new Error('无法识别的背景图片')
      const b64 = await api.readFileBase64(path)
      if (!b64) throw new Error('读取背景图失败')
      const bitmap = await createImageBitmap(base64ToBlob(b64, info.mime))
      if (token !== chatBgToken) {
        bitmap.close?.()
        return
      }
      chatBg.value = { image: bitmap, width: info.width, height: info.height }
    } catch {
      // 图片被删/格式不支持：保持 null，渲染层只画主题底色
    }
    if (token === chatBgToken) cfgVersion.value++
  }

  let chatAvatarToken = 0

  /**
   * 同步对话头像位图。
   *
   * 按路径去重解码：换一个角色头像不会重解其他角色的图；不再被引用的位图
   * 立即释放。解码失败的角色保持缺失，渲染层用昵称首字兜底，不中断排版。
   */
  async function syncChatAvatars(): Promise<void> {
    const m = chatMaterial.value
    const paths = new Set(
      m ? Object.values(m.avatars).filter((p): p is string => Boolean(p)) : [],
    )
    const token = ++chatAvatarToken
    const prev = chatAvatarCache.value
    const next = new Map<string, BackgroundSource>()
    for (const [path, src] of prev) {
      if (paths.has(path)) next.set(path, src)
      else (src.image as ImageBitmap).close?.()
    }
    chatAvatarCache.value = next

    const missing = [...paths].filter((p) => !next.has(p))
    await Promise.all(
      missing.map(async (path) => {
        try {
          const info = await api.probeImage(path)
          if (!info) return
          const b64 = await api.readFileBase64(path)
          if (!b64) return
          const bitmap = await createImageBitmap(base64ToBlob(b64, info.mime))
          if (token !== chatAvatarToken) {
            bitmap.close?.()
            return
          }
          const cur = chatAvatarCache.value
          cur.set(path, { image: bitmap, width: info.width, height: info.height })
          chatAvatarCache.value = new Map(cur)
        } catch {
          // 图片被删/格式不支持：留给首字头像
        }
      }),
    )
    if (token === chatAvatarToken) cfgVersion.value++
  }

  watch(
    () => chatMaterial.value?.avatars ?? {},
    () => {
      void syncChatAvatars()
    },
    { deep: true, immediate: true },
  )

  watch(
    () => chatMaterial.value?.background?.path ?? '',
    (path) => {
      void syncChatBg(path)
    },
    { immediate: true },
  )

  /** 预计张数（用于输入阶段的即时反馈）。 */
  const estimateLabel = computed(() => {
    if (charCount.value === 0) return '尚无内容'
    if (pages.value.length === 0) return `${charCount.value} 字`
    return `${charCount.value} 字 · ${pages.value.length} 张`
  })

  /** 启用中的封面数量 */
  const enabledCoverCount = computed(
    () => cfg.cover.items.filter((c) => c.enabled).length,
  )

  /**
   * 主封面标题。
   * 用于文件名模板的 {title} 变量与快速存模板时的默认命名 ——
   * 多封面场景下取第一张启用封面的**首个文本元素**作为系列代表。
   */
  const primaryCoverTitle = computed(() => {
    const first = cfg.cover.items.find((c) => c.enabled) ?? cfg.cover.items[0]
    return first?.texts?.[0]?.text?.trim() ?? ''
  })

  /** 画布上选中的封面文本元素 id（拖拽层与编辑器共享） */
  const selectedCoverTextId = ref('')

  /** 拖拽撤销快照：仅存最近一次拖拽的起点坐标 */
  const coverTextUndo = ref<{
    coverId: string
    elementId: string
    before: { x: number; y: number; placed: boolean }
  } | null>(null)

  // 导出专用的离屏 canvas（与预览 canvas 分开，避免互相干扰）
  let exportRenderer: CanvasRenderer | null = null
  function getExportRenderer(): CanvasRenderer {
    if (!exportRenderer) {
      exportRenderer = new CanvasRenderer(document.createElement('canvas'))
    }
    return exportRenderer
  }

  // ------------------------------------------------------------ 重排

  let rebuildTimer: number | null = null
  let pendingRebuild = false

  /** 防抖重排。delay 为 0 表示尽快执行。 */
  function scheduleRebuild(delay = 120): void {
    if (rebuildTimer !== null) {
      clearTimeout(rebuildTimer)
    }
    if (delay <= 0) {
      rebuildTimer = null
      void rebuild()
      return
    }
    rebuildTimer = window.setTimeout(() => {
      rebuildTimer = null
      void rebuild()
    }, delay)
  }

  /**
   * 按当前输出形式选择排版器。
   * 预览重排与多尺寸导出都必须走这里，避免两条链路各用一套口径。
   */
  function layoutFor(config: StyleConfig, m: FontMetrics): LayoutOutput {
    if (outputForm.value === 'forum') return buildForumLayout(forumMaterial.value, config, m)
    if (outputForm.value === 'chat') return buildChatLayout(chatMaterial.value, config, m)
    if (outputForm.value === 'qa') return buildQaLayout(qaMaterial.value, config, m)
    return buildLayout(activeText.value, config, m)
  }

  async function rebuild(): Promise<void> {
    // 合并并发调用：重排期间再次被触发时，结束后再跑一次即可
    if (rebuilding.value) {
      pendingRebuild = true
      return
    }
    rebuilding.value = true
    try {
      await waitForFonts()

      // 正文、封面与引导文字可能用到不同的上传字体，全部注册后再排版
      const overlayTexts = cfg.overlay.items.flatMap((i) => (i.kind === 'text' ? [i] : []))
      const userFonts = [
        cfg.text,
        ...cfg.cover.items.flatMap((c) => c.texts),
        ...overlayTexts,
      ].filter((f) => f.fontSource === 'user' && f.fontPath)
      const results = await Promise.all(
        userFonts.map((f) => ensureFontLoaded(f.fontFamily, f.fontPath)),
      )
      fontWarning.value = results.some((ok) => !ok) ? '自定义字体加载失败，已回退到系统字体' : ''

      const m = getMetrics()
      m.reset()

      const out = layoutFor(cfg as StyleConfig, m)

      pages.value = out.pages
      diag.value = out.diag
      geometry.value = out.geometry
      layoutMessage.value = out.message
      layoutViolated.value = out.violated

      if (currentPage.value >= out.pages.length) {
        currentPage.value = Math.max(0, out.pages.length - 1)
      }
    } catch (e) {
      layoutMessage.value = e instanceof Error ? e.message : String(e)
      pages.value = []
      diag.value = null
    } finally {
      rebuilding.value = false
      if (pendingRebuild) {
        pendingRebuild = false
        void rebuild()
      }
    }
  }

  // ------------------------------------------------------------ 配置持久化

  let coverSyncTimer: number | null = null

  /**
   * 延迟同步封面背景图。
   * 拖动封面参数滑块时会频繁触发配置变更，这里合并成一次，
   * 避免反复探测文件系统。
   */
  function scheduleCoverSync(delay = 260): void {
    if (coverSyncTimer !== null) clearTimeout(coverSyncTimer)
    coverSyncTimer = window.setTimeout(() => {
      coverSyncTimer = null
      void syncCoverImages()
    }, delay)
  }

  let saveTimer: number | null = null

  function scheduleSave(): void {
    if (saveTimer !== null) clearTimeout(saveTimer)
    saveTimer = window.setTimeout(() => {
      saveTimer = null
      void persist()
    }, 500)
  }

  async function persist(): Promise<void> {
    try {
      await api.saveConfig(JSON.stringify(cfg))
    } catch {
      // 保存失败不打断使用，下次变更会重试
    }
  }

  watch(
    cfg,
    () => {
      cfgVersion.value++
      scheduleRebuild()
      scheduleSave()
      scheduleCoverSync()
    },
    { deep: true },
  )

  watch(
    [activeText, outputForm, forumMaterial, chatMaterial, qaMaterial],
    () => {
      scheduleRebuild()
    },
    { deep: true },
  )

  // ------------------------------------------------------------ 初始化

  async function init(): Promise<void> {
    // 1) 载入上次配置
    try {
      const raw = await api.loadConfig()
      if (raw) {
        const saved = JSON.parse(raw) as Partial<StyleConfig>
        mergeConfig(saved)
      }
    } catch {
      // 配置损坏时静默回退到默认值，不阻塞启动
    }

    // 历史记录：从 SQLite 载入（自动迁移旧 history.json 与更早的 localStorage）
    exportHistory.value = await loadHistory()

    // 2) 环境信息
    void api.pyStatus().then((s) => {
      py.value = s
    })
    void api.getConfigDir().then((d) => {
      configDir.value = d
    })
    void api.appInfo().then((i) => {
      appVersion.value = i.version || ''
    })

    // 3) 字体列表（首次扫描较慢，异步进行）
    void loadFonts()

    // 4) 首轮排版
    await rebuild()

    // 5) 加载封面专属背景图（配置里可能存有上次使用的封面图路径）
    await syncCoverImages()

    // 6) 默认导出目录
    if (!cfg.export.dir && configDir.value) {
      cfg.export.dir = configDir.value
    }

    // 7) 旧版本配置没有新增字段（如论坛发帖人默认值）：启动后回写一次，
    //    让新字段落盘，下次启动不必依赖默认值兜底。
    scheduleSave()
  }

  /**
   * 把持久化的配置合并进当前配置。
   *
   * 走 sanitizeConfig 而不是裸 Object.assign：
   *  1. 缺失字段自动补默认值（跨版本升级时结构可能变化）
   *  2. 数值越界、枚举非法、结构损坏都能被兜住
   *  3. 封面结构从 v1 到 v2 的迁移逻辑只写了一遍，这里直接复用
   * keepLocalPaths 为 true 是因为这是本机自己的数据，封面图与输出目录的路径要保留。
   */
  function mergeConfig(
    saved: Partial<StyleConfig>,
    opts: { keepDefaultSite?: boolean } = {},
  ): void {
    try {
      const site = cfg.forum.defaultSite
      const author = cfg.forum.defaultAuthor
      const avatarPath = cfg.forum.defaultAvatarPath
      const clean = sanitizeConfig(saved, { keepLocalPaths: true })
      // 页面标签、发帖人昵称与头像是全局偏好：历史/队列恢复不能改回快照里的旧值
      if (opts.keepDefaultSite) {
        clean.forum.defaultSite = site
        clean.forum.defaultAuthor = author
        clean.forum.defaultAvatarPath = avatarPath
      }
      Object.assign(cfg, clean)
    } catch {
      // 配置损坏时保持默认值，不影响启动
    }
  }

  async function loadFonts(): Promise<void> {
    fontsLoading.value = true
    try {
      const list = await api.listFonts()
      fonts.value = list
      // 尚未选定字体时挑一个合理的默认值
      if (!cfg.text.fontFamily && list.length > 0) {
        const preferred = ['微软雅黑', 'Microsoft YaHei', '思源黑体', 'Noto Sans CJK SC', '黑体']
        const hit = list.find((f) => preferred.includes(f.family))
        const chosen = hit ?? list[0]
        cfg.text.fontFamily = chosen.family
        cfg.text.fontSource = chosen.source
        cfg.text.fontPath = chosen.source === 'user' ? chosen.path : ''
      }
    } finally {
      fontsLoading.value = false
    }
  }

  // ------------------------------------------------------------ 背景图

  async function setBackground(path: string): Promise<void> {
    bgError.value = ''
    try {
      const info = await api.probeImage(path)
      if (!info) {
        bgError.value = '无法识别的图片格式（支持 PNG / JPG / WebP / BMP / GIF）'
        return
      }
      const b64 = await api.readFileBase64(path)
      if (!b64) {
        bgError.value = '读取图片失败'
        return
      }
      const blob = base64ToBlob(b64, info.mime)
      const bitmap = await createImageBitmap(blob)

      // 释放上一张位图与预览 URL，避免内存堆积
      bgBitmap.value?.close?.()
      if (bgPreviewUrl.value) URL.revokeObjectURL(bgPreviewUrl.value)

      bgBitmap.value = bitmap
      bgPreviewUrl.value = URL.createObjectURL(blob)
      bgInfo.value = info
      bgPath.value = path
      bgName.value = info.name
      scheduleRebuild(0)
    } catch (e) {
      bgError.value = e instanceof Error ? e.message : '导入背景图失败'
    }
  }

  async function chooseBackground(): Promise<void> {
    try {
      const path = await api.pickImage()
      if (path) await setBackground(path)
    } catch (e) {
      bgError.value = e instanceof Error ? e.message : '打开图片选择对话框失败'
    }
  }

  /** 通过拖拽导入背景图（Wails 的 OnFileDrop 能拿到真实路径）。 */
  async function dropBackground(path: string): Promise<void> {
    await setBackground(path)
  }

  /** 通过拖拽导入文本。 */
  async function dropTextFile(path: string): Promise<void> {
    try {
      setSourceText(await api.readTextFile(path))
    } catch (e) {
      layoutMessage.value = e instanceof Error ? e.message : '读取文本文件失败'
    }
  }

  function clearBackground(): void {
    bgBitmap.value?.close?.()
    bgBitmap.value = null
    if (bgPreviewUrl.value) {
      URL.revokeObjectURL(bgPreviewUrl.value)
      bgPreviewUrl.value = ''
    }
    bgInfo.value = null
    bgPath.value = ''
    bgName.value = ''
    scheduleRebuild(0)
  }

  // ------------------------------------------------------------ 封面

  async function ensureCoverImage(path: string): Promise<BackgroundSource | null> {
    if (!path) return null
    const cached = coverImages.value.get(path)
    if (cached) return cached

    try {
      const info = await api.probeImage(path)
      if (!info) return null
      const b64 = await api.readFileBase64(path)
      if (!b64) return null

      const bitmap = await createImageBitmap(base64ToBlob(b64, info.mime))
      const src: BackgroundSource = { image: bitmap, width: info.width, height: info.height }

      const next = new Map(coverImages.value)
      next.set(path, src)
      coverImages.value = next
      return src
    } catch {
      return null
    }
  }

  /** 释放不再被任何封面引用的位图，避免长时间编辑后内存堆积。 */
  function pruneCoverImages(): void {
    const live = new Set<string>()
    for (const it of cfg.cover.items) {
      if (it.enabled && it.background.useOwn && it.background.path) live.add(it.background.path)
      for (const img of it.images ?? []) {
        if (img.enabled && img.path) live.add(img.path)
      }
    }

    let changed = false
    const next = new Map<string, BackgroundSource>()
    for (const [key, src] of coverImages.value) {
      if (live.has(key)) {
        next.set(key, src)
      } else {
        ;(src.image as ImageBitmap).close?.()
        changed = true
      }
    }
    if (changed) coverImages.value = next
  }

  /** 预加载所有启用封面用到的专属背景图，并同步引导元素图片的加载与回收。 */
  async function syncCoverImages(): Promise<void> {
    const coverWanted = new Set<string>()
    for (const it of cfg.cover.items) {
      if (it.enabled && it.background.useOwn && it.background.path) {
        coverWanted.add(it.background.path)
      }
      for (const img of it.images ?? []) {
        if (img.enabled && img.path) coverWanted.add(img.path)
      }
    }
    const overlayWanted = new Set<string>()
    for (const it of cfg.overlay.items) {
      if (it.enabled && it.kind === 'image' && it.path) {
        overlayWanted.add(it.path)
      }
    }

    let loaded = 0
    for (const p of coverWanted) {
      if (!coverImages.value.has(p)) {
        const src = await ensureCoverImage(p)
        if (src) loaded++
      }
    }
    for (const p of overlayWanted) {
      if (!overlayImages.value.has(p)) {
        const src = await ensureOverlayImage(p)
        if (src) loaded++
      }
    }
    pruneCoverImages()
    pruneOverlayImages()
    if (loaded > 0) scheduleRebuild(0)
  }

  /** 加载一张引导元素图片到 overlayImages 缓存（与封面图缓存互相独立）。 */
  async function ensureOverlayImage(path: string): Promise<BackgroundSource | null> {
    if (!path) return null
    const cached = overlayImages.value.get(path)
    if (cached) return cached

    try {
      const info = await api.probeImage(path)
      if (!info) return null
      const b64 = await api.readFileBase64(path)
      if (!b64) return null

      const bitmap = await createImageBitmap(base64ToBlob(b64, info.mime))
      const src: BackgroundSource = { image: bitmap, width: info.width, height: info.height }

      const next = new Map(overlayImages.value)
      next.set(path, src)
      overlayImages.value = next
      return src
    } catch {
      return null
    }
  }

  /** 释放不再被任何引导元素引用的图片位图。 */
  function pruneOverlayImages(): void {
    const live = new Set(
      cfg.overlay.items
        .filter((it) => it.enabled && it.kind === 'image' && it.path)
        .map((it) => (it as { path: string }).path),
    )

    let changed = false
    const next = new Map<string, BackgroundSource>()
    for (const [key, src] of overlayImages.value) {
      if (live.has(key)) {
        next.set(key, src)
      } else {
        ;(src.image as ImageBitmap).close?.()
        changed = true
      }
    }
    if (changed) overlayImages.value = next
  }

  function activeCover(): CoverItem | null {
    const items = cfg.cover.items
    if (items.length === 0) return null
    return items.find((it) => it.id === cfg.cover.activeId) ?? items[0]
  }

  function setActiveCover(id: string): void {
    cfg.cover.activeId = id
  }

  /** 新增封面，继承当前封面的版式设置，便于批量产出风格一致的封面。 */
  function addCover(): CoverItem | null {
    if (cfg.cover.items.length >= MAX_COVERS) {
      layoutMessage.value = `最多支持 ${MAX_COVERS} 张封面`
      return null
    }
    const base = activeCover()
    const item = defaultCoverItem(cfg.cover.items.length + 1)
    if (base) {
      // 文本样式逐元素继承（不含内容与位置：新封面重新排版）
      item.texts = base.texts.map((t) => ({
        ...JSON.parse(JSON.stringify(t)),
        id: `ctext-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        text: '',
        placed: false,
        // 蒙版开关不继承：新封面从干净状态开始
        maskEnabled: false,
      }))
      item.layout = base.layout
      item.useOwnMask = base.useOwnMask
      item.mask = JSON.parse(JSON.stringify(base.mask))
      item.background = JSON.parse(JSON.stringify(base.background))
      // 背景图不继承：新封面默认回到「沿用正文背景」，避免误用同一张图
      item.background.path = ''
      item.background.name = ''
      item.background.useOwn = false
    }
    cfg.cover.items.push(item)
    cfg.cover.activeId = item.id
    return item
  }

  /** 复制一张封面（含背景图设置），插到原封面之后。 */
  function duplicateCover(id: string): CoverItem | null {
    if (cfg.cover.items.length >= MAX_COVERS) {
      layoutMessage.value = `最多支持 ${MAX_COVERS} 张封面`
      return null
    }
    const idx = cfg.cover.items.findIndex((it) => it.id === id)
    if (idx < 0) return null

    const src = cfg.cover.items[idx]
    const copy: CoverItem = JSON.parse(JSON.stringify(src))
    copy.id = `cover-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    // 文本元素需要新的本地 id；首元素标题加「副本」便于区分
    copy.texts = src.texts.map((t) => ({
      ...t,
      id: `ctext-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    }))
    if (copy.texts[0]?.text) copy.texts[0].text = `${copy.texts[0].text} 副本`

    cfg.cover.items.splice(idx + 1, 0, copy)
    cfg.cover.activeId = copy.id
    void syncCoverImages()
    return copy
  }

  /** 删除封面。始终保留至少一张，避免界面出现空列表无法录入。 */
  function removeCover(id: string): void {
    if (cfg.cover.items.length <= 1) {
      layoutMessage.value = '至少保留一张封面'
      return
    }
    const idx = cfg.cover.items.findIndex((it) => it.id === id)
    if (idx < 0) return

    cfg.cover.items.splice(idx, 1)
    if (cfg.cover.activeId === id) {
      const next = cfg.cover.items[Math.min(idx, cfg.cover.items.length - 1)]
      cfg.cover.activeId = next.id
    }
    scheduleRebuild(0)
  }

  /** 调整封面顺序。delta 为 -1 上移、+1 下移。 */
  function moveCover(id: string, delta: number): void {
    const idx = cfg.cover.items.findIndex((it) => it.id === id)
    if (idx < 0) return
    const target = idx + delta
    if (target < 0 || target >= cfg.cover.items.length) return

    const items = cfg.cover.items
    const [moved] = items.splice(idx, 1)
    items.splice(target, 0, moved)
    scheduleRebuild(0)
  }

  /** 为某张封面选择并加载专属背景图。 */
  async function pickCoverBackground(id: string): Promise<void> {
    const cover = cfg.cover.items.find((it) => it.id === id)
    if (!cover) return

    let path = ''
    try {
      path = await api.pickImage()
    } catch (e) {
      coverBackgroundError.value = e instanceof Error ? e.message : '打开图片选择对话框失败'
      return
    }
    if (!path) return
    await setCoverBackground(id, path)
  }

  /** 直接为某张封面设置背景图（拖拽导入也走这里）。 */
  async function setCoverBackground(id: string, path: string): Promise<void> {
    const cover = cfg.cover.items.find((it) => it.id === id)
    if (!cover) return

    coverBackgroundError.value = ''
    const info = await api.probeImage(path)
    if (!info) {
      coverBackgroundError.value = '无法识别的图片格式（支持 PNG / JPG / WebP / BMP / GIF）'
      return
    }

    const src = await ensureCoverImage(path)
    if (!src) {
      coverBackgroundError.value = '读取封面背景图失败'
      return
    }

    cover.background.useOwn = true
    cover.background.path = path
    cover.background.name = info.name
    scheduleRebuild(0)
  }

  /** 让某张封面回到「沿用正文背景」。 */
  function clearCoverBackground(id: string): void {
    const cover = cfg.cover.items.find((it) => it.id === id)
    if (!cover) return
    cover.background.useOwn = false
    cover.background.path = ''
    cover.background.name = ''
    pruneCoverImages()
    scheduleRebuild(0)
  }

  /** 切换封面是否参与输出。 */
  function toggleCover(id: string): void {
    const cover = cfg.cover.items.find((it) => it.id === id)
    if (!cover) return
    cover.enabled = !cover.enabled
    void syncCoverImages()
    scheduleRebuild(0)
  }

  // ------------------------------------------------------------ 文本

  /** 换了一份原文：风格复位并丢弃旧优化结果，避免把上一份正文的素材导出。 */
  function setSourceText(next: string): void {
    text.value = next
    textStyle.value = ORIGINAL_STYLE
    storyDetails.value = ''
    for (const st of Object.values(styleTexts)) {
      st.text = ''
      st.loading = false
    }
    for (const key of Object.keys(forumMaterials)) delete forumMaterials[key]
    for (const key of Object.keys(forumLoading)) delete forumLoading[key]
    for (const key of Object.keys(chatMaterials)) delete chatMaterials[key]
    for (const key of Object.keys(chatLoading)) delete chatLoading[key]
  }

  /** 写回论坛材料（生成结果或用户编辑），替换引用以触发重排。 */
  function setForumResult(style: string, material: ForumMaterial): void {
    forumMaterials[style] = material
    scheduleRebuild(0)
  }

  /** 写回对话材料（生成结果或用户编辑），替换引用以触发重排。 */
  function setChatResult(style: string, material: ChatMaterial): void {
    chatMaterials[style] = material
    scheduleRebuild(0)
  }

  /** 写回问答材料（生成结果或用户编辑），替换引用以触发重排。 */
  function setQaResult(style: string, material: QaMaterial): void {
    qaMaterials[style] = material
    scheduleRebuild(0)
  }

  /** 写回女频细节卡；空串表示不再注入。 */
  function setStoryDetails(next: string): void {
    storyDetails.value = next
  }

  function clearText(): void {
    setSourceText('')
  }

  async function importTextFile(): Promise<void> {
    try {
      const path = await api.pickTextFile()
      if (!path) return
      setSourceText(await api.readTextFile(path))
    } catch (e) {
      layoutMessage.value = e instanceof Error ? e.message : '导入文本失败'
    }
  }

  // ------------------------------------------------------------ 画布 / 蒙版快捷操作

  function applyPreset(id: string): void {
    const preset = CANVAS_PRESETS.find((p) => p.id === id)
    if (!preset) {
      cfg.canvas.preset = 'custom'
      return
    }
    cfg.canvas.preset = preset.id
    cfg.canvas.width = preset.width
    cfg.canvas.height = preset.height
  }

  function markCustomSize(): void {
    cfg.canvas.preset = 'custom'
  }

  function switchMaskType(type: MaskType): void {
    if (cfg.mask.type === type) return
    // 记住各形态上次的参数，切回来时不会丢配置
    const previous = cfg.mask
    const next = defaultMaskOfType(type)
    if (previous && previous.type === type) {
      cfg.mask = previous
      return
    }
    cfg.mask = next
  }

  // ------------------------------------------------------------ 导出

  async function chooseOutputDir(): Promise<void> {
    try {
      const dir = await api.pickOutputDir()
      if (dir) cfg.export.dir = dir
    } catch (e) {
      exportError.value = e instanceof Error ? e.message : '打开目录选择对话框失败'
    }
  }

  /** 解析实际输出目录：配置目录 + 子目录模板（size 传入时进入 {size} 变量）。 */
  function resolveOutDir(sizeLabel?: string, bookOverride?: string): string {
    const sub = renderSubfolder(cfg.channel.subfolderPattern, {
      book: bookOverride ?? cfg.export.book,
      channel: cfg.channel.name,
      size: sizeLabel,
      date: new Date(),
    })
    return joinDir(cfg.export.dir, sub)
  }

  async function runExport(bookOverride?: string): Promise<void> {
    if (exporting.value) return
    exportError.value = ''
    exportSuccess.value = ''

    if (coverGenerating.value) {
      exportError.value = '封面生成中，如不想等待请在左侧取消生成'
      return
    }
    if (!cfg.export.dir) {
      exportError.value = '请先选择输出目录'
      return
    }
    if (pages.value.length === 0) {
      exportError.value = '没有可导出的页面，请先输入文本'
      return
    }

    exporting.value = true
    cancelRequested = false
    exportDone.value = 0
    exportTotal.value = pages.value.length
    exportPhase.value = '准备导出'

    try {
      const result = await exportPages({
        pages: pages.value,
        rc: renderCtx.value,
        renderer: getExportRenderer(),
        onProgress: (p) => {
          exportDone.value = p.done
          exportTotal.value = p.total
          exportPhase.value = p.phase
        },
        shouldCancel: () => cancelRequested,
        // 批处理队列按任务传书名，覆盖配置里的标签
        labels: bookOverride !== undefined ? { book: bookOverride } : undefined,
      })

      const outDir = result.outDir || cfg.export.dir
      if (result.cancelled) {
        exportSuccess.value = `已取消，成功导出 ${result.files.length} 张`
      } else {
        const zipNote = result.zipPath ? '，并已打包 ZIP' : ''
        exportSuccess.value = `已导出 ${result.files.length} 张到 ${outDir}${zipNote}`
        recordHistory(result.files.length, outDir, '', bookOverride)
      }
    } catch (e) {
      exportError.value = e instanceof Error ? e.message : '导出失败'
    } finally {
      exporting.value = false
      exportPhase.value = ''
    }
  }

  /**
   * 多尺寸一次导出（对应优化项 O-01）。
   *
   * 每个勾选的渠道尺寸用同一份文本与视觉参数**独立重排**——不同宽高比下
   * 分页张数可以不同，这是预期行为。所有尺寸先纯计算完布局，再统一逐张落盘，
   * 全程共用单个导出 canvas，内存策略与单尺寸导出一致。
   */
  async function runExportMultiSize(): Promise<void> {
    if (exporting.value) return
    exportError.value = ''
    exportSuccess.value = ''

    if (coverGenerating.value) {
      exportError.value = '封面生成中，如不想等待请在左侧取消生成'
      return
    }
    if (!cfg.export.dir) {
      exportError.value = '请先选择输出目录'
      return
    }
    if (outputForm.value === 'forum' && !forumMaterial.value) {
      exportError.value = '论坛素材还没生成，请先选择风格生成'
      return
    }
    if (outputForm.value === 'chat' && !chatMaterial.value) {
      exportError.value = '对话素材还没生成，请先选择风格生成'
      return
    }
    if (outputForm.value === 'qa' && !qaMaterial.value) {
      exportError.value = '问答素材还没生成，请先选择风格生成'
      return
    }
    if (!activeText.value.trim() && outputForm.value === 'text') {
      exportError.value = '没有可导出的页面，请先输入文本'
      return
    }
    if (cfg.channel.sizes.length === 0) {
      exportError.value = '请先勾选至少一个目标尺寸'
      return
    }

    exporting.value = true
    cancelRequested = false
    exportDone.value = 0
    exportPhase.value = '准备多尺寸导出'

    try {
      await waitForFonts()
      const m = getMetrics()
      m.reset()

      // 先把各尺寸的布局全部算完（core 层纯计算），拿到总张数后再统一导出
      const jobs: Array<{
        size: ExportSizeEntry
        cfg: StyleConfig
        pages: Page[]
        geo: Geometry
      }> = []
      for (const size of cfg.channel.sizes) {
        const variant = JSON.parse(JSON.stringify(cfg)) as StyleConfig
        variant.canvas.preset = 'custom'
        variant.canvas.width = size.width
        variant.canvas.height = size.height
        const out = layoutFor(variant, m)
        if (out.pages.length > 0) {
          jobs.push({ size, cfg: variant, pages: out.pages, geo: out.geometry })
        }
      }
      if (jobs.length === 0) {
        throw new Error('没有可导出的页面，请先输入文本')
      }

      const bgSource = renderCtx.value.background
      exportTotal.value = jobs.reduce((sum, j) => sum + j.pages.length, 0)

      let done = 0
      let exported = 0
      let cancelled = false
      let firstOutDir = ''

      for (const job of jobs) {
        if (cancelRequested) {
          cancelled = true
          break
        }
        const rc: RenderContext = {
          cfg: job.cfg,
          geo: job.geo,
          background: bgSource,
          coverImages: coverImages.value,
          overlayImages: overlayImages.value,
          forumAvatar: forumAvatar.value,
          forumBg: forumBg.value,
          chatAvatars: chatAvatars.value,
          chatBg: chatBg.value,
        }
        const outDir = resolveOutDir(job.size.label)
        const result = await exportPages({
          pages: job.pages,
          rc,
          renderer: getExportRenderer(),
          onProgress: (p) => {
            exportDone.value = done + p.done
            exportPhase.value = `${job.size.label} · ${p.phase}`
          },
          shouldCancel: () => cancelRequested,
          labels: { size: job.size.label },
          dirOverride: outDir,
        })
        done += job.pages.length
        exported += result.files.length
        if (!firstOutDir && result.outDir) firstOutDir = result.outDir
        if (result.cancelled) {
          cancelled = true
          break
        }
      }

      exportDone.value = done
      if (cancelled) {
        exportSuccess.value = `已取消，成功导出 ${exported} 张`
      } else {
        exportSuccess.value = `多尺寸导出完成：${jobs.length} 组共 ${exported} 张，输出于 ${firstOutDir || cfg.export.dir}`
        recordHistory(exported, firstOutDir || cfg.export.dir, jobs.map((j) => j.size.label).join('+'))
      }
    } catch (e) {
      exportError.value = e instanceof Error ? e.message : '多尺寸导出失败'
    } finally {
      exporting.value = false
      exportPhase.value = ''
    }
  }

  function cancelExport(): void {
    cancelRequested = true
  }

  async function runExportCurrent(): Promise<void> {
    const page = current.value
    if (!page) return
    exportError.value = ''
    exportSuccess.value = ''

    if (coverGenerating.value) {
      exportError.value = '封面生成中，如不想等待请在左侧取消生成'
      return
    }
    try {
      const full = await exportSinglePage(
        page,
        currentPage.value + 1,
        pages.value.length,
        renderCtx.value,
        getExportRenderer(),
      )
      exportSuccess.value = `已导出当前页：${full}`
    } catch (e) {
      exportError.value = e instanceof Error ? e.message : '导出失败'
    }
  }

  // ------------------------------------------------------------ 封面文本元素

  function findCoverText(coverId: string, elementId: string) {
    const cover = cfg.cover.items.find((c) => c.id === coverId)
    const el = cover?.texts.find((t) => t.id === elementId)
    return el ? { cover, el } : null
  }

  /** 新增一个封面文本元素（继承首个元素的样式，位置自动排布）。 */
  function addCoverText(coverId: string): void {
    const cover = cfg.cover.items.find((c) => c.id === coverId)
    if (!cover) return
    if (cover.texts.length >= MAX_COVER_TEXTS) {
      layoutMessage.value = `单张封面最多 ${MAX_COVER_TEXTS} 个文本元素`
      return
    }
    const base = cover.texts[0]
    const el = defaultCoverText({
      text: '',
      // 字体随首个元素继承，新加的一块文字与现有封面对齐
      fontFamily: base?.fontFamily ?? '',
      fontSource: base?.fontSource ?? 'system',
      fontPath: base?.fontPath ?? '',
      fontSize: base?.fontSize ?? 96,
      fontWeight: base?.fontWeight ?? 700,
      color: base?.color ?? '',
      align: base?.align ?? 'center',
      widthRatio: base?.widthRatio ?? 0.86,
      // 多元素时纵向错开，避免一上来就叠在一起
      y: Math.min(0.92, (cover.texts.length + 1) * 0.18),
      // 层级取当前最大值 + 1，新元素默认盖在最上层
      z: cover.texts.reduce((m, t) => Math.max(m, t.z), 0) + 1,
      // 蒙版样式继承首个元素，开关保持关闭（避免一加就糊住画面）
      mask: JSON.parse(JSON.stringify(base?.mask ?? defaultCoverTextMask())),
      maskEnabled: false,
    })
    cover.texts.push(el)
    selectedCoverTextId.value = el.id
    scheduleRebuild(0)
  }

  /** 添加一张封面图片：选图、记录原图宽高比、载入位图缓存。 */
  async function addCoverImage(coverId: string): Promise<void> {
    const cover = cfg.cover.items.find((c) => c.id === coverId)
    if (!cover) return
    if (cover.images.length >= MAX_COVER_IMAGES) {
      layoutMessage.value = `单张封面最多 ${MAX_COVER_IMAGES} 张图片`
      return
    }
    const path = await api.pickImage()
    if (!path) return
    const info = await api.probeImage(path)
    const name = (path.split(/[\\/]/).pop() ?? '').replace(/\.[^.]+$/, '')
    const el = defaultCoverImage({
      path,
      name,
      aspect: info && info.height > 0 ? info.width / info.height : 1,
      z: cover.images.reduce((m, it) => Math.max(m, it.z), 0) + 1,
    })
    cover.images.push(el)
    selectedCoverTextId.value = el.id
    await ensureCoverImage(path)
    scheduleRebuild(0)
  }

  function removeCoverImage(coverId: string, elementId: string): void {
    const cover = cfg.cover.items.find((c) => c.id === coverId)
    if (!cover) return
    cover.images = cover.images.filter((it) => it.id !== elementId)
    if (selectedCoverTextId.value === elementId) selectedCoverTextId.value = ''
    void syncCoverImages()
  }

  /** 拖动封面图片：写入归一化中心坐标。 */
  function moveCoverImage(coverId: string, elementId: string, x: number, y: number): void {
    const cover = cfg.cover.items.find((c) => c.id === coverId)
    const el = cover?.images.find((it) => it.id === elementId)
    if (!el) return
    el.x = x
    el.y = y
    el.placed = true
    scheduleRebuild(0)
  }

  function beginCoverImageMove(_coverId: string, elementId: string): void {
    // 图片不进入文本撤销栈，拖拽即时生效
    selectedCoverTextId.value = elementId
  }

  /** 删除一个文本元素；至少保留一个（空元素），避免封面无任何可编辑入口。 */
  function removeCoverText(coverId: string, elementId: string): void {
    const cover = cfg.cover.items.find((c) => c.id === coverId)
    if (!cover) return
    if (cover.texts.length <= 1) {
      layoutMessage.value = '至少保留一个文本元素（可清空内容）'
      return
    }
    const idx = cover.texts.findIndex((t) => t.id === elementId)
    if (idx < 0) return
    cover.texts.splice(idx, 1)
    if (selectedCoverTextId.value === elementId) selectedCoverTextId.value = ''
    scheduleRebuild(0)
  }

  /**
   * 移动封面文本元素到归一化坐标（拖拽过程中高频调用）。
   *
   * 坐标一律归一化并夹到 [0,1]；排版层还会再做一次包围盒钳制，
   * 因此这里不需要知道画布尺寸，也不怕脏数据。
   */
  function moveCoverText(coverId: string, elementId: string, x: number, y: number): void {
    const hit = findCoverText(coverId, elementId)
    if (!hit) return
    hit.el.x = Math.min(1, Math.max(0, x))
    hit.el.y = Math.min(1, Math.max(0, y))
    hit.el.placed = true
    scheduleRebuild(0)
  }

  /** 方向键微调（step 为逻辑像素，内部换算成归一化增量）。 */
  function nudgeCoverText(coverId: string, elementId: string, dxPx: number, dyPx: number): void {
    const hit = findCoverText(coverId, elementId)
    if (!hit) return
    const W = cfg.canvas.width || 1
    const H = cfg.canvas.height || 1
    moveCoverText(coverId, elementId, hit.el.x + dxPx / W, hit.el.y + dyPx / H)
  }

  /** 把元素交还给自动版式（清掉 placed 标记）。 */
  function resetCoverTextAuto(coverId: string, elementId: string): void {
    const hit = findCoverText(coverId, elementId)
    if (!hit) return
    hit.el.placed = false
    scheduleRebuild(0)
  }

  /** 垂直均分：把该封面的全部文本元素按顺序均分到安全区内的纵向区间。 */
  function distributeCoverTexts(coverId: string): void {
    const cover = cfg.cover.items.find((c) => c.id === coverId)
    if (!cover || cover.texts.length === 0) return
    const n = cover.texts.length
    cover.texts.forEach((el, i) => {
      el.placed = true
      el.y = (i + 1) / (n + 1)
    })
    scheduleRebuild(0)
  }

  /** 记录拖拽起点，供单步撤销使用。 */
  function beginCoverTextMove(coverId: string, elementId: string): void {
    const hit = findCoverText(coverId, elementId)
    if (!hit) return
    coverTextUndo.value = {
      coverId,
      elementId,
      before: { x: hit.el.x, y: hit.el.y, placed: hit.el.placed },
    }
  }

  function undoCoverTextMove(): void {
    const snap = coverTextUndo.value
    if (!snap) return
    const hit = findCoverText(snap.coverId, snap.elementId)
    if (hit) {
      hit.el.x = snap.before.x
      hit.el.y = snap.before.y
      hit.el.placed = snap.before.placed
      scheduleRebuild(0)
    }
    coverTextUndo.value = null
  }

  /** 切换某个文本的蒙版启用状态（文本图层上的独立开关）。 */
  function toggleCoverTextMask(coverId: string, elementId: string): void {
    const hit = findCoverText(coverId, elementId)
    if (!hit) return
    hit.el.maskEnabled = !hit.el.maskEnabled
    scheduleRebuild(0)
  }

  /** 调整文本层级：delta 为 +1 上移（更靠上）。 */
  function moveCoverTextLayer(coverId: string, elementId: string, delta: number): void {
    const cover = cfg.cover.items.find((c) => c.id === coverId)
    if (!cover) return
    const idx = cover.texts.findIndex((t) => t.id === elementId)
    if (idx < 0) return
    const target = Math.max(0, Math.min(cover.texts.length - 1, idx + delta))
    if (target === idx) return
    const [moved] = cover.texts.splice(idx, 1)
    cover.texts.splice(target, 0, moved)
    // 重排后按新顺序重写 z，保证叠放次序与列表顺序一致
    cover.texts.forEach((t, i) => {
      t.z = i
    })
    scheduleRebuild(0)
  }

  // ------------------------------------------------------------ 引导元素图层（N-03）

  /** 新增一个文字条引导元素（CTA / 账号名等）。 */
  function addOverlayText(): void {
    if (cfg.overlay.items.length >= MAX_OVERLAY_ITEMS) {
      layoutMessage.value = `最多 ${MAX_OVERLAY_ITEMS} 个引导元素`
      return
    }
    cfg.overlay.items.push(defaultOverlayTextItem())
  }

  /** 新增一个图片引导元素（二维码 / logo / 水印），弹出选图。 */
  async function addOverlayImage(): Promise<void> {
    if (cfg.overlay.items.length >= MAX_OVERLAY_ITEMS) {
      layoutMessage.value = `最多 ${MAX_OVERLAY_ITEMS} 个引导元素`
      return
    }
    let path = ''
    try {
      path = await api.pickImage()
    } catch (e) {
      exportError.value = e instanceof Error ? e.message : '打开图片选择对话框失败'
      return
    }
    if (!path) return

    const info = await api.probeImage(path)
    if (!info) {
      layoutMessage.value = '无法识别的图片格式'
      return
    }
    const item = defaultOverlayImageItem()
    item.path = path
    item.name = info.name
    cfg.overlay.items.push(item)
    await ensureOverlayImage(path)
    scheduleRebuild(0)
  }

  function removeOverlay(id: string): void {
    const idx = cfg.overlay.items.findIndex((it) => it.id === id)
    if (idx < 0) return
    cfg.overlay.items.splice(idx, 1)
    pruneOverlayImages()
    scheduleRebuild(0)
  }

  // ------------------------------------------------------------ 历史任务存档（N-06）

  /** 更早的版本存在 localStorage，仅用于首次启动迁移 */
  const HISTORY_STORAGE_KEY = 'textweave.history.v1'
  /** 迁移前把旧 localStorage 数据原样留一份，便于人工找回 */
  const HISTORY_LEGACY_BACKUP = 'history.localstorage.bak.json'
  const HISTORY_TEXT_LIMIT = 20000

  /** 一条历史快照：恢复一次导出所需的全部信息 */
  interface HistoryEntry {
    id: string
    /** 导出时间戳（毫秒） */
    ts: number
    /** 导出张数 */
    pages: number
    /** 尺寸标签（多尺寸导出时为组合名） */
    sizeLabel: string
    /** 实际输出目录 */
    outDir: string
    /** 任务书名 */
    book: string
    /** 渠道名 */
    channel: string
    /** 正文文本（截断存档） */
    text: string
    /** 原始输入文本：同一段原文的图文/帖子快照据此合并成一条历史 */
    sourceText?: string
    /** 原始输入全文的同步哈希；与作品名一起作为历史分组键 */
    sourceHash?: string
    /** 导出时的输出形式；旧数据缺失相当于图文 */
    form?: OutputForm
    /** 导出时选中的素材风格 */
    style?: string
    /** 论坛材料快照（仅 form==='forum'） */
    forum?: ForumMaterial
    /** 对话材料快照（仅 form==='chat'） */
    chat?: ChatMaterial
    /** 问答材料快照（仅 form==='qa'） */
    qa?: QaMaterial
    /** 背景图路径 */
    bgPath: string
    bgName: string
    /** 完整配置快照（含路径，本机数据）；旧数据可能缺失 */
    config?: StyleConfig
  }

  // 启动时由 init() 从文件载入
  const exportHistory = ref<HistoryEntry[]>([])

  function workNameOf(h: HistoryEntry): string {
    return (h.book || '').trim()
  }

  function sourceHashOf(h: HistoryEntry): string {
    return h.sourceHash || hashSourceText(h.sourceText || h.text || '')
  }

  /** 历史分组键：作品名 + 原文全文哈希；两者都相同才算同一部作品 */
  function historyKeyOf(h: HistoryEntry): string {
    return `${workNameOf(h)}\u0000${sourceHashOf(h)}`
  }

  /** 单条校验：历史快照可能来自旧 JSON 文件或手工改动，坏条目丢弃，避免列表渲染崩溃。 */
  function normalizeHistoryEntry(raw: unknown): HistoryEntry | null {
    const it = (raw ?? {}) as Partial<HistoryEntry>
    if (typeof it.id !== 'string' || !it.id) return null
    const forum = it.form === 'forum' ? normalizeForumMaterial(it.forum) : null
    const chat = it.form === 'chat' ? normalizeChatMaterial(it.chat) : null
    const qa = it.form === 'qa' ? normalizeQaMaterial(it.qa) : null
    // 材料缺失/损坏的快照退化为图文，避免复现出空白页
    const form: OutputForm = forum ? 'forum' : chat ? 'chat' : qa ? 'qa' : 'text'
    const text = typeof it.text === 'string' ? it.text.slice(0, HISTORY_TEXT_LIMIT) : ''
    // 旧数据没有 sourceText：退回当时存的正文（论坛快照存的就是原文）
    const sourceText =
      typeof it.sourceText === 'string' && it.sourceText
        ? it.sourceText.slice(0, HISTORY_TEXT_LIMIT)
        : text
    const sourceHash =
      typeof it.sourceHash === 'string' && it.sourceHash
        ? it.sourceHash
        : hashSourceText(sourceText)
    return {
      id: it.id,
      ts: typeof it.ts === 'number' && Number.isFinite(it.ts) ? it.ts : 0,
      pages: typeof it.pages === 'number' ? it.pages : 0,
      sizeLabel: typeof it.sizeLabel === 'string' ? it.sizeLabel : '',
      outDir: typeof it.outDir === 'string' ? it.outDir : '',
      book: typeof it.book === 'string' ? it.book : '',
      channel: typeof it.channel === 'string' ? it.channel : '',
      text,
      sourceText,
      sourceHash,
      form,
      style: typeof it.style === 'string' ? it.style : ORIGINAL_STYLE,
      forum: forum ?? undefined,
      chat: chat ?? undefined,
      qa: qa ?? undefined,
      bgPath: typeof it.bgPath === 'string' ? it.bgPath : '',
      bgName: typeof it.bgName === 'string' ? it.bgName : '',
      config: it.config && typeof it.config === 'object' ? it.config : undefined,
    }
  }

  function parseHistory(raw: string): HistoryEntry[] {
    if (!raw) return []
    try {
      const list = JSON.parse(raw)
      if (!Array.isArray(list)) return []
      return list
        .map(normalizeHistoryEntry)
        .filter((e): e is HistoryEntry => e !== null)
    } catch {
      return []
    }
  }

  /**
   * 载入历史：以 SQLite 为准（Go 侧已先合并旧 history.json），
   * 再把更早期 localStorage 里的历史合并写库。
   */
  async function loadHistory(): Promise<HistoryEntry[]> {
    let disk: HistoryEntry[] | null = null
    try {
      disk = parseHistory(await api.listHistory())
    } catch {
      disk = null
    }

    let legacyRaw = ''
    try {
      legacyRaw = localStorage.getItem(HISTORY_STORAGE_KEY) || ''
    } catch {
      // 隐私模式 / 禁用存储
    }
    const legacy = parseHistory(legacyRaw)
    if (disk === null) return legacy
    if (legacy.length === 0) return disk

    const byId = new Map<string, HistoryEntry>()
    for (const e of legacy) byId.set(e.id, e)
    for (const e of disk) byId.set(e.id, e) // 同 id 以库里已有数据为准
    const merged = [...byId.values()].sort((a, b) => b.ts - a.ts)

    try {
      await api.importHistoryEntries(JSON.stringify(merged))
      await api.writeCache(HISTORY_LEGACY_BACKUP, legacyRaw)
      localStorage.removeItem(HISTORY_STORAGE_KEY)
    } catch {
      // 写库失败：旧键保留，下次启动重试
    }
    return merged
  }

  /** 单条 upsert 到 SQLite；不改动内存中的顺序。 */
  function persistEntry(entry: HistoryEntry): void {
    void api.saveHistoryEntry(entry).catch(() => {
      // 写库失败不影响导出主流程，下次变更会重试
    })
  }

  function removeEntriesFromDB(ids: string[]): void {
    void api.deleteHistoryEntries(ids).catch(() => {})
  }

  /**
   * 历史分组：作品名 + 原文全文哈希都相同的图文/帖子快照合成一条。
   * 进入记录后再分形式复现，避免同一部作品出现两条。
   */
  const historyGroups = computed(() => {
    const map = new Map<string, HistoryEntry[]>()
    for (const h of exportHistory.value) {
      const key = historyKeyOf(h)
      const list = map.get(key)
      if (list) list.push(h)
      else map.set(key, [h])
    }
    return [...map.entries()].map(([key, entries]) => ({ key, entries }))
  })

  /** 论坛帖子生成成功后存档，历史记录里可直接复现这份材料。 */
  function recordForumGeneration(style: string, material: ForumMaterial): void {
    const sourceText = text.value.slice(0, HISTORY_TEXT_LIMIT)
    const sourceHash = hashSourceText(text.value)
    const entry: HistoryEntry = {
      id: `his-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
      // 生成记录没有导出张数/目录，列表里按「论坛帖子」展示
      pages: 0,
      sizeLabel: '',
      outDir: '',
      book: cfg.export.book,
      channel: cfg.channel.name,
      text: sourceText,
      sourceText,
      sourceHash,
      form: 'forum',
      style,
      forum: JSON.parse(JSON.stringify(material)) as ForumMaterial,
      bgPath: bgPath.value,
      bgName: bgName.value,
      config: sanitizeConfig(JSON.parse(JSON.stringify(cfg)), { keepLocalPaths: true }),
    }
    // 同一作品 + 同一风格只保留最新一次生成快照，避免历史里堆重复项
    const key = historyKeyOf(entry)
    const same = exportHistory.value.find(
      (h) =>
        h.form === 'forum' &&
        !h.outDir &&
        h.style === style &&
        historyKeyOf(h) === key,
    )
    exportHistory.value = [
      entry,
      ...exportHistory.value.filter((h) => !same || h.id !== same.id),
    ]
    if (same) removeEntriesFromDB([same.id])
    persistEntry(entry)
  }

  /** 对话生成成功后存档，历史记录里可直接复现这份材料。 */
  function recordChatGeneration(style: string, material: ChatMaterial): void {
    const sourceText = text.value.slice(0, HISTORY_TEXT_LIMIT)
    const sourceHash = hashSourceText(text.value)
    const entry: HistoryEntry = {
      id: `his-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
      pages: 0,
      sizeLabel: '',
      outDir: '',
      book: cfg.export.book,
      channel: cfg.channel.name,
      text: sourceText,
      sourceText,
      sourceHash,
      form: 'chat',
      style,
      chat: JSON.parse(JSON.stringify(material)) as ChatMaterial,
      bgPath: bgPath.value,
      bgName: bgName.value,
      config: sanitizeConfig(JSON.parse(JSON.stringify(cfg)), { keepLocalPaths: true }),
    }
    // 同一作品 + 同一风格只保留最新一次生成快照
    const key = historyKeyOf(entry)
    const same = exportHistory.value.find(
      (h) =>
        h.form === 'chat' &&
        !h.outDir &&
        h.style === style &&
        historyKeyOf(h) === key,
    )
    exportHistory.value = [
      entry,
      ...exportHistory.value.filter((h) => !same || h.id !== same.id),
    ]
    if (same) removeEntriesFromDB([same.id])
    persistEntry(entry)
  }

  /**
   * 对话材料改动后更新历史快照（编辑器里的即时修改也会走到这里）；
   * 没有生成记录时补一条，避免用户改了内容却在历史里找不到。
   */
  function updateChatHistory(style: string, material: ChatMaterial): void {
    const book = cfg.export.book.trim()
    const sourceHash = hashSourceText(text.value)
    const idx = exportHistory.value.findIndex(
      (h) =>
        h.form === 'chat' &&
        h.style === style &&
        !h.outDir &&
        workNameOf(h) === book &&
        sourceHashOf(h) === sourceHash,
    )
    if (idx < 0) {
      recordChatGeneration(style, material)
      return
    }
    const entry = exportHistory.value[idx]
    const updated: HistoryEntry = {
      ...entry,
      chat: JSON.parse(JSON.stringify(material)) as ChatMaterial,
    }
    exportHistory.value = exportHistory.value.map((h, i) => (i === idx ? updated : h))
    persistEntry(updated)
  }

  let chatHistoryTimer: number | undefined
  watch(
    chatMaterial,
    (m) => {
      if (!m) return
      if (chatHistoryTimer !== undefined) clearTimeout(chatHistoryTimer)
      chatHistoryTimer = window.setTimeout(() => {
        chatHistoryTimer = undefined
        const current = chatMaterial.value
        if (current) updateChatHistory(textStyle.value, current)
      }, 600)
    },
    { deep: true },
  )

  /** 问答素材生成成功后存档，历史记录里可直接复现这份材料。 */
  function recordQaGeneration(style: string, material: QaMaterial): void {
    const sourceText = text.value.slice(0, HISTORY_TEXT_LIMIT)
    const sourceHash = hashSourceText(text.value)
    const entry: HistoryEntry = {
      id: `his-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
      pages: 0,
      sizeLabel: '',
      outDir: '',
      book: cfg.export.book,
      channel: cfg.channel.name,
      text: sourceText,
      sourceText,
      sourceHash,
      form: 'qa',
      style,
      qa: JSON.parse(JSON.stringify(material)) as QaMaterial,
      bgPath: bgPath.value,
      bgName: bgName.value,
      config: sanitizeConfig(JSON.parse(JSON.stringify(cfg)), { keepLocalPaths: true }),
    }
    const key = historyKeyOf(entry)
    const same = exportHistory.value.find(
      (h) =>
        h.form === 'qa' &&
        !h.outDir &&
        h.style === style &&
        historyKeyOf(h) === key,
    )
    exportHistory.value = [
      entry,
      ...exportHistory.value.filter((h) => !same || h.id !== same.id),
    ]
    if (same) removeEntriesFromDB([same.id])
    persistEntry(entry)
  }

  /** 问答材料改动后回写历史快照；没有生成记录时补一条。 */
  function updateQaHistory(style: string, material: QaMaterial): void {
    const book = cfg.export.book.trim()
    const sourceHash = hashSourceText(text.value)
    const idx = exportHistory.value.findIndex(
      (h) =>
        h.form === 'qa' &&
        h.style === style &&
        !h.outDir &&
        workNameOf(h) === book &&
        sourceHashOf(h) === sourceHash,
    )
    if (idx < 0) {
      recordQaGeneration(style, material)
      return
    }
    const entry = exportHistory.value[idx]
    const updated: HistoryEntry = {
      ...entry,
      qa: JSON.parse(JSON.stringify(material)) as QaMaterial,
    }
    exportHistory.value = exportHistory.value.map((h, i) => (i === idx ? updated : h))
    persistEntry(updated)
  }

  let qaHistoryTimer: number | undefined
  watch(
    qaMaterial,
    (m) => {
      if (!m) return
      if (qaHistoryTimer !== undefined) clearTimeout(qaHistoryTimer)
      qaHistoryTimer = window.setTimeout(() => {
        qaHistoryTimer = undefined
        const current = qaMaterial.value
        if (current) updateQaHistory(textStyle.value, current)
      }, 600)
    },
    { deep: true },
  )

  /**
   * 编辑保存后更新这次的生成快照（只动没有导出目录的生成记录），
   * 让后来补生成的书评也能在历史里复现；没有生成记录时补一条。
   */
  function updateForumHistory(style: string, material: ForumMaterial): void {
    const book = cfg.export.book.trim()
    const sourceHash = hashSourceText(text.value)
    const idx = exportHistory.value.findIndex(
      (h) =>
        h.form === 'forum' &&
        h.style === style &&
        !h.outDir &&
        workNameOf(h) === book &&
        sourceHashOf(h) === sourceHash,
    )
    if (idx < 0) {
      recordForumGeneration(style, material)
      return
    }
    const entry = exportHistory.value[idx]
    const updated: HistoryEntry = {
      ...entry,
      forum: JSON.parse(JSON.stringify(material)) as ForumMaterial,
    }
    exportHistory.value = exportHistory.value.map((h, i) => (i === idx ? updated : h))
    persistEntry(updated)
  }

  /** 材料改动后自动回写历史快照（包括右侧背景图参数与编辑器里的即时修改）。 */
  let forumHistoryTimer: number | undefined
  watch(
    forumMaterial,
    (m) => {
      if (!m) return
      if (forumHistoryTimer !== undefined) clearTimeout(forumHistoryTimer)
      forumHistoryTimer = window.setTimeout(() => {
        forumHistoryTimer = undefined
        const current = forumMaterial.value
        if (current) updateForumHistory(textStyle.value, current)
      }, 600)
    },
    { deep: true },
  )

  /** 导出成功后记录一条快照（供「历史记录」一键复现）。 */
  function recordHistory(pages: number, outDir: string, sizeLabel = '', bookOverride?: string): void {
    const entry: HistoryEntry = {
      id: `his-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
      pages,
      sizeLabel,
      outDir,
      book: bookOverride ?? cfg.export.book,
      channel: cfg.channel.name,
      form: outputForm.value,
      style: textStyle.value,
      // 存的是这次真正导出的正文（可能是优化结果），恢复时才能复现；
      // 论坛 / 对话快照存原文，材料单独存，恢复后才能继续重新生成
      text: (outputForm.value === 'text' ? activeText.value : text.value).slice(
        0,
        HISTORY_TEXT_LIMIT,
      ),
      // 分组键用作品名 + 原文全文哈希：图文即使用了风格改写，也能和同源帖子合并
      sourceText: text.value.slice(0, HISTORY_TEXT_LIMIT),
      sourceHash: hashSourceText(text.value),
      forum:
        outputForm.value === 'forum' && forumMaterial.value
          ? (JSON.parse(JSON.stringify(forumMaterial.value)) as ForumMaterial)
          : undefined,
      chat:
        outputForm.value === 'chat' && chatMaterial.value
          ? (JSON.parse(JSON.stringify(chatMaterial.value)) as ChatMaterial)
          : undefined,
      qa:
        outputForm.value === 'qa' && qaMaterial.value
          ? (JSON.parse(JSON.stringify(qaMaterial.value)) as QaMaterial)
          : undefined,
      bgPath: bgPath.value,
      bgName: bgName.value,
      // 快照含封面图/字体路径：本机数据，复现时免去重选
      config: sanitizeConfig(JSON.parse(JSON.stringify(cfg)), { keepLocalPaths: true }),
    }
    // 同一分钟内完全相同的导出不重复记录（微调重导场景）；
    // 队列里同名任务若样式不同，配置比对不相等，仍各记一条
    const configKey = JSON.stringify(entry.config)
    const dup = exportHistory.value.find(
      (h) =>
        (h.form ?? 'text') === (entry.form ?? 'text') &&
        h.book === entry.book &&
        h.text === entry.text &&
        h.bgPath === entry.bgPath &&
        entry.ts - h.ts < 60_000 &&
        JSON.stringify(h.config) === configKey,
    )
    if (dup) return
    exportHistory.value = [entry, ...exportHistory.value]
    persistEntry(entry)
  }

  /** 恢复一条历史快照：配置 + 文本 + 背景图一并回到工作区。 */
  async function restoreHistory(id: string): Promise<void> {
    const entry = exportHistory.value.find((h) => h.id === id)
    if (!entry) return
    if (entry.config) {
      mergeConfig(JSON.parse(JSON.stringify(entry.config)), { keepDefaultSite: true })
    }
    // 快照里已经是当时导出的正文，按原文恢复，避免被当前风格缓存劫持
    setSourceText(entry.text)
    outputForm.value = entry.form ?? 'text'
    textStyle.value = entry.style ?? ORIGINAL_STYLE
    if (entry.form === 'forum' && entry.forum) {
      forumMaterials[entry.style ?? ORIGINAL_STYLE] = entry.forum
    }
    if (entry.form === 'chat' && entry.chat) {
      chatMaterials[entry.style ?? ORIGINAL_STYLE] = entry.chat
    }
    if (entry.form === 'qa' && entry.qa) {
      qaMaterials[entry.style ?? ORIGINAL_STYLE] = entry.qa
    }
    if (entry.bgPath) {
      await setBackground(entry.bgPath)
    } else {
      scheduleRebuild(0)
    }
    exportSuccess.value = `已恢复历史任务（${formatTime(entry.ts)}），请核对后导出`
  }

  function removeHistory(id: string): void {
    exportHistory.value = exportHistory.value.filter((h) => h.id !== id)
    removeEntriesFromDB([id])
  }

  /** 删除一条分组下的全部快照（图文 + 帖子），一次落库。 */
  function removeHistoryGroup(ids: string[]): void {
    const set = new Set(ids)
    exportHistory.value = exportHistory.value.filter((h) => !set.has(h.id))
    removeEntriesFromDB(ids)
  }

  function clearHistory(): void {
    exportHistory.value = []
    void api.clearHistoryEntries().catch(() => {})
  }

  function formatTime(ts: number): string {
    const d = new Date(ts)
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
  }

  // ------------------------------------------------------------ 字体管理

  /** 导入字体文件。applyToBody=false 时只返回结果，由调用方决定作用位置（封面字体）。 */
  async function chooseAndImportFont(applyToBody = true): Promise<FontEntry | null> {
    fontWarning.value = ''
    let src = ''
    try {
      src = await api.pickFontFile()
    } catch (e) {
      fontWarning.value = e instanceof Error ? e.message : '打开字体选择对话框失败'
      return null
    }
    if (!src) return null
    try {
      const entry = await api.importFont(src)
      if (!entry) return null
      await loadFonts()
      if (applyToBody) {
        cfg.text.fontFamily = entry.family
        cfg.text.fontSource = 'user'
        cfg.text.fontPath = entry.path
        scheduleRebuild(0)
      }
      return entry
    } catch (e) {
      fontWarning.value = e instanceof Error ? e.message : '字体导入失败'
      return null
    }
  }

  async function deleteFont(path: string): Promise<void> {
    try {
      await api.removeFont(path)
      if (cfg.text.fontPath === path) {
        cfg.text.fontSource = 'system'
        cfg.text.fontPath = ''
      }
      await loadFonts()
      scheduleRebuild(0)
    } catch (e) {
      fontWarning.value = e instanceof Error ? e.message : '字体移除失败'
    }
  }

  function selectFont(family: string, source: 'system' | 'user', path: string): void {
    cfg.text.fontFamily = family
    cfg.text.fontSource = source
    cfg.text.fontPath = source === 'user' ? path : ''
    scheduleRebuild(0)
  }

  // ------------------------------------------------------------ 重置

  function resetConfig(): void {
    // 页面标签、发帖人昵称与头像是全局偏好，不随参数重置
    const site = cfg.forum.defaultSite
    const author = cfg.forum.defaultAuthor
    const avatarPath = cfg.forum.defaultAvatarPath
    Object.assign(cfg, defaultConfig())
    cfg.forum.defaultSite = site
    cfg.forum.defaultAuthor = author
    cfg.forum.defaultAvatarPath = avatarPath
    scheduleRebuild(0)
  }

  /**
   * 把模板指定的字体解析到本机可用的字体上。
   *
   * 模板可能在别人机器上创建，指定的字体本机未必存在；直接套用会渲染出满屏方块。
   * 因此逐级回退：同名系统字体 → 同名用户字体 → 当前字体 → 字体列表首项。
   * 返回 true 表示发生了回退。
   */
  function resolveTemplateFont(target: StyleConfig['text']): boolean {
    const list = fonts.value
    // 字体列表尚未扫描完成时不做判断，避免把用户原本可用的字体误替换掉
    if (list.length === 0) return false

    const hit = list.find((f) => f.family === target.fontFamily)
    if (hit) {
      target.fontSource = hit.source
      target.fontPath = hit.source === 'user' ? hit.path : ''
      return false
    }

    const current = list.find((f) => f.family === cfg.text.fontFamily)
    const fallback = current ?? list[0]
    target.fontFamily = fallback.family
    target.fontSource = fallback.source
    target.fontPath = fallback.source === 'user' ? fallback.path : ''
    return true
  }

  /**
   * 应用一份模板配置。
   *
   * 两处刻意保留本机现状：
   *   - 输出目录：模板里的路径是别人的机器路径，套用后会导出失败；
   *   - 字体路径由 resolveTemplateFont 重新解析。
   *
   * keepLocalPaths 为 true：模板来自本机模板库时，封面专属背景图的路径应当保留，
   * 否则同一台机器上套用自己的模板还要重新选一遍图。
   * 从分享码导入的配置已经在解码阶段剥掉了路径，这里传 true 也不会带进来外部路径。
   */
  function applyTemplate(next: StyleConfig): { fontFallback: boolean } {
    const sanitized = sanitizeConfig(next, { keepLocalPaths: true })
    sanitized.export.dir = cfg.export.dir
    // 页面标签、发帖人昵称与头像是本机偏好，套用模板不改变它们
    sanitized.forum.defaultSite = cfg.forum.defaultSite
    sanitized.forum.defaultAuthor = cfg.forum.defaultAuthor
    sanitized.forum.defaultAvatarPath = cfg.forum.defaultAvatarPath
    const fontFallback = resolveTemplateFont(sanitized.text)

    const before = new Set(
      cfg.cover.items.map((c) => c.background.path).filter(Boolean),
    )

    Object.assign(cfg, sanitized)

    // 模板可能带来新的封面背景图，预加载它们
    const after = cfg.cover.items
      .filter((c) => c.enabled && c.background.useOwn && c.background.path)
      .map((c) => c.background.path)
    if (after.some((p) => !before.has(p))) {
      void syncCoverImages()
    }

    scheduleRebuild(0)
    return { fontFallback }
  }

  /** 截取当前配置作为模板快照，剔除输出目录但保留封面图路径。 */
  function snapshotConfig(): StyleConfig {
    const snap = sanitizeConfig(JSON.parse(JSON.stringify(cfg)), { keepLocalPaths: true })
    snap.export.dir = ''
    return snap
  }

  /** 在系统文件管理器中定位到指定路径。 */
  async function showInFolder(path: string): Promise<void> {
    if (!path) return
    try {
      await api.revealInFolder(path)
    } catch {
      // 定位失败不弹出错误，避免打断导出后的正常流程
    }
  }

  return {
    // 配置
    cfg,
    // 输入
    text,
    activeText,
    textStyle,
    storyDetails,
    setStoryDetails,
    styleTexts,
    outputForm,
    forumMaterials,
    forumMaterial,
    forumLoading,
    setForumResult,
    chatMaterials,
    chatMaterial,
    chatLoading,
    setChatResult,
    qaMaterials,
    qaMaterial,
    qaLoading,
    setQaResult,
    bgPath,
    bgName,
    bgInfo,
    bgBitmap,
    bgError,
    bgPreviewUrl,
    // 字体
    fonts,
    fontsLoading,
    fontWarning,
    // 提示（vue-toastification）
    notifyAgentChange,
    notify,
    // 布局
    pages,
    diag,
    geometry,
    geometryResolved,
    layoutMessage,
    layoutViolated,
    rebuilding,
    currentPage,
    totalPages,
    current,
    hasContent,
    charCount,
    estimateLabel,
    enabledCoverCount,
    primaryCoverTitle,
    renderCtx,
    // 导出
    exporting,
    exportDone,
    exportTotal,
    exportPhase,
    exportError,
    exportSuccess,
    // 环境
    py,
    appVersion,
    configDir,
    dragDropReady,
    // 动作
    init,
    rebuild,
    scheduleRebuild,
    // 供队列「复现任务」复用：与历史任务恢复走同一套净化 + 合并
    mergeConfig,
    setBackground,
    chooseBackground,
    dropBackground,
    dropTextFile,
    clearBackground,
    // 封面
    coverImages,
    coverBackgroundError,
    // AI 封面生成中的封面
    generatingCovers,
    setCoverGenerating,
    coverGenerating,
    activeCover,
    setActiveCover,
    addCover,
    duplicateCover,
    removeCover,
    moveCover,
    toggleCover,
    // 封面文本元素（拖拽定位）
    selectedCoverTextId,
    coverTextUndo,
    addCoverText,
    addCoverImage,
    removeCoverImage,
    moveCoverImage,
    beginCoverImageMove,
    removeCoverText,
    toggleCoverTextMask,
    moveCoverTextLayer,
    moveCoverText,
    nudgeCoverText,
    resetCoverTextAuto,
    distributeCoverTexts,
    beginCoverTextMove,
    undoCoverTextMove,
    pickCoverBackground,
    setCoverBackground,
    clearCoverBackground,
    importTextFile,
    clearText,
    setSourceText,
    applyPreset,
    markCustomSize,
    switchMaskType,
    chooseOutputDir,
    runExport,
    runExportMultiSize,
    cancelExport,
    runExportCurrent,
    // 引导元素（N-03）
    overlayImages,
    addOverlayText,
    addOverlayImage,
    removeOverlay,
    // 历史任务（N-06）
    exportHistory,
    historyGroups,
    restoreHistory,
    recordForumGeneration,
    updateForumHistory,
    recordChatGeneration,
    updateChatHistory,
    recordQaGeneration,
    updateQaHistory,
    removeHistory,
    removeHistoryGroup,
    clearHistory,
    chooseAndImportFont,
    deleteFont,
    selectFont,
    loadFonts,
    resetConfig,
    showInFolder,
    applyTemplate,
    snapshotConfig,
  }
})
