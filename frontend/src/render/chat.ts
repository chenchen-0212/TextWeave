import type { ChatBlock, ChatConfig, ChatMode, ForumTheme, Geometry, Page, StyleConfig } from '../types'
import { defaultChatConfig } from '../types'
import type { BackgroundSource } from './CanvasRenderer'
import { applyFont } from './textPainter'
import { chatFrame, chatInputMetrics } from '../core/chatLayout'
import { drawBackground } from './background'

/**
 * 对话页绘制（聊天气泡版式）。
 *
 * 浅色 / 暗色两套色板，跟随材料里的 theme；页面可铺用户背景图。
 * 所有换行、字号、行高、气泡宽高都来自 core/chatLayout 的测量结果，
 * 这里只按坐标画，不再 measureText 决定换行。
 */

interface ChatPalette {
  pageBg: string
  barBg: string
  text: string
  secondary: string
  divider: string
  selfBubble: string
  selfText: string
  otherBubble: string
  otherText: string
  /** 系统消息气泡：灰底白字，与人物气泡区分 */
  systemBubble: string
  systemText: string
  inputBg: string
  /** 输入框卡片：底色 / 描边 / 聚焦描边 / 占位文字 / 工具图标 / 发送键 */
  inputCard: string
  inputBorder: string
  inputFocus: string
  inputPlaceholder: string
  toolIcon: string
  sendBg: string
  sendText: string
  sendDisabledBg: string
  sendDisabledText: string
  hint: string
  avatarText: string
  avatarColors: string[]
}

const LIGHT: ChatPalette = {
  pageBg: '#F7F8FA',
  barBg: '#FFFFFF',
  text: '#121212',
  secondary: '#8A94A6',
  divider: 'rgba(18, 18, 18, 0.08)',
  selfBubble: '#0B84FF',
  selfText: '#FFFFFF',
  otherBubble: '#E9EDF2',
  otherText: '#121212',
  systemBubble: '#6B7280',
  systemText: '#FFFFFF',
  inputBg: '#F2F3F5',
  inputCard: '#FFFFFF',
  inputBorder: 'rgba(18, 18, 18, 0.10)',
  inputFocus: '#0B84FF',
  inputPlaceholder: '#A6AEBB',
  toolIcon: '#5C6673',
  sendBg: '#0B84FF',
  sendText: '#FFFFFF',
  sendDisabledBg: '#D6DBE3',
  sendDisabledText: '#F7F8FA',
  hint: '#98A2B0',
  avatarText: '#3B4A5A',
  avatarColors: ['#DCE9FF', '#FFE3E3', '#DBF3E8', '#FFF1D6', '#EBE4FF'],
}

const DARK: ChatPalette = {
  pageBg: '#111214',
  barBg: '#1A1C1F',
  text: '#E8E8E8',
  secondary: '#8B919C',
  divider: 'rgba(255, 255, 255, 0.09)',
  selfBubble: '#0A6FD8',
  selfText: '#FFFFFF',
  otherBubble: '#2A2D31',
  otherText: '#E8E8E8',
  systemBubble: '#4B5563',
  systemText: '#FFFFFF',
  inputBg: '#15171A',
  inputCard: '#1F2226',
  inputBorder: 'rgba(255, 255, 255, 0.10)',
  inputFocus: '#4C8DFF',
  inputPlaceholder: '#6E7683',
  toolIcon: '#9AA3B0',
  sendBg: '#0A6FD8',
  sendText: '#FFFFFF',
  sendDisabledBg: '#33373D',
  sendDisabledText: '#6E7683',
  hint: '#7C8491',
  avatarText: '#D6E2F2',
  avatarColors: ['#26313F', '#3A2A2A', '#22352C', '#3A3320', '#2D2A3F'],
}

/** 微信皮肤的关键色：本人气泡绿、对方白底、主色偏绿。其余沿用浅/深色底。 */
const WECHAT_LIGHT: Partial<ChatPalette> = {
  selfBubble: '#95EC69',
  selfText: '#111111',
  otherBubble: '#FFFFFF',
  otherText: '#111111',
  inputFocus: '#07C160',
  sendBg: '#07C160',
}
const WECHAT_DARK: Partial<ChatPalette> = {
  selfBubble: '#3D7A3A',
  selfText: '#FFFFFF',
  otherBubble: '#2A2D31',
  otherText: '#E8E8E8',
  inputFocus: '#07C160',
  sendBg: '#07C160',
}

