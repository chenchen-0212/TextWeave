import type {
  ChatCharacter,
  ChatEvent,
  ChatMaterial,
  ChatMessage,
  ChatSide,
} from '../types'
import { defaultForumBackground } from '../types'
import { normalizeBackground, stripFence } from './forumMaterial'

/**
 * 对话材料的解析与净化。
 *
 * 模型输出不可信：可能带代码围栏、夹说明、字段缺失、消息为空或单条超长。
 * 生成、历史恢复、队列恢复都走这里，坏数据丢弃或裁剪，而不是让渲染崩溃。
 */

const MAX_TITLE = 30
const MAX_NAME = 20
const MAX_ROLE = 60
const MAX_VOICE = 80
const MAX_CHARACTERS = 12
const MAX_EVENTS = 8
const MAX_EVENT = 120
const MAX_MESSAGES = 80
const MAX_TEXT = 400
const MAX_TIME = 20
const MAX_AVATARS = 24

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

/** 侧别归一：模型偶尔用 me / self / 本人 表示右边，未知值按对方处理。 */
function sideOf(v: unknown): ChatSide {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  if (s === 'right' || s === 'self' || s === 'me' || s === '本人') return 'right'
  if (s === 'system' || s === 'center' || s === '系统') return 'system'
  return 'left'
}

function normalizeCharacters(raw: unknown): ChatCharacter[] {
  return (Array.isArray(raw) ? raw : [])
    .slice(0, MAX_CHARACTERS)
    .map((it) => {
      const c = (it ?? {}) as Record<string, unknown>
      return {
        name: str(c.name, MAX_NAME),
        role: str(c.role, MAX_ROLE),
        voice: str(c.voice, MAX_VOICE),
      }
    })
    .filter((c) => c.name.length > 0)
}

function normalizeEvents(raw: unknown): ChatEvent[] {
  return (Array.isArray(raw) ? raw : [])
    .slice(0, MAX_EVENTS)
    .map((it) => {
      const e = (it ?? {}) as Record<string, unknown>
      return {
        summary: str(e.summary, MAX_EVENT),
        who: str(e.who, MAX_ROLE),
      }
    })
    .filter((e) => e.summary.length > 0)
}

/** 消息净化：空正文丢弃；作者为空时按侧别补一个占位称呼。 */
function normalizeMessages(raw: unknown): ChatMessage[] {
  return (Array.isArray(raw) ? raw : [])
    .slice(0, MAX_MESSAGES)
    .map((it) => {
      const m = (it ?? {}) as Record<string, unknown>
      const side = sideOf(m.side)
      const text = str(m.text, MAX_TEXT)
      return {
        side,
        author: str(m.author, MAX_NAME) || (side === 'right' ? '我' : side === 'left' ? '对方' : ''),
        text,
        time: str(m.time, MAX_TIME),
        read: side === 'right' && m.read === true ? true : undefined,
      }
    })
    .filter((m) => m.text.length > 0)
}

/** 头像映射：角色名 → 本机路径；空路径丢弃，避免给渲染层塞无效条目。 */
function normalizeAvatars(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  let count = 0
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_AVATARS) break
    const name = key.trim().slice(0, MAX_NAME)
    const path = typeof value === 'string' ? value.trim().slice(0, 500) : ''
    if (!name || !path) continue
    out[name] = path
    count++
  }
  return out
}

/**
 * 宽松净化：没有有效消息时返回 null（对话页没有消息就没有内容）。
 * 人物与事件允许为空——它们只用于编辑弹窗参考，不参与绘制。
 */
export function normalizeChatMaterial(raw: unknown): ChatMaterial | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>

  const messages = normalizeMessages(o.messages)
  if (messages.length === 0) return null

  return {
    title: str(o.title, MAX_TITLE),
    theme: o.theme === 'dark' ? 'dark' : 'light',
    background: normalizeBackground(o.background),
    characters: normalizeCharacters(o.characters),
    events: normalizeEvents(o.events),
    messages,
    avatars: normalizeAvatars(o.avatars),
  }
}

/** 把模型返回的字符串解析成对话材料；失败抛可读错误，由调用方提示。 */
export function parseChatMaterial(raw: string): ChatMaterial {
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

  const material = normalizeChatMaterial(data)
  if (!material) throw new Error('模型返回的对话缺少消息，请重新生成')
  return material
}

/** 对话材料的可读字数（标题 + 全部消息），用于左侧统计。 */
export function chatCharCount(m: ChatMaterial | null): number {
  if (!m) return 0
  return [m.title, ...m.messages.map((x) => x.text)].join('').length
}

/** 默认对话材料：编辑弹窗在还没有材料时用它兜底。 */
export function emptyChatMaterial(): ChatMaterial {
  return {
    title: '',
    theme: 'light',
    background: defaultForumBackground(),
    characters: [],
    events: [],
    messages: [],
    avatars: {},
  }
}
