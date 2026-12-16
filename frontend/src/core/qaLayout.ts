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

/** 顶部占位：隐藏状态栏 / 导航栏时对应高度不再占位 */
const CHROME = {
  /** 状态栏与导航栏都隐藏时标题距顶留白 */
  baseTop: 48,
  statusBar: 64,
  navBar: 77,
} as const

/** 参考稿里各元素相对「分割线 / 画布底部」的偏移（px） */
const REF = {
  /** 标题墨迹顶端（48 + 64 + 77 = 189） */
  titleTop: CHROME.baseTop + CHROME.statusBar + CHROME.navBar,
  /** 标题墨迹顶端 → 分割线（副标题行已移除，间距收在这一段） */
  titleToDivider: 57,
  /** 分割线 → 作者头像顶端 */
  dividerToAvatar: 29,
  /** 分割线 → 赞同行墨迹顶端 */
  dividerToVote: 116,
  /** 赞同行自身高度（与默认间距相加后等于原正文起点 168） */
  voteLineHeight: 24,
  /** 标题行高倍数 */
  titleLineHeightRatio: 1.35,
  /** 标题最多占两行，超出部分省略，避免把作者栏挤出画布 */
  titleMaxLines: 2,
} as const

/** 导航栏图标的纵向偏移（参考稿 px）：状态栏隐藏时整体上移填补空位 */
export function qaNavOffset(cfg: StyleConfig): number {
  const qa = cfg.qa ?? defaultQaConfig()
  return qa.showStatusBar ? 0 : -CHROME.statusBar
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

  const titleLineHeight = Math.round(qa.titleFontSize * scale * REF.titleLineHeightRatio)
  const topChrome =
    (qa.showStatusBar ? CHROME.statusBar : 0) + (qa.showNavBar ? CHROME.navBar : 0)
  const titleTop = Math.round((CHROME.baseTop + topChrome) * scale)
  const showTitle = qa.showQuestionTitle
  const showAuthor = qa.showAuthorBlock
  const titleCount = Math.max(1, titleLines)
  const titleToDividerY =
    titleTop + (titleCount - 1) * titleLineHeight + Math.round(REF.titleToDivider * scale)

  let dividerTopY = titleToDividerY
  let avatarTop = 0
  let voteTop = 0
  if (showAuthor) {
    // 标题隐藏时作者栏直接顶到内容起始位置（伪分割线向上偏移头像间距）
    const authorAnchor = showTitle
      ? titleToDividerY
      : titleTop - Math.round(REF.dividerToAvatar * scale)
    dividerTopY = authorAnchor
    avatarTop = authorAnchor + Math.round(REF.dividerToAvatar * scale)
    voteTop = authorAnchor + Math.round(REF.dividerToVote * scale)
  }

  const bodyLeft = Math.round(pad.left * scale)
  const bodyWidth = Math.max(
    Math.round(40 * scale),
    Math.round(width - (pad.left + pad.right) * scale),
  )
  let bodyTop: number
  if (showAuthor) {
    bodyTop = voteTop + Math.round((REF.voteLineHeight + qa.bodyGap) * scale)
  } else if (showTitle) {
    // 没有作者栏时，正文接在标题块之后，留一个正文间距
    bodyTop = titleTop + titleCount * titleLineHeight + Math.round(qa.bodyGap * scale)
  } else {
    bodyTop = titleTop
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
    bodyTop,
    bodyLeft,
    bodyWidth,
    bodyBottom,
  }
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
  metrics.setFont(cfg.text.fontFamily, size, 700, cfg.text.letterSpacing)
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
 * 按行分页：整段优先放；单段超高时按行切开，并尽量不让页尾/页首留孤行。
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

      // 本页已有内容且整段挪到新页能放下：换页，不把段落拦腰切开
      const freshFit = Math.floor(avail / lineHeight)
      if (page.length > 0 && remaining <= freshFit) break

      let take = fit
      if (remaining - take > 0 && remaining - take < minOrphan) {
        const adjusted = remaining - minOrphan
        if (adjusted >= 1) take = adjusted
        else if (page.length > 0) break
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
    Math.max(1, cfg.text.minOrphanLines || 1),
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
      ? wrapTitle(material.title, titleSize, probe.bodyWidth, cfg, metrics)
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
