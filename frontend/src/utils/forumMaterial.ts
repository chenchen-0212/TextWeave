import type { ForumBackground, ForumComment, ForumMaterial } from '../types'
import { defaultForumBackground } from '../types'

/**
 * 论坛材料的解析与净化。
 *
 * 模型输出不可信：可能带代码围栏、前后说明、超长文本或缺失字段。
 * 所有入口（生成、历史恢复、队列恢复）都走这里，坏数据丢弃而不是让渲染崩溃。
 */

const MAX_TITLE = 120
const MAX_TITLES = 10
const MAX_POST = 8000
const MAX_COMMENT = 1000
const MAX_COMMENTS = 30

export function stripFence(s: string): string {
  let out = s.trim()
  if (!out.startsWith('```')) return out
  if (out.includes('\n')) out = out.slice(out.indexOf('\n') + 1)
  out = out.trim()
  if (out.endsWith('```')) out = out.slice(0, -3)
  return out.trim()
}

/**
 * 面向读者/用户的反问、求互动、求评论。
 *
 * 只删「有明确读者称呼 + 提问/求建议」的句子，避免误伤剧情内对话：
 * 「你们先走吧」保留，「你们说是不是？」删除；「他问我该怎么办」保留。
 */
const READER_MARKS =
  /(评论区|屏幕前|看到这里|姐妹们|家人们|各位|你们说|你们觉得|大家说|大家觉得|你觉得|你认为|你说呢|换作是你|换成是你|如果是你|要是你)/
const ASK_MARKS = /(说|觉得|认为|会|敢|能|是不是|对不对|怎么办|怎么选|聊聊|告诉我|评评理)/
const END_ASK = /(我该怎么办|我该怎么做|求分析|求建议|求支招|求评理)[？?！!。.\s]*$/

/** 清理主帖里面向读者的反问与求助句；返回清理后的正文。 */
export function stripReaderQuestions(post: string): string {
  const text = post ?? ''
  if (!text.trim()) return text

  // 按句末标点切句并保留标点；无标点的长段仍作为一个整体。
  // 先过滤空串，否则末尾空匹配会让「最后一句」的索引判断失效。
  const sentences = (text.match(/[^。！？!?]*[。！？!?]?/g) ?? [text]).filter(
    (s) => s.trim().length > 0,
  )
  const kept = sentences.filter((sentence, index) => {
    const s = sentence.trim()
    if (!s) return false
    // 明确在跟读者说话，且带提问/互动
    if (READER_MARKS.test(s) && (ASK_MARKS.test(s) || /[？?]/.test(s))) return false
    // 结尾的求助句：只删整段最后一句，剧情内的「问我」不删
    if (END_ASK.test(s) && index === sentences.length - 1) {
      if (!/(问|告诉|对).{0,4}(我|他|她)/.test(s)) return false
    }
    return true
  })

  return kept
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback
  return Math.min(max, Math.max(min, n))
}

/**
 * 标题列表：新模型返回 titles 数组，旧数据只有 title 字符串。
 * 两者都归一成字符串数组，空标题丢弃，数量设上限防止模型刷屏。
 */
export function normalizeTitles(raw: unknown): string[] {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const list = Array.isArray(o.titles)
    ? o.titles
    : typeof o.title === 'string'
      ? [o.title]
      : []
  return list
    .map((t) => str(t, MAX_TITLE))
    .filter((t) => t.length > 0)
    .slice(0, MAX_TITLES)
}

/** 书评数组净化：保留昵称 + 正文，旧 type/updates 字段忽略。 */
function normalizeComments(raw: unknown): ForumComment[] {
  return (Array.isArray(raw) ? raw : [])
    .slice(0, MAX_COMMENTS)
    .map((it, i) => {
      const c = (it ?? {}) as Record<string, unknown>
      return {
        author: str(c.author, 30) || `书友 ${i + 1}`,
        content: str(c.content, MAX_COMMENT),
      }
    })
    .filter((it) => it.content.length > 0)
}