/** 按对话模式覆盖基础色板；用户手动设过的颜色在绘制处仍优先。 */
function paletteOf(theme: ForumTheme | undefined, mode: ChatMode): ChatPalette {
  const base = theme === 'dark' ? DARK : LIGHT
  if (mode === 'wechat') return { ...base, ...(theme === 'dark' ? WECHAT_DARK : WECHAT_LIGHT) }
  return base
}

function chatCfg(cfg: StyleConfig): ChatConfig {
  return cfg.chat ?? defaultChatConfig()
}

function hline(
  ctx: CanvasRenderingContext2D,
  y: number,
  x: number,
  w: number,
  color: string,
): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + w, y)
  ctx.stroke()
  ctx.restore()
}

function avatarColor(name: string, palette: ChatPalette): string {
  let h = 0
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  return palette.avatarColors[h % palette.avatarColors.length]
}

function letterOf(name: string): string {
  return [...(name.trim() || '友')][0]
}

function drawAvatar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  name: string,
  family: string,
  palette: ChatPalette,
  image?: BackgroundSource,
): void {
  if (image) {
    const side = Math.min(image.width, image.height)
    const sx = (image.width - side) / 2
    const sy = (image.height - side) / 2
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.clip()
    ctx.drawImage(image.image, sx, sy, side, side, cx - r, cy - r, r * 2, r * 2)
    ctx.restore()
    return
  }

  ctx.save()
  ctx.fillStyle = avatarColor(name, palette)
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fill()
  applyFont(ctx, family, Math.round(r * 0.9), 600, palette.avatarText, 0)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(letterOf(name), cx, cy)
  ctx.restore()
}

/** 顶部状态栏：只画时间与信号/电池示意，位置固定，保证导出可复现。 */
function drawStatusBar(
  ctx: CanvasRenderingContext2D,
  cfg: StyleConfig,
  height: number,
  width: number,
  palette: ChatPalette,
): void {
  const size = Math.max(14, Math.round(height * 0.34))
  const cy = height / 2
  applyFont(ctx, cfg.text.fontFamily, size, 600, palette.text, 0)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText('9:41', width * 0.06, cy)

  const right = width * 0.94
  const barW = Math.round(size * 0.22)
  for (let i = 0; i < 4; i++) {
    const h = size * (0.18 + i * 0.12)
    ctx.fillStyle = palette.text
    ctx.fillRect(right - barW * 4 - size * 0.6 + i * (barW + 2), cy + size * 0.3 - h, barW, h)
  }
  // 电池：外框 + 电量
  const bw = size * 1.1
  const bh = size * 0.55
  ctx.strokeStyle = palette.text
  ctx.lineWidth = 1.5
  ctx.strokeRect(right - bw, cy - bh / 2, bw, bh)
  ctx.fillStyle = palette.text
  ctx.fillRect(right - bw + 2, cy - bh / 2 + 2, (bw - 4) * 0.7, bh - 4)
  ctx.fillRect(right + 1, cy - bh * 0.18, 2, bh * 0.36)
}

/** 会话标题栏：返回箭头 + 居中标题 + 分割线；没有标题也保留栏高。 */
function drawTitleBar(
  ctx: CanvasRenderingContext2D,
  cfg: StyleConfig,
  height: number,
  width: number,
  title: string,
  palette: ChatPalette,
): void {
  const c = chatCfg(cfg)
  const cy = height / 2
  const mid = Math.round(height * 0.3)
  ctx.save()
  ctx.strokeStyle = palette.text
  ctx.lineWidth = Math.max(2, height * 0.028)
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(mid + height * 0.09, cy - height * 0.1)
  ctx.lineTo(mid, cy)
  ctx.lineTo(mid + height * 0.09, cy + height * 0.1)
  ctx.stroke()
  ctx.restore()

  if (title) {
    applyFont(
      ctx,
      cfg.text.fontFamily,
      c.titleFontSize,
      600,
      c.titleColor || palette.text,
      cfg.text.letterSpacing,
    )
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(title, width / 2, cy)
  }
  hline(ctx, height, 0, width, palette.divider)
}

type ToolIcon = 'emoji' | 'image' | 'file' | 'more'

