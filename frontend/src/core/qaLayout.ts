import type { Geometry, Line, Page, QaMaterial, QaPageData, StyleConfig } from '../types'
import { defaultQaConfig } from '../types'
import type { FontMetrics } from './FontMetrics'
import { breakIntoLines } from './lineBreaker'
import { splitParagraphs } from './splitter'
import { buildCoverPages, buildDiagnostics, type LayoutOutput } from './layout'

/**
 * 问答页的测量与排版。
 *
 * 与论坛/对话的根本区别：问答页是**一屏固定构图**（状态栏、导航栏、作者栏、
 * 互动底栏都按真机截图的比例固定），所以没有分页，只有「正文塞不塞得下」。
 * 塞不下就先缩字号，缩到下限还塞不下才裁掉末尾并回报行数。
 *
 * 所有尺寸都量自一张 704×1566 的参考截图，再按「画布宽 / 704」整体缩放；
 * 因此换任何画布预设，版式比例都不会变形，只有正文区高度会跟着变。
 */

/** 参考稿尺寸：下面所有常量都是这张图上的像素值 */
export const QA_REF_WIDTH = 704
export const QA_REF_HEIGHT = 1566

/** 参考稿里各元素相对「分割线 / 画布底部」的偏移（px） */
const REF = {
  /** 标题墨迹顶端 */
  titleTop: 189,
  /** 标题墨迹顶端 → 副标题墨迹顶端 */
  titleToSubtitle: 57,
  /** 副标题墨迹顶端 → 分割线 */
  subtitleToDivider: 59,
  /** 分割线 → 作者头像顶端 */
  dividerToAvatar: 29,
  /** 分割线 → 赞同行墨迹顶端 */
  dividerToVote: 116,
  /** 分割线 → 正文首行墨迹顶端 */
  dividerToBody: 168,
  /** 画布底部 → 第二条分割线 */
  bottomToDivider: 115,
  /** 画布底部 → 底栏胶囊顶端 */
  bottomToFooter: 103,
  /** 画布底部 → home 指示条顶端 */
  bottomToHome: 18,
  /** 正文区底边与第二条分割线的间距 */
  bodyBottomGap: 10,
  /** 正文行高 / 段间距，都是正文字号的倍数 */
  lineHeightRatio: 47 / 30.25,
  paragraphGapRatio: 34 / 30.25,
  /** 标题行高倍数 */
  titleLineHeightRatio: 1.35,
  /** 标题最多占两行，超出部分省略，避免把作者栏挤出画布 */
  titleMaxLines: 2,
} as const

export interface QaFrame {
  /** 画布宽 / 704 */
  scale: number
  width: number
  height: number
  /** 标题墨迹顶端 */
  titleTop: number
  titleLineHeight: number
  subtitleTop: number
  dividerTopY: number
  avatarTop: number
  voteTop: number
  bodyTop: number
  bodyLeft: number
  bodyWidth: number
  bodyBottom: number
  dividerBottomY: number
  footerTop: number
  homeTop: number
}

