import type {
  ForumBlock,
  ForumBlockRole,
  ForumMaterial,
  ForumPadding,
  Geometry,
  Line,
  Page,
  StyleConfig,
} from '../types'
import { defaultForumPadding } from '../types'
import type { FontMetrics } from './FontMetrics'
import { breakIntoLines } from './lineBreaker'
import { splitParagraphs } from './splitter'
import { buildCoverPages, buildDiagnostics, type LayoutOutput } from './layout'

/**
 * 论坛帖子体的测量与分页。
 *
 * 与段落排版的区别：这里的原子单位是「一个组件块」（标题、一段主帖、一条补充、
 * 一条评论），不是行。只测量一次并写死字号/行高/高度，渲染层不再 measureText，
 * 保证预览与导出同一口径。论坛体不参与张数约束的字号二分搜索。
 */

/** 元信息（昵称、时间、评论类型）的最小字号，避免小画布上糊成一片 */
const MIN_META_SIZE = 20
/** 评论/补充正文的最小字号 */
const MIN_SMALL_SIZE = 22

const ROLE_GAP: Record<ForumBlockRole, number> = {
  header: 0.6,
  title: 0.7,
  post: 0.55,
  reviewHead: 0.5,
  comment: 0.7,
}

function measure(
  text: string,
  size: number,
  weight: number,
  maxWidth: number,
  cfg: StyleConfig,
  metrics: FontMetrics,
  indentChars = 0,
): Line[] {
  const body = text.trim()
  // 首行缩进用全角空格带入测量，这样换行时会自然让出缩进宽度；
  // 渲染层照常按行画，不需要为「第一行」单独算坐标。
  const content = indentChars > 0 ? `${'　'.repeat(indentChars)}${body}` : body
  metrics.setFont(cfg.text.fontFamily, size, weight, cfg.text.letterSpacing)
  return breakIntoLines(content, metrics, { maxWidth }).lines.filter((l) => l.text.length > 0)
}