/** 工具按钮图标：全部用矢量描边拼，风格与 QQ 输入框的线性图标一致。 */
function drawToolIcon(
  ctx: CanvasRenderingContext2D,
  kind: ToolIcon,
  x: number,
  y: number,
  size: number,
  color: string,
): void {
  const s = size
  ctx.save()
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = Math.max(1.5, s * 0.085)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  switch (kind) {
    case 'emoji': {
      ctx.beginPath()
      ctx.arc(x + s / 2, y + s * 0.48, s * 0.42, 0, Math.PI * 2)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x + s * 0.34, y + s * 0.4, s * 0.05, 0, Math.PI * 2)
      ctx.arc(x + s * 0.66, y + s * 0.4, s * 0.05, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(x + s / 2, y + s * 0.5, s * 0.24, Math.PI * 0.18, Math.PI * 0.82)
      ctx.stroke()
      break
    }
    case 'image': {
      ctx.beginPath()
      ctx.roundRect(x + s * 0.08, y + s * 0.14, s * 0.84, s * 0.72, s * 0.14)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x + s * 0.32, y + s * 0.36, s * 0.06, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(x + s * 0.16, y + s * 0.76)
      ctx.lineTo(x + s * 0.42, y + s * 0.5)
      ctx.lineTo(x + s * 0.6, y + s * 0.66)
      ctx.lineTo(x + s * 0.74, y + s * 0.54)
      ctx.lineTo(x + s * 0.86, y + s * 0.68)
      ctx.stroke()
      break
    }
    case 'file': {
      ctx.beginPath()
      ctx.moveTo(x + s * 0.2, y + s * 0.1)
      ctx.lineTo(x + s * 0.58, y + s * 0.1)
      ctx.lineTo(x + s * 0.82, y + s * 0.34)
      ctx.lineTo(x + s * 0.82, y + s * 0.9)
      ctx.lineTo(x + s * 0.2, y + s * 0.9)
      ctx.closePath()
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(x + s * 0.58, y + s * 0.1)
      ctx.lineTo(x + s * 0.58, y + s * 0.34)
      ctx.lineTo(x + s * 0.82, y + s * 0.34)
      ctx.stroke()
      break
    }
    default: {
      for (const dx of [0.24, 0.5, 0.76]) {
        ctx.beginPath()
        ctx.arc(x + s * dx, y + s * 0.5, s * 0.075, 0, Math.PI * 2)
        ctx.fill()
      }
      break
    }
  }
  ctx.restore()
}

/**
 * 底部输入条：按 `chat.inputStyle` 切换 QQ / 微信两种外观。
 *
 * 导出图是静态的，没有指针，所以只呈现「正在输入 / 空闲 / 不可发送」三种
 * 可见状态；悬停态无从表达，也就不画。
 */
function drawInputBar(
  ctx: CanvasRenderingContext2D,
  cfg: StyleConfig,
  height: number,
  top: number,
  width: number,
  palette: ChatPalette,
): void {
  const style = chatCfg(cfg).inputStyle
  if (style === 'none') return
  if (style === 'wechat') {
    drawWeChatInputBar(ctx, cfg, height, top, width, palette)
    return
  }
  drawQQInputBar(ctx, cfg, height, top, width, palette)
}

/** 微信输入条用的品牌绿，深浅色主题下保持一致 */
const WECHAT_SEND = '#07C160'

/** 语音键：话筒轮廓，左侧固定一列。 */
function drawVoiceIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
): void {
  const s = size
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(1.5, s * 0.09)
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.roundRect(cx - s * 0.15, cy - s * 0.46, s * 0.3, s * 0.56, s * 0.15)
  ctx.stroke()
  // 拾音弧与底座
  ctx.beginPath()
  ctx.arc(cx, cy + s * 0.02, s * 0.36, Math.PI * 0.12, Math.PI * 0.88)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(cx, cy + s * 0.38)
  ctx.lineTo(cx, cy + s * 0.48)
  ctx.stroke()
  ctx.restore()
}

/** 微信右侧的「+」：圆圈加十字。 */
function drawPlusIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string,
): void {
  const r = size * 0.44
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(1.5, size * 0.08)
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(cx - r * 0.5, cy)
  ctx.lineTo(cx + r * 0.5, cy)
  ctx.moveTo(cx, cy - r * 0.5)
  ctx.lineTo(cx, cy + r * 0.5)
  ctx.stroke()
  ctx.restore()
}

/**
 * 微信风格输入条：灰底横条 + 左侧语音键 + 白色输入框。
 * 空闲时右侧是表情与加号，输入中换成绿色发送键，结构贴近移动端微信。
 */