/** 问答页几何：只有画布尺寸与正文字号参与，其余全是参考稿的比例。 */
export function qaFrame(cfg: StyleConfig, titleLines = 1): QaFrame {
  const width = cfg.canvas.width
  const height = cfg.canvas.height
  const scale = width / QA_REF_WIDTH
  const qa = cfg.qa ?? defaultQaConfig()

  const titleLineHeight = Math.round(qa.titleFontSize * scale * REF.titleLineHeightRatio)
  const titleTop = Math.round(REF.titleTop * scale)
  const subtitleTop = titleTop + (titleLines - 1) * titleLineHeight + Math.round(REF.titleToSubtitle * scale)
  const dividerTopY = subtitleTop + Math.round(REF.subtitleToDivider * scale)

  // 底栏贴底，正文区吃掉中间剩下的高度：9:16 与 9:20 只差在这里
  const dividerBottomY = Math.round(height - REF.bottomToDivider * scale)

  const bodyLeft = Math.round(30 * scale)
  // 正文右边界 674 = 704 - 30；两侧等宽留白，与参考稿一致
  const bodyWidth = Math.round((QA_REF_WIDTH - 60) * scale)

  return {
    scale,
    width,
    height,
    titleTop,
    titleLineHeight,
    subtitleTop,
    dividerTopY,
    avatarTop: dividerTopY + Math.round(REF.dividerToAvatar * scale),
    voteTop: dividerTopY + Math.round(REF.dividerToVote * scale),
    bodyTop: dividerTopY + Math.round(REF.dividerToBody * scale),
    bodyLeft,
    bodyWidth,
    bodyBottom: dividerBottomY - Math.round(REF.bodyBottomGap * scale),
    dividerBottomY,
    footerTop: Math.round(height - REF.bottomToFooter * scale),
    homeTop: Math.round(height - REF.bottomToHome * scale),
  }
}

