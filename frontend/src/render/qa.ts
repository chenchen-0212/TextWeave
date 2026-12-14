import type { Geometry, Page, QaMaterial, StyleConfig } from '../types'
import { defaultQaConfig, forumPageBg } from '../types'
import { withAlpha } from '../utils/color'

import { qaFrame } from '../core/qaLayout'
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
  status: '#CD869B',
  battery: '#5B595A',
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
  status: '#CD869B',
  battery: '#BDBDBD',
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

/** 画图标：x/y 是**参考稿坐标**（左上角），内部乘 scale 落到画布上 */
function drawIcon(
  ctx: CanvasRenderingContext2D,
  name: string,
  refX: number,
  refY: number,
  scale: number,
  color: string,
): void {
  const def = ICONS[name]
  if (!def) return
  ctx.save()
  ctx.translate(refX * scale, refY * scale)
  ctx.scale(scale, scale)
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = def.sw
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const d of def.paths ?? []) ctx.stroke(pathOf(d))
  for (const d of def.fills ?? []) ctx.fill(pathOf(d))
  ctx.restore()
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
): void {
  if (!text) return
  applyFont(ctx, cfg.text.fontFamily, size, weight, color, cfg.text.letterSpacing)
  // applyFont 用的是 top 基线，换成 alphabetic 才能按墨迹顶端定位
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = align
  ctx.fillText(text, x, inkTop + size * ascent)
}

/** 量一段文字的宽度（沿用当前 ctx 的字体与字距） */
function widthOf(ctx: CanvasRenderingContext2D, text: string): number {
  return ctx.measureText(text).width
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

  const titleColor = qa.textColor || palette.title
  const bodyColor = qa.textColor || palette.text
  const secondary = qa.secondaryColor || palette.secondary
  const accent = qa.accentColor || palette.accent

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

  // ---- 状态栏 ----
  if (qa.showStatusBar) {
    drawText(ctx, material.time || '9:41', px(46), px(33), px(27), 600, palette.status, cfg)
    drawIcon(ctx, 'notify', 105, 34, scale, '#A8C4B8')
    drawIcon(ctx, 'dots', 138, 40, scale, palette.status)
    drawIcon(ctx, 'mute', 459, 29, scale, palette.status)
    // 双卡 5G：文字在左上、信号条在右下
    for (const [tx, bx] of [
      [492, 505],
      [533, 546],
    ]) {
      drawText(ctx, '5G', px(tx), px(30), px(13), 700, palette.status, cfg)
      drawIcon(ctx, 'signal', bx, 38, scale, palette.status)
    }
    drawIcon(ctx, 'wifi', 576, 32, scale, palette.status)
    drawBattery(ctx, 617, 31, scale, palette, material.battery || '85', cfg)
  }

  // ---- 导航栏 ----
  if (qa.showNavBar) {
    drawIcon(ctx, 'back', 29, 100, scale, palette.icon)
    drawIcon(ctx, 'invite', 366, 105, scale, accent)
    drawText(ctx, material.navInvite || '邀请回答', px(395), px(105), px(23), 400, accent, cfg)
    drawIcon(ctx, 'write', 513, 105, scale, accent)
    drawText(ctx, material.navWrite || '写回答', px(544), px(105), px(23), 400, accent, cfg)
    drawIcon(ctx, 'search', 638, 100, scale, palette.icon)
  }

  // ---- 标题：换行已在 core 里算好，这里只按行画 ----
  let titleY = frame.titleTop
  for (const l of data.titleLines) {
    drawText(ctx, l.text, px(30), titleY, qa.titleFontSize * scale, 700, titleColor, cfg)
    titleY += frame.titleLineHeight
  }

  // ---- 平台 · 回答数 · 关注数 › ----
  drawPlatformLine(ctx, frame, material, secondary, cfg, scale)

  // ---- 第一条分割线 ----
  ctx.fillStyle = palette.dividerTop
  ctx.fillRect(0, frame.dividerTopY, W, Math.max(1, px(1.5)))

  // ---- 作者栏 ----
  const avatarTop = frame.avatarTop
  drawAvatar(ctx, material, avatar, px(28), avatarTop, px(65), palette, cfg, dark)
  drawText(ctx, material.author, px(110), avatarTop + px(2), px(25.5), 600, titleColor, cfg)
  drawIcon(ctx, 'badge', 174, 333 + (avatarTop - px(334)) / scale, scale, palette.badge)
  if (material.bio) {
    drawText(ctx, material.bio, px(109), avatarTop + px(42), px(22.4), 400, palette.bio, cfg)
  }
  drawFollowPill(ctx, frame, material, palette, cfg, scale)
  drawIcon(ctx, 'share', 636, 352 + (avatarTop - px(334)) / scale, scale, palette.icon)

  // ---- 赞同行 ----
  drawVoteLine(ctx, frame, material, secondary, accent, cfg, scale)

  // ---- 正文：按 core 给的坐标逐行画，越界部分裁掉 ----
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, frame.bodyTop - px(4), W, Math.max(0, frame.bodyBottom - frame.bodyTop + px(8)))
  ctx.clip()
  applyFont(ctx, cfg.text.fontFamily, data.bodyFontSize, cfg.text.fontWeight, bodyColor, cfg.text.letterSpacing)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  // 行高与段间距都与 core 的测量一致：行高按字号比例，段距同理
  const paraGap = Math.round(data.bodyFontSize * (34 / 30.25))
  let y = data.bodyTop
  for (const para of data.paragraphs) {
    for (let i = 0; i < para.length; i++) {
      // 段首行按配置右移缩进，其余行贴着左边距
      const x = data.bodyX + (i === 0 ? data.indent : 0)
      ctx.fillText(para[i].text, x, y + data.bodyFontSize * ascent)
      y += data.bodyLineHeight
    }
    y += paraGap
  }
  ctx.restore()

  // ---- 底部分割线 + 互动底栏 ----
  ctx.fillStyle = palette.dividerBottom
  ctx.fillRect(0, frame.dividerBottomY, W, Math.max(1, px(2)))
  if (qa.showFooterBar) drawFooter(ctx, frame, material, palette, cfg, scale, avatar)

  // ---- Home 指示条 ----
  ctx.fillStyle = palette.home
  roundRect(ctx, px(229), frame.homeTop, px(246), px(8), px(4))
  ctx.fill()

  // ---- 浮层「收起」按钮（可选）----
  if (qa.showFloatButton) {
    const d = px(68)
    const cx = px(644)
    const cy = px(410)
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.14)'
    ctx.shadowBlur = px(9)
    ctx.shadowOffsetY = px(1)
    ctx.fillStyle = '#FFFFFF'
    ctx.beginPath()
    ctx.arc(cx, cy, d / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
    drawIcon(ctx, 'float', 644 - 15, 410 - 15, scale, '#2B2B2B')
  }
}

