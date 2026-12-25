import type { Geometry, Line, Page, QaMaterial, StyleConfig } from '../types'
import { defaultQaConfig } from '../types'
import type { FontMetrics } from './FontMetrics'
import { breakIntoLines } from './lineBreaker'
import { splitParagraphs } from './splitter'
import { buildCoverPages, buildDiagnostics, type LayoutOutput } from './layout'

/**
 * 问答页的测量与排版。
 *
 * 第一页是固定构图（状态栏、导航栏、标题、作者栏、赞同行、正文），
 * 正文从第一页中间开始排；装不下时按论坛帖子的块/行分页方式续到后续页，
 * 续页只排正文，沿用同样的底色、边距、字号与行高。
 *
 * 所有尺寸都量自一张 704×1566 的参考截图，再按「画布宽 / 704」整体缩放；
 * 因此换任何画布预设，版式比例都不会变形。
 */

/** 参考稿尺寸：下面所有常量都是这张图上的像素值 */
export const QA_REF_WIDTH = 704
export const QA_REF_HEIGHT = 1566
/** 顶部区域基准字号与基准标题行高倍数（配置值相对它们缩放） */
export const QA_HEADER_BASE_FONT_SIZE = 23
export const QA_HEADER_BASE_LINE_HEIGHT = 1.35

/** 状态栏内容基准高度（time 字号 27 为状态栏里最高元素） */
const STATUS_CONTENT_HEIGHT = 27
const STATUS_CENTER_BOTTOM_OFFSET = 22.5

/** 参考稿里各元素相对「分割线 / 画布底部」的偏移（px） */
const REF = {
  /** 导航栏内容行高 */
  navRowHeight: 35,
  /** 导航栏行底 → 问题标题 */
  navToTitleGap: 54,
  /** 标题墨迹顶端 → 分割线（副标题行已移除，间距收在这一段） */
  titleToDivider: 57,
  /** 分割线 → 作者头像顶端 */
  dividerToAvatar: 29,
  /** 分割线 → 赞同行墨迹顶端 */
  dividerToVote: 116,
  /** 赞同行自身高度（与默认间距相加后等于原正文起点 168） */
  voteLineHeight: 24,
  /** 标题行高倍数 */
  titleLineHeightRatio: QA_HEADER_BASE_LINE_HEIGHT,
  /** 标题最多占两行，超出部分省略，避免把作者栏挤出画布 */
  titleMaxLines: 2,
} as const

/** 状态栏最小高度（参考稿 px）：不得低于状态栏最高的图标 / 字体高度 */
export function qaStatusBarMinHeight(cfg: StyleConfig): number {
  const qa = cfg.qa ?? defaultQaConfig()
  const headerScale = Math.max(0.4, qa.headerFontSize / QA_HEADER_BASE_FONT_SIZE)
  return STATUS_CONTENT_HEIGHT * headerScale
}

/** 状态栏实际高度（参考稿 px）：配置值小于图标字号高度时自动抬高到底线 */
export function qaStatusBarHeight(cfg: StyleConfig): number {
  const qa = cfg.qa ?? defaultQaConfig()
  return Math.max(qa.statusBarHeight, qaStatusBarMinHeight(cfg))
}

export interface QaFrame {
  /** 画布宽 / 704 */
  scale: number
  width: number
  height: number
  /** 标题墨迹顶端 */
  titleTop: number
  titleLineHeight: number
  dividerTopY: number
  avatarTop: number
  voteTop: number
  /** 导航栏图标与文案的中线 */
  navCenterY: number
  /** 顶部区域左右边距 / 宽度（逻辑像素） */
  headerLeft: number
  headerRight: number
  headerWidth: number
  bodyTop: number
  bodyLeft: number
  bodyWidth: number
  bodyBottom: number
}

export interface QaContinuationFrame {
  scale: number
  bodyLeft: number
  bodyWidth: number
  bodyTop: number
  bodyBottom: number
}

