import type { Geometry, Page, QaMaterial, QaPageData, StyleConfig } from '../types'
import { defaultQaConfig, forumPageBg } from '../types'
import { withAlpha } from '../utils/color'

import {
  qaFrame,
  qaNavActionPositions,
  qaStatusBarHeight,
  QA_HEADER_BASE_FONT_SIZE,
  QA_HEADER_BASE_LINE_HEIGHT,
} from '../core/qaLayout'
import type { BackgroundSource } from './CanvasRenderer'
import { applyFont } from './textPainter'

/**
 * 问答页绘制（知乎问答版式）。
 *
 * 坐标约定：**所有函数都吃逻辑像素（画布坐标）**，参考稿上的常量在 core/qaLayout
 * 里已经乘过 scale。图标例外——它们的路径数据是按参考稿像素量出来的，
 * 所以 drawIcon 内部再乘 scale，调用方传参考稿坐标。
 *
 * 图标用 Path2D 直接吃 SVG 路径字符串：路径是照参考稿一比一重建的，
 * 整体缩放后描边宽度跟着缩，不必为每个画布尺寸重算。
 */

interface QaPalette {
  pageBg: string
  title: string
  text: string
  secondary: string
  bio: string
  muted: string
  accent: string
  badge: string
  dividerTop: string
  dividerBottom: string
  pill: string
  pillFooter: string
  icon: string
  home: string
  status: string
  battery: string
  batteryTrack: string
}

const LIGHT: QaPalette = {
  pageBg: '#FFFFFF',
  title: '#181818',
  text: '#1B1B1B',
  secondary: '#95949A',
  bio: '#97969B',
  muted: '#868588',
  accent: '#4870C4',
  badge: '#B3904B',
  dividerTop: '#EFEFEF',
  dividerBottom: '#ECECEC',
  pill: '#F6F6F6',
  pillFooter: '#F8F8FA',
  icon: '#383838',
  home: '#575757',
  status: '#1A1A1A',
  battery: '#5B595A',
  batteryTrack: '#8E8E93',
}

const DARK: QaPalette = {
  pageBg: '#121212',
  title: '#EDEDED',
  text: '#E4E4E4',
  secondary: '#8B919C',
  bio: '#8B919C',
  muted: '#8B919C',
  accent: '#6E9BFF',
  badge: '#C9A45C',
  dividerTop: 'rgba(255,255,255,0.09)',
  dividerBottom: 'rgba(255,255,255,0.09)',
  pill: '#1F1F22',
  pillFooter: '#1D1D20',
  icon: '#D8D8D8',
  home: '#D8D8D8',
  status: '#F2F2F2',
  battery: '#BDBDBD',
  batteryTrack: '#8E8E93',
}

/** 中文字身墨迹顶端到基线的距离 / 字号；不同字族不一样，drawQaPage 开头实测一次 */
let ascent = 0.88

/**
 * 实测当前字族的「墨迹顶端 → 基线」比例。
 * 微软雅黑的中宫比思源黑体矮约 0.1em，固定 0.88 会让整页正文统一低 3px。
 */
function measureAscent(ctx: CanvasRenderingContext2D, cfg: StyleConfig, size: number): number {
  applyFont(ctx, cfg.text.fontFamily, size, 400, '#000000', 0)
  // applyFont 把基线设成 top，必须在 alphabetic 下量，否则 ascent 恒为 0
  ctx.textBaseline = 'alphabetic'
  const m = ctx.measureText('国')
  const a = m.actualBoundingBoxAscent
  return a && a > 0 ? a / size : 0.88
}

interface IconDef {
  /** 参考稿上的墨迹宽高 */
  w: number
  h: number
  /** 参考稿上的描边宽度 */
  sw: number
  paths?: string[]
  fills?: string[]
}

/**
 * 图标表：坐标与路径都来自参考稿的矢量重建（scripts/zhihu-ad/page.html）。
 * 路径坐标系与本图标的 w/h 一致，绘制时整体乘 scale。
 */