function drawWeChatInputBar(
  ctx: CanvasRenderingContext2D,
  cfg: StyleConfig,
  height: number,
  top: number,
  width: number,
  palette: ChatPalette,
): void {
  const c = chatCfg(cfg)
  const m = chatInputMetrics(cfg, width)
  const base = Math.max(12, Math.round(c.fontSize))
  const disabled = c.inputState === 'disabled'
  const focused = c.inputState === 'focus'
  const left = Math.max(0, Math.round(c.padding.left))
  const right = width - Math.max(0, Math.round(c.padding.right))

  ctx.save()
  ctx.fillStyle = palette.inputBg
  ctx.fillRect(0, top, width, height)
  hline(ctx, top, 0, width, palette.divider)
  ctx.restore()

  const rowH = height - m.outer * 2
  const cy = top + height / 2
  const gap = Math.round(base * 0.28)
  const iconSize = Math.round(rowH * 0.56)
  const iconColor = disabled ? palette.inputPlaceholder : palette.toolIcon

  drawVoiceIcon(ctx, left + iconSize / 2, cy, iconSize, iconColor)

  // 发送键只在输入中（或不可发送）出现，空闲时退化为表情 + 加号
  const sendW = Math.round(base * 2.4)
  const sendH = Math.round(rowH * 0.72)
  const showSend = focused || disabled
  const actionsW = showSend ? sendW : iconSize * 2 + gap
  const fieldX = left + iconSize + gap
  const fieldH = Math.round(rowH * 0.8)
  const fieldY = cy - fieldH / 2
  const fieldW = Math.max(base * 4, right - actionsW - gap * 2 - fieldX)
  const padX = Math.round(base * 0.5)

  // 输入框：白底小圆角，聚焦时描边
  ctx.save()
  ctx.fillStyle = palette.inputCard
  ctx.beginPath()
  ctx.roundRect(fieldX, fieldY, fieldW, fieldH, Math.round(base * 0.28))
  ctx.fill()
  if (focused && !disabled) {
    ctx.strokeStyle = palette.inputFocus
    ctx.lineWidth = Math.max(2, base * 0.04)
    ctx.stroke()
  }
  ctx.restore()

  const placeholder = disabled ? '暂时无法发送消息' : '输入消息'
  const cursorW = Math.max(2, Math.round(base * 0.05))
  let textX = fieldX + padX
  applyFont(ctx, cfg.text.fontFamily, base, 400, palette.inputPlaceholder, cfg.text.letterSpacing)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.save()
  ctx.beginPath()
  ctx.rect(fieldX, fieldY, fieldW, fieldH)
  ctx.clip()
  if (focused && !disabled) {
    ctx.fillStyle = palette.inputFocus
    ctx.fillRect(textX, cy - fieldH * 0.3, cursorW, fieldH * 0.6)
    ctx.fillStyle = palette.inputPlaceholder
    textX += cursorW + Math.round(base * 0.14)
  }
  ctx.fillText(placeholder, textX, cy)
  ctx.restore()

  const actionsX = right - actionsW
  if (showSend) {
    ctx.save()
    ctx.fillStyle = disabled ? palette.sendDisabledBg : WECHAT_SEND
    ctx.beginPath()
    ctx.roundRect(right - sendW, cy - sendH / 2, sendW, sendH, Math.round(sendH * 0.2))
    ctx.fill()
    ctx.restore()
    applyFont(
      ctx,
      cfg.text.fontFamily,
      Math.round(base * 0.64),
      600,
      disabled ? palette.sendDisabledText : '#FFFFFF',
      0,
    )
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('发送', right - sendW / 2, cy)
    ctx.textAlign = 'left'
    return
  }

  drawToolIcon(ctx, 'emoji', actionsX, cy - iconSize / 2, iconSize, iconColor)
  drawPlusIcon(ctx, actionsX + iconSize + gap + iconSize / 2, cy, iconSize, iconColor)
}

/**
 * QQ 风格输入条：白色浮动卡片 → 多行输入区（占位文字 / 聚焦光标）→ 工具行
 * （表情、图片、文件、更多 + 快捷键提示 + 发送按钮）。
 */
