import type {
  ChatBlock,
  ChatConfig,
  ChatMaterial,
  ChatMessage,
  ChatSide,
  Geometry,
  Line,
  Page,
  StyleConfig,
} from '../types'
import { defaultChatConfig } from '../types'
import type { FontMetrics } from './FontMetrics'
import { breakIntoLines } from './lineBreaker'
import { buildDiagnostics, type LayoutOutput } from './layout'

/**
 * 对话体的测量与分页。
 *
 * 原子单位是「一条消息的气泡」，只测量一次并写死字号/行高/气泡宽高，
 * 渲染层不再 measureText。对话体不参与张数约束的字号二分搜索，
 * 也不产出封面页。
 */

/** 昵称/时间的最小字号，避免小画布上糊成一片 */
const MIN_META_SIZE = 18

export interface ChatFrame {
  geo: Geometry
  left: number
  right: number
  top: number
  bottom: number
  /** 顶部状态栏高度，0 表示不画 */
  statusBar: number
  /** 会话标题栏高度，0 表示不画 */
  titleBar: number
  /** 底部输入条高度，0 表示不画 */
  inputBar: number
}

function chatCfg(cfg: StyleConfig): ChatConfig {
  return cfg.chat ?? defaultChatConfig()
}

/** 底部 QQ 风格输入框的实测尺寸：排版层定总高，渲染层按同一组数字画。 */
export interface ChatInputMetrics {
  /** 输入条总高（含外留白） */
  barH: number
  /** 卡片左上角 x 与宽度（与消息区同宽域） */
  cardX: number
  cardW: number
  /** 卡片上下外留白 */
  outer: number
  /** 卡片内边距 */
  padIn: number
  /** 输入区高度与行高 */
  inputH: number
  lineHeight: number
  /** 工具行高度（图标与发送按钮同高） */
  toolH: number
  /** 输入区与工具行之间的间距 */
  gap: number
}

/**
 * 输入框尺寸只在这里算一次：行数、内边距、工具行都按字号等比，
 * 因此窄画布（移动端比例）会自动整体缩小，不需要第二套断点。
 */
export function chatInputMetrics(cfg: StyleConfig, width: number): ChatInputMetrics {
  const c = chatCfg(cfg)
  const base = Math.max(12, Math.round(c.fontSize))
  const outer = Math.round(base * 0.35)
  const padIn = Math.round(base * 0.42)
  const lineHeight = Math.round(base * 1.35)
  const left = Math.max(0, Math.round(c.padding.left))
  const right = Math.max(0, Math.round(c.padding.right))

  // 无输入条：不占高度，渲染层也不会画
  if (c.inputStyle === 'none') {
    return {
      barH: 0,
      cardX: left,
      cardW: Math.max(base * 4, width - left - right),
      outer,
      padIn,
      inputH: 0,
      lineHeight,
      toolH: 0,
      gap: 0,
    }
  }

  // 微信是单行横条，高度不跟随输入行数，取整条内一行文字的高度
  if (c.inputStyle === 'wechat') {
    const rowH = Math.round(base * 1.9)
    return {
      barH: outer * 2 + rowH,
      cardX: left,
      cardW: Math.max(base * 4, width - left - right),
      outer,
      padIn,
      inputH: rowH,
      lineHeight,
      toolH: rowH,
      gap: 0,
    }
  }

  const inputH = Math.max(1, Math.round(c.inputLines)) * lineHeight
  const toolH = Math.round(base)
  const gap = Math.round(base * 0.22)
  return {
    barH: outer * 2 + padIn * 2 + inputH + gap + toolH,
    cardX: left,
    cardW: Math.max(base * 4, width - left - right),
    outer,
    padIn,
    inputH,
    lineHeight,
    toolH,
    gap,
  }
}

/** 对话页几何：状态栏 / 标题栏 / 输入条先占掉高度，剩余才是消息区。 */
export function chatFrame(cfg: StyleConfig): ChatFrame {
  const c = chatCfg(cfg)
  const W = cfg.canvas.width
  const H = cfg.canvas.height
  const short = Math.min(W, H)
  const statusBar = c.showStatusBar ? Math.round(short * 0.038) : 0
  const titleBar = c.showTitleBar ? Math.round(short * 0.075) : 0
  const inputBar = c.showInputBar ? chatInputMetrics(cfg, W).barH : 0
  const left = Math.max(0, Math.round(c.padding.left))
  const right = Math.max(0, Math.round(c.padding.right))
  const top = Math.max(0, Math.round(c.padding.top))
  const bottom = Math.max(0, Math.round(c.padding.bottom))
  const fontSize = Math.max(12, Math.round(c.fontSize))
  const availW = Math.max(fontSize * 2, W - left - right)
  const availH = Math.max(
    fontSize * 4,
    H - statusBar - titleBar - inputBar - top - bottom,
  )
  return {
    geo: {
      fontSize,
      padding: Math.max(left, right, top, bottom),
      maskPadX: 0,
      maskPadY: 0,
      availW,
      availH,
      lineHeight: fontSize * c.lineHeightRatio,
      paragraphSpacing: fontSize * c.gapRatio,
    },
    left,
    right,
    top,
    bottom,
    statusBar,
    titleBar,
    inputBar,
  }
}