const ICONS: Record<string, IconDef> = {
  back: { w: 20, h: 35, sw: 3.4, paths: ['M17 2.5 L3.5 17.5 L17 32.5'] },
  invite: {
    w: 23,
    h: 24,
    sw: 2.1,
    paths: [
      'M13.8 6.6a4.6 4.6 0 1 1-9.2 0 4.6 4.6 0 0 1 9.2 0Z',
      'M1.4 19.4c0-4 2.2-7 7.8-7s7.8 3 7.8 7',
      'M18.6 15.6v6.4M15.4 18.8h6.4',
    ],
  },
  write: {
    w: 23,
    h: 23,
    sw: 2.1,
    paths: [
      'M9.4 2.6H4.2a1.9 1.9 0 0 0-1.9 1.9v14.2a1.9 1.9 0 0 0 1.9 1.9h14.2a1.9 1.9 0 0 0 1.9-1.9v-5.2',
      'M13.2 9.6 20.6 2.2a1.6 1.6 0 0 1 2.2 2.2l-7.4 7.4-3.1.9z',
    ],
  },
  search: {
    w: 34,
    h: 34,
    sw: 2.6,
    paths: ['M25 14.4a10.6 10.6 0 1 1-21.2 0 10.6 10.6 0 0 1 21.2 0Z', 'M22.4 22.4 30.6 30.6'],
  },
  badge: {
    w: 29,
    h: 32,
    sw: 2.6,
    paths: ['M14.5 1.6 26.6 8.2v15.6L14.5 30.4 2.4 23.8V8.2z'],
    fills: ['M8.6 21.6V12.8l3.1 3.4 2.8-4.6 2.8 4.6 3.1-3.4v8.8z'],
  },
  share: {
    w: 39,
    h: 30,
    sw: 3,
    paths: ['M22.4 1.4 37.4 15 22.4 28.6v-6.6C13.4 22 5.4 24.3 1.7 28.6 1.7 17.6 9 10.7 22.4 9.9z'],
  },
  chev: { w: 7, h: 15, sw: 1.9, paths: ['M1.4 1.4 5.8 7.5 1.4 13.6'] },
  headset: {
    w: 21,
    h: 21,
    sw: 1.9,
    paths: ['M3 12.4V10a7.5 7.5 0 0 1 15 0v2.4'],
    fills: [
      'M3.4 11.6h3.2a1.8 1.8 0 0 1 1.8 1.8v2a1.8 1.8 0 0 1-1.8 1.8H3.4a1.8 1.8 0 0 1-1.8-1.8v-2a1.8 1.8 0 0 1 1.8-1.8Z',
      'M14.4 11.6h3.2a1.8 1.8 0 0 1 1.8 1.8v2a1.8 1.8 0 0 1-1.8 1.8h-3.2a1.8 1.8 0 0 1-1.8-1.8v-2a1.8 1.8 0 0 1 1.8-1.8Z',
    ],
  },
  up: { w: 47, h: 44, sw: 3.2, paths: ['M23.5 4.2 43.6 38.6H3.4z'] },
  down: { w: 41, h: 38, sw: 3.2, paths: ['M20.5 33.8 3.4 4.2h34.2z'] },
  star: {
    w: 47,
    h: 46,
    sw: 3.1,
    paths: ['M23.5 3.6 30.1 17l14.6 1.8-10.7 10.2 2.7 14.5-13.2-7.2-13.2 7.2 2.7-14.5L2.3 18.8 16.9 17z'],
  },
  comment: { w: 43, h: 45, sw: 3, paths: ['M43 21.5A18.6 18.6 0 1 1 32 5.9', 'M32 35.6v8.2h-5.4'] },
  more: {
    w: 6,
    h: 29,
    sw: 0,
    fills: [
      'M5.8 3a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0Z',
      'M5.8 14.5a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0Z',
      'M5.8 26a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0Z',
    ],
  },
  mute: {
    w: 29,
    h: 25,
    sw: 2,
    paths: [
      'M7.6 17.4c0-2.4.2-6 1-7.6a5.5 5.5 0 0 1 9.8 0c.8 1.6 1 5.2 1 7.6',
      'M6 18.4h16',
      'M3.4 2.4 25.6 22.6',
    ],
  },
  wifi: {
    w: 32,
    h: 22,
    sw: 2.8,
    paths: ['M2.4 7.2a21 21 0 0 1 27.2 0', 'M7.4 12a14 14 0 0 1 17.2 0', 'M12.2 16.8a7 7 0 0 1 7.6 0'],
    fills: ['M17.3 20a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 0 1 2.6 0Z'],
  },
  signal: {
    w: 21,
    h: 13,
    sw: 0,
    fills: [
      'M1 9h1.6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1Z',
      'M6.4 6h1.6a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H6.4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z',
      'M11.8 3h1.6a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-1.6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z',
      'M17.2 0h1.6a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-1.6a1 1 0 0 1-1-1V1a1 1 0 0 1 1-1Z',
    ],
  },
  dots: {
    w: 19,
    h: 4,
    sw: 0,
    fills: ['M4 2a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z', 'M11.5 2a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z', 'M19 2a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z'],
  },
  notify: {
    w: 20,
    h: 18,
    sw: 1.8,
    paths: [
      'M5.5 1h9A4.5 4.5 0 0 1 19 5.5v7a4.5 4.5 0 0 1-4.5 4.5h-9A4.5 4.5 0 0 1 1 12.5v-7A4.5 4.5 0 0 1 5.5 1Z',
      'M14.2 9a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 0 1 8.4 0Z',
    ],
  },
  float: { w: 30, h: 30, sw: 3.6, paths: ['M5 4.5 15 13l10-8.5', 'M5 15.5 15 24l10-8.5'] },
}

