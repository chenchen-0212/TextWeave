import type { ForumBlock, ForumTheme, Geometry, Page, StyleConfig } from '../types'
import { DEFAULT_FORUM_BG, defaultTextEffects, forumPageBg } from '../types'
import { withAlpha } from '../utils/color'
import type { BackgroundSource } from './CanvasRenderer'
import { applyFont, drawTextDecorations } from './textPainter'
import { forumFrame } from '../core/formLayout'
import { drawBackground } from './background'

/**
 * 论坛帖子页绘制（知乎版式）。
 *
 * 浅色 / 暗色两套色板，跟随材料里的 theme；论坛输出不使用背景图与蒙版。
 * 所有换行、字号、行高、块高都来自 core/formLayout 的测量结果，这里只按坐标
 * 画文字与卡片，不再 measureText 决定换行。页眉刻意不放返回按钮。
 */

interface ForumPalette {
  pageBg: string
  text: string
  secondary: string
  divider: string
  cardBg: string
  accent: string
  avatarText: string
  avatarColors: string[]
}

const LIGHT: ForumPalette = {
  pageBg: '#FFFFFF',
  text: '#121212',
  secondary: '#8590A6',
  divider: 'rgba(18, 18, 18, 0.07)',
  cardBg: '#F7F8FA',
  accent: '#0066FF',
  avatarText: '#3B4A5A',
  avatarColors: ['#E8F0FE', '#FDECEC', '#E6F6EF', '#FDF5E3', '#EFE9FF'],
}

const DARK: ForumPalette = {
  pageBg: '#121212',
  text: '#E8E8E8',
  secondary: '#8B919C',
  divider: 'rgba(255, 255, 255, 0.09)',
  cardBg: '#1D1D1F',
  accent: '#4C8DFF',
  avatarText: '#D6E2F2',
  avatarColors: ['#1F2A3A', '#33232A', '#1F3029', '#322C1E', '#272338'],
}

/**
 * 取当前页色板。
 *
 * 背景颜色模板只覆盖页面底色，其余文字/卡片配色仍跟随浅色或暗色主题，
 * 这样换底色不会把文字对比度一起拖坏。模板对所有帖子页生效，保证多页一致。
 */
function paletteOf(theme: ForumTheme | undefined): ForumPalette {
  return theme === 'dark' ? DARK : LIGHT
}

function line(
  ctx: CanvasRenderingContext2D,
  y: number,
  x: number,
  w: number,
  color: string,
  thickness: number,
): void {
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(1, thickness)
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + w, y)
  ctx.stroke()
  ctx.restore()
}

function avatarColor(name: string, palette: ForumPalette): string {
  let h = 0
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  return palette.avatarColors[h % palette.avatarColors.length]
}

function letterOf(name: string): string {
  return [...(name.trim() || '友')][0]
}