function drawQQInputBar(
  ctx: CanvasRenderingContext2D,
  cfg: StyleConfig,
  height: number,
  top: number,
  width: number,
  palette: ChatPalette,
): void {
  const c = chatCfg(cfg)
  const m = chatInputMetrics(cfg, width)
  const base = Math.max(12, Math.round(c.fontSize))
  const disabled = c.inputState === 'disabled'
  const focused = c.inputState === 'focus'

  ctx.save()
  ctx.fillStyle = palette.inputBg
  ctx.fillRect(0, top, width, height)
  hline(ctx, top, 0, width, palette.divider)
  ctx.restore()

  const cardY = top + m.outer
  const cardH = height - m.outer * 2
  const radius = Math.min(Math.round(base * 0.6), cardH / 3)

  // 卡片：先投影再描边，投影只跟随填充，不会把描边叠成两圈
  ctx.save()
  ctx.shadowColor = disabled ? 'rgba(0, 0, 0, 0.04)' : 'rgba(0, 0, 0, 0.10)'
  ctx.shadowBlur = base * 0.35
  ctx.shadowOffsetY = base * 0.06
  ctx.fillStyle = palette.inputCard
  ctx.beginPath()
  ctx.roundRect(m.cardX, cardY, m.cardW, cardH, radius)
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.strokeStyle = focused && !disabled ? palette.inputFocus : palette.inputBorder
  ctx.lineWidth = focused && !disabled ? Math.max(2, base * 0.045) : Math.max(1, base * 0.025)
  ctx.beginPath()
  ctx.roundRect(m.cardX, cardY, m.cardW, cardH, radius)
  ctx.stroke()
  ctx.restore()

  // 输入区：多行高度已在排版层预留，这里只画首行占位与聚焦光标
  const ix = m.cardX + m.padIn
  const iy = cardY + m.padIn
  const cursorW = Math.max(2, Math.round(base * 0.05))
  const placeholder = disabled ? '暂时无法发送消息' : '输入消息…'

  let textX = ix
  if (focused && !disabled) {
    ctx.save()
    ctx.fillStyle = palette.inputFocus
    ctx.fillRect(
      ix,
      iy + Math.round(m.lineHeight * 0.12),
      cursorW,
      Math.round(m.lineHeight * 0.76),
    )
    ctx.restore()
    textX = ix + cursorW + Math.round(base * 0.14)
  }

  applyFont(ctx, cfg.text.fontFamily, base, 400, palette.inputPlaceholder, cfg.text.letterSpacing)
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  // 窄画布上占位文字可能比输入区宽，裁到卡片内而不是画到外面
  ctx.save()
  ctx.beginPath()
  ctx.rect(ix, iy, m.cardW - m.padIn * 2, m.inputH)
  ctx.clip()
  ctx.fillText(placeholder, textX, iy)
  ctx.restore()

  // 工具行：先定发送按钮，剩余宽度才分给图标，窄画布自动少画几个
  const ty = iy + m.inputH + m.gap
  const iconSize = Math.round(m.toolH * 0.62)
  const iconY = ty + (m.toolH - iconSize) / 2
  const iconGap = Math.round(base * 0.62)
  const iconColor = disabled ? palette.inputPlaceholder : palette.toolIcon
  const sendW = Math.round(base * 2.2)
  const sendX = m.cardX + m.cardW - m.padIn - sendW
  const toolsRoom = sendX - ix - Math.round(base * 0.5)
  const maxIcons = Math.max(1, Math.floor((toolsRoom + iconGap) / (iconSize + iconGap)))
  const tools = (['emoji', 'image', 'file', 'more'] as ToolIcon[]).slice(
    0,
    Math.min(4, maxIcons),
  )
  let iconX = ix
  for (const tool of tools) {
    drawToolIcon(ctx, tool, iconX, iconY, iconSize, iconColor)
    iconX += iconSize + iconGap
  }
  const iconsRight = iconX - iconGap
  ctx.save()
  ctx.fillStyle = disabled ? palette.sendDisabledBg : c.selfBubble || palette.sendBg
  ctx.beginPath()
  ctx.roundRect(sendX, ty, sendW, m.toolH, Math.round(m.toolH * 0.28))
  ctx.fill()
  ctx.restore()

  applyFont(
    ctx,
    cfg.text.fontFamily,
    Math.round(base * 0.64),
    600,
    disabled ? palette.sendDisabledText : palette.sendText,
    0,
  )
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('发送', sendX + sendW / 2, ty + m.toolH / 2)

  // 快捷键提示：空间不够时自动省略，窄画布（移动端比例）不会挤成一团
  const hint = 'Enter 发送'
  applyFont(ctx, cfg.text.fontFamily, Math.round(base * 0.5), 400, palette.hint, 0)
  const hintW = ctx.measureText(hint).width
  const hintRight = sendX - Math.round(base * 0.5)
  if (hintRight - hintW > iconsRight + base) {
    ctx.textAlign = 'right'
    ctx.fillText(hint, hintRight, ty + m.toolH / 2)
  }
  ctx.textAlign = 'left'
}