const pathCache = new Map<string, Path2D>()

function pathOf(d: string): Path2D {
  let p = pathCache.get(d)
  if (!p) {
    p = new Path2D(d)
    pathCache.set(d, p)
  }
  return p
}

function paintIcon(
  ctx: CanvasRenderingContext2D,
  def: IconDef,
  cx: number,
  cy: number,
  scale: number,
  color: string,
  iconScale: number,
): void {
  const k = Math.max(0.1, iconScale)
  ctx.save()
  // 围绕图标中心缩放：与文字共用中线时，不同字号下也能保持居中对齐
  ctx.translate(cx, cy)
  ctx.scale(scale * k, scale * k)
  ctx.translate(-def.w / 2, -def.h / 2)
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = def.sw
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const d of def.paths ?? []) ctx.stroke(pathOf(d))
  for (const d of def.fills ?? []) ctx.fill(pathOf(d))
  ctx.restore()
}

/** 按图标中心坐标画图标（逻辑像素），用于和文字中线对齐 */
function drawIconCentered(
  ctx: CanvasRenderingContext2D,
  name: string,
  cx: number,
  cy: number,
  scale: number,
  color: string,
  iconScale = 1,
): void {
  const def = ICONS[name]
  if (!def) return
  paintIcon(ctx, def, cx, cy, scale, color, iconScale)
}

interface TextOpts {
  maxWidth?: number
  /** 宽度不够时缩小字号而不是截断 */
  shrink?: boolean
  /** 覆盖全局字距（状态栏时间按参考稿收紧） */
  spacing?: number
  /** 按墨迹垂直中心定位（忽略 inkTop） */
  centerY?: number
}

/** 画一行文字：y 是墨迹顶端，与参考图的测量口径一致 */
function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  inkTop: number,
  size: number,
  weight: number,
  color: string,
  cfg: StyleConfig,
  align: CanvasTextAlign = 'left',
  opts?: TextOpts,
): void {
  if (!text) return
  const spacing = opts?.spacing ?? cfg.text.letterSpacing
  applyFont(ctx, cfg.text.fontFamily, size, weight, color, spacing)
  // applyFont 用的是 top 基线，换成 alphabetic 才能按墨迹顶端定位
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = align
  const out = opts?.maxWidth ? ellipsized(ctx, text, opts.maxWidth) : text
  ctx.fillText(out, x, inkTop + size * ascent)
}

/**
 * 正式墨迹顶端定位：数字/拉丁字母的墨迹比汉字矮，沿用汉字的 ascent
 * 会整行掉下来，底栏数字和小图标挨在一起时最明显。
 */
function drawInkText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  inkTop: number,
  size: number,
  weight: number,
  color: string,
  cfg: StyleConfig,
  align: CanvasTextAlign = 'left',
  opts?: TextOpts,
): void {
  if (!text) return
  const spacing = opts?.spacing ?? cfg.text.letterSpacing
  applyFont(ctx, cfg.text.fontFamily, size, weight, color, spacing)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = align
  let out = text
  if (opts?.maxWidth && opts.maxWidth > 0) {
    const w = widthOf(ctx, out)
    if (w > opts.maxWidth) {
      if (opts.shrink) {
        const fit = opts.maxWidth / w
        // 缩到 0.6 仍放不下就不再继续压小，改为省略，避免出现不可读的蚂蚁字
        size *= Math.max(0.6, fit)
        applyFont(ctx, cfg.text.fontFamily, size, weight, color, spacing)
        if (fit < 0.6) out = ellipsized(ctx, out, opts.maxWidth)
      } else {
        out = ellipsized(ctx, out, opts.maxWidth)
      }
    }
  }
  const m = ctx.measureText(out)
  const a = m.actualBoundingBoxAscent || size * ascent
  const d = m.actualBoundingBoxDescent || 0
  const baseline = opts?.centerY != null ? opts.centerY + (a - d) / 2 : inkTop + a
  ctx.fillText(out, x, baseline)
}

