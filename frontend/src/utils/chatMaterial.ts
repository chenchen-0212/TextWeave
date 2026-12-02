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
      const isSystem = side === 'system'
      return {
        side,
        author: isSystem
          ? ''
          : str(m.author, MAX_NAME) || (side === 'right' ? '我' : side === 'left' ? '对方' : ''),
        text,
        // system 只承载场景/时间，不参与昵称、时间与已读的绘制
        time: isSystem ? '' : str(m.time, MAX_TIME),
        read: side === 'right' && m.read === true ? true : undefined,
      }
    })
    .filter((m) => m.text.length > 0)
}

/** 带括号的场景：`【病房门口】`、`[客厅]`、`（医院）` */
const SCENE_BRACKET = /^[【\[［(（]\s*[^】\]］)）]{2,24}\s*[】\]］)）]$/
/** 时间 / 场景开头：`三天后 病房门口`、`次日：走廊`、`场景 客厅` */
const SCENE_TIME =
  /^(第?[一二三四五六七八九十百千0-9]+[天日年周月](?:后|前|之后|以前)?|次日|翌日|当天|当晚|夜里|深夜|凌晨|清晨|早上|中午|下午|傍晚|晚上|与此同时|画面一转|场景|地点)[\s:：,，、-]*(.{0,24})$/

/** 一行文字是否像独立场景/时间提示（不是人物台词）。 */
function looksLikeScene(line: string): boolean {
  const s = line.trim()
  if (!s || s.length > 30) return false
  if (SCENE_BRACKET.test(s)) return true
  if (!SCENE_TIME.test(s)) return false
  // 带句末标点的通常是叙事句，不拆
  return !/[。！？!?]$/.test(s)
}

function asSystemMessage(text: string): ChatMessage {
  return { side: 'system', author: '', text: text.trim(), time: '', read: undefined }
}

/**
 * 把人物消息开头的场景/时间拆成独立的 system 消息。
 *
 * 模型经常把「三天后 病房门口」写进人物消息第一行，渲染时就叠在气泡上方。
 * 这里只拆明确像场景的行（短、无句末标点、括号或时间开头），
 * 剧情内的普通句子不动。
 */
function splitScenePrefixes(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = []
  for (const m of messages) {
    if (m.side === 'system') {
      out.push(asSystemMessage(m.text))
      continue
    }

    const lines = m.text.split(/\r?\n/)
    const scenes: string[] = []
    let i = 0
    // 最多拆两行，避免把整段叙事误当成场景
    while (i < lines.length - 1 && scenes.length < 2 && looksLikeScene(lines[i])) {
      scenes.push(lines[i].trim())
      i++
    }

    const rest = lines.slice(i).join('\n').trim()
    if (scenes.length > 0 && rest) {
      for (const scene of scenes) out.push(asSystemMessage(scene))
      out.push({ ...m, text: rest })
      continue
    }

    // 整条就是场景，但被标成了人物消息：转成 system
    if (looksLikeScene(m.text)) {
      out.push(asSystemMessage(m.text))
      continue
    }

    out.push(m)
  }
  return out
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

  // 场景/时间从人物消息里拆出来，保证渲染时是独立居中气泡；
  // 拆分可能多出消息，按原上限再裁一次。
  const messages = splitScenePrefixes(normalizeMessages(o.messages)).slice(0, MAX_MESSAGES)
  // 只有 system、没有人物对话时视为无效材料，避免导出空白页
  if (messages.length === 0 || !messages.some((m) => m.side !== 'system')) return null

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