/** 构建论坛文本块（不含分页）。 */
export function buildForumBlocks(
  material: ForumMaterial,
  cfg: StyleConfig,
  metrics: FontMetrics,
  availW: number,
  base: number,
): ForumBlock[] {
  const metaSize = Math.max(MIN_META_SIZE, Math.round(base * 0.7))
  const smallSize = Math.max(MIN_SMALL_SIZE, Math.round(base * 0.9))
  const out: ForumBlock[] = []

  const gapOf = (role: ForumBlockRole): number => Math.round(base * ROLE_GAP[role])

  // 顶部发帖信息：昵称为空时整行不生成，正文直接顶上去
  if (material.author?.trim()) {
    const headerH = Math.round(metaSize * 2.2)
    out.push({
      role: 'header',
      lines: [],
      lineHeight: 0,
      headHeight: headerH,
      height: headerH + gapOf('header'),
      fontSize: metaSize,
      fontWeight: 600,
      meta: '刚刚',
    })
  }

  // 标题字号是绝对像素，与正文字号互不牵连；多个标题按顺序上下排列
  const titleSize = cfg.forum?.titleFontSize ?? 60
  const titleLH = Math.round(titleSize * 1.35)
  // 上下边距按字号倍数算，headHeight 承载上边距供渲染层偏移首行
  const marginTop = Math.round(base * (cfg.forum?.titleMarginTop ?? 0))
  const marginBottom = Math.round(base * (cfg.forum?.titleMarginBottom ?? ROLE_GAP.title))
  const titleGap = Math.round(base * (cfg.forum?.titleGap ?? 0.3))
  // 空标题不生成块，也不吃掉间距；先过滤，末块才能正确拿到下边距
  const titles = (material.titles ?? []).filter((t) => t.trim())
  for (let i = 0; i < titles.length; i++) {
    const titleLines = measure(titles[i], titleSize, 700, availW, cfg, metrics)
    if (titleLines.length === 0) continue
    const headHeight = i === 0 ? marginTop : titleGap
    const bottom = i === titles.length - 1 ? marginBottom : 0
    out.push({
      role: 'title',
      lines: titleLines,
      lineHeight: titleLH,
      headHeight,
      height: headHeight + titleLines.length * titleLH + bottom,
      fontSize: titleSize,
      fontWeight: 700,
    })
  }

  // 正文向图文的阅读排版看齐：行高、段距、首行缩进都取文字参数。
  const bodyLH = Math.round(base * cfg.text.lineHeightRatio)
  const paraGap = Math.round(base * cfg.text.paragraphSpacingRatio)
  // 缩进严格取文字参数：0 就是不缩进，不再强制两字
  const indentChars = cfg.text.textIndent
  for (const para of splitParagraphs(material.post)) {
    const lines = measure(para, base, cfg.text.fontWeight, availW, cfg, metrics, indentChars)
    if (lines.length === 0) continue
    out.push({
      role: 'post',
      lines,
      lineHeight: bodyLH,
      headHeight: 0,
      height: lines.length * bodyLH + paraGap,
      fontSize: base,
      fontWeight: cfg.text.fontWeight,
    })
  }

  const smallLH = Math.round(smallSize * 1.6)
  const labelH = Math.round(metaSize * 1.9)

  // 书评分区标题：显式告诉读者下面是书评，而不是继续正文
  if (material.comments.length > 0) {
    const headH = Math.round(metaSize * 2.2)
    out.push({
      role: 'reviewHead',
      lines: [],
      lineHeight: 0,
      headHeight: headH,
      height: headH + gapOf('reviewHead'),
      fontSize: metaSize,
      fontWeight: 600,
      label: '书评',
    })
  }

  // 书评卡片：昵称行 + 正文，卡片内边距参与测量，渲染层不再自己算
  const cardPad = Math.round(smallSize * 0.8)
  const cardTextW = Math.max(smallSize * 4, availW - cardPad * 2)
  const cardHeadH = Math.round(smallSize * 0.82 * 2.2)
  for (const comment of material.comments) {
    const lines = measure(comment.content, smallSize, 400, cardTextW, cfg, metrics)
    if (lines.length === 0) continue
    const gapAfter = gapOf('comment')
    out.push({
      role: 'comment',
      lines,
      lineHeight: smallLH,
      headHeight: cardHeadH,
      cardPad,
      gapAfter,
      height: cardPad * 2 + cardHeadH + lines.length * smallLH + gapAfter,
      fontSize: smallSize,
      fontWeight: 400,
      author: comment.author,
    })
  }

  return out
}

interface SplitResult {
  head: ForumBlock
  tail: ForumBlock
}

/**
 * 把一个超高块按行切成「本页能放下的部分 + 剩余部分」。
 * 只有正文类块可切；标题/头部块切不了，交给调用方整块移到下一页。
 */
function splitBlock(
  block: ForumBlock,
  space: number,
  minOrphan: number,
): SplitResult | null {
  if (block.role === 'header' || block.role === 'title' || block.role === 'reviewHead') {
    return null
  }
  if (block.lines.length < 2 || block.lineHeight <= 0) return null

  const gap = block.height - block.headHeight - block.lines.length * block.lineHeight
  const usable = space - block.headHeight - gap
  const take = Math.floor(usable / block.lineHeight)
  if (take < 1 || take >= block.lines.length) return null

  // 孤寡行保护：切分后两页都不少于设定的行数；否则整块移到下一页
  if (minOrphan > 1 && (take < minOrphan || block.lines.length - take < minOrphan)) {
    return null
  }

  const headLines = block.lines.slice(0, take)
  const tailLines = block.lines.slice(take)
  return {
    head: {
      ...block,
      lines: headLines,
      height: block.headHeight + headLines.length * block.lineHeight + gap,
    },
    tail: {
      ...block,
      lines: tailLines,
      continued: true,
      height: block.headHeight + tailLines.length * block.lineHeight + gap,
    },
  }
}