/** 量一段文字的宽度（沿用当前 ctx 的字体与字距） */
function widthOf(ctx: CanvasRenderingContext2D, text: string): number {
  return ctx.measureText(text).width
}

/** 放不下时从末尾截断并补省略号；调用前 ctx 已设好字体 */
function ellipsized(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return ''
  if (widthOf(ctx, text) <= maxWidth) return text
  const chars = Array.from(text)
  while (chars.length > 1) {
    chars.pop()
    const next = `${chars.join('').trimEnd()}…`
    if (widthOf(ctx, next) <= maxWidth) return next
  }
  return '…'
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, h / 2, w / 2))
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + radius, radius)
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius)
  ctx.arcTo(x, y + h, x, y + h - radius, radius)
  ctx.arcTo(x, y, x + radius, y, radius)
  ctx.closePath()
}

const LETTER_LIGHT = ['#E8F0FE', '#FDECEC', '#E6F6EF', '#FDF5E3', '#EFE9FF']
const LETTER_DARK = ['#1F2A3A', '#33232A', '#1F3029', '#322C1E', '#272338']

function drawAvatar(
  ctx: CanvasRenderingContext2D,
  material: QaMaterial,
  src: BackgroundSource | null | undefined,
  x: number,
  y: number,
  d: number,
  palette: QaPalette,
  cfg: StyleConfig,
  dark: boolean,
): void {
  if (src) {
    const side = Math.min(src.width, src.height)
    const sx = (src.width - side) / 2
    const sy = (src.height - side) / 2
    ctx.save()
    ctx.beginPath()
    ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2)
    ctx.clip()
    ctx.drawImage(src.image, sx, sy, side, side, x, y, d, d)
    ctx.restore()
    return
  }
  let h = 0
  for (const ch of material.author || '友') h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  const pool = dark ? LETTER_DARK : LETTER_LIGHT
  ctx.save()
  ctx.beginPath()
  ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2)
  ctx.fillStyle = pool[h % pool.length]
  ctx.fill()
  ctx.restore()
  drawText(
    ctx,
    [...(material.author.trim() || '友')][0],
    x + d / 2,
    y + d / 2 - d * 0.31,
    d * 0.6,
    600,
    palette.text,
    cfg,
    'center',
  )
}