/** 问答页第一页几何：只有画布尺寸参与，其余全是参考稿的比例。 */
export function qaFrame(cfg: StyleConfig, titleLines = 1): QaFrame {
  const width = cfg.canvas.width
  const height = cfg.canvas.height
  const scale = width / QA_REF_WIDTH
  const qa = cfg.qa ?? defaultQaConfig()
  const pad = qa.padding
  const hp = qa.headerPadding

  const headerScale = Math.max(0.4, qa.headerFontSize / QA_HEADER_BASE_FONT_SIZE)
  const lhScale = Math.max(0.4, qa.headerLineHeightRatio / QA_HEADER_BASE_LINE_HEIGHT)
  const titleLineHeight = Math.round(qa.titleFontSize * scale * qa.headerLineHeightRatio)
  const showTitle = qa.showQuestionTitle
  const showAuthor = qa.showAuthorBlock
  const titleCount = Math.max(1, titleLines)

  // 顶部区域（导航栏 / 标题 / 作者栏 / 赞同行）独立上下边距；
  // 状态栏隐藏后对应高度也不占位。
  const statusArea = qa.showStatusBar ? qaStatusBarHeight(cfg) : 0
  const headerTopRef = statusArea + hp.top
  const navRowHeight = REF.navRowHeight * headerScale
  const afterNavRef = headerTopRef + (qa.showNavBar ? navRowHeight : 0)
  const titleTopRef = afterNavRef + (showTitle && qa.showNavBar ? REF.navToTitleGap : 0)
  const titleTop = Math.round(titleTopRef * scale)
  const navCenterY = Math.round((headerTopRef + navRowHeight / 2) * scale)

  const titleToDividerGap = Math.round(REF.titleToDivider * scale * lhScale)
  const dividerToAvatarGap = Math.round(REF.dividerToAvatar * scale * lhScale * headerScale)
  const dividerToVoteGap = Math.round(REF.dividerToVote * scale * lhScale * headerScale)
  const voteLineHeight = REF.voteLineHeight * headerScale
  const titleToDividerY = titleTop + (titleCount - 1) * titleLineHeight + titleToDividerGap

  let dividerTopY = titleToDividerY
  let avatarTop = 0
  let voteTop = 0
  if (showAuthor) {
    const afterNavY = Math.round(afterNavRef * scale)
    const authorAnchor = showTitle ? titleToDividerY : afterNavY - dividerToAvatarGap
    dividerTopY = authorAnchor
    avatarTop = authorAnchor + dividerToAvatarGap
    voteTop = authorAnchor + dividerToVoteGap
  }

  const headerLeft = Math.round(hp.left * scale)
  const headerRight = Math.round(width - hp.right * scale)
  const headerWidth = Math.max(Math.round(40 * scale), headerRight - headerLeft)

  const bodyLeft = Math.round(pad.left * scale)
  const bodyWidth = Math.max(
    Math.round(40 * scale),
    Math.round(width - (pad.left + pad.right) * scale),
  )
  const headerBottomPad = Math.round((qa.bodyGap + hp.bottom) * scale)
  let bodyTop: number
  if (showAuthor) {
    bodyTop = voteTop + Math.round(voteLineHeight * scale) + headerBottomPad
  } else if (showTitle) {
    // 没有作者栏时，正文接在标题块之后
    bodyTop = titleTop + titleCount * titleLineHeight + headerBottomPad
  } else {
    bodyTop = Math.round(afterNavRef * scale) + headerBottomPad
  }
  const bodyBottom = Math.max(bodyTop + 1, height - Math.round(pad.bottom * scale))

  return {
    scale,
    width,
    height,
    titleTop,
    titleLineHeight,
    dividerTopY,
    avatarTop,
    voteTop,
    navCenterY,
    headerLeft,
    headerRight,
    headerWidth,
    bodyTop,
    bodyLeft,
    bodyWidth,
    bodyBottom,
  }
}

export interface QaNavActionInput {
  scale: number
  /** 顶部字号相对基准 23 的缩放倍率 */
  headerScale: number
  canvasWidth: number
  /** 顶部区域右边距（参考稿 px） */
  rightPadding: number
  showSearch: boolean
  /** 「邀请回答 / 写回答」整体左右位移（参考稿 px，正数向右） */
  offset: number
  /** 两组间距（参考稿 px，邀请文字右缘 → 写回答图标左缘） */
  gap: number
  /** 已按当前字体、字号与字距量好的文字宽度（画布 px，已截省略号） */
  inviteTextWidth: number
  writeTextWidth: number
}

