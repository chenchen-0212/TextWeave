import type { ForumBackground, ForumComment, ForumMaterial } from '../types'
import { defaultForumBackground } from '../types'

/**
 * 论坛材料的解析与净化。
 *
 * 模型输出不可信：可能带代码围栏、前后说明、超长文本或缺失字段。
 * 所有入口（生成、历史恢复、队列恢复）都走这里，坏数据丢弃而不是让渲染崩溃。
 */

const MAX_TITLE = 120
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

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

function num(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback
  return Math.min(max, Math.max(min, n))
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

  const title = str(o.title, MAX_TITLE)
  // 传了 postFallback 就强制用传入正文（原文模式），不接受模型自己改写的 post
  const post = postFallback.trim()
    ? postFallback.trim().slice(0, MAX_POST)
    : str(o.post, MAX_POST)
  if (!post) return null

  const comments = normalizeComments(o.comments)

  return {
    site: str(o.site, 20),
    theme: o.theme === 'dark' ? 'dark' : 'light',
    background: normalizeBackground(o.background),
    author: str(o.author, 30) || '匿名用户',
    avatarPath: str(o.avatarPath, 500),
    title,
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
  return [m.title, m.post, ...m.comments.map((c) => c.content)].join('').length
}