export function drawQaPage(
  ctx: CanvasRenderingContext2D,
  page: Page,
  cfg: StyleConfig,
  _geo: Geometry,
  avatar?: BackgroundSource | null,
): void {
  const data = page.qa
  const material = page.qaMaterial
  if (!data || !material) return

  const qa = cfg.qa ?? defaultQaConfig()
  const dark = material.theme === 'dark'
  const palette = dark ? DARK : LIGHT
  const scale = data.scale
  const frame = qaFrame(cfg, Math.max(1, data.titleLines.length))
  const W = cfg.canvas.width
  const H = cfg.canvas.height

  const px = (v: number): number => v * scale

  // 文字与强调色可以被配置覆盖，未设置时跟随主题色板
  // 先按正文大小实测一次字面高，后面所有文字定位都用它
  ascent = measureAscent(ctx, cfg, Math.max(12, data.bodyFontSize))

  const headerScale = Math.max(0.4, qa.headerFontSize / QA_HEADER_BASE_FONT_SIZE)
  const lhScale = Math.max(0.4, qa.headerLineHeightRatio / QA_HEADER_BASE_LINE_HEIGHT)
  const headerSpacing = qa.headerLetterSpacing * scale
  const hp = qa.headerPadding
  const dxL = (hp.left - 30) * scale
  const dxR = (30 - hp.right) * scale
  const titleColor = qa.headerTitleColor || qa.textColor || palette.title
  const bodyColor = qa.textColor || palette.text
  const secondary = qa.secondaryColor || palette.secondary
  const bioColor = qa.secondaryColor || palette.bio
  const accent = qa.accentColor || palette.accent
  const headerIconColor = qa.headerTitleColor || palette.icon

  // ---- 页面底色：先铺主题底色，再叠模板/自定义色，画布始终不透明 ----
  ctx.fillStyle = palette.pageBg
  ctx.fillRect(0, 0, W, H)
  const tone = forumPageBg(qa.backgroundTone, qa.customBg, dark ? 'dark' : 'light')
  if (tone) {
    ctx.save()
    ctx.fillStyle = withAlpha(tone, Math.min(1, Math.max(0, qa.bgAlpha)))
    ctx.fillRect(0, 0, W, H)
    ctx.restore()
  }

  // 续页只排正文，不再画状态栏 / 导航栏 / 标题 / 作者栏 / 赞同行
  if (data.continued) {
    drawQaBody(ctx, data, cfg, bodyColor, px)
    return
  }

  // ---- 状态栏（苹果风格）----
  if (qa.showStatusBar) drawAppleStatusBar(ctx, material, palette, cfg, scale)

  // ---- 导航栏（图标与文案统一按同一行中线对齐）----
  if (qa.showNavBar) {
    const navSize = 23 * scale * headerScale
    const navCenterY = frame.navCenterY
    if (qa.showBackIcon !== false) {
      const backScale = headerScale * (qa.backIconScale || 1)
      drawIconCentered(ctx, 'back', 39 * scale + dxL, navCenterY, scale, headerIconColor, backScale)
    }
    const inviteLabel = material.navInvite || '邀请回答'
    const writeLabel = material.navWrite || '写回答'
    const inviteMaxW = px(513 - 10 - 395)
    const writeMaxW = px(638 - 10 - 544)
    applyFont(ctx, cfg.text.fontFamily, navSize, 400, accent, headerSpacing)
    const navPos = qaNavActionPositions({
      scale,
      headerScale,
      canvasWidth: W,
      rightPadding: hp.right,
      showSearch: qa.showSearchIcon !== false,
      offset: qa.navActionsOffset ?? 0,
      gap: qa.navActionsGap ?? 26,
      inviteTextWidth: widthOf(ctx, ellipsized(ctx, inviteLabel, inviteMaxW)),
      writeTextWidth: widthOf(ctx, ellipsized(ctx, writeLabel, writeMaxW)),
    })
    const inviteTextX = navPos.inviteTextX
    const writeTextX = navPos.writeTextX
    drawIconCentered(
      ctx,
      'invite',
      inviteTextX - 6 * scale * headerScale - (ICONS.invite.w * scale * headerScale) / 2,
      navCenterY,
      scale,
      accent,
      headerScale,
    )
    drawInkText(ctx, inviteLabel, inviteTextX, 0, navSize, 400, accent, cfg, 'left', {
      maxWidth: inviteMaxW,
      spacing: headerSpacing,
      centerY: navCenterY,
    })
    drawIconCentered(
      ctx,
      'write',
      writeTextX - 8 * scale * headerScale - (ICONS.write.w * scale * headerScale) / 2,
      navCenterY,
      scale,
      accent,
      headerScale,
    )
    drawInkText(ctx, writeLabel, writeTextX, 0, navSize, 400, accent, cfg, 'left', {
      maxWidth: writeMaxW,
      spacing: headerSpacing,
      centerY: navCenterY,
    })
    if (qa.showSearchIcon !== false) {
      const searchScale = headerScale * (qa.searchIconScale || 1)
      drawIconCentered(ctx, 'search', 655 * scale + dxR, navCenterY, scale, headerIconColor, searchScale)
    }
  }

  // ---- 标题：换行已在 core 里算好，这里只按行画 ----
  if (qa.showQuestionTitle) {
    let titleY = frame.titleTop
    for (const l of data.titleLines) {
      drawText(ctx, l.text, frame.headerLeft, titleY, qa.titleFontSize * scale, 700, titleColor, cfg, 'left', {
        spacing: headerSpacing,
      })
      titleY += frame.titleLineHeight
    }
  }

  // ---- 第一条分割线（标题与作者栏都显示时才需要）----
  if (qa.showQuestionTitle && qa.showAuthorBlock) {
    ctx.fillStyle = palette.dividerTop
    ctx.fillRect(0, frame.dividerTopY, W, Math.max(1, px(1.5)))
  }

  // ---- 作者栏 ----
  if (qa.showAuthorBlock) {
    const avatarTop = frame.avatarTop
    const avatarSize = px(65) * headerScale
    const followPillW = 127 * scale * headerScale
    const followPillX = 616 * scale + dxR - followPillW
    const avatarX = px(28) + dxL
    const nameX = px(28 + 82 * headerScale) + dxL
    const bioX = px(28 + 81 * headerScale) + dxL
    const nameCenterY = avatarTop + 15 * scale * headerScale
    const pillCenterY = avatarTop + 32 * scale * headerScale
    drawAvatar(ctx, material, avatar, avatarX, avatarTop, avatarSize, palette, cfg, dark)
    // 徽标跟在昵称后面，昵称过长时截断，避免压住徽标或关注按钮
    const nameSize = px(25.5) * headerScale
    const badgeGap = px(12) * headerScale
    const badgeW = ICONS.badge.w * scale * headerScale
    const maxNameW = Math.max(0, followPillX - px(12) * headerScale - badgeGap - badgeW - nameX)
    applyFont(ctx, cfg.text.fontFamily, nameSize, 600, titleColor, headerSpacing)
    const authorText = ellipsized(ctx, material.author, maxNameW)
    const authorW = widthOf(ctx, authorText)
    drawInkText(ctx, authorText, nameX, 0, nameSize, 600, titleColor, cfg, 'left', {
      spacing: headerSpacing,
      centerY: nameCenterY,
    })
    // 认证徽标与昵称共用同一垂直中线
    drawIconCentered(
      ctx,
      'badge',
      nameX + authorW + badgeGap + badgeW / 2,
      nameCenterY,
      scale,
      palette.badge,
      headerScale,
    )
    if (material.bio) {
      const bioSize = px(22.4) * headerScale
      const maxBioW = Math.max(0, followPillX - px(10) * headerScale - bioX)
      applyFont(ctx, cfg.text.fontFamily, bioSize, 400, bioColor, headerSpacing)
      const bio = ellipsized(ctx, material.bio, maxBioW)
      drawText(ctx, bio, bioX, avatarTop + px(42) * headerScale * lhScale, bioSize, 400, bioColor, cfg, 'left', {
        spacing: headerSpacing,
      })
    }
    drawFollowPill(ctx, frame, material, palette, cfg, scale)
    // 分享图标与「已关注」胶囊共用同一垂直中线
    drawIconCentered(
      ctx,
      'share',
      (636 + ICONS.share.w / 2) * scale + dxR,
      pillCenterY,
      scale,
      headerIconColor,
      headerScale,
    )

    // ---- 赞同行 ----
    drawVoteLine(ctx, frame, material, secondary, accent, cfg, scale)
  }

  // ---- 正文：按 core 给的坐标逐行画 ----
  drawQaBody(ctx, data, cfg, bodyColor, px)
}