function drawBubble(
  ctx: CanvasRenderingContext2D,
  block: ChatBlock,
  x: number,
  top: number,
  cfg: StyleConfig,
  palette: ChatPalette,
): void {
  const c = chatCfg(cfg)
  const isSystem = block.side === 'system'
  const isSelf = block.side === 'right'
  const radiusBase = isSystem ? (c.systemBubbleRadius ?? c.bubbleRadius) : c.bubbleRadius
  const radius = Math.min(radiusBase, Math.min(block.bubbleW, block.bubbleH) / 2)
  // 微信模式下系统提示（时间/场景）直接浮在聊天背景上，不画气泡底
  const bareSystem = isSystem && c.mode === 'wechat'
  const bg = isSystem
    ? c.systemBubble || palette.systemBubble
    : isSelf
      ? c.selfBubble || palette.selfBubble
      : c.otherBubble || palette.otherBubble
  const fg = isSystem
    ? bareSystem
      ? c.systemText || palette.secondary
      : c.systemText || palette.systemText
    : isSelf
      ? c.selfText || palette.selfText
      : c.otherText || palette.otherText

  ctx.save()
  // 人物气泡的小尾巴：靠头像一侧伸出的小三角。先画尾巴，气泡填充会盖住它的根部
  if (!isSystem) {
    const tw = Math.max(0, Math.round(c.tailLength))
    if (tw > 0) {
      // 三角形高度随长度走，保持一个稳定的形状；上下位置由 tailOffset 控制并夹在气泡内
      const th = Math.max(6, Math.round(tw * 1.4))
      const lo = top + th / 2
      const hi = top + block.bubbleH - th / 2
      const cy =
        hi > lo ? Math.min(Math.max(top + c.tailOffset, lo), hi) : top + block.bubbleH / 2
      ctx.fillStyle = bg
      ctx.beginPath()
      if (isSelf) {
        const bx = x + block.bubbleW
        ctx.moveTo(bx - 1, cy - th / 2)
        ctx.lineTo(bx + tw, cy)
        ctx.lineTo(bx - 1, cy + th / 2)
      } else {
        const bx = x
        ctx.moveTo(bx + 1, cy - th / 2)
        ctx.lineTo(bx - tw, cy)
        ctx.lineTo(bx + 1, cy + th / 2)
      }
      ctx.closePath()
      ctx.fill()
    }
  }
  if (!bareSystem) {
    ctx.fillStyle = bg
    ctx.beginPath()
    ctx.roundRect(x, top, block.bubbleW, block.bubbleH, radius)
    ctx.fill()
  }
  ctx.restore()

  applyFont(
    ctx,
    cfg.text.fontFamily,
    block.fontSize,
    isSystem ? 400 : cfg.text.fontWeight,
    fg,
    cfg.text.letterSpacing,
  )
  // 行高比字号多出的留白平分到上下，否则 em 框贴行首会让文字整体偏上
  ctx.textBaseline = 'middle'
  // 系统消息是短提示，气泡内文字居中；人物消息保持左对齐
  ctx.textAlign = isSystem ? 'center' : 'left'
  const textX = isSystem ? x + block.bubbleW / 2 : x + block.padX
  let y = top + block.padY + block.lineHeight / 2
  for (const line of block.lines) {
    if (line.text) ctx.fillText(line.text, textX, y)
    y += block.lineHeight
  }
  ctx.textAlign = 'left'
}