/**
 * 导航栏右侧「邀请回答 / 写回答」的文字起点 x（画布 px）。
 *
 * 默认参数下与原参考稿像素一致（inviteTextX=395、writeTextX=544）；写回答图标左缘距文字
 * 起点 31×headerScale（图标盒宽 23×headerScale + 间距 8×headerScale），邀请图标同理距起点 29×headerScale。
 * 隐藏搜索图标时两组整体右移到右边距内侧补位。
 */
export function qaNavActionPositions(input: QaNavActionInput): {
  inviteTextX: number
  writeTextX: number
} {
  const s = input.scale
  const hs = input.headerScale
  const dxR = (30 - input.rightPadding) * s
  const searchCx = 655 * s + dxR
  // 显示搜索时留出搜索图标空间（默认 writeRight = 613，对应默认 3 字宽 69 时 writeTextX = 544）
  const baseWriteRight = input.showSearch
    ? searchCx - 42 * s * hs
    : input.canvasWidth - input.rightPadding * s
  const writeRight = baseWriteRight + input.offset * s
  const writeTextX = writeRight - input.writeTextWidth
  const inviteTextX =
    writeTextX - 31 * s * hs - input.gap * s - input.inviteTextWidth
  return { inviteTextX, writeTextX }
}

/** 正文续页几何：上下留白取自边距配置，左右与第一页正文区对齐。 */
export function qaContinuationFrame(cfg: StyleConfig): QaContinuationFrame {
  const width = cfg.canvas.width
  const scale = width / QA_REF_WIDTH
  const qa = cfg.qa ?? defaultQaConfig()
  const pad = qa.padding
  const bodyLeft = Math.round(pad.left * scale)
  const bodyWidth = Math.max(
    Math.round(40 * scale),
    Math.round(width - (pad.left + pad.right) * scale),
  )
  const bodyTop = Math.round(pad.top * scale)
  const bodyBottom = Math.max(bodyTop + 1, cfg.canvas.height - Math.round(pad.bottom * scale))
  return { scale, bodyLeft, bodyWidth, bodyTop, bodyBottom }
}

/** 按段落切行；缩进不参与测量，渲染层只移动每段首行的落笔位置。 */
function wrapParas(
  body: string,
  size: number,
  weight: number,
  maxWidth: number,
  cfg: StyleConfig,
  metrics: FontMetrics,
): Line[][] {
  metrics.setFont(cfg.text.fontFamily, size, weight, cfg.text.letterSpacing)
  const out: Line[][] = []
  for (const para of splitParagraphs(body)) {
    const lines = breakIntoLines(para, metrics, { maxWidth }).lines.filter((l) => l.text.length > 0)
    if (lines.length > 0) out.push(lines)
  }
  return out
}

/** 标题换行，最多两行；第二行放不下时用省略号收尾。 */
function wrapTitle(
  title: string,
  size: number,
  maxWidth: number,
  cfg: StyleConfig,
  metrics: FontMetrics,
): Line[] {
  const text = title.trim()
  if (!text) return []
  const qa = cfg.qa ?? defaultQaConfig()
  const spacing = qa.headerLetterSpacing * (cfg.canvas.width / QA_REF_WIDTH)
  metrics.setFont(cfg.text.fontFamily, size, 700, spacing)
  const lines = breakIntoLines(text, metrics, { maxWidth }).lines
  if (lines.length <= REF.titleMaxLines) return lines
  const kept = lines.slice(0, REF.titleMaxLines)
  const last = kept[kept.length - 1]
  kept[kept.length - 1] = { text: `${last.text.slice(0, Math.max(1, last.text.length - 1))}…`, width: last.width }
  return kept
}

interface QaParaChunk {
  lines: Line[]
  /** 段首首行才缩进；跨页续接的半段不再缩进 */
  indentFirst: boolean
}