/** 画当前页的正文块（第一页与续页共用） */
function drawQaBody(
  ctx: CanvasRenderingContext2D,
  data: QaPageData,
  cfg: StyleConfig,
  bodyColor: string,
  px: (v: number) => number,
): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, data.bodyTop - px(4), cfg.canvas.width, Math.max(0, data.bodyHeight + px(8)))
  ctx.clip()
  applyFont(ctx, cfg.text.fontFamily, data.bodyFontSize, cfg.text.fontWeight, bodyColor, cfg.text.letterSpacing)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  // 行高与段间距都与 core 的测量一致：行高按字号比例，段距同理
  const qa = cfg.qa ?? defaultQaConfig()
  const paraGap = Math.round(data.bodyFontSize * qa.paragraphSpacingRatio)
  let y = data.bodyTop
  for (let pi = 0; pi < data.paragraphs.length; pi++) {
    const para = data.paragraphs[pi]
    const indentFirst = data.indentFirst?.[pi] ?? true
    for (let i = 0; i < para.length; i++) {
      // 段首行按配置右移缩进；跨页续接的半段不再缩进
      const x = data.bodyX + (i === 0 && indentFirst ? data.indent : 0)
      ctx.fillText(para[i].text, x, y + data.bodyFontSize * ascent)
      y += data.bodyLineHeight
    }
    y += paraGap
  }
  ctx.restore()
}

