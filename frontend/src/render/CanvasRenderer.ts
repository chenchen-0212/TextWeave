import type { CoverItem, Geometry, Page, StyleConfig } from '../types'
import { FontMetrics } from '../core/FontMetrics'
import {
  drawBackground,
  drawCoverBackground,
  drawGeneratingPlaceholder,
  drawVignette,
  type Rect,
} from './background'
import { drawMask } from './masks'
import { drawContentText, drawCoverText, drawCoverIntrusion } from './textPainter'
import { drawForumPage } from './forum'
import { drawChatPage } from './chat'
import { drawQaPage } from './qa'
import { drawOverlays } from './overlay'
import { pageCanvasSize } from '../core/pageCanvas'

/**
 * Canvas 合成器（渲染管线第 ⑦ 步）。
 *
 * 只在最后一步真正绘制。单 canvas 复用 + 逐页重绘（对应方案 5.9 的内存策略）：
 * 不在内存里堆积多张位图，导出完一页立即释放。
 */

export interface BackgroundSource {
  image: CanvasImageSource
  width: number
  height: number
}

export interface RenderContext {
  cfg: StyleConfig
  geo: Geometry
  /** 正文背景图（所有页共用的底） */
  background: BackgroundSource | null
  /** 封面专属背景图缓存，key 为文件绝对路径 */
  coverImages?: Map<string, BackgroundSource>
  /** 引导元素图片缓存，key 为文件绝对路径 */
  overlayImages?: Map<string, BackgroundSource>
  /** 论坛发帖人头像（本机图片），未设置时为 null */
  forumAvatar?: BackgroundSource | null
  /** 论坛正文背景图（本机图片），未设置时为 null */
  forumBg?: BackgroundSource | null
  /** 对话头像缓存，key 为角色名；未设置时全部用昵称首字 */
  chatAvatars?: Map<string, BackgroundSource>
  /** 对话页背景图（本机图片），未设置时为 null */
  chatBg?: BackgroundSource | null
  /** 问答页回答者头像（本机图片），未设置时用昵称首字 */
  qaAvatar?: BackgroundSource | null
  /** 正在生成 AI 封面的封面 id；这些封面整页画占位图 */
  generatingCovers?: Set<string>
}