function measure(
  text: string,
  size: number,
  weight: number,
  maxWidth: number,
  cfg: StyleConfig,
  metrics: FontMetrics,
): Line[] {
  metrics.setFont(cfg.text.fontFamily, size, weight, cfg.text.letterSpacing)
  return breakIntoLines(text.trim(), metrics, { maxWidth }).lines.filter((l) => l.text.length > 0)
}

function longestLine(lines: Line[]): number {
  let w = 0
  for (const l of lines) w = Math.max(w, l.width)
  return w
}

/** 构建对话消息块（不含分页）。 */
export function buildChatBlocks(
  material: ChatMaterial,
  cfg: StyleConfig,
  metrics: FontMetrics,
  availW: number,
): ChatBlock[] {
  const c = chatCfg(cfg)
  const base = Math.max(12, Math.round(c.fontSize))
  const metaSize = Math.max(MIN_META_SIZE, Math.round(base * 0.62))
  // 昵称 / 已读共用一行；时间已独立成系统块，不再占这一行
  const metaRowH = Math.round(metaSize * 1.7)
  const lineHeight = Math.round(base * c.lineHeightRatio)
  const gapAfter = Math.round(base * c.gapRatio)
  const avatarCol = c.showAvatar ? c.avatarSize + Math.round(c.avatarGap) : 0
  const bubbleMaxW = Math.max(base * 3, Math.round(availW * c.bubbleMaxWidth) - avatarCol)

  /** 量出一个块（人物气泡 / 系统提示）；头部高度由调用方按需补。 */
  const measureBlock = (text: string, side: ChatSide, author: string): ChatBlock | null => {
    const isSystem = side === 'system'
    const msgSize = isSystem ? Math.max(16, Math.round(base * 0.68)) : base
    const msgLineHeight = isSystem ? Math.round(msgSize * 1.4) : lineHeight
    // 系统消息没有头像、字号更小，内边距按字号比例缩放，小气泡才不会上下空一截
    const msgPadX = Math.round(c.bubblePadX * (msgSize / base))
    // 系统提示没有气泡底，上下留白交给块前/块后间距，自身不再加内边距
    const msgPadY = isSystem ? 0 : Math.round(c.bubblePadY * (msgSize / base))
    const maxBubbleW = isSystem ? Math.max(base * 4, Math.round(availW * 0.9)) : bubbleMaxW
    const maxTextW = Math.max(base * 2, maxBubbleW - msgPadX * 2)
    const lines = measure(text, msgSize, isSystem ? 400 : cfg.text.fontWeight, maxTextW, cfg, metrics)
    if (lines.length === 0) return null

    const bubbleW = Math.min(maxBubbleW, Math.ceil(longestLine(lines)) + msgPadX * 2)
    const bubbleH = lines.length * msgLineHeight + msgPadY * 2
    // 无气泡背景，靠块前/块后留白与人物消息拉开距离
    const gapBefore = isSystem ? Math.round(base * c.gapRatio * 1.2) : 0
    const blockGapAfter = isSystem ? Math.round(gapAfter * 1.6) : gapAfter
    return {
      side,
      author,
      lines,
      fontSize: msgSize,
      lineHeight: msgLineHeight,
      bubbleW,
      bubbleH,
      padX: msgPadX,
      padY: msgPadY,
      headHeight: 0,
      metaSize,
      gapBefore,
      gapAfter: blockGapAfter,
      height: gapBefore + bubbleH + blockGapAfter,
    }
  }

  const out: ChatBlock[] = []
  let prev: ChatMessage | null = null

  for (let i = 0; i < material.messages.length; i++) {
    const m = material.messages[i]

    // system 是时间/场景提示：比人物气泡小、居中、单独成块
    if (m.side === 'system') {
      const block = measureBlock(m.text, 'system', '')
      if (block) out.push(block)
      prev = m
      continue
    }

    // 同一人连发时不重复昵称与时间
    const sameAsPrev = prev !== null && prev.side === m.side && prev.author === m.author
    const lastRead =
      m.side === 'right' &&
      m.read === true &&
      !material.messages.slice(i + 1).some((x) => x.side === 'right')
    const showHead = !(sameAsPrev && !lastRead)

    // 时间不再跟着气泡走，而是作为独立的系统提示居中显示；
    // 只在会显示头部的位置插入，连发不重复。
    if (c.showTime && m.time && showHead) {
      const timeBlock = measureBlock(m.time, 'system', '')
      if (timeBlock) out.push(timeBlock)
    }

    const block = measureBlock(m.text, m.side, m.author)
    if (!block) {
      prev = m
      continue
    }

    // 昵称 / 已读行：两者都关时不占高度
    let headHeight = showHead ? metaRowH : 0
    const hasMeta = c.showName || (lastRead && c.showRead)
    if (headHeight > 0 && !hasMeta) headHeight = 0
    block.headHeight = headHeight
    block.height = (block.gapBefore ?? 0) + headHeight + block.bubbleH + block.gapAfter
    block.read = lastRead && c.showRead ? true : undefined
    block.time = '' // 时间已拆成系统块，避免在头部重复画

    out.push(block)
    prev = m
  }

  return out
}