/** 「已关注」胶囊；未关注时是强调色实心按钮 */
function drawFollowPill(
  ctx: CanvasRenderingContext2D,
  frame: ReturnType<typeof qaFrame>,
  material: QaMaterial,
  palette: QaPalette,
  cfg: StyleConfig,
  scale: number,
): void {
  const qa = cfg.qa ?? defaultQaConfig()
  const headerScale = Math.max(0.4, qa.headerFontSize / QA_HEADER_BASE_FONT_SIZE)
  const headerSpacing = qa.headerLetterSpacing * scale
  const dxR = (30 - qa.headerPadding.right) * scale
  const w = 127 * scale * headerScale
  const h = 52 * scale * headerScale
  // 胶囊右边缘随顶部区域右边距移动，缩放后向左收，避免靠近分享图标
  const pillX = 616 * scale + dxR - w
  // 胶囊顶端比头像顶端低 6 个参考像素（随顶部字号缩放）
  const pillY = frame.avatarTop + 6 * scale * headerScale
  ctx.save()
  roundRect(ctx, pillX, pillY, w, h, h / 2)
  ctx.fillStyle = material.followed ? palette.pill : '#0A6CFF'
  ctx.fill()
  ctx.restore()
  drawInkText(
    ctx,
    material.followed ? '已关注' : '关注',
    pillX + w / 2,
    0,
    22.5 * scale * headerScale,
    400,
    material.followed ? palette.muted : '#FFFFFF',
    cfg,
    'center',
    {
      spacing: headerSpacing,
      maxWidth: w - 12 * scale * headerScale,
      shrink: true,
      centerY: pillY + h / 2,
    },
  )
}

/** 「45 人赞同了该回答 ›」+ 右侧「N 人正在看」 */
function drawVoteLine(
  ctx: CanvasRenderingContext2D,
  frame: ReturnType<typeof qaFrame>,
  material: QaMaterial,
  secondary: string,
  accent: string,
  cfg: StyleConfig,
  scale: number,
): void {
  const qa = cfg.qa ?? defaultQaConfig()
  const headerScale = Math.max(0.4, qa.headerFontSize / QA_HEADER_BASE_FONT_SIZE)
  const headerSpacing = qa.headerLetterSpacing * scale
  const dxL = (qa.headerPadding.left - 30) * scale
  const y = frame.voteTop
  const centerY = y + 12 * scale * headerScale
  const numSize = 24 * scale * headerScale
  const voteX = 29 * scale + dxL
  drawInkText(ctx, material.votes, voteX, 0, numSize, 400, secondary, cfg, 'left', {
    spacing: headerSpacing,
    centerY,
  })
  applyFont(ctx, cfg.text.fontFamily, numSize, 400, secondary, headerSpacing)
  const numW = widthOf(ctx, material.votes)

  const textSize = 22.4 * scale * headerScale
  const textX = voteX + numW + 8 * scale * headerScale
  drawInkText(ctx, '人赞同了该回答', textX, 0, textSize, 400, secondary, cfg, 'left', {
    spacing: headerSpacing,
    centerY,
  })
  applyFont(ctx, cfg.text.fontFamily, textSize, 400, secondary, headerSpacing)
  const tailX = textX + widthOf(ctx, '人赞同了该回答')
  const chevW = ICONS.chev.w * scale * headerScale
  const chevGap = 4 * scale * headerScale
  drawIconCentered(ctx, 'chev', tailX + chevGap + chevW / 2, centerY, scale, secondary, headerScale)
  const leftEnd = tailX + chevGap + chevW

  if (material.viewers) {
    // 右侧提示按顶部区域右边距右对齐，文案过长时截断，避免贴边被裁或撞上左侧赞同行
    const rightEdge = frame.headerRight
    const gap = 8 * scale * headerScale
    const headsetW = ICONS.headset.w * scale * headerScale
    const maxTextW = Math.max(0, rightEdge - leftEnd - 12 * scale * headerScale - gap - headsetW)
    const viewersSize = textSize
    applyFont(ctx, cfg.text.fontFamily, viewersSize, 400, accent, headerSpacing)
    const viewers = ellipsized(ctx, material.viewers, maxTextW)
    const viewersW = widthOf(ctx, viewers)
    drawInkText(ctx, viewers, rightEdge, 0, viewersSize, 400, accent, cfg, 'right', {
      spacing: headerSpacing,
      centerY,
    })
    drawIconCentered(
      ctx,
      'headset',
      rightEdge - viewersW - gap - headsetW / 2,
      centerY,
      scale,
      accent,
      headerScale,
    )
  }
}

/** 状态栏时间只显示到分钟，并按 24 小时制限制在 00:00–23:59 */
function formatStatusTime(raw: string): string {
  const m = raw.trim().match(/^(\d{1,2})\s*[:：]\s*(\d{1,2})/)
  if (!m) return '9:41'
  const hour = Math.max(0, Math.min(23, Number(m[1])))
  const minute = Math.max(0, Math.min(59, Number(m[2])))
  return `${hour}:${String(minute).padStart(2, '0')}`
}