/** 绘制一页对话，返回内容结束的 y。 */
export function drawChatPage(
  ctx: CanvasRenderingContext2D,
  page: Page,
  cfg: StyleConfig,
  _geo: Geometry,
  avatars?: Map<string, BackgroundSource>,
  bgImage?: BackgroundSource | null,
): number {
  const blocks = page.chatBlocks ?? []
  const frame = chatFrame(cfg)
  const c = chatCfg(cfg)
  const width = cfg.canvas.width
  const height = cfg.canvas.height
  const palette = paletteOf(page.chatTheme, c.mode)
  const avatarSize = c.showAvatar ? c.avatarSize : 0
  const avatarGap = c.showAvatar ? Math.round(c.avatarGap) : 0
  const avatarCol = c.showAvatar ? avatarSize + avatarGap : 0

  ctx.fillStyle = palette.pageBg
  ctx.fillRect(0, 0, width, height)
  if (bgImage && page.chatBg?.path) {
    drawBackground(ctx, bgImage.image, bgImage.width, bgImage.height, page.chatBg, width, height)
  }

  // 顶部两条带用半透明底，压在背景图上仍能读清标题与时间
  ctx.save()
  ctx.fillStyle = palette.barBg
  ctx.globalAlpha = bgImage && page.chatBg?.path ? 0.92 : 1
  ctx.fillRect(0, 0, width, frame.statusBar + frame.titleBar)
  ctx.restore()

  if (frame.statusBar > 0) drawStatusBar(ctx, cfg, frame.statusBar, width, palette)
  if (frame.titleBar > 0) {
    ctx.save()
    ctx.translate(0, frame.statusBar)
    drawTitleBar(ctx, cfg, frame.titleBar, width, page.chatTitle ?? '', palette)
    ctx.restore()
  }

  const left = frame.left
  const right = width - frame.right
  const x0 = frame.statusBar + frame.titleBar + frame.top
  let y = x0

  for (const block of blocks) {
    // system 自带块前留白，和上一条人物气泡分开，避免视觉上叠在一起
    const top = y + (block.gapBefore ?? 0)
    if (block.side === 'system') {
      // 系统提示：灰色气泡、白字，默认在预览区水平居中，位置可整体左右偏移
      const centerX = width / 2 + (c.systemOffsetX ?? 0)
      const bubbleX = Math.max(
        left,
        Math.min(right - block.bubbleW, centerX - block.bubbleW / 2),
      )
      drawBubble(ctx, block, bubbleX, top, cfg, palette)
      y += block.height
      continue
    }

    const isSelf = block.side === 'right'
    const bubbleX = isSelf ? right - avatarCol - block.bubbleW : left + avatarCol
    const bubbleRight = bubbleX + block.bubbleW
    const avatarCx = isSelf
      ? right - avatarSize / 2
      : left + avatarSize / 2
    const bubbleTop = top + block.headHeight
    const avatarCy =
      c.avatarAlign === 'center'
        ? bubbleTop + block.bubbleH / 2
        : c.avatarAlign === 'bottom'
          ? bubbleTop + block.bubbleH - avatarSize / 2
          : bubbleTop + avatarSize / 2

    if (c.showAvatar) {
      drawAvatar(
        ctx,
        avatarCx,
        avatarCy,
        avatarSize / 2,
        block.author,
        cfg.text.fontFamily,
        palette,
        avatars?.get(block.author),
      )
    }

    // 元信息行：昵称、时间、已读共用一行，字号比气泡小一号
    if (block.headHeight > 0) {
      const metaY = top
      applyFont(ctx, cfg.text.fontFamily, block.metaSize, 400, palette.secondary, 0)

      if (c.showName && block.author) {
        ctx.textAlign = isSelf ? 'right' : 'left'
        ctx.fillText(block.author, isSelf ? bubbleRight : bubbleX, metaY)
      }
      if (block.time) {
        ctx.textAlign = isSelf ? 'left' : 'right'
        ctx.fillText(block.time, isSelf ? bubbleX : bubbleRight, metaY)
      }
      if (block.read) {
        ctx.textAlign = 'left'
        ctx.fillText('已读', bubbleX, metaY)
      }
    }

    drawBubble(ctx, block, bubbleX, top + block.headHeight, cfg, palette)

    // 长消息跨页后的续块：标在气泡外侧，避免压住气泡内文字
    if (block.continued) {
      applyFont(ctx, cfg.text.fontFamily, block.metaSize, 400, palette.secondary, 0)
      ctx.textBaseline = 'middle'
      ctx.textAlign = isSelf ? 'right' : 'left'
      const markX = isSelf ? Math.max(left, bubbleX - 8) : Math.min(right, bubbleRight + 8)
      ctx.fillText('续', markX, top + block.headHeight + block.bubbleH / 2)
      ctx.textAlign = 'left'
    }

    y += block.height
  }

  if (frame.inputBar > 0) {
    drawInputBar(ctx, cfg, frame.inputBar, height - frame.inputBar, width, palette)
  }

  return y
}