/** 按段落切行；段首缩进用全角空格带入测量，换行时自然让出缩进宽度。 */
function wrapParas(
  body: string,
  size: number,
  weight: number,
  maxWidth: number,
  indentPx: number,
  cfg: StyleConfig,
  metrics: FontMetrics,
): Line[][] {
  // 缩进只影响首行落笔位置，不参与换行测量
  void indentPx
  metrics.setFont(cfg.text.fontFamily, size, weight, cfg.text.letterSpacing)
  const out: Line[][] = []
  for (const para of splitParagraphs(body)) {
    // 缩进不参与测量：整行按全宽换行，再由渲染层把段落首行右移。
    // 用全角空格带缩进会吃掉整整一个字宽，11 段就能撑出好几行、白触发缩字号。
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

const heightOf = (paras: Line[][], lineHeight: number, paraGap: number): number => {
  let h = 0
  for (let i = 0; i < paras.length; i++) {
    h += paras[i].length * lineHeight
    if (i < paras.length - 1) h += paraGap
  }
  return h
}

/**
 * 正文排版：先按基准字号试，塞不下就按面积比估一个更小的字号，再逐档微调。
 *
 * 估算是为了少跑几轮 measureText（正文长时一轮就是几千次测量）；
 * 微调保证结果落在真的塞得下的那一档，而不是算出来的近似值。
 */
function fitBody(
  body: string,
  frame: QaFrame,
  cfg: StyleConfig,
  metrics: FontMetrics,
): Pick<QaPageData, 'paragraphs' | 'bodyFontSize' | 'bodyLineHeight' | 'droppedLines'> {
  const qa = cfg.qa ?? defaultQaConfig()
  const availH = Math.max(0, frame.bodyBottom - frame.bodyTop)
  const base = Math.max(6, qa.bodyFontSize * frame.scale)
  const min = Math.max(4, Math.min(base, qa.minBodyFontSize * frame.scale))
  const weight = cfg.text.fontWeight
  const indent = qa.paragraphIndent * frame.scale

  const build = (size: number): { paras: Line[][]; lineHeight: number; gap: number; h: number } => {
    const lineHeight = Math.max(1, Math.round(size * REF.lineHeightRatio))
    const gap = Math.round(size * REF.paragraphGapRatio)
    const paras = wrapParas(body, size, weight, frame.bodyWidth, indent, cfg, metrics)
    return { paras, lineHeight, gap, h: heightOf(paras, lineHeight, gap) }
  }

  let size = base
  let cur = build(size)

  if (cur.h > availH) {
    // 行数随字号平方倒数增长，用面积比估起始点，再逐档缩小
    const guess = Math.max(min, Math.floor(base * Math.sqrt(availH / Math.max(1, cur.h)) * 2) / 2)
    size = guess
    cur = build(size)
    while (cur.h > availH && size > min) {
      size = Math.max(min, Math.round((size - 0.5) * 2) / 2)
      cur = build(size)
    }
  }

  // 缩到下限还塞不下：从末尾裁行，并如实回报裁掉多少行
  let dropped = 0
  if (cur.h > availH) {
    const paras = cur.paras.map((p) => [...p])
    let h = cur.h
    while (h > availH && paras.length > 0) {
      const lastIndex = paras.length - 1
      const last = paras[lastIndex]
      if (last.length > 1) {
        last.pop()
        h -= cur.lineHeight
        dropped++
      } else {
        paras.pop()
        h -= cur.lineHeight + (paras.length > 0 ? cur.gap : 0)
        dropped++
      }
    }
    cur = { ...cur, paras: paras.filter((p) => p.length > 0), h }
  }

  return {
    paragraphs: cur.paras,
    bodyFontSize: Math.round(size * 100) / 100,
    bodyLineHeight: cur.lineHeight,
    droppedLines: dropped,
  }
}

/**
 * 完整问答布局入口：封面页沿用现有实现，正文产出**恰好一页**问答页。
 * `material` 为空时整份输出为空，绝不拿原文冒充回答。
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
  let droppedLines = 0
  let usedFontSize = qa.bodyFontSize

  if (material) {
    for (const cover of buildCoverPages(cfg, metrics)) {
      cover.index = idx++
      pages.push(cover)
    }

    const titleSize = Math.max(6, qa.titleFontSize * (cfg.canvas.width / QA_REF_WIDTH))
    const probe = qaFrame(cfg, 1)
    const titleLines = wrapTitle(material.title, titleSize, probe.bodyWidth, cfg, metrics)
    const frame = qaFrame(cfg, Math.max(1, titleLines.length))

    const fitted = fitBody(material.body, frame, cfg, metrics)
    droppedLines = fitted.droppedLines
    usedFontSize = fitted.bodyFontSize

    const geo: Geometry = {
      fontSize: Math.round(qa.bodyFontSize),
      padding: frame.bodyLeft,
      maskPadX: 0,
      maskPadY: 0,
      availW: frame.bodyWidth,
      availH: Math.max(0, frame.bodyBottom - frame.bodyTop),
      lineHeight: fitted.bodyLineHeight,
      paragraphSpacing: Math.round(fitted.bodyFontSize * REF.paragraphGapRatio),
    }

    pages.push({
      index: idx++,
      kind: 'qa',
      blocks: [],
      qa: {
        scale: frame.scale,
        bodyFontSize: fitted.bodyFontSize,
        bodyLineHeight: fitted.bodyLineHeight,
        indent: qa.paragraphIndent * frame.scale,
        bodyX: frame.bodyLeft,
        bodyTop: frame.bodyTop,
        bodyWidth: frame.bodyWidth,
        bodyHeight: Math.max(0, frame.bodyBottom - frame.bodyTop),
        paragraphs: fitted.paragraphs,
        titleLines,
        droppedLines: fitted.droppedLines,
      },
      qaMaterial: material,
      usedHeight: Math.max(0, frame.bodyBottom - frame.bodyTop),
    })

    const diag = buildDiagnostics(pages, geo, {
      splitParagraphs: 0,
      fixes: 0,
      violated: droppedLines > 0,
      tightenedSpacing: false,
      fontSize: fitted.bodyFontSize,
      elapsedMs: performance.now() - started,
    })

    return {
      pages,
      diag,
      geometry: geo,
      fontSize: fitted.bodyFontSize,
      totalPages: pages.length,
      message: droppedLines > 0 ? `正文超出问答页高度，末尾 ${droppedLines} 行未显示` : '',
      violated: droppedLines > 0,
    }
  }

  const geo: Geometry = {
    fontSize: Math.round(usedFontSize),
    padding: 0,
    maskPadX: 0,
    maskPadY: 0,
    availW: cfg.canvas.width,
    availH: cfg.canvas.height,
    lineHeight: Math.round(usedFontSize * REF.lineHeightRatio),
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
