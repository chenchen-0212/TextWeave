/**
 * 后端绑定封装。
 *
 * 所有与 Go 的交互都收敛到这一层。
 *
 * 注意：这里**不做**「是否运行在 Wails 中」的前置判断。
 * 曾经加过 `__wailsjs__ in window` 的判断，但 Wails v2 实际注入的全局是
 * `window.runtime`，导致判断恒为 false、所有调用被静默短路，文件对话框根本
 * 不会弹出。正确做法是直接调用，让异常自然抛出并转成可读提示。
 */

import type { FontEntry, ImageInfo, PyStatus } from '../types'

import {
  AgentReply,
  AppInfo,
  CancelCover,
  ClearAILogs,
  ClearHistory,
  ConfigDir,
  DeleteAILog,
  DeleteHistoryEntries,
  DeleteHistoryGroup,
  GenerateCover,
  GetHistoryEntry,
  GetUITheme,
  ImportFont,
  ImportHistory,
  ListFonts,
  ListHistoryGroups,
  LoadAIConfig,
  LoadAILogs,
  LoadConfig,
  OptimizeText,
  PickAIConfigFile,
  PickAIConfigSavePath,
  PickFontFile,
  PickImage,
  PickOutputDir,
  PickTemplateFile,
  PickTextFile,
  ProbeImage,
  PyRun,
  PyStatus as PyStatusBinding,
  ReadCache,
  ReadFileBase64,
  ReadTextFile,
  RemoveFont,
  RevealInFolder,
  SaveAIConfig,
  SaveAILog,
  SaveConfig,
  SaveHistoryEntry,
  UpdateHistoryMaterial,
  SaveImage,
  SetUITheme,
  SaveZip,
  WriteCache,
  WriteTextFile,
} from '../../wailsjs/go/main/App'

import { EventsOff, EventsOn, OnFileDrop, OnFileDropOff } from '../../wailsjs/runtime/runtime'

export interface ZipEntryPayload {
  name: string
  data: string
}

/** Wails 运行时的全局挂载点 */
interface WailsWindow {
  runtime?: unknown
  go?: { main?: { App?: unknown } }
}

/** 是否运行在 Wails 容器内。仅用于界面提示，不作为调用前置条件。 */
export function isWails(): boolean {
  if (typeof window === 'undefined') return false
  const w = window as unknown as WailsWindow
  return Boolean(w.runtime || w.go?.main?.App)
}

function describeError(e: unknown, fallback: string): string {
  if (e instanceof Error) return e.message || fallback
  const s = String(e)
  return s && s !== '[object Object]' ? s : fallback
}

// ---------------------------------------------------------------- 文件选择

/** 选择背景图。用户取消时返回空字符串。 */
export async function pickImage(): Promise<string> {
  try {
    return (await PickImage()) || ''
  } catch (e) {
    throw new Error(describeError(e, '打开图片选择对话框失败'))
  }
}

export async function pickTextFile(): Promise<string> {
  try {
    return (await PickTextFile()) || ''
  } catch (e) {
    throw new Error(describeError(e, '打开文本选择对话框失败'))
  }
}

export async function pickFontFile(): Promise<string> {
  try {
    return (await PickFontFile()) || ''
  } catch (e) {
    throw new Error(describeError(e, '打开字体选择对话框失败'))
  }
}

export async function pickOutputDir(): Promise<string> {
  try {
    return (await PickOutputDir()) || ''
  } catch (e) {
    throw new Error(describeError(e, '打开目录选择对话框失败'))
  }
}

// ---------------------------------------------------------------- 拖拽导入

/**
 * 读取 Wails 注入的拖拽总开关。
 *
 * Go 侧只有在 `DragAndDrop.EnableFileDrop` 为 true 时才会执行
 * `window.wails.flags.enableWailsDragAndDrop = true`。这个标志是判断
 * 「拖放到底能不能用」的唯一可靠依据 —— `OnFileDrop()` 的注册本身永远不会
 * 失败，所以不能拿注册结果当信号。
 */
export function isFileDropEnabled(): boolean {
  if (typeof window === 'undefined') return false
  const w = window as unknown as {
    wails?: { flags?: { enableWailsDragAndDrop?: boolean } }
  }
  return w.wails?.flags?.enableWailsDragAndDrop === true
}