export class CanvasRenderer {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private metrics: FontMetrics
  private lastBgRect: Rect | undefined

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法获取 Canvas 2D 上下文')
    this.ctx = ctx
    this.metrics = new FontMetrics(ctx)
  }

  get fontMetrics(): FontMetrics {
    return this.metrics
  }

  /** 按 page.coverId 找到对应的封面配置；找不到时回退到第一张。 */
  private resolveCover(page: Page, cfg: StyleConfig): CoverItem | null {
    if (page.kind !== 'cover') return null
    const items = cfg.cover.items
    if (items.length === 0) return null
    if (page.coverId) {
      const hit = items.find((it) => it.id === page.coverId)
      if (hit) return hit
    }
    return items[0]
  }

  /**
   * 渲染一页。
   *
   * @param pixelScale 像素倍率；缩略图会传一个小于 1 的值，
   *                   所有绘制仍用逻辑坐标，由 transform 统一缩放。
   */
  renderPage(page: Page, rc: RenderContext, pixelScale?: number): void {
    const { cfg, geo, background } = rc
    const scale = pixelScale ?? cfg.canvas.scale
    // 画布尺寸按页面类型解析：封面用封面画布，正文用正文画布（v0.4.0 解耦）
    const size = pageCanvasSize(cfg, page.kind)
    const logicalW = size.width
    const logicalH = size.height
    const pixelW = Math.max(1, Math.round(logicalW * scale))
    const pixelH = Math.max(1, Math.round(logicalH * scale))

    if (this.canvas.width !== pixelW || this.canvas.height !== pixelH) {
      this.canvas.width = pixelW
      this.canvas.height = pixelH
    }

    const ctx = this.ctx
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, pixelW, pixelH)

    // 统一到逻辑坐标系，后续所有绘制都按设计稿尺寸来写
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'

    // 论坛页是独立的知乎版式：白底、无背景图、无蒙版。
    // 直接交给 drawForumPage，跳过下面的背景/蒙版/封面分支。
    if (page.kind === 'forum') {
      drawForumPage(ctx, page, cfg, geo, rc.forumAvatar, rc.forumBg)
      drawOverlays(ctx, cfg, page.kind, rc.overlayImages)
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      return
    }

    // 对话页同理：自带页面底色/背景图与气泡版式，不使用正文蒙版与封面
    if (page.kind === 'chat') {
      drawChatPage(ctx, page, cfg, geo, rc.chatAvatars, rc.chatBg)
      drawOverlays(ctx, cfg, page.kind, rc.overlayImages)
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      return
    }

    // 问答页：单页固定构图（状态栏/导航栏/作者栏/互动底栏），同样不用背景与蒙版
    if (page.kind === 'qa') {
      drawQaPage(ctx, page, cfg, geo, rc.qaAvatar)
      drawOverlays(ctx, cfg, page.kind, rc.overlayImages)
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      return
    }

    const cover = this.resolveCover(page, cfg)

    // 1) + 2) 背景层。
    //
    // 独立模式（standalone）：封面图按自身原样铺画，正文背景完全不参与合成 ——
    // 连正文暗角也不画，否则等于变相叠加了正文背景的处理结果。
    // 此时封面图就是"可见的背景"，毛玻璃蒙版也应从它取样。
    // 正文背景为空或封面图尚未加载时，铺中性底色兜底，封面照常显示。
    this.lastBgRect = undefined
    let maskImage: CanvasImageSource | undefined

    const coverBg = cover?.background
    // 生成中的占位封面：背景层整段跳过，占位图在蒙版之后绘制，
    // 否则进度文案会被封面蒙版压暗
    const generating = cover ? rc.generatingCovers?.has(cover.id) === true : false
    const standaloneSrc =
      cover && coverBg?.useOwn && coverBg.blendMode === 'standalone'
        ? rc.coverImages?.get(coverBg.path)
        : undefined

    if (!generating) {
      if (standaloneSrc && cover) {
        ctx.fillStyle = '#2b2f36'
        ctx.fillRect(0, 0, logicalW, logicalH)
        this.lastBgRect = drawCoverBackground(
          ctx,
          standaloneSrc.image,
          standaloneSrc.width,
          standaloneSrc.height,
          cover.background,
          logicalW,
          logicalH,
        )
        maskImage = standaloneSrc.image
      } else if (background) {
        this.lastBgRect = drawBackground(
          ctx,
          background.image,
          background.width,
          background.height,
          cfg.background,
          logicalW,
          logicalH,
        )
        drawVignette(ctx, logicalW, logicalH, cfg.background.vignette)
        maskImage = background.image
      } else {
        // 尚未导入背景图时铺一层中性底色，让预览可读
        ctx.fillStyle = '#2b2f36'
        ctx.fillRect(0, 0, logicalW, logicalH)
      }
    }

    // 封面专属背景的常规路径 —— 按 opacity / blendMode / tint 叠在正文背景之上
    if (
      !generating &&
      cover &&
      cover.background.useOwn &&
      cover.background.blendMode !== 'standalone'
    ) {
      const src = rc.coverImages?.get(cover.background.path)
      if (src) {
        drawCoverBackground(
          ctx,
          src.image,
          src.width,
          src.height,
          cover.background,
          logicalW,
          logicalH,
        )
      }
    }

    // 3) 蒙版 —— 封面可用自己的蒙版，否则沿用正文蒙版
    //
    // 蒙版绘制函数按 cfg.canvas 取画布尺寸；封面页画布与正文不同，
    // 这里传一份把 canvas 换成当前页尺寸的浅拷贝（正文页直接用原对象，零开销）。
    const pageCfg: StyleConfig =
      page.kind === 'cover'
        ? { ...cfg, canvas: { ...cfg.canvas, width: logicalW, height: logicalH } }
        : cfg

    const mask = cover ? (cover.useOwnMask ? cover.mask : pageCfg.mask) : pageCfg.mask

    // 蒙版的内边距由 mask 自己携带（getTextOrigin / getCardRegion 直接读），
    // geo 只负责字号、行高与可用区，不需要按封面蒙版再拼一份。
    drawMask(
      ctx,
      pageCfg,
      mask,
      geo,
      page.usedHeight,
      maskImage,
      this.lastBgRect,
    )

    // 生成中的占位封面压在蒙版之上，进度文案保持可读；封面文字与引导元素照常叠上
    if (generating) drawGeneratingPlaceholder(ctx, logicalW, logicalH)

    // 4) 文字（论坛页已在上方提前返回）
    if (cover) {
      // 封面图片元素：画在文字之下，按 z 升序
      const imgBoxes = (page.coverImageBoxes ?? []).slice().sort((a, b) => a.z - b.z)
      for (const b of imgBoxes) {
        const src = rc.coverImages?.get(b.path)
        if (!src) continue
        ctx.save()
        ctx.globalAlpha = b.opacity
        ctx.drawImage(src.image, b.x, b.y, b.w, b.h)
        ctx.restore()
      }
      drawCoverText(ctx, page, pageCfg, cover)
      if (cover.intrusion?.enable && page.intrusionBlocks?.length) {
        drawCoverIntrusion(ctx, page.intrusionBlocks, pageCfg, geo, cover.intrusion, logicalH)
      }
    } else {
      drawContentText(ctx, page, cfg, geo)
    }

    // 5) 引导元素图层（N-03）：在正文文字之上，全页位置一致。
    //    测量用默认回调：drawTextItem 自身会先设置与元素一致的 font 再测量。
    drawOverlays(ctx, pageCfg, page.kind, rc.overlayImages)

    ctx.setTransform(1, 0, 0, 1, 0, 0)
  }

  /** 导出为 data URL（含前缀）。 */
  toDataURL(format: string, quality: number): string {
    const mime = `image/${format}`
    if (format === 'png') {
      return this.canvas.toDataURL(mime)
    }
    return this.canvas.toDataURL(mime, quality)
  }

  /** 导出为 Blob。 */
  toBlob(format: string, quality: number): Promise<Blob> {
    const mime = `image/${format}`
    return new Promise((resolve, reject) => {
      const q = format === 'png' ? undefined : quality
      this.canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob)
          else reject(new Error('Canvas 导出失败'))
        },
        mime,
        q,
      )
    })
  }

  get element(): HTMLCanvasElement {
    return this.canvas
  }
}