export function normalizeBackground(raw: unknown): ForumBackground {
  const d = defaultForumBackground()
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const mode = o.fillMode
  return {
    path: str(o.path, 500),
    name: str(o.name, 160),
    fillMode:
      mode === 'contain' || mode === 'stretch' || mode === 'cover' ? mode : d.fillMode,
    brightness: num(o.brightness, d.brightness, 0.3, 2),
    contrast: num(o.contrast, d.contrast, 0.3, 2),
    saturate: num(o.saturate, d.saturate, 0, 2),
    blur: num(o.blur, d.blur, 0, 40),
    vignette: num(o.vignette, d.vignette, 0, 1),
    offsetX: num(o.offsetX, d.offsetX, -1, 1),
    offsetY: num(o.offsetY, d.offsetY, -1, 1),
  }
}

/**
 * 宽松净化：缺主帖时返回 null，其余字段尽量救回来。
 * 标题与页面标签允许为空——空标题在排版层不占位置，空标签不画文字。
 * `postFallback` 用于「原文」模式：主帖由调用方保证逐字使用原文，模型只回标题。
 */
export function normalizeForumMaterial(
  raw: unknown,
  postFallback = '',
): ForumMaterial | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>

  const titles = normalizeTitles(o)
  // 传了 postFallback 就强制用传入正文（原文模式），不接受模型自己改写的 post
  const rawPost = postFallback.trim()
    ? postFallback.trim().slice(0, MAX_POST)
    : str(o.post, MAX_POST)
  if (!rawPost) return null

  // 生成、历史恢复与队列恢复都清理面向读者的反问；「原文」模式逐字保留用户正文。
  // 清理后为空说明整段都是互动话术，保留原样交给用户判断，不静默丢内容。
  const cleanedPost = postFallback.trim() ? rawPost : stripReaderQuestions(rawPost)
  const post = cleanedPost.trim() ? cleanedPost : rawPost

  const comments = normalizeComments(o.comments)

  return {
    site: str(o.site, 20),
    theme: o.theme === 'dark' ? 'dark' : 'light',
    background: normalizeBackground(o.background),
    // 空昵称是合法值：渲染层据此隐藏整个发帖人一行
    author: str(o.author, 30),
    avatarPath: str(o.avatarPath, 500),
    titles,
    post,
    comments,
  }
}

/** 把模型返回的字符串解析成论坛材料；失败抛可读错误，由调用方提示。 */
export function parseForumMaterial(raw: string, postFallback = ''): ForumMaterial {
  let text = stripFence(raw)
  // 模型偶尔在 JSON 前后夹一句说明：退一步截取最外层花括号
  if (!text.startsWith('{')) {
    const i = text.indexOf('{')
    const j = text.lastIndexOf('}')
    if (i >= 0 && j > i) text = text.slice(i, j + 1)
  }

  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('模型返回的不是合法 JSON，请重新生成')
  }

  const material = normalizeForumMaterial(data, postFallback)
  if (!material) throw new Error('模型返回的论坛素材缺少主帖正文，请重新生成')
  return material
}

/**
 * 解析「单独生成书评」的模型返回。
 * 兼容 {"comments":[...]} 与裸数组，空结果视为失败而不是写入空书评。
 */
export function parseForumReviews(raw: string): ForumComment[] {
  let text = stripFence(raw)
  if (!text.startsWith('{') && !text.startsWith('[')) {
    const i = text.indexOf('{')
    const j = text.lastIndexOf('}')
    if (i >= 0 && j > i) text = text.slice(i, j + 1)
  }

  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('模型返回的书评不是合法 JSON，请重新生成')
  }

  const list = Array.isArray(data)
    ? data
    : (data as Record<string, unknown> | null)?.comments
  const comments = normalizeComments(list)
  if (comments.length === 0) throw new Error('模型没有返回有效书评，请重新生成')
  return comments
}

/** 论坛材料的可读字数（标题 + 主帖 + 书评），用于左侧统计。 */
export function forumCharCount(m: ForumMaterial | null): number {
  if (!m) return 0
  return [...m.titles, m.post, ...m.comments.map((c) => c.content)].join('').length
}