/** 轮询等待开关就绪。该标志在 navigationCompleted 时注入，可能晚于前端挂载。 */
function waitForFileDropFlag(timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const started = Date.now()
    const tick = (): void => {
      if (isFileDropEnabled()) {
        resolve(true)
        return
      }
      if (Date.now() - started > timeoutMs) {
        resolve(false)
        return
      }
      window.setTimeout(tick, 100)
    }
    tick()
  })
}

/**
 * 注册文件拖拽回调。
 *
 * 三个必须同时满足的条件，缺一个就「拖进去毫无反应」：
 *
 *   1. **Go 侧必须开启 `DragAndDrop.EnableFileDrop`**（见 main.go）。
 *      它默认是 false，不打开的话 Wails 注入的处理器第一步就 return，
 *      这里的回调永远不会被调用。这是最容易漏掉的一条 —— 注册不会报错，
 *      界面也没有任何异常，纯粹就是没反应。
 *
 *   2. **第二个参数必须传 false。** 它的名字叫 useDropTarget，很容易被误读成
 *      「把整个窗口设为投放目标」。实际含义是「**只在落点元素带
 *      `--wails-drop-target` 属性时才回调**」——传 true 而页面上又没标这个属性，
 *      回调同样永远不触发。
 *
 *   3. 回调能拿到鼠标坐标，调用方可用 elementFromPoint 判断用户丢在了哪个区域。
 *
 * @returns 拖放是否真的可用（以 Go 侧开关为准，不是以注册是否抛异常为准）
 */
export async function registerFileDrop(
  cb: (x: number, y: number, paths: string[]) => void,
): Promise<boolean> {
  try {
    OnFileDrop((x: number, y: number, paths: string[]) => {
      if (paths && paths.length > 0) cb(x, y, paths)
    }, false)
  } catch (e) {
    console.warn('[TextWeave] 文件拖拽注册失败，请改用「点击选择」：', e)
    return false
  }
  return waitForFileDropFlag()
}

export function unregisterFileDrop(): void {
  try {
    OnFileDropOff()
  } catch {
    // 忽略
  }
}

// ---------------------------------------------------------------- 读取

export async function readTextFile(path: string): Promise<string> {
  return ReadTextFile(path)
}

export async function readFileBase64(path: string): Promise<string> {
  return ReadFileBase64(path)
}