/** 「平台 · 991 个回答 · 1702 个关注 ›」：分段量宽后按参考稿间距顺序排 */
function drawPlatformLine(
  ctx: CanvasRenderingContext2D,
  frame: ReturnType<typeof qaFrame>,
  material: QaMaterial,
  color: string,
  cfg: StyleConfig,
  scale: number,
): void {
  const size = 23 * scale
  const segs: Array<{ text: string; gap: number }> = []
  if (material.platform) segs.push({ text: material.platform, gap: 11 })
  if (material.answers) segs.push({ text: '·', gap: 12 }, { text: `${material.answers} 个回答`, gap: 12 })
  if (material.followers) segs.push({ text: '·', gap: 12 }, { text: `${material.followers} 个关注`, gap: 15 })
  if (segs.length === 0) return

  applyFont(ctx, cfg.text.fontFamily, size, 400, color, cfg.text.letterSpacing)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  let x = 29 * scale
  const baseline = frame.subtitleTop + size * ascent
  for (const s of segs) {
    ctx.fillText(s.text, x, baseline)
    x += widthOf(ctx, s.text) + s.gap * scale
  }
  // 末尾小箭头与文字基线对齐
  drawIcon(ctx, 'chev', x / scale, (frame.subtitleTop + 4 * scale) / scale, scale, color)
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
  const pillX = 489 * scale
  // 胶囊顶端比头像顶端低 6 个参考像素
  const pillY = frame.avatarTop + 6 * scale
  const w = 127 * scale
  const h = 52 * scale
  ctx.save()
  roundRect(ctx, pillX, pillY, w, h, h / 2)
  ctx.fillStyle = material.followed ? palette.pill : '#0A6CFF'
  ctx.fill()
  ctx.restore()
  drawText(
    ctx,
    material.followed ? '已关注' : '关注',
    pillX + w / 2,
    pillY + h / 2 - 11 * scale,
    22.5 * scale,
    400,
    material.followed ? palette.muted : '#FFFFFF',
    cfg,
    'center',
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
  const y = frame.voteTop
  const numSize = 24 * scale
  drawText(ctx, material.votes, 29 * scale, y, numSize, 400, secondary, cfg)
  applyFont(ctx, cfg.text.fontFamily, numSize, 400, secondary, cfg.text.letterSpacing)
  const numW = widthOf(ctx, material.votes)

  const textX = 29 * scale + numW + 8 * scale
  drawText(ctx, '人赞同了该回答', textX, y + 1.6 * scale, 22.4 * scale, 400, secondary, cfg)
  applyFont(ctx, cfg.text.fontFamily, 22.4 * scale, 400, secondary, cfg.text.letterSpacing)
  const tailX = textX + widthOf(ctx, '人赞同了该回答')
  drawIcon(ctx, 'chev', tailX / scale + 4, y / scale + 4, scale, secondary)

  if (material.viewers) {
    drawIcon(ctx, 'headset', 563, y / scale + 1, scale, accent)
    drawText(ctx, material.viewers, 592 * scale, y, 22.4 * scale, 400, accent, cfg)
  }
}

/** 底栏：头像胶囊 + 五个互动图标 + 数字 */
function drawFooter(
  ctx: CanvasRenderingContext2D,
  frame: ReturnType<typeof qaFrame>,
  material: QaMaterial,
  palette: QaPalette,
  cfg: StyleConfig,
  scale: number,
  avatar?: BackgroundSource | null,
): void {
  const top = frame.footerTop
  const pillH = 61 * scale
  ctx.save()
  roundRect(ctx, 28 * scale, top, 135 * scale, pillH, pillH / 2)
  ctx.fillStyle = palette.pillFooter
  ctx.fill()
  ctx.restore()

  drawAvatar(ctx, material, avatar, 28 * scale, top, pillH, palette, cfg, palette.pageBg === DARK.pageBg)
  drawText(ctx, material.author, 102 * scale, top + 21 * scale, 20 * scale, 600, palette.title, cfg)

  // [图标, 参考稿 x, 相对底栏顶端的参考稿 y, 数字, 数字参考稿 x, 数字相对顶端 y]
  const items: Array<[string, number, number, string, number, number]> = [
    ['up', 301, 6, material.up, 325, 3],
    ['down', 387, 14, '', 0, 0],
    ['star', 474, 6, material.star, 495, 3],
    ['comment', 561, 6, material.comment, 582, 3],
    ['more', 651, 18, '', 0, 0],
  ]
  for (const [name, ix, iy, count, cx, cy] of items) {
    drawIcon(ctx, name, ix, iy + frame.footerTop / scale, scale, palette.icon)
    if (count) {
      drawText(ctx, count, cx * scale, top + cy * scale, 20 * scale, 400, palette.icon, cfg)
    }
  }
}

function drawBattery(
  ctx: CanvasRenderingContext2D,
  refX: number,
  refY: number,
  scale: number,
  palette: QaPalette,
  text: string,
  cfg: StyleConfig,
): void {
  ctx.save()
  ctx.translate(refX * scale, refY * scale)
  ctx.scale(scale, scale)
  ctx.strokeStyle = palette.battery
  ctx.lineWidth = 2.2
  ctx.beginPath()
  ctx.roundRect(1.4, 1.4, 33.2, 19.8, 5.4)
  ctx.stroke()
  ctx.lineWidth = 1.8
  for (const cx of [7.2, 28.8]) {
    ctx.beginPath()
    ctx.arc(cx, 23.2, 2.4, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()
  // 电量数字压在电池框内，用的是强调色而不是描边色
  drawText(ctx, text, (refX + 18) * scale, (refY + 4) * scale, 17.5 * scale, 600, palette.status, cfg, 'center')
}