/** 苹果风格状态栏：左侧时间，右侧信号 / Wi‑Fi / 带电量数字的电池 */
function drawAppleStatusBar(
  ctx: CanvasRenderingContext2D,
  material: QaMaterial,
  palette: QaPalette,
  cfg: StyleConfig,
  scale: number,
): void {
  const qa = cfg.qa ?? defaultQaConfig()
  const headerScale = Math.max(0.4, qa.headerFontSize / QA_HEADER_BASE_FONT_SIZE)
  const headerSpacing = qa.headerLetterSpacing * scale
  const color = qa.headerTitleColor || palette.status
  const statusH = qaStatusBarHeight(cfg)
  const contentH = 27 * headerScale
  // 默认高度下保持原图中线 41.5；缩到最小时紧贴上下边界，不让图标或文字溢出
  const centerYRef = Math.max(contentH / 2, statusH - 22.5 * headerScale)
  const centerY = centerYRef * scale

  drawInkText(
    ctx,
    formatStatusTime(material.time),
    qa.statusTimeLeft * scale,
    0,
    27 * scale * headerScale,
    600,
    color,
    cfg,
    'left',
    {
      spacing: headerSpacing,
      centerY,
      maxWidth: Math.max(0, (506 - qa.statusTimeLeft) * scale),
      shrink: true,
    },
  )

  // 信号：四格递增圆角竖条，整体垂直中心与电池对齐；随顶部字号一起缩放
  const heights = [6, 9.5, 13, 16]
  const bottom = 49.5
  const barCx = 547.15
  ctx.save()
  ctx.translate(barCx * scale, centerY)
  ctx.scale(scale * headerScale, scale * headerScale)
  ctx.fillStyle = color
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i]
    roundRect(
      ctx,
      535 + i * 6.7 - barCx,
      bottom - h - 41.5,
      4.2,
      h,
      1.3,
    )
    ctx.fill()
  }
  ctx.restore()

  drawIconCentered(
    ctx,
    'wifi',
    (572 + ICONS.wifi.w / 2) * scale,
    centerY,
    scale,
    color,
    headerScale,
  )
  drawBattery(ctx, 617, centerY, scale, palette, material.battery || '85', cfg, color)
}

function drawBattery(
  ctx: CanvasRenderingContext2D,
  refX: number,
  centerY: number,
  scale: number,
  palette: QaPalette,
  text: string,
  cfg: StyleConfig,
  color: string,
): void {
  const qa = cfg.qa ?? defaultQaConfig()
  const headerScale = Math.max(0.4, qa.headerFontSize / QA_HEADER_BASE_FONT_SIZE)
  const headerSpacing = qa.headerLetterSpacing * scale
  const raw = text.trim()
  const pct = Math.max(0, Math.min(100, Number.parseFloat(raw) || 0))
  const w = 36
  const h = 19
  const r = 5
  const centerX = (refX + w / 2) * scale
  // 电池图形围绕自身中心随顶部字号一起缩放，垂直中心跟随状态栏中线
  ctx.save()
  ctx.translate(centerX, centerY)
  ctx.scale(scale * headerScale, scale * headerScale)
  ctx.translate(-w / 2, -h / 2)
  // 电池右侧小凸点
  ctx.fillStyle = palette.batteryTrack
  roundRect(ctx, w + 1.2, (h - 8) / 2, 2.2, 8, 1.1)
  ctx.fill()
  // 底槽 + 按电量比例填充
  roundRect(ctx, 0, 0, w, h, r)
  ctx.fillStyle = palette.batteryTrack
  ctx.fill()
  ctx.save()
  roundRect(ctx, 0, 0, w, h, r)
  ctx.clip()
  ctx.fillStyle = color
  ctx.fillRect(0, 0, (w * pct) / 100, h)
  ctx.restore()
  ctx.restore()
  // 电量数字压在电池框内，按墨迹中心与电池中心对齐
  drawInkText(ctx, raw || '0', centerX, 0, 16.5 * scale * Math.min(headerScale, 1.25), 700, palette.pageBg, cfg, 'center', {
    maxWidth: 32 * scale * Math.min(headerScale, 1.25),
    shrink: true,
    spacing: headerSpacing,
    centerY,
  })
}