interface SplitResult {
  head: ChatBlock
  tail: ChatBlock
}

/** 把超高气泡按行切成「本页能放下的部分 + 剩余部分」。 */
function splitBlock(block: ChatBlock, space: number): SplitResult | null {
  if (block.lines.length < 2 || block.lineHeight <= 0) return null
  if (block.side === 'system') return null

  // 拆开后每一块都自带上下内边距，因此先扣掉两份内边距再算行数
  const padY = block.bubbleH - block.lines.length * block.lineHeight
  const usable = space - block.headHeight - block.gapAfter - padY
  const take = Math.floor(usable / block.lineHeight)
  if (take < 1 || take >= block.lines.length) return null

  const headLines = block.lines.slice(0, take)
  const tailLines = block.lines.slice(take)
  return {
    head: {
      ...block,
      lines: headLines,
      bubbleH: padY + headLines.length * block.lineHeight,
      height: block.headHeight + padY + headLines.length * block.lineHeight + block.gapAfter,
    },
    tail: {
      ...block,
      lines: tailLines,
      continued: true,
      bubbleH: padY + tailLines.length * block.lineHeight,
      // 续块保留昵称行：渲染层要在这一行标「续」，没有它就没地方放
      headHeight: Math.max(block.headHeight, Math.round(block.metaSize * 1.7)),
      height:
        Math.max(block.headHeight, Math.round(block.metaSize * 1.7)) +
        padY +
        tailLines.length * block.lineHeight +
        block.gapAfter,
    },
  }
}

/** 按可用高度装箱；宁可多一页，也不把半行画到画布外。 */
export function packChatBlocks(blocks: ChatBlock[], availH: number): ChatBlock[][] {
  const pages: ChatBlock[][] = []
  let cur: ChatBlock[] = []
  let used = 0

  const flush = (): void => {
    if (cur.length === 0) return
    pages.push(cur)
    cur = []
    used = 0
  }

  for (const block of blocks) {
    let rest: ChatBlock | undefined = block
    while (rest) {
      const space = availH - used
      if (rest.height <= space) {
        cur.push(rest)
        used += rest.height
        rest = undefined
        break
      }

      const split = splitBlock(rest, space)
      if (!split) {
        // 放不下又切不了：当前页非空就换页重试，空页则接受这一块的溢出
        if (cur.length === 0) {
          cur.push(rest)
          rest = undefined
          break
        }
        flush()
        continue
      }

      cur.push(split.head)
      flush()
      rest = split.tail
    }
  }

  flush()
  return pages
}

/**
 * 完整对话布局入口：没有材料时整份输出为空，
 * 绝不拿原文冒充对话内容。
 */
export function buildChatLayout(
  material: ChatMaterial | null,
  cfg: StyleConfig,
  metrics: FontMetrics,
): LayoutOutput {
  const started = performance.now()
  const frame = chatFrame(cfg)
  const { geo } = frame
  const pages: Page[] = []

  if (material) {
    const blocks = buildChatBlocks(material, cfg, metrics, geo.availW)
    for (const packed of packChatBlocks(blocks, geo.availH)) {
      pages.push({
        index: pages.length,
        kind: 'chat',
        blocks: [],
        chatBlocks: packed,
        chatTitle: material.title,
        chatTheme: material.theme === 'dark' ? 'dark' : 'light',
        chatBg: material.background,
        usedHeight: packed.reduce((sum, b) => sum + b.height, 0),
      })
    }
  }

  const diag = buildDiagnostics(pages, geo, {
    splitParagraphs: 0,
    fixes: 0,
    violated: false,
    tightenedSpacing: false,
    fontSize: geo.fontSize,
    elapsedMs: performance.now() - started,
  })

  return {
    pages,
    diag,
    geometry: geo,
    fontSize: geo.fontSize,
    totalPages: pages.length,
    message: material ? '' : '对话素材尚未生成',
    violated: false,
  }
}