export async function probeImage(path: string): Promise<ImageInfo | null> {
  try {
    return (await ProbeImage(path)) as unknown as ImageInfo
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- 保存

export async function saveImage(dir: string, filename: string, base64: string): Promise<string> {
  return SaveImage(dir, filename, base64)
}

export async function saveZip(
  dir: string,
  zipName: string,
  entries: ZipEntryPayload[],
): Promise<string> {
  return SaveZip(dir, zipName, entries)
}

export async function revealInFolder(path: string): Promise<void> {
  await RevealInFolder(path)
}

// ---------------------------------------------------------------- 配置

export async function loadConfig(): Promise<string> {
  try {
    return (await LoadConfig()) || ''
  } catch {
    return ''
  }
}

export async function saveConfig(raw: string): Promise<void> {
  await SaveConfig(raw)
}

/** 界面主题存于本机 ui.json，Go 启动和前端切换共用同一份来源。 */
export async function getUITheme(): Promise<string> {
  try {
    return (await GetUITheme()) || 'light'
  } catch {
    return 'light'
  }
}

export async function setUITheme(mode: string): Promise<void> {
  try {
    await SetUITheme(mode)
  } catch {
    // 开发态没有绑定时静默降级为页面主题
  }
}

/** 读取配置目录下的命名数据文件；文件不存在返回空字符串，读写错误抛出。 */
export async function readCache(name: string): Promise<string> {
  return (await ReadCache(name)) || ''
}

/** 写入配置目录下的命名数据文件（Go 侧原子写并校验 JSON）。 */
export async function writeCache(name: string, raw: string): Promise<void> {
  await WriteCache(name, raw)
}

export async function getConfigDir(): Promise<string> {
  try {
    return await ConfigDir()
  } catch {
    return ''
  }
}

// ---------------------------------------------------------------- 历史与 AI 日志（SQLite）

/** 历史列表/分组用的轻量摘要，不含完整 config 与材料详情。 */
export interface HistorySummaryItem {
  id: string
  ts: number
  groupKey: string
  sourceHash: string
  form: string
  style: string
  book: string
  channel: string
  title: string
  pages: number
  sizeLabel: string
  itemCount: number
  outDir: string
}

export interface HistoryGroupPageResult {
  items: HistorySummaryItem[]
  cursor: string
  hasMore: boolean
}

/** 按「作品分组」游标分页读取摘要；cursor 传空串加载第一页。 */
export async function loadHistoryGroupPage(
  limit: number,
  cursor: string,
): Promise<HistoryGroupPageResult> {
  const res = (await ListHistoryGroups(limit, cursor)) as unknown as
    | HistoryGroupPageResult
    | null
    | undefined
  return {
    items: Array.isArray(res?.items) ? res.items : [],
    cursor: res?.cursor || '',
    hasMore: Boolean(res?.hasMore),
  }
}

/** 复现时按 id 读取单条完整快照 JSON；不存在返回空串。 */
export async function getHistoryEntry(id: string): Promise<string> {
  return (await GetHistoryEntry(id)) || ''
}

export async function saveHistoryEntry(entry: unknown): Promise<HistorySummaryItem | null> {
  const res = (await SaveHistoryEntry(JSON.stringify(entry))) as unknown as
    | HistorySummaryItem
    | null
    | undefined
  return res || null
}

export async function updateHistoryMaterial(
  groupKey: string,
  form: string,
  style: string,
  material: unknown,
): Promise<HistorySummaryItem | null> {
  const res = (await UpdateHistoryMaterial(groupKey, form, style, JSON.stringify(material))) as unknown as
    | HistorySummaryItem
    | null
    | undefined
  return res || null
}

export async function importHistoryEntries(raw: string): Promise<void> {
  await ImportHistory(raw)
}

export async function deleteHistoryEntries(ids: string[]): Promise<void> {
  if (ids.length) await DeleteHistoryEntries(ids)
}

export async function deleteHistoryGroup(groupKey: string): Promise<void> {
  await DeleteHistoryGroup(groupKey)
}

export async function clearHistoryEntries(): Promise<void> {
  await ClearHistory()
}

/** 读取 AI 日志（Go 侧首次读取会自动导入旧 ai-log.json）。返回 JSON 数组字符串。 */
export async function listAILogs(): Promise<string> {
  return (await LoadAILogs()) || '[]'
}

export async function saveAILog(entry: unknown): Promise<void> {
  await SaveAILog(JSON.stringify(entry))
}

export async function deleteAILog(id: string): Promise<void> {
  await DeleteAILog(id)
}

export async function clearAILogs(): Promise<void> {
  await ClearAILogs()
}

// ---------------------------------------------------------------- 字体

export async function listFonts(): Promise<FontEntry[]> {
  try {
    const list = (await ListFonts()) as unknown as FontEntry[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

export async function importFont(src: string): Promise<FontEntry | null> {
  return (await ImportFont(src)) as unknown as FontEntry
}

export async function removeFont(path: string): Promise<void> {
  await RemoveFont(path)
}

// ---------------------------------------------------------------- Python 通道

export async function pyStatus(): Promise<PyStatus | null> {
  try {
    return (await PyStatusBinding()) as unknown as PyStatus
  } catch {
    return null
  }
}

/** 预留的 Python 增强通道调用入口。当前版本不对应任何核心功能。 */
export async function pyRun(script: string, args: unknown): Promise<unknown> {
  const payload = args === undefined || args === null ? '' : JSON.stringify(args)
  const res = (await PyRun(script, payload)) as unknown as {
    ok: boolean
    data: unknown
    error: string
  }
  if (!res.ok) throw new Error(res.error || 'Python 脚本执行失败')
  return res.data
}

// ---------------------------------------------------------------- AI 封面

/** 一次封面生成的输入；宽高取封面画布配置（含像素倍率）。 */
export interface GenerateCoverRequest {
  article: string
  coverId: string
  width: number
  height: number
  format: string
  /** qa 时走问答模式专用提示词链路 */
  mode?: 'qa'
  title?: string
  author?: string
  style?: string
  body?: string
  pageProgress?: string
}

/** 生成结果：图片已由 Go 落盘，这里只拿路径与提示词。 */
export interface GeneratedCover {
  path: string
  prompt: string
}

export async function loadAIConfig(): Promise<string> {
  try {
    return (await LoadAIConfig()) || ''
  } catch {
    return ''
  }
}

export async function saveAIConfig(raw: string): Promise<void> {
  await SaveAIConfig(raw)
}

export async function generateCover(
  jobId: string,
  req: GenerateCoverRequest,
): Promise<GeneratedCover> {
  try {
    return (await GenerateCover(jobId, req)) as unknown as GeneratedCover
  } catch (e) {
    throw new Error(describeError(e, '生成封面失败'))
  }
}

export async function cancelCover(jobId: string): Promise<void> {
  try {
    await CancelCover(jobId)
  } catch {
    // 任务已结束：取消是幂等的，不必打扰用户
  }
}

/** 文本素材优化：风格 prompt 由前端内置，原文由用户提供。 */
export interface OptimizeRequest {
  article: string
  prompt: string
  /** 用「文本模型」而不是「文本优化模型」；论坛帖子体走这条 */
  useLlm?: boolean
}

/** 调文本优化模型，返回已经提取好的素材正文。 */
export async function optimizeText(jobId: string, req: OptimizeRequest): Promise<string> {
  try {
    // 绑定层把 useLlm 生成为必填 boolean，这里统一补默认值
    const res = (await OptimizeText(jobId, { ...req, useLlm: req.useLlm === true })) as unknown as {
      text?: string
    }
    return res?.text ?? ''
  } catch (e) {
    throw new Error(describeError(e, '文本优化失败'))
  }
}

/** 选择要导入的模板文件；用户取消返回空字符串。 */
export async function pickTemplateFile(): Promise<string> {
  try {
    return (await PickTemplateFile()) || ''
  } catch (e) {
    throw new Error(describeError(e, '打开模板文件对话框失败'))
  }
}

/** 选择要导入的 AI 配置文件；用户取消返回空字符串。 */
export async function pickAIConfigFile(): Promise<string> {
  try {
    return (await PickAIConfigFile()) || ''
  } catch (e) {
    throw new Error(describeError(e, '打开配置文件对话框失败'))
  }
}

/** 选择 AI 配置的导出路径；用户取消返回空字符串。 */
export async function pickAIConfigSavePath(): Promise<string> {
  try {
    return (await PickAIConfigSavePath()) || ''
  } catch (e) {
    throw new Error(describeError(e, '打开保存对话框失败'))
  }
}

export async function writeTextFile(path: string, content: string): Promise<void> {
  await WriteTextFile(path, content)
}

// ---------------------------------------------------------------- agent 控制口

/** 一条来自本地控制口的指令（Go 侧 agentapi 下发） */
export interface AgentRequest {
  id: string
  op: string
  args: unknown
}

/**
 * 订阅本地控制口的指令，返回取消订阅函数。
 *
 * 事件由 Go 侧 agentapi 在收到 HTTP 请求时发出，处理完必须调 agentReply 回执，
 * 否则那个 HTTP 请求会一直等到超时。
 */
export function onAgentRequest(cb: (req: AgentRequest) => void): () => void {
  EventsOn('textweave:agent', (data: unknown) => {
    const d = data as { id?: unknown; op?: unknown; args?: unknown }
    if (typeof d?.id !== 'string' || typeof d?.op !== 'string') return
    cb({ id: d.id, op: d.op, args: d.args })
  })
  return () => {
    try {
      EventsOff('textweave:agent')
    } catch {
      // 忽略：未初始化时 off 会抛，不影响主流程
    }
  }
}

/** 回执：把处理结果交回等待中的 HTTP 请求（payload 应为合法 JSON 字符串）。 */
export async function agentReply(id: string, payload: string): Promise<void> {
  await AgentReply(id, payload)
}

// ---------------------------------------------------------------- 杂项

export async function appInfo(): Promise<Record<string, string>> {
  try {
    return (await AppInfo()) as unknown as Record<string, string>
  } catch {
    return {}
  }
}