const usedHeightOf = (chunks: QaParaChunk[], lineHeight: number, gap: number): number => {
  let h = 0
  for (let i = 0; i < chunks.length; i++) {
    h += chunks[i].lines.length * lineHeight
    if (i < chunks.length - 1) h += gap
  }
  return h
}

/**
 * 按行分页：借行填满当前页；切分后头尾片段不足 minOrphan 行时整段挪到下一页（0 表示关闭保护）。
 * 第一页用问答固定构图里的正文可用高度，后续页用续页可用高度。
 */
function paginateParas(
  paras: Line[][],
  firstAvail: number,
  contAvail: number,
  lineHeight: number,
  gap: number,
  minOrphan: number,
): QaParaChunk[][] {
  const source: QaParaChunk[] = paras.map((lines) => ({ lines, indentFirst: true }))
  const pages: QaParaChunk[][] = []
  let pi = 0
  let offset = 0

  while (pi < source.length) {
    const avail = pages.length === 0 ? firstAvail : contAvail
    const page: QaParaChunk[] = []
    let used = 0

    while (pi < source.length) {
      const cur = source[pi]
      const remaining = cur.lines.length - offset
      const gapBefore = page.length > 0 ? gap : 0
      const space = avail - used - gapBefore
      const fit = Math.floor(space / lineHeight)

      if (fit >= remaining) {
        page.push({
          lines: cur.lines.slice(offset),
          indentFirst: offset === 0 ? cur.indentFirst : false,
        })
        used += gapBefore + remaining * lineHeight
        pi++
        offset = 0
        continue
      }

      if (fit <= 0) break

      let take = fit
      if (minOrphan > 0 && (fit < minOrphan || remaining - fit < minOrphan)) {
        const adjusted = remaining - minOrphan
        if (adjusted >= minOrphan && adjusted <= fit) {
          take = adjusted
        } else if (page.length > 0) {
          // 当前页切不出头尾都不少于 minOrphan 行的片段：整段挪到下一页
          break
        }
      }
      if (take < 1) break

      page.push({
        lines: cur.lines.slice(offset, offset + take),
        indentFirst: offset === 0 ? cur.indentFirst : false,
      })
      used += gapBefore + take * lineHeight
      offset += take
      if (offset >= cur.lines.length) {
        pi++
        offset = 0
      }
      break
    }

    if (page.length === 0) {
      // 极端窄画布兜底：至少放一行，避免死循环或丢字
      const cur = source[pi]
      page.push({
        lines: cur.lines.slice(offset, offset + 1),
        indentFirst: offset === 0 ? cur.indentFirst : false,
      })
      offset++
      if (offset >= cur.lines.length) {
        pi++
        offset = 0
      }
    }
    pages.push(page)
  }
  return pages
}

interface QaBodyLayout {
  pageChunks: QaParaChunk[][]
  size: number
  lineHeight: number
  paragraphGap: number
}

function layoutBody(
  body: string,
  frame: QaFrame,
  contFrame: QaContinuationFrame,
  cfg: StyleConfig,
  metrics: FontMetrics,
): QaBodyLayout {
  const qa = cfg.qa ?? defaultQaConfig()
  const size = Math.max(6, qa.bodyFontSize * frame.scale)
  const lineHeight = Math.max(1, Math.round(size * qa.lineHeightRatio))
  const paragraphGap = Math.round(size * qa.paragraphSpacingRatio)
  const paras = wrapParas(body, size, cfg.text.fontWeight, frame.bodyWidth, cfg, metrics)
  const firstAvail = Math.max(0, frame.bodyBottom - frame.bodyTop)
  const contAvail = Math.max(0, contFrame.bodyBottom - contFrame.bodyTop)
  const pageChunks = paginateParas(
    paras,
    firstAvail,
    contAvail,
    lineHeight,
    paragraphGap,
    Math.max(0, cfg.text.minOrphanLines ?? 1),
  )
  return { pageChunks, size, lineHeight, paragraphGap }
}

/**
 * 完整问答布局入口：封面页沿用现有实现，问答页第一页为固定构图，
 * 正文溢出时按帖子式分页续出后续页。`material` 为空时整份输出为空。
 */