/** 字母/首字头像：没有上传图片时使用 */
function letterAvatar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  name: string,
  family: string,
  palette: ForumPalette,
): void {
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

/** 上传头像按「居中裁方」方式铺满圆形 */
function imageAvatar(
  ctx: CanvasRenderingContext2D,
  src: BackgroundSource,
  cx: number,
  cy: number,
  r: number,
): void {
  const side = Math.min(src.width, src.height)
  const sx = (src.width - side) / 2
  const sy = (src.height - side) / 2

  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.clip()
  ctx.drawImage(src.image, sx, sy, side, side, cx - r, cy - r, r * 2, r * 2)
  ctx.restore()
}

function drawLines(
  ctx: CanvasRenderingContext2D,
  lines: ForumBlock['lines'],
  x: number,
  y: number,
  lineHeight: number,
): number {
  for (const l of lines) {
    if (l.text) ctx.fillText(l.text, x, y)
    y += lineHeight
  }
  return y
}

function drawHeader(
  ctx: CanvasRenderingContext2D,
  block: ForumBlock,
  x: number,
  y: number,
  width: number,
  cfg: StyleConfig,
  author: string,
  palette: ForumPalette,
  textColor: string,
  avatar?: BackgroundSource | null,
): void {
  const r = block.fontSize * 0.85
  const cy = y + block.headHeight / 2
  if (avatar) imageAvatar(ctx, avatar, x + r, cy, r)
  else letterAvatar(ctx, x + r, cy, r, author, cfg.text.fontFamily, palette)

  applyFont(ctx, cfg.text.fontFamily, block.fontSize, 600, textColor, cfg.text.letterSpacing)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(author, x + r * 2 + block.fontSize * 0.35, cy)

  // 时间固定在内容区右缘：不同画布比例下都与昵称同一中线
  applyFont(
    ctx,
    cfg.text.fontFamily,
    block.fontSize,
    400,
    palette.secondary,
    cfg.text.letterSpacing,
  )
  ctx.textAlign = 'right'
  ctx.fillText(block.meta ?? '', x + width, cy)
  ctx.textAlign = 'left'
}

/** 顶部页眉：标签按配置的左缩进画在这一行内，不随正文边距移动；没有返回按钮。 */
function drawTopBar(
  ctx: CanvasRenderingContext2D,
  cfg: StyleConfig,
  topBar: number,
  labelInset: number,
  site: string,
  palette: ForumPalette,
): void {
  const effects = cfg.forum?.siteEffects ?? defaultTextEffects()
  const size = cfg.forum?.siteFontSize ?? 38
  applyFont(
    ctx,
    cfg.text.fontFamily,
    size,
    700,
    cfg.forum?.siteColor || palette.accent,
    cfg.text.letterSpacing,
    effects,
  )
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  // 空标签不画文字，页眉分隔线保留
  if (site) {
    ctx.fillText(site, labelInset, topBar / 2)
    drawTextDecorations(ctx, site, labelInset, topBar / 2, size, effects, 'middle')
  }
  line(ctx, topBar, 0, cfg.canvas.width, palette.divider, 1.5)
}

/** 书评卡片：模块底色 + 首字头像 + 昵称 + 正文 */
function drawReviewCard(
  ctx: CanvasRenderingContext2D,
  block: ForumBlock,
  x: number,
  top: number,
  width: number,
  cfg: StyleConfig,
  palette: ForumPalette,
  textColor: string,
): void {
  const pad = block.cardPad ?? Math.round(block.fontSize * 0.8)
  const gap = block.gapAfter ?? 0
  const cardH = Math.max(1, block.height - gap)

  ctx.save()
  ctx.fillStyle = palette.cardBg
  ctx.beginPath()
  ctx.roundRect(x, top, width, cardH, Math.min(pad * 0.8, cardH / 2))
  ctx.fill()
  ctx.restore()

  const author = `${block.author || '书友'}${block.continued ? '（续）' : ''}`
  const r = block.fontSize * 0.55
  const headCenter = top + pad + block.headHeight / 2
  letterAvatar(ctx, x + pad + r, headCenter, r, author, cfg.text.fontFamily, palette)

  applyFont(
    ctx,
    cfg.text.fontFamily,
    Math.round(block.fontSize * 0.86),
    600,
    textColor,
    cfg.text.letterSpacing,
  )
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(author, x + pad + r * 2 + block.fontSize * 0.4, headCenter)

  applyFont(
    ctx,
    cfg.text.fontFamily,
    block.fontSize,
    block.fontWeight,
    textColor,
    cfg.text.letterSpacing,
  )
  drawLines(ctx, block.lines, x + pad, top + pad + block.headHeight, block.lineHeight)
}

/** 绘制一页知乎帖子，返回内容结束的 y。 */
export function drawForumPage(
  ctx: CanvasRenderingContext2D,
  page: Page,
  cfg: StyleConfig,
  _geo: Geometry,
  avatar?: BackgroundSource | null,
  bgImage?: BackgroundSource | null,
): number {
  const blocks = page.forumBlocks ?? []
  const frame = forumFrame(cfg)
  const { topBar } = frame
  const width = cfg.canvas.width
  const height = cfg.canvas.height
  const palette = paletteOf(page.forumTheme)

  // 页面底色分两层：先铺主题底色保证画布不透明，再把模板/自定义色按不透明度叠上去。
  // 这样 bgAlpha 小于 1 也不会导出成透明背景。
  ctx.fillStyle = palette.pageBg
  ctx.fillRect(0, 0, width, height)
  const toneColor = forumPageBg(
    cfg.forum?.backgroundTone ?? DEFAULT_FORUM_BG,
    cfg.forum?.customBg ?? '',
    page.forumTheme === 'dark' ? 'dark' : 'light',
  )
  if (toneColor) {
    ctx.save()
    ctx.fillStyle = withAlpha(toneColor, cfg.forum?.bgAlpha ?? 1)
    ctx.fillRect(0, 0, width, height)
    ctx.restore()
  }
  // 正文背景图：参数与图文背景一致，铺满整页，位于文字与书评卡片之下
  if (bgImage && page.forumBg?.path) {
    drawBackground(ctx, bgImage.image, bgImage.width, bgImage.height, page.forumBg, width, height)
  }
  drawTopBar(ctx, cfg, topBar, frame.labelInset, page.forumSite ?? '', palette)
  if (blocks.length === 0) return topBar

  const x = frame.left
  const maxW = frame.geo.availW
  const author = page.forumAuthor ?? ''
  // 正文颜色只作用于主帖正文；标题有独立颜色，昵称与书评跟随主题
  const bodyColor = cfg.forum?.textColor || palette.text
  let y = topBar + frame.top

  for (const block of blocks) {
    const top = y

    switch (block.role) {
      case 'header':
        drawHeader(ctx, block, x, top, maxW, cfg, author, palette, palette.text, avatar)
        break

      case 'title': {
        const effects = cfg.forum?.titleEffects ?? defaultTextEffects()
        applyFont(
          ctx,
          cfg.text.fontFamily,
          block.fontSize,
          block.fontWeight,
          cfg.forum?.titleColor || palette.text,
          cfg.text.letterSpacing,
          effects,
        )
        // headHeight 是标题上边距，首行从这里往下画
        let ty = top + block.headHeight
        for (const l of block.lines) {
          if (l.text) {
            ctx.fillText(l.text, x, ty)
            drawTextDecorations(ctx, l.text, x, ty, block.fontSize, effects, 'top')
          }
          ty += block.lineHeight
        }
        break
      }

      case 'post':
        applyFont(
          ctx,
          cfg.text.fontFamily,
          block.fontSize,
          block.fontWeight,
          bodyColor,
          cfg.text.letterSpacing,
        )
        drawLines(ctx, block.lines, x, top, block.lineHeight)
        break

      case 'reviewHead':
        line(ctx, top, x, maxW, palette.divider, 1)
        applyFont(
          ctx,
          cfg.text.fontFamily,
          block.fontSize,
          600,
          palette.secondary,
          cfg.text.letterSpacing,
        )
        ctx.textBaseline = 'middle'
        ctx.textAlign = 'left'
        ctx.fillText(block.label ?? '书评', x, top + block.headHeight / 2)
        break

      case 'comment':
        drawReviewCard(ctx, block, x, top, maxW, cfg, palette, palette.text)
        break
    }

    y += block.height
  }

  return y
}
