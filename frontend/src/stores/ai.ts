/**
 * AI 封面生成：供应商配置 + 生成任务状态。
 *
 * 配置不走 StyleConfig（那份配置会随模板/分享码外发），而是由 Go 侧单独存
 * ai.json；这里只做内存副本与「是否配置完整」的判断。
 * 生成状态本身记在 app store 里（渲染与导出都要读），本 store 只负责编排。
 */

import { computed, reactive, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import * as api from '../backend/api'
import { useAppStore } from './config'
import { pageCanvasSize } from '../core/pageCanvas'
import { notify } from '../utils/toast'
import {
  MAX_COVERS,
  type ChatMaterial,
  type ForumComment,
  type ForumMaterial,
  type QaMaterial,
} from '../types'
import { ORIGINAL_STYLE, buildStylePrompt } from '../utils/textStyle'
import { buildForumPrompt, FORUM_REVIEW_PROMPT } from '../utils/forumPrompt'
import {
  forumCharCount,
  parseForumMaterial,
  parseForumReviews,
} from '../utils/forumMaterial'
import { buildChatPrompt } from '../utils/chatPrompt'
import { chatCharCount, parseChatMaterial } from '../utils/chatMaterial'
import { qaCharCount, parseQaMaterial } from '../utils/qaMaterial'
import { buildQaPrompt } from '../utils/qaPrompt'
import { DETAIL_PROMPT, parseStoryDetails } from '../utils/detailPrompt'

export interface AIConfig {
  llm: {
    baseUrl: string
    apiKey: string
    model: string
    systemPrompt: string
    contextLength: number
  }
  image: {
    baseUrl: string
    apiKey: string
    model: string
    quality: string
  }
  /** 文本素材优化模型：与生图提示词的 LLM 独立，可各自配不同供应商 */
  optimize: {
    baseUrl: string
    apiKey: string
    model: string
    contextLength: number
  }
}

const DEFAULT_SYSTEM_PROMPT =
  '你是资深视觉设计提示词工程师。根据用户提供的中文长文，提炼核心主题与情绪，' +
  '输出一段用于文生图模型的高质量提示词。只输出提示词本身，不要解释、不要引号，' +
  '120 字以内，包含画面主体、构图、光线、色彩与风格。'

export const QUALITY_OPTIONS = [
  { value: 'low', label: 'low' },
  { value: 'medium', label: 'medium' },
  { value: 'high', label: 'high' },
]

interface AILogBase {
  id: string
  /** 生成时间戳（毫秒） */
  ts: number
  /** 本次生成耗时（毫秒）；旧日志没有这个字段 */
  durationMs?: number
}

/** 一条生图日志：提示词、请求过去的配置（不含密钥）、落盘的图片。 */
export interface AIImageLogEntry extends AILogBase {
  kind: 'image'
  prompt: string
  endpoint: string
  model: string
  size: string
  format: string
  quality: string
  /** 生成图片的绝对路径 */
  path: string
}

export interface AIForumLogComment {
  author: string
  content: string
}

/** 一条帖子生成日志：作品标题、风格、站点、字数与生成出来的书评。 */
export interface AIForumLogEntry extends AILogBase {
  kind: 'forum'
  title: string
  style: string
  site: string
  endpoint: string
  model: string
  chars: number
  comments: AIForumLogComment[]
}

/** 一条对话生成日志：标题、风格、消息数、角色数与字数。 */
export interface AIChatLogEntry extends AILogBase {
  kind: 'chat'
  title: string
  style: string
  endpoint: string
  model: string
  chars: number
  messages: number
  characters: number
}

/** 一条问答生成日志：问题标题、风格、字数与互动数字。 */
export interface AIQaLogEntry extends AILogBase {
  kind: 'qa'
  title: string
  style: string
  endpoint: string
  model: string
  chars: number
  votes: string
}

export type AILogEntry = AIImageLogEntry | AIForumLogEntry | AIChatLogEntry | AIQaLogEntry

type AILogDraft =
  | Omit<AIImageLogEntry, 'id' | 'ts'>
  | Omit<AIForumLogEntry, 'id' | 'ts'>
  | Omit<AIChatLogEntry, 'id' | 'ts'>
  | Omit<AIQaLogEntry, 'id' | 'ts'>

/** 日志存于应用数据目录的 SQLite；超过上限丢弃最旧的 */
const LOG_LIMIT = 30

function defaultConfig(): AIConfig {
  return {
    llm: { baseUrl: '', apiKey: '', model: '', systemPrompt: DEFAULT_SYSTEM_PROMPT, contextLength: 8000 },
    image: { baseUrl: '', apiKey: '', model: '', quality: 'high' },
    optimize: { baseUrl: '', apiKey: '', model: '', contextLength: 8000 },
  }
}

export const useAIStore = defineStore('ai', () => {
  const app = useAppStore()

  const config = reactive<AIConfig>(defaultConfig())
  const configOpen = ref(false)
  const lastError = ref('')
  const saving = ref(false)
  /** 女频细节抽取的进行态；与各素材生成态分开，互不阻塞 */
  const detailsLoading = ref(false)
  /** 因配置不全被挡下的生成请求，保存配置后自动续上 */
  const pendingGenerate = ref<'cover' | 'qaCover' | null>(null)

  /** 配置/生成出错统一弹 toast（界面里不再有内联错误条） */
  watch(lastError, (v) => v && notify(v, 'error'))

  /** 生图日志（新的在前） */  const logs = ref<AILogEntry[]>([])
  /** 只读一次盘；并发调用共享同一个 promise，避免读到一半拿到空列表 */
  let logsPromise: Promise<void> | null = null

  /** 是否已经读过磁盘；没有 ai.json 也算读过（结果就是默认值） */
  let loaded = false

  function merge(raw: string): void {
    const src = JSON.parse(raw) as {
      llm?: Partial<AIConfig['llm']>
      image?: Partial<AIConfig['image']>
      optimize?: Partial<AIConfig['optimize']>
    }
    const d = defaultConfig()
    const llm = src.llm ?? {}
    const image = src.image ?? {}
    const opt = src.optimize ?? {}
    config.llm.baseUrl = String(llm.baseUrl ?? d.llm.baseUrl)
    config.llm.apiKey = String(llm.apiKey ?? d.llm.apiKey)
    config.llm.model = String(llm.model ?? d.llm.model)
    config.llm.systemPrompt = String(llm.systemPrompt ?? '') || d.llm.systemPrompt
    config.llm.contextLength = Number(llm.contextLength) > 0 ? Number(llm.contextLength) : d.llm.contextLength
    config.image.baseUrl = String(image.baseUrl ?? '')
    config.image.apiKey = String(image.apiKey ?? '')
    config.image.model = String(image.model ?? '')
    config.image.quality = String(image.quality ?? '') || d.image.quality
    // 旧 ai.json 没有 optimize 段：按空值处理，不影响现有封面流程
    config.optimize.baseUrl = String(opt.baseUrl ?? '')
    config.optimize.apiKey = String(opt.apiKey ?? '')
    config.optimize.model = String(opt.model ?? '')
    config.optimize.contextLength =
      Number(opt.contextLength) > 0 ? Number(opt.contextLength) : d.optimize.contextLength
  }

  async function load(): Promise<void> {
    if (loaded) return
    loaded = true
    const raw = await api.loadAIConfig()
    if (!raw) return
    try {
      merge(raw)
    } catch {
      // 文件损坏时保持默认值，用户重新填一遍即可覆盖
    }
  }

  async function save(): Promise<void> {
    saving.value = true
    try {
      await api.saveAIConfig(JSON.stringify(config))
      loaded = true
      lastError.value = ''
      app.notify('AI 配置已保存', 'success')
      if (pendingGenerate.value) {
        const pending = pendingGenerate.value
        pendingGenerate.value = null
        configOpen.value = false
        // 不 await：配置窗要立刻关掉，生成在后台继续
        void (pending === 'qaCover' ? generateQaCover() : generate())
      }
    } catch (e) {
      lastError.value = e instanceof Error ? e.message : '保存 AI 配置失败'
    } finally {
      saving.value = false
    }
  }

  /** 配置是否够用：LLM 与生图两段的地址、密钥、模型都不能缺 */
  function isComplete(): boolean {
    const l = config.llm
    const i = config.image
    return Boolean(
      l.baseUrl.trim() && l.apiKey.trim() && l.model.trim() && i.baseUrl.trim() && i.apiKey.trim() && i.model.trim(),
    )
  }

  /** 文本优化只要自己那一段配置，不要求生图模型已填 */
  function optimizeComplete(): boolean {
    const o = config.optimize
    return Boolean(o.baseUrl.trim() && o.apiKey.trim() && o.model.trim())
  }

  /** 论坛帖子体复用「文本模型」这一组连接配置 */
  function llmComplete(): boolean {
    const l = config.llm
    return Boolean(l.baseUrl.trim() && l.apiKey.trim() && l.model.trim())
  }

  /**
   * 抽取女频细节。
   *
   * 只调用一次文本模型，结果写回 app.storyDetails；失败保留上一次结果，
   * 不写空值，也不阻断后续素材生成。
   */
  async function extractDetails(): Promise<void> {
    if (detailsLoading.value) return
    const article = app.text.trim()
    if (!article) {
      lastError.value = '请先在左侧输入正文'
      return
    }

    await load()
    if (!llmComplete()) {
      lastError.value = '请先配置文本模型'
      configOpen.value = true
      return
    }

    detailsLoading.value = true
    try {
      const raw = await api.optimizeText('nvren-details', {
        article,
        prompt: DETAIL_PROMPT,
        useLlm: true,
      })
      const parsed = parseStoryDetails(raw)
      if (!parsed) throw new Error('模型没有返回可用的细节，请重试')
      app.setStoryDetails(parsed)
      app.notify('女频细节已抽取，重新生成素材后生效', 'success')
    } catch (e) {
      lastError.value = e instanceof Error ? e.message : '女频细节抽取失败'
    } finally {
      detailsLoading.value = false
    }
  }

  /**
   * 生成指定风格的素材正文。
   *
   * 已有结果且不是强制重生成时直接返回（切换风格零请求）；
   * 生成中的同风格再次点击也忽略，避免重复计费。
   */
  async function optimizeText(style: string, force = false): Promise<void> {
    if (style === ORIGINAL_STYLE) return
    const state = app.styleTexts[style]
    if (!state || state.loading) return
    if (!force && state.text) return

    const article = app.text.trim()
    if (!article) {
      lastError.value = '请先在左侧输入正文'
      return
    }
    const prompt = buildStylePrompt(style, app.storyDetails)
    if (!prompt) return

    await load()
    if (!optimizeComplete()) {
      lastError.value = '请先配置文本优化模型'
      configOpen.value = true
      return
    }

    state.loading = true
    try {
      state.text = await api.optimizeText(style, {
        article,
        prompt,
      })
      app.notify(`${style}素材已生成`, 'success')
    } catch (e) {
      // 失败保留上一次的结果，用户可以再点重新生成
      lastError.value = e instanceof Error ? e.message : '文本优化失败'
    } finally {
      state.loading = false
    }
  }

  /**
   * 生成指定风格的论坛帖子材料。
   *
   * 论坛模式下「原文」也是有效风格（只论坛化、不加侧重），因此不做原文短路。
   * 缓存与生成态都挂在 app store 上，切换形式/风格时直接复用。
   */
  async function generateForum(style: string, force = false): Promise<void> {
    if (app.forumLoading[style]) return
    if (!force && app.forumMaterials[style]) return

    const article = app.text.trim()
    if (!article) {
      lastError.value = '请先在左侧输入正文'
      return
    }

    await load()
    if (!llmComplete()) {
      lastError.value = '请先配置文本模型'
      configOpen.value = true
      return
    }

    app.forumLoading[style] = true
    const startedAt = Date.now()
    try {
      const raw = await api.optimizeText(`forum:${style}`, {
        article,
        prompt: buildForumPrompt(style, app.storyDetails),
        useLlm: true,
      })
      const durationMs = Date.now() - startedAt
      // 「原文」模式主帖逐字使用原文；默认只生成标题与主帖，不生成书评
      const parsed = parseForumMaterial(raw, style === ORIGINAL_STYLE ? article : '')
      // 模型不返回页面标签：新生成的帖子套用配置里的默认标签
      const material: ForumMaterial = {
        ...parsed,
        site: parsed.site || app.cfg.forum.defaultSite,
        // 发帖人昵称/头像走全局默认：模型输出里不带这两个字段，
        // 这里统一以「设为默认」写入的配置为准，避免模型偶发编一个昵称。
        author: app.cfg.forum.defaultAuthor ?? '匿名用户',
        avatarPath: app.cfg.forum.defaultAvatarPath ?? '',
        comments: [],
      }
      app.setForumResult(style, material)
      // 帖子生成也进历史与 AI 日志，和生图记录分开
      app.recordForumGeneration(style, material)
      recordLog({
        kind: 'forum',
        title: material.titles[0] ?? '',
        style,
        site: material.site,
        endpoint: config.llm.baseUrl,
        model: config.llm.model,
        chars: forumCharCount(material),
        comments: material.comments.map((c) => ({ author: c.author, content: c.content })),
        durationMs,
      })
      app.notify('论坛素材已生成', 'success')
    } catch (e) {
      // 解析失败/请求失败都保留上一次的材料，用户可以再点重新生成
      lastError.value = e instanceof Error ? e.message : '论坛素材生成失败'
    } finally {
      app.forumLoading[style] = false
    }
  }

  /**
   * 生成指定风格的对话材料。
   *
   * 与论坛同构：防重入、同风格缓存短路、模型未配置就拦下并打开配置弹窗。
   * 「原文」风格也调用模型——对话无法逐字复用原文，不存在原文短路。
   */
  async function generateChat(style: string, force = false): Promise<void> {
    if (app.chatLoading[style]) return
    if (!force && app.chatMaterials[style]) return

    const article = app.text.trim()
    if (!article) {
      lastError.value = '请先在左侧输入正文'
      return
    }

    await load()
    if (!llmComplete()) {
      lastError.value = '请先配置文本模型'
      configOpen.value = true
      return
    }

    app.chatLoading[style] = true
    const startedAt = Date.now()
    try {
      const raw = await api.optimizeText(`chat:${style}`, {
        article,
        prompt: buildChatPrompt(style, app.storyDetails),
        useLlm: true,
      })
      const durationMs = Date.now() - startedAt
      const material: ChatMaterial = parseChatMaterial(raw)
      app.setChatResult(style, material)
      app.recordChatGeneration(style, material)
      recordLog({
        kind: 'chat',
        title: material.title,
        style,
        endpoint: config.llm.baseUrl,
        model: config.llm.model,
        chars: chatCharCount(material),
        messages: material.messages.length,
        characters: material.characters.length,
        durationMs,
      })
      app.notify('对话素材已生成', 'success')
    } catch (e) {
      // 解析失败/请求失败都保留上一次的材料，用户可以再点重新生成
      lastError.value = e instanceof Error ? e.message : '对话素材生成失败'
    } finally {
      app.chatLoading[style] = false
    }
  }

  /**
   * 生成指定风格的问答材料。
   *
   * 与对话同构：防重入、同风格缓存短路、模型未配置就拦下并打开配置弹窗。
   * 「原文」风格仍然调用模型——正文逐字带入，模型只写问题标题与展示数字。
   */
  async function generateQa(style: string, force = false): Promise<void> {
    if (app.qaLoading[style]) return
    if (!force && app.qaMaterials[style]) return

    const article = app.text.trim()
    if (!article) {
      lastError.value = '请先在左侧输入正文'
      return
    }

    await load()
    if (!llmComplete()) {
      lastError.value = '请先配置文本模型'
      configOpen.value = true
      return
    }

    app.qaLoading[style] = true
    const startedAt = Date.now()
    try {
      const raw = await api.optimizeText(`qa:${style}`, {
        article,
        prompt: buildQaPrompt(style, app.storyDetails),
        useLlm: true,
      })
      const durationMs = Date.now() - startedAt
      // 「原文」风格：回答正文逐字用原文，模型只决定问题标题与数字
      const material: QaMaterial = parseQaMaterial(raw, style === ORIGINAL_STYLE ? article : '')
      app.setQaResult(style, material)
      app.recordQaGeneration(style, material)
      recordLog({
        kind: 'qa',
        title: material.title,
        style,
        endpoint: config.llm.baseUrl,
        model: config.llm.model,
        chars: qaCharCount(material),
        votes: material.votes,
        durationMs,
      })
      app.notify('问答素材已生成', 'success')
    } catch (e) {
      // 解析失败/请求失败都保留上一次的材料，用户可以再点重新生成
      lastError.value = e instanceof Error ? e.message : '问答素材生成失败'
    } finally {
      app.qaLoading[style] = false
    }
  }

  /**
   * 单独生成书评（编辑内容里的按钮触发）。
   * 用当前草稿的标题/正文，不写回 store；由编辑器保存时统一落盘。
   */
  async function generateForumReviews(input: {
    title: string
    post: string
  }): Promise<ForumComment[] | null> {
    const post = input.post.trim()
    const title = input.title.trim()
    if (!post) {
      lastError.value = '主帖正文为空，无法生成书评'
      return null
    }

    await load()
    if (!llmComplete()) {
      lastError.value = '请先配置文本模型'
      configOpen.value = true
      return null
    }

    try {
      const raw = await api.optimizeText('forum-reviews', {
        article: `标题：${title}\n\n正文：\n${post}`,
        prompt: FORUM_REVIEW_PROMPT,
        useLlm: true,
      })
      return parseForumReviews(raw)
    } catch (e) {
      lastError.value = e instanceof Error ? e.message : '书评生成失败'
      return null
    }
  }

  /** 编辑保存后同步 AI 日志里的书评摘要；标题被改过时按旧标题匹配不到就跳过。 */
  function updateForumLogReviews(style: string, title: string, comments: ForumComment[]): void {
    const idx = logs.value.findIndex(
      (l) => l.kind === 'forum' && l.style === style && l.title === title,
    )
    if (idx < 0) return
    const entry = logs.value[idx]
    if (entry.kind !== 'forum') return
    const next = [...logs.value]
    next[idx] = {
      ...entry,
      comments: comments.map((c) => ({ author: c.author, content: c.content })),
    }
    logs.value = next
    persistLog(next[idx])
  }

  /** 导出当前配置到用户选的文件；文件含 API Key，只应留在本机 */
  async function exportConfig(): Promise<void> {
    lastError.value = ''
    try {
      const path = await api.pickAIConfigSavePath()
      if (!path) return
      await api.writeTextFile(path, JSON.stringify(config, null, 2))
      app.notify(`AI 配置已导出到 ${path}`, 'success')
    } catch (e) {
      lastError.value = e instanceof Error ? e.message : '导出 AI 配置失败'
    }
  }

  /** 从 .json 导入配置并立即生效（缺失字段回落到默认值） */
  async function importConfig(): Promise<void> {
    lastError.value = ''
    try {
      const path = await api.pickAIConfigFile()
      if (!path) return
      const raw = await api.readTextFile(path)
      if (!raw.trim()) throw new Error('配置文件是空的')
      try {
        merge(raw)
      } catch {
        throw new Error('配置文件内容不是合法 JSON')
      }
      await save()
    } catch (e) {
      lastError.value = e instanceof Error ? e.message : '导入 AI 配置失败'
    }
  }

  const activeCoverId = computed(() => app.cfg.cover.activeId)
  const activeGenerating = computed(() => app.generatingCovers.has(activeCoverId.value))

  // ---------------------------------------------------------------- 生图日志

  /** 单条校验：日志可能来自旧 ai-log.json 迁移，坏条目丢弃，避免列表渲染崩溃。 */
  function parseLogs(raw: string): AILogEntry[] {
    if (!raw) return []
    try {
      const list = JSON.parse(raw)
      if (!Array.isArray(list)) return []
      return list
        .map((it: unknown): AILogEntry | null => {
          const e = (it ?? {}) as Record<string, unknown>
          const id = typeof e.id === 'string' && e.id ? e.id : ''
          const ts = typeof e.ts === 'number' && Number.isFinite(e.ts) ? e.ts : 0
          const durationMs =
            typeof e.durationMs === 'number' && Number.isFinite(e.durationMs)
              ? e.durationMs
              : undefined

          // 旧日志没有 kind，一律按图片生成处理
          if (e.kind === 'forum') {
            const title = typeof e.title === 'string' ? e.title : ''
            if (!title) return null
            const comments: AIForumLogComment[] = (Array.isArray(e.comments) ? e.comments : [])
              .slice(0, 30)
              .map((it) => {
                const c = (it ?? {}) as Record<string, unknown>
                return {
                  author: typeof c.author === 'string' ? c.author.slice(0, 30) : '书友',
                  content: typeof c.content === 'string' ? c.content.slice(0, 1000) : '',
                }
              })
              .filter((c) => c.content.length > 0)
            return {
              id: id || `ailog-forum-${ts}`,
              ts,
              durationMs,
              kind: 'forum',
              title,
              style: typeof e.style === 'string' ? e.style : '',
              site: typeof e.site === 'string' ? e.site : '小说',
              endpoint: typeof e.endpoint === 'string' ? e.endpoint : '',
              model: typeof e.model === 'string' ? e.model : '',
              chars: typeof e.chars === 'number' && Number.isFinite(e.chars) ? e.chars : 0,
              comments,
            }
          }

          if (e.kind === 'chat') {
            const title = typeof e.title === 'string' ? e.title : ''
            if (!title) return null
            return {
              id: id || `ailog-chat-${ts}`,
              ts,
              durationMs,
              kind: 'chat',
              title,
              style: typeof e.style === 'string' ? e.style : '',
              endpoint: typeof e.endpoint === 'string' ? e.endpoint : '',
              model: typeof e.model === 'string' ? e.model : '',
              chars: typeof e.chars === 'number' && Number.isFinite(e.chars) ? e.chars : 0,
              messages:
                typeof e.messages === 'number' && Number.isFinite(e.messages) ? e.messages : 0,
              characters:
                typeof e.characters === 'number' && Number.isFinite(e.characters)
                  ? e.characters
                  : 0,
            }
          }

          if (typeof e.path !== 'string' || !e.path) return null
          return {
            id: id || `ailog-${e.path}`,
            ts,
            durationMs,
            kind: 'image',
            prompt: typeof e.prompt === 'string' ? e.prompt : '',
            endpoint: typeof e.endpoint === 'string' ? e.endpoint : '',
            model: typeof e.model === 'string' ? e.model : '',
            size: typeof e.size === 'string' ? e.size : '',
            format: typeof e.format === 'string' ? e.format : '',
            quality: typeof e.quality === 'string' ? e.quality : '',
            path: e.path,
          }
        })
        .filter((e): e is AILogEntry => e !== null)
        .slice(0, LOG_LIMIT)
    } catch {
      return []
    }
  }

  function loadLogs(): Promise<void> {
    if (!logsPromise) {
      logsPromise = (async () => {
        try {
          logs.value = parseLogs(await api.listAILogs())
        } catch {
          logs.value = []
        }
      })()
    }
    return logsPromise
  }

  function persistLog(entry: AILogEntry): void {
    void api.saveAILog(entry).catch(() => {
      // 写库失败不影响生成，下次记录会重试
    })
  }

  function recordLog(entry: AILogDraft): void {
    const full = {
      ...entry,
      id: `ailog-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
    } as AILogEntry
    logs.value = [full, ...logs.value].slice(0, LOG_LIMIT)
    persistLog(full)
  }

  function removeLog(id: string): void {
    logs.value = logs.value.filter((l) => l.id !== id)
    void api.deleteAILog(id).catch(() => {})
  }

  function clearLogs(): void {
    logs.value = []
    void api.clearAILogs().catch(() => {})
  }

  async function generate(): Promise<void> {
    lastError.value = ''
    const article = app.text.trim()
    if (!article) {
      lastError.value = '请先在左侧输入正文'
      return
    }

    await load()
    if (!isComplete()) {
      // 配置不全：直接弹配置窗，填完保存后会自动接着生成
      pendingGenerate.value = 'cover'
      configOpen.value = true
      return
    }
    pendingGenerate.value = null
    await loadLogs()

    // 先生成一张占位封面顶上去：不动用户已有的封面，失败或取消再撤掉
    const placeholder = app.addCover()
    if (!placeholder) {
      lastError.value = `封面数量已达上限（${MAX_COVERS} 张）`
      return
    }
    const coverId = placeholder.id

    // 尺寸按封面页实际画布 × 像素倍率，与导出口径一致
    const box = pageCanvasSize(app.cfg, 'cover')
    const scale = app.cfg.canvas.scale
    const width = Math.round(box.width * scale)
    const height = Math.round(box.height * scale)
    const format = app.cfg.canvas.format
    // 日志里记的「宽x高」与实际发出去的一致（提示词里的尺寸说明由 Go 侧追加）
    const size = `${width}x${height}`
    // 请求发出去之前的配置快照：日志要记的是这一次真正用的值
    const sent = { ...config.image }

    app.setCoverGenerating(coverId, true)
    // 跳到占位封面，让用户看得见进度（封面页排在正文之前）
    const readyIdx = app.pages.findIndex((p) => p.kind === 'cover' && p.coverId === coverId)
    if (readyIdx >= 0) app.currentPage = readyIdx
    else app.currentPage = Math.max(0, app.cfg.cover.items.filter((c) => c.enabled).length - 1)

    try {
      const startedAt = Date.now()
      const res = await api.generateCover(coverId, { article, coverId, width, height, format })
      const durationMs = Date.now() - startedAt

      await app.setCoverBackground(coverId, res.path)

      const target = app.cfg.cover.items.find((c) => c.id === coverId)
      if (target && target.background.path === res.path) {
        // 占位封面本来就没有背景，生成的图直接当底图
        target.background.fit = 'cover'
        target.background.blendMode = 'standalone'
        target.background.opacity = 1
      }
      recordLog({
        kind: 'image',
        prompt: res.prompt,
        endpoint: sent.baseUrl,
        model: sent.model,
        size,
        format,
        quality: sent.quality,
        path: res.path,
        durationMs,
      })
      app.notify('封面已生成', 'success')
    } catch (e) {
      // 失败或被取消：占位封面没有保留价值
      app.removeCover(coverId)
      const msg = e instanceof Error ? e.message : String(e)
      // 用户主动取消不算失败
      if (!/cancel/i.test(msg)) {
        lastError.value = msg
      }
    } finally {
      app.setCoverGenerating(coverId, false)
    }
  }

  /** 问答模式 AI 封面：沿用生图模型与文本模型配置，按问答素材与原文走专用提示词。 */
  async function generateQaCover(): Promise<void> {
    lastError.value = ''
    const material = app.qaMaterial
    if (!material || !material.body.trim()) {
      lastError.value = '请先在左侧生成或填写问答素材'
      return
    }

    await load()
    if (!isComplete()) {
      pendingGenerate.value = 'qaCover'
      configOpen.value = true
      return
    }
    pendingGenerate.value = null
    await loadLogs()

    const placeholder = app.addCover()
    if (!placeholder) {
      lastError.value = `封面数量已达上限（${MAX_COVERS} 张）`
      return
    }
    const coverId = placeholder.id

    const box = pageCanvasSize(app.cfg, 'cover')
    const scale = app.cfg.canvas.scale
    const width = Math.round(box.width * scale)
    const height = Math.round(box.height * scale)
    const format = app.cfg.canvas.format
    const size = `${width}x${height}`
    const total = Math.max(1, app.pages.length + 1)
    const pageProgress = `01 / ${String(total).padStart(2, '0')}`
    const sent = { ...config.image }

    app.setCoverGenerating(coverId, true)
    const readyIdx = app.pages.findIndex((p) => p.kind === 'cover' && p.coverId === coverId)
    if (readyIdx >= 0) app.currentPage = readyIdx
    else app.currentPage = Math.max(0, app.cfg.cover.items.filter((c) => c.enabled).length - 1)

    try {
      const startedAt = Date.now()
      const res = await api.generateCover(coverId, {
        article: app.text.trim() || material.body,
        coverId,
        width,
        height,
        format,
        mode: 'qa',
        title: material.title,
        author: material.author,
        style: app.textStyle,
        body: material.body,
        pageProgress,
      })
      const durationMs = Date.now() - startedAt

      await app.setCoverBackground(coverId, res.path)

      const target = app.cfg.cover.items.find((c) => c.id === coverId)
      if (target && target.background.path === res.path) {
        target.background.fit = 'cover'
        target.background.blendMode = 'standalone'
        target.background.opacity = 1
      }
      recordLog({
        kind: 'image',
        prompt: res.prompt,
        endpoint: sent.baseUrl,
        model: sent.model,
        size,
        format,
        quality: sent.quality,
        path: res.path,
        durationMs,
      })
      app.notify('问答封面已生成', 'success')
    } catch (e) {
      app.removeCover(coverId)
      const msg = e instanceof Error ? e.message : String(e)
      if (!/cancel/i.test(msg)) {
        lastError.value = msg
      }
    } finally {
      app.setCoverGenerating(coverId, false)
    }
  }

  async function cancel(): Promise<void> {
    const coverId = app.cfg.cover.activeId
    if (coverId) await api.cancelCover(coverId)
  }

  /** 左侧按钮：生成中就是取消 */
  async function toggle(): Promise<void> {
    if (activeGenerating.value) await cancel()
    else if (app.outputForm === 'qa') await generateQaCover()
    else await generate()
  }

  return {
    config,
    configOpen,
    lastError,
    saving,
    load,
    save,
    exportConfig,
    importConfig,
    activeGenerating,
    // 女频细节
    detailsLoading,
    extractDetails,
    // 文本素材优化
    optimizeComplete,
    optimizeText,
    generateForum,
    generateForumReviews,
    updateForumLogReviews,
    generateChat,
    generateQa,
    // 生图日志
    logs,
    loadLogs,
    removeLog,
    clearLogs,
    generate,
    generateQaCover,
    cancel,
    toggle,
  }
})