export function buildQaLayout(
  material: QaMaterial | null,
  cfg: StyleConfig,
  metrics: FontMetrics,
): LayoutOutput {
  const started = performance.now()
  const qa = cfg.qa ?? defaultQaConfig()
  const pages: Page[] = []
  let idx = 0

  if (material) {
    for (const cover of buildCoverPages(cfg, metrics)) {
      cover.index = idx++
      pages.push(cover)
    }

    const titleSize = Math.max(6, qa.titleFontSize * (cfg.canvas.width / QA_REF_WIDTH))
    const probe = qaFrame(cfg, 1)
    const titleLines = qa.showQuestionTitle
      ? wrapTitle(material.title, titleSize, probe.headerWidth, cfg, metrics)
      : []
    const frame = qaFrame(cfg, Math.max(1, titleLines.length))
    const contFrame = qaContinuationFrame(cfg)
    const laid = layoutBody(material.body, frame, contFrame, cfg, metrics)
    // 正文为空时也保留第一页问答页，方便用户看到固定构图
    const pageChunks: QaParaChunk[][] = laid.pageChunks.length > 0 ? laid.pageChunks : [[]]

    for (let i = 0; i < pageChunks.length; i++) {
      const first = i === 0
      const chunks = pageChunks[i]
      const bodyTop = first ? frame.bodyTop : contFrame.bodyTop
      const bodyHeight = first
        ? Math.max(0, frame.bodyBottom - frame.bodyTop)
        : Math.max(0, contFrame.bodyBottom - contFrame.bodyTop)
      pages.push({
        index: idx++,
        kind: 'qa',
        blocks: [],
        qa: {
          scale: frame.scale,
          bodyFontSize: laid.size,
          bodyLineHeight: laid.lineHeight,
          indent: qa.paragraphIndent * frame.scale,
          bodyX: frame.bodyLeft,
          bodyTop,
          bodyWidth: frame.bodyWidth,
          bodyHeight,
          paragraphs: chunks.map((c) => c.lines),
          indentFirst: chunks.map((c) => c.indentFirst),
          titleLines: first ? titleLines : [],
          droppedLines: 0,
          continued: !first,
        },
        qaMaterial: material,
        usedHeight: usedHeightOf(chunks, laid.lineHeight, laid.paragraphGap),
      })
    }

    const firstAvail = Math.max(0, frame.bodyBottom - frame.bodyTop)
    const contAvail = Math.max(0, contFrame.bodyBottom - contFrame.bodyTop)
    const geo: Geometry = {
      fontSize: Math.round(laid.size),
      padding: frame.bodyLeft,
      maskPadX: 0,
      maskPadY: 0,
      availW: frame.bodyWidth,
      availH: Math.max(firstAvail, contAvail),
      lineHeight: laid.lineHeight,
      paragraphSpacing: laid.paragraphGap,
    }

    const diag = buildDiagnostics(pages, geo, {
      splitParagraphs: 0,
      fixes: 0,
      violated: false,
      tightenedSpacing: false,
      fontSize: laid.size,
      elapsedMs: performance.now() - started,
    })

    return {
      pages,
      diag,
      geometry: geo,
      fontSize: laid.size,
      totalPages: pages.length,
      message: '',
      violated: false,
    }
  }

  const usedFontSize = qa.bodyFontSize
  const geo: Geometry = {
    fontSize: Math.round(usedFontSize),
    padding: 0,
    maskPadX: 0,
    maskPadY: 0,
    availW: cfg.canvas.width,
    availH: cfg.canvas.height,
    lineHeight: Math.round(usedFontSize * qa.lineHeightRatio),
    paragraphSpacing: 0,
  }

  const diag = buildDiagnostics(pages, geo, {
    splitParagraphs: 0,
    fixes: 0,
    violated: false,
    tightenedSpacing: false,
    fontSize: usedFontSize,
    elapsedMs: performance.now() - started,
  })

  return {
    pages,
    diag,
    geometry: geo,
    fontSize: usedFontSize,
    totalPages: pages.length,
    message: '问答素材尚未生成',
    violated: false,
  }
}
