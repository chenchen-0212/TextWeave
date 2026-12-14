import type { QaMaterial } from '../types'
import { defaultQaMaterial } from '../types'
import { stripFence } from './forumMaterial'

/**
 * 问答材料的解析与净化。
 *
 * 模型输出不可信：可能带代码围栏、夹说明、缺字段、数字带「+」或单位。
 * 生成、历史恢复、队列恢复都走这里，坏数据裁掉而不是让渲染崩溃。
 */

const MAX_PLATFORM = 10
const MAX_TITLE = 120
const MAX_NAME = 30
const MAX_BIO = 60
const MAX_BODY = 8000
const MAX_COUNT = 12
const MAX_NAV = 10

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

/** 数字字段只留数字：模型常写「1.2万」「45+」「991个」，统一取前段数字 */
function count(v: unknown, fallback = ''): string {
  if (typeof v === 'number' && Number.isFinite(v)) return String(Math.max(0, Math.round(v)))
  const s = typeof v === 'string' ? v.trim() : ''
  const m = s.match(/\d[\d,.]*/)
  if (!m) return fallback
  const num = m[0].replace(/[,.]/g, '')
  return num.slice(0, MAX_COUNT)
}

export function normalizeQaMaterial(raw: unknown, bodyFallback = ''): QaMaterial | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const d = defaultQaMaterial()

  // 传了 bodyFallback 就强制用传入正文（原文风格），不接受模型改写
  const body = (bodyFallback.trim() ? bodyFallback.trim() : str(o.body, MAX_BODY)).trim()
  if (!body) return null

  const title = str(o.title, MAX_TITLE)

  return {
    platform: str(o.platform, MAX_PLATFORM) || d.platform,
    theme: o.theme === 'dark' ? 'dark' : 'light',
    title,
    answers: count(o.answers, d.answers),
    followers: count(o.followers, d.followers),
    author: str(o.author, MAX_NAME) || d.author,
    bio: str(o.bio, MAX_BIO),
    avatarPath: str(o.avatarPath, 500),
    followed: o.followed !== false,
    votes: count(o.votes, d.votes),
    viewers: str(o.viewers, MAX_BIO),
    body,
    up: count(o.up, count(o.votes, d.up)),
    star: count(o.star, d.star),
    comment: count(o.comment, d.comment),
    time: str(o.time, 8) || d.time,
    battery: count(o.battery, d.battery),
    navInvite: str(o.navInvite, MAX_NAV) || d.navInvite,
    navWrite: str(o.navWrite, MAX_NAV) || d.navWrite,
  }
}

/** 把模型返回的字符串解析成问答材料；失败抛可读错误，由调用方提示。 */
export function parseQaMaterial(raw: string, bodyFallback = ''): QaMaterial {
  let text = stripFence(raw)
  if (!text.startsWith('{')) {
    const i = text.indexOf('{')
    const j = text.lastIndexOf('}')
    if (i >= 0 && j > i) text = text.slice(i, j + 1)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('模型返回的不是合法 JSON，请重试或手动填写')
  }
  const material = normalizeQaMaterial(parsed, bodyFallback)
  if (!material) throw new Error('模型没有给出正文，请重试或手动填写')
  return material
}

/** 字数统计：标题 + 正文，和论坛/对话的口径一致（只算用户能感知的文字） */
export function qaCharCount(m: QaMaterial | null): number {
  if (!m) return 0
  return [...(m.title + m.body)].length
}

/** 编辑弹窗保存前的字段裁剪：UI 侧只做长度限制，不做内容改写 */
export function trimQaMaterial(m: QaMaterial): QaMaterial {
  return {
    ...m,
    platform: m.platform.trim().slice(0, MAX_PLATFORM),
    title: m.title.trim().slice(0, MAX_TITLE),
    author: m.author.trim().slice(0, MAX_NAME),
    bio: m.bio.trim().slice(0, MAX_BIO),
    body: m.body.trim().slice(0, MAX_BODY),
    answers: m.answers.trim().slice(0, MAX_COUNT),
    followers: m.followers.trim().slice(0, MAX_COUNT),
    votes: m.votes.trim().slice(0, MAX_COUNT),
    viewers: m.viewers.trim().slice(0, MAX_BIO),
    up: m.up.trim().slice(0, MAX_COUNT),
    star: m.star.trim().slice(0, MAX_COUNT),
    comment: m.comment.trim().slice(0, MAX_COUNT),
    time: m.time.trim().slice(0, 8),
    battery: m.battery.trim().slice(0, MAX_COUNT),
    navInvite: m.navInvite.trim().slice(0, MAX_NAV),
    navWrite: m.navWrite.trim().slice(0, MAX_NAV),
  }
}