/** 按可用高度装箱；块内按行边界切分，宁可多一页也不把半行画到画布外。 */
export function packForumBlocks(
  blocks: ForumBlock[],
  availH: number,
  minOrphan = 1,
): ForumBlock[][] {
  const pages: ForumBlock[][] = []
  let cur: ForumBlock[] = []
  let used = 0

  const flush = (): void => {
    if (cur.length === 0) return
    pages.push(cur)
    cur = []
    used = 0
  }

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]

    // 书评标题不能单独留在页尾：第一条书评放不下就整组移到下一页
    if (block.role === 'reviewHead' && cur.length > 0) {
      const next = blocks[i + 1]
      if (next && used + block.height + next.height > availH) flush()
    }

    let rest: ForumBlock | undefined = block
    while (rest) {
      const space = availH - used
      if (rest.height <= space) {
        cur.push(rest)
        used += rest.height
        rest = undefined
        break
      }

      const split = splitBlock(rest, space, minOrphan)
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

export interface ForumFrame {
  geo: Geometry
  /** 顶部导航栏高度（知乎页眉） */
  topBar: number
  /** 顶部页面标签的左缩进（画布宽度比例），不受正文边距影响 */
  labelInset: number
  left: number
  right: number
  top: number
  bottom: number
}

/**
 * 论坛页的几何：独立于背景与蒙版。
 *
 * 顶部页眉与页面标签固定在画布上，正文区从 topBar + padding.top 开始；
 * padding 只作用于正文，不再牵动左上角标签。
 */
export function forumFrame(
  cfg: StyleConfig,
  padding: ForumPadding = cfg.forum?.padding ?? defaultForumPadding(),
): ForumFrame {
  const W = cfg.canvas.width
  const H = cfg.canvas.height
  const short = Math.min(W, H)
  const topBar = Math.round(short * 0.1)
  const labelInset = Math.round(W * (cfg.forum?.siteInset ?? 0.05))
  const fontSize = Math.max(16, Math.round(cfg.text.fontSize))
  const left = Math.max(0, Math.round(padding.left))
  const right = Math.max(0, Math.round(padding.right))
  const top = Math.max(0, Math.round(padding.top))
  const bottom = Math.max(0, Math.round(padding.bottom))
  return {
    geo: {
      fontSize,
      padding: Math.max(left, right, top, bottom),
      maskPadX: 0,
      maskPadY: 0,
      availW: Math.max(fontSize * 2, W - left - right),
      availH: Math.max(fontSize * 2, H - topBar - top - bottom),
      lineHeight: fontSize * cfg.text.lineHeightRatio,
      paragraphSpacing: fontSize * cfg.text.paragraphSpacingRatio,
    },
    topBar,
    labelInset,
    left,
    right,
    top,
    bottom,
  }
}

/**
 * 完整论坛布局入口：封面页沿用现有实现，正文页由论坛块装箱得到。
 * `material` 为空时只产出封面页，绝不拿原文冒充论坛内容。
 */
export function buildForumLayout(
  material: ForumMaterial | null,
  cfg: StyleConfig,
  metrics: FontMetrics,
): LayoutOutput {
  const started = performance.now()
  const { geo } = forumFrame(cfg)

  const pages: Page[] = []
  let idx = 0
  // 没有材料时整份输出为空：此时连封面也不显示，避免让人误以为帖子已生成
  if (material) {
    for (const cover of buildCoverPages(cfg, metrics)) {
      cover.index = idx++
      pages.push(cover)
    }

    const blocks = buildForumBlocks(material, cfg, metrics, geo.availW, geo.fontSize)
    for (const packed of packForumBlocks(blocks, geo.availH, cfg.text.minOrphanLines)) {
      pages.push({
        index: idx++,
        kind: 'forum',
        blocks: [],
        forumBlocks: packed,
        forumSite: material.site,
        forumAuthor: material.author ?? '',
        forumTheme: material.theme === 'dark' ? 'dark' : 'light',
        forumBg: material.background,
        usedHeight: packed.reduce((sum, b) => sum + b.height, 0),
      })
    }
  }

  const diag = buildDiagnostics(pages, geo, {
    splitParagraphs: 0,
    fixes: 0,
    violated: false,
    tightenedSpacing: false,
    fontSize: cfg.text.fontSize,
    elapsedMs: performance.now() - started,
  })

  return {
    pages,
    diag,
    geometry: geo,
    fontSize: cfg.text.fontSize,
    totalPages: pages.length,
    message: material ? '' : '论坛素材尚未生成',
    violated: false,
  }
}
