/**
 * 全局数据契约。
 *
 * 对应产品方案 5.12。所有渲染与排版逻辑共享这里的类型定义，
 * core/ 层只操作 Line / Block / Page 这些纯数据结构，不接触 canvas。
 */

// ------------------------------------------------------------------ 枚举

export type FillMode = 'cover' | 'contain' | 'stretch'
export type MaskType = 'card' | 'veil' | 'gradient'
export type TextAlign = 'left' | 'justify' | 'center'
export type OutputFormat = 'png' | 'jpeg' | 'webp'
export type CoverLayout = 'center' | 'top' | 'bottom'
export type GradientDirection = 'top' | 'bottom' | 'both'
/** custom：只按归一化矩形绘制蒙版，不参与任何排版几何计算 */
export type CardPosition = 'stretchToFill' | 'center' | 'top' | 'bottom' | 'custom'
export type FontSource = 'system' | 'user'

// ------------------------------------------------------------------ 画布

/** 尺寸单位。内部一律换算为像素（px）参与渲染。 */
export type SizeUnit = 'px' | 'mm' | 'cm' | 'in'

/** 朝向约束：auto 不约束；其余会把宽高归一到对应关系 */
export type Orientation = 'auto' | 'portrait' | 'landscape' | 'square'

/** 可选单位（供界面下拉使用） */
export const SIZE_UNITS: ReadonlyArray<{ value: SizeUnit; label: string }> = [
  { value: 'px', label: 'px 像素' },
  { value: 'mm', label: 'mm 毫米' },
  { value: 'cm', label: 'cm 厘米' },
  { value: 'in', label: 'in 英寸' },
]

export const ORIENTATIONS: ReadonlyArray<{ value: Orientation; label: string }> = [
  { value: 'auto', label: '不约束' },
  { value: 'portrait', label: '纵向' },
  { value: 'landscape', label: '横向' },
  { value: 'square', label: '方形' },
]

/** 封面画布尺寸（与正文画布完全独立） */
export interface CoverCanvasConfig {
  /** 宽，数值含义由 unit 决定 */
  width: number
  /** 高，数值含义由 unit 决定 */
  height: number
  unit: SizeUnit
  orientation: Orientation
  /**
   * 是否跟随正文尺寸。
   * true（默认）时忽略 width/height，封面与正文同尺寸 —— 这是旧数据的行为；
   * false 时封面使用自己的 width/height，且**不影响正文排版**。
   */
  followBody: boolean
}

/** 画布尺寸的像素边界（换算成 px 后夹取），避免负值/缺省值导致渲染异常 */
export const CANVAS_MIN_PX = 64
export const CANVAS_MAX_PX = 8000

export function defaultCoverCanvas(): CoverCanvasConfig {
  return {
    width: 1080,
    height: 1920,
    unit: 'px',
    orientation: 'portrait',
    followBody: true,
  }
}

export interface CanvasConfig {
  /** 手机尺寸预设 id，手改宽高后变为 custom */
  preset: string
  width: number
  height: number
  /** 像素倍率，实际画布 = 宽高 × scale */
  scale: number
  format: OutputFormat
  quality: number
}

// ------------------------------------------------------------------ 背景图

export interface BackgroundConfig {
  fillMode: FillMode
  brightness: number
  contrast: number
  saturate: number
  blur: number
  /** 暗角强度 0~1 */
  vignette: number
  /** cover 裁剪后的取景微调，-1 ~ 1 */
  offsetX: number
  offsetY: number
}

// ------------------------------------------------------------------ 蒙版

export interface CardMask {
  type: 'card'
  color: string
  alpha: number
  radius: number
  /** 上内边距 */
  padTop: number
  /** 下内边距 */
  padBottom: number
  /** 左内边距 */
  padLeft: number
  /** 右内边距 */
  padRight: number
  /** 卡片区域毛玻璃强度 */
  blur: number
  position: CardPosition
  /**
   * 自定义矩形（仅 position='custom' 生效）：相对画布的归一化比例 0~1，
   * cx/cy 为左上角，cw/ch 为宽高。**只影响蒙版绘制位置，不改变文字排版与可用区**。
   */
  cx?: number
  cy?: number
  cw?: number
  ch?: number
}

export interface VeilMask {
  type: 'veil'
  color: string
  alpha: number
  topBoost: number
  bottomBoost: number
  /** 文字四边内边距：在文字区外边距之外再向内收，0 为不额外内缩 */
  padTop: number
  padBottom: number
  padLeft: number
  padRight: number
}

export interface GradientMask {
  type: 'gradient'
  direction: GradientDirection
  color: string
  maxAlpha: number
  /**
   * 从锚定边算起、达到 maxAlpha 的位置比例。
   * 数值越小遮罩越贴近边缘。
   */
  solidRatio: number
  /**
   * 从锚定边算起、alpha 归零的位置比例。必须大于 solidRatio。
   * 该值决定了可用文字区的上界：availH = H × (1 − transparentRatio) − padding × 2
   */
  transparentRatio: number
  /** 文字四边内边距：在文字区外边距之外再向内收，0 为不额外内缩 */
  padTop: number
  padBottom: number
  padLeft: number
  padRight: number
}

export type MaskConfig = CardMask | VeilMask | GradientMask

// ------------------------------------------------------------------ 文字

export interface TextConfig {
  fontFamily: string
  fontSource: FontSource
  /** 用户字体的文件路径，系统字体为空 */
  fontPath: string
  fontSize: number
  fontWeight: number
  color: string
  lineHeightRatio: number
  letterSpacing: number
  paragraphSpacingRatio: number
  textAlign: TextAlign
  /** 首行缩进（字符数） */
  textIndent: number
  /** 文字区外边距，四边统一 */
  padding: number
  /** 孤寡行保护阈值（0 表示关闭保护） */
  minOrphanLines: number
}

// ------------------------------------------------------------------ 封面

/** 封面背景图与正文背景图的叠加方式（对应 ctx.globalCompositeOperation） */
export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'soft-light'
  | 'darken'
  | 'lighten'
  | 'color'
  | 'standalone'

/**
 * 封面专属背景图。
 *
 * `useOwn` 为 false 时整块配置被忽略，直接沿用正文背景图。
 * 为 true 时：先铺正文背景（作为底），再按 opacity / blendMode 叠上封面图，
 * 最后叠 tintColor 单色层。「叠加效果」正是由这三层实现的。
 *
 * 例外：blendMode 为 `standalone`（独立不叠加）时封面图**不走三层合成**，
 * 直接作为底层铺画，正文背景完全不参与 —— 见 render/background.ts。
 */
export interface CoverBackground {
  useOwn: boolean
  /** 本机绝对路径，不参与分享与模板导出 */
  path: string
  /** 仅用于界面展示 */
  name: string
  /** 填满方式，与正文背景一致 */
  fit: FillMode
  /** 在 fit 基础上的额外缩放，0.1~5 */
  scale: number
  /** 相对偏移，-1~1 */
  offsetX: number
  offsetY: number
  /** 不透明度 0~1 */
  opacity: number
  /** 与下方正文背景的混合模式 */
  blendMode: BlendMode
  /** 单色叠加层颜色 */
  tintColor: string
  /** 单色叠加层浓度 0~1 */
  tintAlpha: number
  brightness: number
  contrast: number
  saturate: number
  blur: number
  vignette: number
}

/** 封面文本的水平对齐方式，同时决定锚点语义 */
export type CoverTextAlign = 'left' | 'center' | 'right'

/** 封面文本的行内对齐（与锚点 align 分离） */
export type CoverTextInlineAlign = 'left' | 'center' | 'right' | 'justify'

/**
 * 封面文本的排列方向：
 *  - horizontal         横向：从左到右，行从上到下
 *  - horizontal-reverse 反转横向：每行文字从右到左
 *  - vertical           纵向：逐字从上到下，列从右到左
 *  - vertical-reverse   反转纵向：逐字从下到上，列从右到左
 */
export type CoverTextOrientation =
  | 'horizontal'
  | 'horizontal-reverse'
  | 'vertical'
  | 'vertical-reverse'

export const COVER_TEXT_ORIENTATIONS: ReadonlyArray<{
  value: CoverTextOrientation
  label: string
}> = [
  { value: 'horizontal', label: '横向' },
  { value: 'horizontal-reverse', label: '反转横向' },
  { value: 'vertical', label: '纵向' },
  { value: 'vertical-reverse', label: '反转纵向' },
]

/**
 * 文本级蒙版（挂在封面文本图层上）。
 *
 * 与正文/封面底衬的 `MaskConfig` **刻意分开定义**，原因有二：
 *  1. 底衬的 `CardMask.padTop / padBottom / padLeft / padRight` 参与几何计算（getTextOrigin / getCardRegion / computeGeometry），
 *     改它会波及正文排版；文本蒙版只影响自身面板，两者不能混用；
 *  2. 文本面板是「贴合文字块」的局部区域，没有 `position`（铺满/居中/靠上）对齐语义，
 *     也不支持毛玻璃（局部面板取背景做模糊收益低、成本高）。
 *
 * 内边距拆成 **padX（水平）/ padY（垂直）** 两组独立参数：
 * 竖排文案、条状 CTA、窄高卡片等场景需要不同的横向/纵向留白。
 * 单位为**逻辑像素**（与正文 `text.padding` 一致），不随画布单位（px/mm/in）换算。
 */
export interface CoverTextMaskCard {
  type: 'card'
  color: string
  alpha: number
  radius: number
  /** 水平内边距（左右） */
  padX: number
  /** 垂直内边距（上下） */
  padY: number
}

/** 纯色遮罩：覆盖整块文字区域 */
export interface CoverTextMaskVeil {
  type: 'veil'
  color: string
  alpha: number
}

/** 渐变遮罩：覆盖整块文字区域 */
export interface CoverTextMaskGradient {
  type: 'gradient'
  color: string
  maxAlpha: number
  direction: 'top' | 'bottom' | 'both'
  solidRatio: number
  transparentRatio: number
}

export type CoverTextMask = CoverTextMaskCard | CoverTextMaskVeil | CoverTextMaskGradient

/** 文本蒙版内边距的合法区间（逻辑像素） */
export const COVER_TEXT_PAD_MIN = 0
export const COVER_TEXT_PAD_MAX = 400

/** 文本蒙版形态选项（供界面使用） */
export const COVER_TEXT_MASK_TYPES: ReadonlyArray<{
  value: CoverTextMask['type']
  label: string
}> = [
  { value: 'card', label: '圆角卡片' },
  { value: 'veil', label: '纯色遮罩' },
  { value: 'gradient', label: '渐变遮罩' },
]

/**
 * 封面文本元素（统一文本蒙版模块）。
 *
 * 坐标一律用**归一化值**（0~1，相对画布宽高），与画布尺寸解耦：
 *  - 换画布尺寸、1080×1920 → 1080×1440、多尺寸导出时位置按比例自动跟随；
 *  - `placed=false` 表示用户没拖过，由 `cover.layout` 自动排布。
 *
 * 每个文本**自带一块蒙版**（`mask`），挂载在文本图层上而非封面公共蒙版：
 * 蒙版面板由该文本的排版盒按 `mask.padX / mask.padY` 外扩得到，
 * 因此「显示范围由自身蒙版决定」；`z` 决定多个文本蒙版之间的叠放次序
 * （数值大的盖在上面）；`maskEnabled` 是该文本蒙版的独立开关。
 * 封面级 `CoverItem.mask` 仍作为整页底衬保留，两者互不干扰。
 */
export interface CoverTextElement {
  id: string
  enabled: boolean
  text: string
  /** 空串表示跟随正文文字字体 */
  fontFamily: string
  /** 与正文同源的字体来源 */
  fontSource: FontSource
  /** 用户字体的文件路径，系统字体或跟随正文时为空 */
  fontPath: string
  fontSize: number
  fontWeight: 300 | 400 | 500 | 700
  /** 空串表示沿用正文文字颜色 */
  color: string
  align: CoverTextAlign
  /** 文字排列方向：横排 / 反转横排 / 竖排 / 反转竖排 */
  orientation: CoverTextOrientation
  /** 归一化锚点横坐标：left=左缘 / center=中线 / right=右缘 */
  x: number
  /** 归一化锚点纵坐标，语义为「文本块垂直中心」 */
  y: number
  /** 自动换行的最大宽度占画布宽的比例 */
  widthRatio: number
  /** 行高倍数 */
  lineHeightRatio: number
  /** 字间距（px） */
  letterSpacing: number
  /** 段间距（字号倍数，换行分段） */
  paragraphSpacingRatio: number
  /** 首行缩进（字） */
  textIndent: number
  /** 行内对齐（与锚点 align 分离） */
  textAlign: CoverTextInlineAlign
  /** 是否已被用户拖拽定位 */
  placed: boolean
  /** 该文本自己的蒙版（文本图层上，不使用封面公共蒙版） */
  mask: CoverTextMask
  /** 该文本蒙版的独立开关 */
  maskEnabled: boolean
  /** 叠放次序，数值大的后绘制（盖在上面）；默认按数组顺序 */
  z: number
}

/** 封面图片元素：可自由摆放的图片（本机路径，不参与分享码） */
export interface CoverImageElement {
  id: string
  enabled: boolean
  path: string
  name: string
  /** 归一化中心坐标（0~1） */
  x: number
  y: number
  /** 宽占封面宽的比例 */
  widthRatio: number
  /** 原图宽高比 w/h，用于按比例算高度 */
  aspect: number
  opacity: number
  placed: boolean
  z: number
}

/** 正文侵入封面：把正文开头的若干行叠在封面页底部 */
export interface CoverIntrusion {
  enable: boolean
  /** 取正文开头的行数 */
  lines: number
  /** 侵入部分的透明度 0~1 */
  opacity: number
  /** 距封面底部的距离（px） */
  offsetY: number
  /** 侵入的行是否仍保留在正文中（false = 正文从这 N 行之后开始） */
  keepInBody: boolean
}

export function defaultCoverIntrusion(): CoverIntrusion {
  return { enable: false, lines: 3, opacity: 1, offsetY: 96, keepInBody: true }
}

/** 一张封面 */
export interface CoverItem {
  id: string
  /** 是否参与输出 */
  enabled: boolean
  /** 文本元素（副标题能力已于 v0.4.0 下线） */
  texts: CoverTextElement[]
  /** 图片元素（自由摆放，路径仅本机） */
  images: CoverImageElement[]
  /** 未拖拽元素（placed=false）的自动版式 */
  layout: CoverLayout
  /** 是否使用独立蒙版；false 时沿用正文蒙版 */
  useOwnMask: boolean
  mask: MaskConfig
  background: CoverBackground
  /** 正文侵入封面设置（仅图文模式使用） */
  intrusion: CoverIntrusion
}

/** 封面集合 */
export interface CoverSet {
  items: CoverItem[]
  /** 当前正在编辑的封面 id */
  activeId: string
}

// ------------------------------------------------------------------ 目标张数约束

export interface ConstraintConfig {
  enable: boolean
  minPages: number
  maxPages: number
  /**
   * 是否允许求解器按张数约束调整实际字号。
   * 关闭后仍按张数校验并提示，但不会改动字号——调整内边距 / 边距时字号保持不动。
   */
  autoFont: boolean
}

// ------------------------------------------------------------------ 导出

export interface ExportConfig {
  dir: string
  /** 支持 {index} {total} {title} {date} {book} {channel} {size} */
  filenameTemplate: string
  /** 导出完成后附加打包一份 zip */
  alsoZip: boolean
  /** 文件名序号补零位数 */
  pad: number
  /** 任务标签：书名（进入 {book} 变量与子目录） */
  book: string
}

// ------------------------------------------------------------------ 渠道（O-03 渠道模板包）

/**
 * 渠道特征配置。
 *
 * 与「视觉模板」相对：这里描述的是"素材为哪个渠道、以什么规格产出"。
 * 随模板一起分享（分享码 v3 承载），应用渠道模板包即同时获得视觉与规格。
 */
export interface ChannelConfig {
  /** 渠道名标签，进入 {channel} 变量与子目录 */
  name: string
  /**
   * 导出子目录模板，空串表示不建子目录。
   * 支持 {book} {channel} {size} {date}，按 / 分层，空段自动丢弃。
   */
  subfolderPattern: string
  /** 多尺寸导出勾选的目标尺寸 */
  sizes: ExportSizeEntry[]
}

// ------------------------------------------------------------------ 引导元素图层（N-03）

export type OverlayAnchor =
  | 'top-left' | 'top-center' | 'top-right'
  | 'middle-left' | 'middle-center' | 'middle-right'
  | 'bottom-left' | 'bottom-center' | 'bottom-right'

/** 九宫格锚点选项（附带中文标签供界面使用） */
export const OVERLAY_ANCHORS: ReadonlyArray<{ value: OverlayAnchor; label: string }> = [
  { value: 'top-left', label: '上左' },
  { value: 'top-center', label: '上中' },
  { value: 'top-right', label: '上右' },
  { value: 'middle-left', label: '中左' },
  { value: 'middle-center', label: '正中' },
  { value: 'middle-right', label: '中右' },
  { value: 'bottom-left', label: '下左' },
  { value: 'bottom-center', label: '下中' },
  { value: 'bottom-right', label: '下右' },
]

interface OverlayItemBase {
  id: string
  enabled: boolean
  anchor: OverlayAnchor
  /** 距锚定边的水平边距（逻辑 px） */
  marginX: number
  /** 距锚定边的垂直边距（逻辑 px） */
  marginY: number
  /** 是否也绘制在封面页上 */
  onCover: boolean
}

/** 文字条引导元素：CTA 语、账号名等，可带半透明底条 */
export interface OverlayTextItem extends OverlayItemBase {
  kind: 'text'
  text: string
  /** 字体族；空串表示跟随正文 */
  fontFamily: string
  fontSource: FontSource
  /** 上传字体的本机路径，空串表示非上传字体 */
  fontPath: string
  /** 文字排列方向：横排 / 反转横排 / 竖排 / 反转竖排 */
  orientation: CoverTextOrientation
  fontSize: number
  fontWeight: number
  /** 文字效果 */
  effects: TextEffects
  color: string
  /** 底条颜色；空串表示无底条 */
  barColor: string
  /** 底条不透明度 0~1，barColor 为空时无效 */
  barAlpha: number
}

/** 图片引导元素：二维码、logo、水印等（本机路径，不参与分享） */
export interface OverlayImageItem extends OverlayItemBase {
  kind: 'image'
  /** 本机绝对路径，不参与分享与模板导出 */
  path: string
  /** 仅用于界面展示 */
  name: string
  /** 显示高度（逻辑 px），宽度按原图比例换算 */
  height: number
  /** 不透明度 0~1 */
  opacity: number
}

export type OverlayItem = OverlayTextItem | OverlayImageItem

export interface OverlayConfig {
  items: OverlayItem[]
}

/** 引导元素数量上限 */
export const MAX_OVERLAY_ITEMS = 12

export function defaultOverlayTextItem(): OverlayTextItem {
  return {
    id: `ovl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    enabled: true,
    kind: 'text',
    text: '点击下方链接看后续',
    fontFamily: '',
    fontSource: 'system',
    fontPath: '',
    orientation: 'horizontal',
    fontSize: 34,
    fontWeight: 500,
    effects: defaultTextEffects(),
    color: '#FFFFFF',
    barColor: '#000000',
    barAlpha: 0.45,
    anchor: 'bottom-center',
    marginX: 96,
    marginY: 96,
    onCover: false,
  }
}

export function defaultOverlayImageItem(): OverlayImageItem {
  return {
    id: `ovl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    enabled: true,
    kind: 'image',
    path: '',
    name: '',
    height: 120,
    opacity: 1,
    anchor: 'top-right',
    marginX: 48,
    marginY: 48,
    onCover: true,
  }
}

/** 多尺寸导出的一个目标尺寸（渠道适配） */
export interface ExportSizeEntry {
  id: string
  /** 展示名，也用作 {size} 变量与子目录名，如「小红书 3:4」 */
  label: string
  width: number
  height: number
}

/** 常用渠道尺寸。多尺寸导出时按勾选项逐一独立重排（各尺寸张数可不同）。 */
export const CHANNEL_SIZES: ExportSizeEntry[] = [
  { id: 'ch-9x16', label: '抖音快手 9:16', width: 1080, height: 1920 },
  { id: 'ch-3x4', label: '小红书 3:4', width: 1080, height: 1440 },
  { id: 'ch-1x1', label: '通用方图 1:1', width: 1080, height: 1080 },
  { id: 'ch-16x9', label: '横屏 16:9', width: 1920, height: 1080 },
]

/** 多尺寸导出单次勾选上限 */
export const MAX_EXPORT_SIZES = 8

// ------------------------------------------------------------------ 顶层配置

export interface StyleConfig {
  canvas: CanvasConfig
  /** 封面画布（v0.4.0 起与正文解耦；缺省时跟随正文） */
  coverCanvas: CoverCanvasConfig
  background: BackgroundConfig
  mask: MaskConfig
  text: TextConfig
  cover: CoverSet
  constraint: ConstraintConfig
  export: ExportConfig
  /** 渠道特征（O-03：随渠道模板包一起分享） */
  channel: ChannelConfig
  /** 引导元素图层（N-03） */
  overlay: OverlayConfig
  /** 论坛形式的版式配置 */
  forum: ForumConfig
  /** 对话形式的版式配置 */
  chat: ChatConfig
  /** 问答形式的版式配置 */
  qa: QaConfig
}

// ------------------------------------------------------------------ 输出形式

/**
 * 输出的版式类型。
 *
 * text 是原有的图文卡片；forum 是论坛帖子体；chat 是对话体；
 * qa 是问答页（问题标题 + 回答者 + 回答正文 + 互动底栏）。
 * 各自的材料结构不共用。
 */
export type OutputForm = 'text' | 'forum' | 'chat' | 'qa'

export const OUTPUT_FORMS: ReadonlyArray<{ value: OutputForm; label: string }> = [
  { value: 'text', label: '图文' },
  { value: 'forum', label: '论坛帖子' },
  { value: 'chat', label: '对话' },
  { value: 'qa', label: '问答' },
]

/** 一条读者书评：昵称 + 正文，不是回复楼主。 */
export interface ForumComment {
  author: string
  content: string
}

/** 论坛页主题：浅色 / 暗色 */
export type ForumTheme = 'light' | 'dark'

/** 论坛正文区四周留白（不影响顶部页面标签） */
export interface ForumPadding {
  top: number
  right: number
  bottom: number
  left: number
}

/**
 * 帖子页背景颜色模板。
 *
 * 浅色/暗色主题各给一个色：同一模板在两套主题下都要能读，
 * 只存一个颜色会在深色主题里变成白底黑字或黑底黑字。
 */
export interface ForumBgTemplate {
  id: string
  label: string
  light: string
  dark: string
}

/** 默认模板表示跟随主题（不覆盖页面底色） */
export const DEFAULT_FORUM_BG = 'default'

export const FORUM_BG_TEMPLATES: ReadonlyArray<ForumBgTemplate> = [
  { id: DEFAULT_FORUM_BG, label: '跟随主题', light: '#FFFFFF', dark: '#121212' },
  { id: 'paper', label: '纸白', light: '#FAFAF8', dark: '#17181A' },
  { id: 'cream', label: '暖米', light: '#F7F1E6', dark: '#1E1B16' },
  { id: 'mist', label: '雾蓝', light: '#EEF3F9', dark: '#141A22' },
  { id: 'sage', label: '浅绿', light: '#EDF5EF', dark: '#121A15' },
  { id: 'rose', label: '藕粉', light: '#FAF0F3', dark: '#1E1519' },
]

/**
 * 取某个模板在指定主题下的页面底色。
 * 返回 null 表示「跟随主题」，由渲染层用主题自带底色。
 */
export function forumBgColor(id: string, theme: ForumTheme): string | null {
  if (id === DEFAULT_FORUM_BG) return null
  const t = FORUM_BG_TEMPLATES.find((x) => x.id === id)
  if (!t) return null
  return theme === 'dark' ? t.dark : t.light
}

/**
 * 帖子页最终底色：自定义颜色优先于模板，模板优先于主题默认。
 *
 * 自定义色只存一个值，浅色与暗色主题共用 —— 因此自定义时不再按主题换色，
 * 文字对比度需要用户自己确认（面板里有提示）。
 */
export function forumPageBg(tone: string, custom: string, theme: ForumTheme): string | null {
  if (custom) return custom
  return forumBgColor(tone, theme)
}

/** 论坛形式的版式配置 */
/** 文字效果（帖子标签/标题/引导元素共用） */
export interface TextEffects {
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
}

export function defaultTextEffects(): TextEffects {
  return { bold: false, italic: false, underline: false, strike: false }
}

export interface ForumConfig {
  padding: ForumPadding
  /** 标题字号（px） */
  titleFontSize: number
  /** 标题颜色；空串沿用正文文字颜色 */
  titleColor: string
  /** 标题文字效果 */
  titleEffects: TextEffects
  /** 标题上边距（字号倍数）；标题为空时整个标题块不占位置 */
  titleMarginTop: number
  /** 标题下边距（字号倍数） */
  titleMarginBottom: number
  /** 多个标题之间的间距（字号倍数）；只有一个标题时不生效 */
  titleGap: number
  /** 新建帖子材料的默认页面标签；编辑器里「设为默认」写入，随配置持久化 */
  defaultSite: string
  /** 新建帖子材料的默认发帖人昵称；空串表示不显示发帖人一行 */
  defaultAuthor: string
  /** 新建帖子材料的默认发帖人头像（本机路径）；空串表示用昵称首字 */
  defaultAvatarPath: string
  /** 页面标签字号（px） */
  siteFontSize: number
  /** 页面标签颜色；空串跟随主题强调色 */
  siteColor: string
  /** 页面标签文字效果（标签本身已加粗，效果不含粗体） */
  siteEffects: TextEffects
  /** 页面标签左缩进（画布宽度的比例），只在页眉那一行内左右移动 */
  siteInset: number
  /** 正文文字颜色；空串表示跟随浅色/暗色主题 */
  textColor: string
  /** 页面背景颜色模板 id（见 FORUM_BG_TEMPLATES），default 表示跟随主题 */
  backgroundTone: string
  /** 自定义页面底色（#rrggbb）；非空时优先于模板，空串表示不启用 */
  customBg: string
  /**
   * 背景色不透明度（0~1，默认 1）。
   * 小于 1 时与主题自带底色混合：画布始终不透明，避免导出出现透明区域。
   */
  bgAlpha: number
}

/** 论坛正文背景图：参数与图文的正文背景一致，图片路径随材料走 */
export interface ForumBackground extends BackgroundConfig {
  path: string
  name: string
}

export function defaultForumPadding(): ForumPadding {
  return { top: 96, right: 96, bottom: 96, left: 96 }
}

export function defaultForumBackground(): ForumBackground {
  return {
    path: '',
    name: '',
    fillMode: 'cover',
    brightness: 1,
    contrast: 1,
    saturate: 1,
    blur: 0,
    vignette: 0,
    offsetX: 0,
    offsetY: 0,
  }
}

/** 论坛帖子体材料，由模型返回并可在界面逐字段修改。 */
export interface ForumMaterial {
  /** 页面左上角标签，可在编辑内容里改；空串表示不画文字 */
  site: string
  /** 页面主题，默认浅色 */
  theme: ForumTheme
  /** 正文背景图（空路径表示纯色主题底） */
  background: ForumBackground
  /** 发帖人昵称（默认「匿名用户」） */
  author: string
  /** 发帖人头像的本机图片路径；空串表示用昵称首字兜底 */
  avatarPath: string
  /** 标题列表：按顺序上下排列，空标题不占位置；旧材料的单个 title 会归一化成 [title] */
  titles: string[]
  post: string
  comments: ForumComment[]
}

/** 论坛页中的一个已测量块：渲染层只按坐标画，不再 measureText。 */
export type ForumBlockRole =
  | 'header'
  | 'title'
  | 'post'
  | 'reviewHead'
  | 'comment'

export interface ForumBlock {
  role: ForumBlockRole
  /** 预换行后的文字行 */
  lines: Line[]
  /** 单行行高 */
  lineHeight: number
  /** 头部预留高度（头像行 / 标签行），正文行从 headHeight 之后开始 */
  headHeight: number
  /** 块高，含头部、正文与块后留白 */
  height: number
  /** 卡片内边距（仅书评卡片使用） */
  cardPad?: number
  /** 块后留白（卡片间距） */
  gapAfter?: number
  /** 是否为分页后的续块（渲染时标注「续」） */
  continued?: boolean
  fontSize: number
  fontWeight: number
  /** 小标签（书评分区标题） */
  label?: string
  /** 书评卡片的读者昵称 */
  author?: string
  /** 顶部发帖信息的时间/元信息 */
  meta?: string
}

// ------------------------------------------------------------------ 对话体

export type ChatSide = 'left' | 'right' | 'system'

/** 从原文提取的人物。role / voice 不参与绘制，只在编辑弹窗里展示与改稿参考。 */
export interface ChatCharacter {
  name: string
  /** 身份或与主角的关系 */
  role: string
  /** 说话特征（称谓、句长、用词、口癖） */
  voice: string
}

/** 从原文提取的关键事件，按原文先后排列。 */
export interface ChatEvent {
  summary: string
  /** 参与者，顿号分隔 */
  who: string
}

/**
 * 一条消息。side 决定左右：right 是「本人」，left 是「对方」，
 * system 是居中场景提示（如「三天后」）。author 只用昵称，不参与版式。
 */
export interface ChatMessage {
  side: ChatSide
  author: string
  text: string
  /** 气泡上方的时间戳；空串表示这一条不画 */
  time: string
  /** 已读标记，仅 right 侧且有值时绘制 */
  read?: boolean
}

/** 对话材料，由模型返回并可在界面逐条修改。 */
export interface ChatMaterial {
  /** 会话标题（顶部标题栏） */
  title: string
  theme: ForumTheme
  background: ForumBackground
  characters: ChatCharacter[]
  events: ChatEvent[]
  messages: ChatMessage[]
  /** 角色名 → 本机头像图片路径（空表示用昵称首字兜底） */
  avatars: Record<string, string>
}

/** 对话页中的一条已测量消息：渲染层只按坐标画，不再 measureText。 */
export interface ChatBlock {
  side: ChatSide
  author: string
  lines: Line[]
  fontSize: number
  lineHeight: number
  /** 气泡宽高（含内边距） */
  bubbleW: number
  bubbleH: number
  /** 气泡内边距：系统消息字号更小，按比例缩放后写死供渲染层使用 */
  padX: number
  padY: number
  /** 昵称/时间行高度，0 表示不画 */
  headHeight: number
  /** 昵称/时间/已读的字号（比气泡小一号） */
  metaSize: number
  /** 整块占高（含头部与块前/块后留白） */
  height: number
  /** 块前留白；system 消息用它和上一条人物气泡拉开距离 */
  gapBefore?: number
  gapAfter: number
  time?: string
  read?: boolean
  /** 长消息跨页拆开后的续块 */
  continued?: boolean
}

/**
 * 底部输入框的视觉状态。
 * 导出图是静态的，没有真实指针，因此只保留能看见的三种状态：
 * focus = 正在输入（描边高亮 + 光标），normal = 空闲，disabled = 不可发送。
 */
export type ChatInputState = 'focus' | 'normal' | 'disabled'

/** 输入条外观：QQ 的浮动卡片 / 微信的单行横条 / 无（不渲染输入条） */
export type ChatInputStyle = 'qq' | 'wechat' | 'none'

export const CHAT_INPUT_STYLES: ReadonlyArray<{ value: ChatInputStyle; label: string }> = [
  { value: 'qq', label: 'QQ 模式' },
  { value: 'wechat', label: '微信模式' },
  { value: 'none', label: '无' },
]

export const CHAT_INPUT_STATES: ReadonlyArray<{ value: ChatInputState; label: string }> = [
  { value: 'focus', label: '正在输入' },
  { value: 'normal', label: '空闲' },
  { value: 'disabled', label: '不可发送' },
]

/** 整体对话皮肤：微信（绿）/ QQ（蓝）。与「输入框样式」相互独立。 */
export type ChatMode = 'wechat' | 'qq'

export const CHAT_MODES: ReadonlyArray<{ value: ChatMode; label: string }> = [
  { value: 'wechat', label: '微信' },
  { value: 'qq', label: 'QQ' },
]

/** 头像相对气泡的垂直对齐：顶部 / 垂直居中 / 底部 */
export type ChatAvatarAlign = 'top' | 'center' | 'bottom'

export const CHAT_AVATAR_ALIGNS: ReadonlyArray<{ value: ChatAvatarAlign; label: string }> = [
  { value: 'top', label: '顶部对齐' },
  { value: 'center', label: '垂直居中' },
  { value: 'bottom', label: '底部对齐' },
]


/** 对话形式的版式配置。颜色字段空串表示跟随浅色/暗色主题。 */
export interface ChatConfig {
  /** 整体皮肤：微信绿 / QQ 蓝，决定气泡与主色的默认值 */
  mode: ChatMode
  padding: ForumPadding
  fontSize: number
  lineHeightRatio: number
  bubbleRadius: number
  /** 气泡尾巴伸出长度（px），0 = 不画尾巴 */
  tailLength: number
  /** 尾巴中线距气泡顶部的距离（px） */
  tailOffset: number
  bubblePadX: number
  bubblePadY: number
  /** 气泡最大宽度占可用宽的比例（0.3~0.95） */
  bubbleMaxWidth: number
  /** 消息间距（字号倍数） */
  gapRatio: number
  selfBubble: string
  selfText: string
  otherBubble: string
  otherText: string
  /** 系统消息气泡：底色 / 文字色，空串跟随主题 */
  systemBubble: string
  systemText: string
  systemBubbleRadius: number
  /** 系统气泡相对消息区中线的水平偏移（px），0 = 居中 */
  systemOffsetX: number
  showAvatar: boolean
  avatarSize: number
  /** 头像与气泡的水平间距（px） */
  avatarGap: number
  /** 头像相对气泡的垂直对齐 */
  avatarAlign: ChatAvatarAlign
  showName: boolean
  showTime: boolean
  showRead: boolean
  showTitleBar: boolean
  showStatusBar: boolean
  showInputBar: boolean
  /** 输入区行数（1~4）：高度随之变化，并参与可用高度计算 */
  inputLines: number
  inputState: ChatInputState
  inputStyle: ChatInputStyle
  titleFontSize: number
  titleColor: string
}

export function defaultChatConfig(): ChatConfig {
  return {
    mode: 'qq',
    padding: defaultForumPadding(),
    fontSize: 44,
    lineHeightRatio: 1.45,
    bubbleRadius: 18,
    tailLength: 12,
    tailOffset: 22,
    bubblePadX: 24,
    bubblePadY: 18,
    bubbleMaxWidth: 0.72,
    gapRatio: 0.5,
    selfBubble: '',
    selfText: '',
    otherBubble: '',
    otherText: '',
    systemBubble: '',
    systemText: '',
    systemBubbleRadius: 12,
    systemOffsetX: 0,
    showAvatar: true,
    avatarSize: 84,
    avatarGap: 11,
    avatarAlign: 'top',
    showName: true,
    showTime: true,
    showRead: true,
    showTitleBar: true,
    showStatusBar: true,
    showInputBar: true,
    inputLines: 2,
    inputState: 'focus',
    inputStyle: 'qq',
    titleFontSize: 38,
    titleColor: '',
  }
}

// ------------------------------------------------------------------ 问答体

/**
 * 问答页材料：一屏「问题 + 高赞回答」的截图版式。
 *
 * 与帖子体的区别——问答页是**单页固定构图**：状态栏、导航栏、作者栏、互动底栏
 * 占位固定，正文区高度固定，字号自动收缩去适配，不参与多页分页。
 * 所有展示文案都可改，因为投流素材经常要换数字做 A/B。
 */
export interface QaMaterial {
  theme: ForumTheme
  /** 问题标题 */
  title: string
  /** 回答数（纯数字，空串表示不显示这一段） */
  answers: string
  /** 关注数 */
  followers: string
  /** 回答者昵称 */
  author: string
  /** 昵称下的签名 / 描述 */
  bio: string
  /** 回答者头像的本机图片路径；空串用昵称首字兜底 */
  avatarPath: string
  /** 是否显示「已关注」胶囊；false 时显示强调色的「关注」 */
  followed: boolean
  /** 「N 人赞同了该回答」里的 N */
  votes: string
  /** 赞同行右侧的「正在看」提示，空串表示不画 */
  viewers: string
  /** 回答正文，空行分段 */
  body: string
  /** 底栏三个数字 */
  up: string
  star: string
  comment: string
  /** 状态栏时间与剩余电量 */
  time: string
  battery: string
  /** 导航栏右侧两个动作的文案 */
  navInvite: string
  navWrite: string
}

export interface QaConfig {
  /** 正文字号（以 704 宽的参考稿为基准，实际按画布宽度等比放大） */
  bodyFontSize: number
  /** 标题字号（同基准） */
  titleFontSize: number
  /** 段首缩进（同基准）；0 = 不缩进 */
  paragraphIndent: number
  /** 正文行高倍数 */
  lineHeightRatio: number
  /** 段间距倍数（相对正文字号） */
  paragraphSpacingRatio: number
  /** 顶部区域字号（状态栏 / 导航栏 / 作者栏 / 赞同行；参考稿 px） */
  headerFontSize: number
  /** 顶部区域字间距（参考稿 px） */
  headerLetterSpacing: number
  /** 顶部区域行间距倍数（控制标题行高与头部各行纵向间距） */
  headerLineHeightRatio: number
  /** 顶部标题 / 作者昵称 / 状态栏颜色；空串沿用正文颜色或主题 */
  headerTitleColor: string
  /** 状态栏高度（同基准）；实际不小于状态栏图标与文字高度 */
  statusBarHeight: number
  /** 状态栏时间距左边缘的距离（同基准） */
  statusTimeLeft: number
  /** 顶部区域（导航栏 → 赞同行）四周留白（同基准，按画布宽等比缩放） */
  headerPadding: ForumPadding
  /** 赞同行与正文之间的间距（同基准，按画布宽等比缩放） */
  bodyGap: number
  /** 正文区四周留白（同基准，按画布宽等比缩放） */
  padding: ForumPadding
  textColor: string
  /** 次要文字（作者签名、赞同行） */
  secondaryColor: string
  /** 链接色与强调色（导航栏动作、耳机图标） */
  accentColor: string
  backgroundTone: string
  customBg: string
  bgAlpha: number
  showStatusBar: boolean
  showNavBar: boolean
  showBackIcon: boolean
  showSearchIcon: boolean
  /** 返回 / 搜索图标相对顶部字号的缩放倍率 */
  backIconScale: number
  searchIconScale: number
  /** 「邀请回答 / 写回答」两组整体左右位移（参考稿 px，正数向右） */
  navActionsOffset: number
  /** 邀请回答与写回答两组之间的间距（参考稿 px，文字右缘到下一组图标左缘） */
  navActionsGap: number
  /** 问题标题（隐藏时不再占位） */
  showQuestionTitle: boolean
  /** 作者栏与赞同行（隐藏时不再占位） */
  showAuthorBlock: boolean
}

export function defaultQaConfig(): QaConfig {
  return {
    bodyFontSize: 30.25,
    titleFontSize: 33.4,
    paragraphIndent: 8,
    lineHeightRatio: 47 / 30.25,
    paragraphSpacingRatio: 34 / 30.25,
    headerFontSize: 23,
    headerLetterSpacing: 0,
    headerLineHeightRatio: 1.35,
    headerTitleColor: '',
    statusBarHeight: 64,
    statusTimeLeft: 46,
    headerPadding: { top: 36, right: 30, bottom: 0, left: 30 },
    bodyGap: 28,
    padding: { top: 64, right: 30, bottom: 30, left: 30 },
    textColor: '',
    secondaryColor: '',
    accentColor: '',
    backgroundTone: DEFAULT_FORUM_BG,
    customBg: '',
    bgAlpha: 1,
    showStatusBar: true,
    showNavBar: true,
    showBackIcon: true,
    showSearchIcon: true,
    backIconScale: 1,
    searchIconScale: 1,
    navActionsOffset: 0,
    navActionsGap: 26,
    showQuestionTitle: true,
    showAuthorBlock: true,
  }
}

/** 新问答材料的默认值：给一份能直接出图的样例，避免空白画布 */
export function defaultQaMaterial(): QaMaterial {
  return {
    theme: 'light',
    title: '不烧心的追妻火葬场是什么样？',
    answers: '991',
    followers: '1702',
    author: '雪糕',
    bio: '追妻火葬场，欢迎正规推文哦‖',
    avatarPath: '',
    followed: true,
    votes: '45',
    viewers: '1 人正在看',
    body:
      '救赎竹马的第十年，他依旧厌恶我。\n\n' +
      '又一次冷脸摔了早餐，等我眼巴巴去哄他吃下时。\n\n' +
      '我听见系统暴怒：【谁说你的任务是救赎他！\n\n' +
      '【你冷脸洗内裤舔了十年，就没想过，给你发布任务的人是在骗你？】\n\n' +
      '我捧着早餐的手一顿，默默回忆：\n\n' +
      '是竹马妈妈说，裴弋性子冷淡，需要我的救赎。\n\n' +
      '所以我才会寸步不离照顾他，死皮赖脸缠着他。\n\n' +
      '系统还在骂骂咧咧：\n\n' +
      '【蠢货！\n\n' +
      '【裴弋会和心爱的女孩结婚，过上幸福的生活！\n\n' +
      '【而你这个路人甲，只会抑郁而亡！】',
    up: '45',
    star: '33',
    comment: '14',
    time: '5:16',
    battery: '85',
    navInvite: '邀请回答',
    navWrite: '写回答',
  }
}

/** 问答页正文排版结果：整页固定构图，只有正文随字数变化。 */
export interface QaPageData {
  /** 相对 704×1566 参考稿的缩放比（= 画布宽 / 704） */
  scale: number
  /** 实际使用的正文字号 */
  bodyFontSize: number
  bodyLineHeight: number
  /** 段首缩进（逻辑像素），只移动每段首行的落笔位置 */
  indent: number
  /** 正文块左上角与可用高度（逻辑坐标） */
  bodyX: number
  bodyTop: number
  bodyWidth: number
  bodyHeight: number
  /** 每个段落已换行后的行；空段落已剔除 */
  paragraphs: Line[][]
  /** 与 paragraphs 对齐：该段首行是否缩进（跨页续接的半段不再缩进） */
  indentFirst?: boolean[]
  /** 标题已换行的行（最多两行，末行可能带省略号）；续页为空 */
  titleLines: Line[]
  /** 因为塞不下而被裁掉的行数（分页后恒为 0，保留字段兼容旧数据） */
  droppedLines: number
  /** 正文溢出的续页：不再画状态栏 / 标题 / 作者栏，只续排正文 */
  continued?: boolean
}

// ------------------------------------------------------------------ 布局树（core 层产出）

export interface Line {
  text: string
  width: number
}

export interface Block {
  type: 'paragraph'
  lines: Line[]
  /** 仅正文块使用 */
  paraIndex: number
  /** 该段落是否被切分过（用于诊断） */
  isPartial?: boolean
  /** 块是否为某段落的首块 / 末块，用于首行缩进判断 */
  isParaStart: boolean
  isParaEnd: boolean
}

export interface Page {
  index: number
  kind: 'cover' | 'content' | 'forum' | 'chat' | 'qa'
  blocks: Block[]
  /** 仅问答页：整页固定构图 + 已换行的正文 */
  qa?: QaPageData
  /** 仅问答页：展示文案（渲染层只读这里，不读 store） */
  qaMaterial?: QaMaterial
  /** 仅对话页：已测量好的消息块 */
  chatBlocks?: ChatBlock[]
  /** 仅对话页：顶部标题栏文字；空串表示不画标题 */
  chatTitle?: string
  /** 仅对话页：页面主题 */
  chatTheme?: ForumTheme
  /** 仅对话页：页面背景图配置 */
  chatBg?: ForumBackground
  /** 仅论坛页：已测量好的帖子块 */
  forumBlocks?: ForumBlock[]
  /** 仅论坛页：左上角页面标签；空串表示不画文字 */
  forumSite?: string
  /** 仅论坛页：发帖人昵称 */
  forumAuthor?: string
  /** 仅论坛页：页面主题 */
  forumTheme?: ForumTheme
  /** 仅论坛页：正文背景图配置 */
  forumBg?: ForumBackground
  /** 仅封面页：对应的封面 id，用于渲染时取该封面的背景与样式 */
  coverId?: string
  /**
   * 仅封面页：文本元素的实测包围盒（逻辑坐标，已越界钳制）。
   * 渲染、拖拽命中框、吸附参考线三处共用这一份数据 —— 绝不在 UI 侧另算一套。
   */
  coverTextBoxes?: CoverTextBox[]
  /** 仅封面页：图片元素的包围盒 */
  coverImageBoxes?: CoverImageBox[]
  /** 仅封面页：正文侵入时叠加的正文块（保留段落信息，按正文样式绘制） */
  intrusionBlocks?: Block[]
  /** 内容高度（不含末尾段间距） */
  usedHeight: number
}

/** 封面文本元素的排版结果（core 产出，render 与交互共用） */
export interface CoverTextBox {
  elementId: string
  lines: Line[]
  /** 文字块左上角（逻辑坐标，已钳制到画布内） */
  x: number
  y: number
  w: number
  h: number
  /** 解析后的字体族（元素自身为空时取正文文字字体） */
  fontFamily: string
  fontSize: number
  fontWeight: number
  color: string
  align: CoverTextAlign
  /** 排列方向（渲染与命中框共用） */
  orientation: CoverTextOrientation
  /** 行高 / 字间距 / 行内对齐 */
  lineHeight: number
  letterSpacing: number
  textAlign: CoverTextInlineAlign
  /** 每行的首行缩进与段前间距（与 lines 一一对应） */
  lineIndents?: number[]
  lineGaps?: number[]
  /** 该文本自己的蒙版（用于渲染局部面板） */
  mask: CoverTextMask
  /** 该文本蒙版是否启用 */
  maskEnabled: boolean
  /** 叠放次序（render 用） */
  z: number
  /**
   * 蒙版面板区域（逻辑坐标）：文字块按 mask.padX / padY 外扩得到，
   * 且**宽高不会超过封面画布**（内边距过大时按封面尺寸封顶）。
   * maskEnabled=false 或非 card 形态时退化为文字块本身（veil/gradient 覆盖整块）。
   */
  panel: { x: number; y: number; w: number; h: number }
  /** 排版层二次防御后实际生效的水平内边距（观测/测试用） */
  padXUsed: number
  /** 排版层二次防御后实际生效的垂直内边距（观测/测试用） */
  padYUsed: number
  /** 是否与其他文本元素重叠（诊断提示用，不阻断渲染） */
  overlapped: boolean
}

/** 封面图片元素的排版结果（逻辑坐标） */
export interface CoverImageBox {
  elementId: string
  x: number
  y: number
  w: number
  h: number
  path: string
  opacity: number
  z: number
}

// ------------------------------------------------------------------ 诊断

export type PageStatus = 'sparse' | 'normal' | 'dense' | 'overflow'

export interface PageDiagnostic {
  index: number
  /** 填充率 0~1 */
  fillRate: number
  status: PageStatus
  usedHeight: number
  availHeight: number
}

export interface Diagnostics {
  totalPages: number
  pages: PageDiagnostic[]
  /** 被切分过的段落数 */
  splitParagraphs: number
  /** 禁则修正次数 */
  prohibitionFixes: number
  /** 是否违反了张数约束 */
  constraintViolated: boolean
  /** 约束求解后的实际生效参数 */
  applied: AppliedParams
  /** 耗时（毫秒） */
  elapsedMs: number
}

export interface AppliedParams {
  fontSize: number
  padding: number
  /** 左右内边距之和 */
  maskPadX: number
  /** 上下内边距之和 */
  maskPadY: number
  lineHeightRatio: number
  paragraphSpacingRatio: number
  /** 是否为了压张数而收紧了段间距 */
  tightenedSpacing: boolean
}

// ------------------------------------------------------------------ 几何

export interface Geometry {
  fontSize: number
  padding: number
  /** 左右内边距之和（已按字号比例缩放并各自保底） */
  maskPadX: number
  /** 上下内边距之和 */
  maskPadY: number
  availW: number
  availH: number
  lineHeight: number
  paragraphSpacing: number
}

// ------------------------------------------------------------------ 后端返回类型

export interface FontEntry {
  family: string
  path: string
  source: FontSource
  hasCJK: boolean
  /** false 表示未能完成字形校验（woff2 需要前端二次确认） */
  verified: boolean
  bytes: number
}

export interface ImageInfo {
  path: string
  name: string
  width: number
  height: number
  aspect: string
  format: string
  bytes: number
  mime: string
}

export interface PyStatus {
  available: boolean
  python: string
  version: string
  scriptDir: string
  message: string
}

// ------------------------------------------------------------------ 画布预设

export interface CanvasPreset {
  id: string
  label: string
  width: number
  height: number
  note: string
}

/** 全部为手机尺寸画布。默认取 9:16 经典竖屏（对应决策 D-10）。 */
export const CANVAS_PRESETS: CanvasPreset[] = [
  { id: 'phone-9x16', label: '经典竖屏', width: 1080, height: 1920, note: '9:16 · 最通用' },
  { id: 'phone-195x9', label: '全面屏', width: 1080, height: 2340, note: '19.5:9 · 现代安卓' },
  { id: 'phone-iphone', label: 'iPhone 15/16', width: 1179, height: 2556, note: '19.5:9 · 原生分辨率' },
  { id: 'phone-2k', label: '2K 全面屏', width: 1440, height: 3200, note: '20:9 · 高清壁纸' },
]

// ------------------------------------------------------------------ 默认配置

export function defaultMask(): MaskConfig {
  return {
    type: 'card',
    color: '#000000',
    alpha: 0.55,
    radius: 24,
    padTop: 48,
    padBottom: 48,
    padLeft: 48,
    padRight: 48,
    blur: 0,
    position: 'stretchToFill',
  }
}

export function defaultVeilMask(): VeilMask {
  return {
    type: 'veil',
    color: '#000000',
    alpha: 0.4,
    topBoost: 0,
    bottomBoost: 0,
    padTop: 0,
    padBottom: 0,
    padLeft: 0,
    padRight: 0,
  }
}

export function defaultGradientMask(): GradientMask {
  return {
    type: 'gradient',
    direction: 'bottom',
    color: '#000000',
    maxAlpha: 0.85,
    solidRatio: 0.1,
    transparentRatio: 0.4,
    padTop: 0,
    padBottom: 0,
    padLeft: 0,
    padRight: 0,
  }
}

/** 切换蒙版类型时使用的默认参数，保证各形态一上手就有合理效果。 */
export function defaultMaskOfType(type: MaskType): MaskConfig {
  switch (type) {
    case 'veil':
      return defaultVeilMask()
    case 'gradient':
      return defaultGradientMask()
    default:
      return defaultMask()
  }
}

/** 封面默认蒙版浓度比正文更浓，让大标题更醒目 */
export function defaultCoverMask(): MaskConfig {
  return {
    type: 'card',
    color: '#000000',
    alpha: 0.65,
    radius: 24,
    padTop: 48,
    padBottom: 48,
    padLeft: 48,
    padRight: 48,
    blur: 0,
    position: 'stretchToFill',
  }
}

/** 可选的叠加模式，附带中文标签供界面使用 */
export const BLEND_MODES: ReadonlyArray<{ value: BlendMode; label: string }> = [
  { value: 'standalone', label: '独立（不叠加）' },
  { value: 'normal', label: '正常' },
  { value: 'multiply', label: '正片叠底' },
  { value: 'screen', label: '滤色' },
  { value: 'overlay', label: '叠加' },
  { value: 'soft-light', label: '柔光' },
  { value: 'darken', label: '变暗' },
  { value: 'lighten', label: '变亮' },
  { value: 'color', label: '着色' },
]

export function defaultCoverBackground(): CoverBackground {
  return {
    useOwn: false,
    path: '',
    name: '',
    fit: 'cover',
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    opacity: 1,
    blendMode: 'normal',
    tintColor: '#000000',
    tintAlpha: 0,
    brightness: 1,
    contrast: 1,
    saturate: 1,
    blur: 0,
    vignette: 0,
  }
}

/** 封面文本数量上限（单张封面） */
export const MAX_COVER_TEXTS = 6

export function defaultCoverText(overrides: Partial<CoverTextElement> = {}): CoverTextElement {
  return {
    id: `ctext-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    enabled: true,
    text: '',
    // 默认跟随正文字体，旧数据升级后外观不变
    fontFamily: '',
    fontSource: 'system',
    fontPath: '',
    fontSize: 96,
    fontWeight: 700,
    color: '',
    align: 'center',
    orientation: 'horizontal',
    x: 0.5,
    y: 0.5,
    widthRatio: 0.86,
    lineHeightRatio: 1.25,
    letterSpacing: 0,
    paragraphSpacingRatio: 0,
    textIndent: 0,
    textAlign: 'center',
    placed: false,
    // 文本自带蒙版：默认关闭 + 独立卡片参数，开关打开即生效
    mask: defaultCoverTextMask(),
    maskEnabled: false,
    z: 0,
    ...overrides,
  }
}

/** 文本级蒙版默认值（比封面底蒙版更收敛：pad 小、无毛玻璃、无 position） */
export function defaultCoverTextMask(): CoverTextMaskCard {
  return {
    type: 'card',
    color: '#000000',
    alpha: 0.45,
    radius: 18,
    padX: 28,
    padY: 28,
  }
}

/**
 * 切换文本蒙版形态：按形态给一份合理默认。
 * 用重载声明保证「传入字面量 → 返回对应形态的具体类型」，
 * 否则调用方拿到的会是联合类型，字段访问就失去类型收窄。
 */
export function defaultCoverTextMaskOfType(type: 'card'): CoverTextMaskCard
export function defaultCoverTextMaskOfType(type: 'veil'): CoverTextMaskVeil
export function defaultCoverTextMaskOfType(type: 'gradient'): CoverTextMaskGradient
export function defaultCoverTextMaskOfType(type: CoverTextMask['type']): CoverTextMask
export function defaultCoverTextMaskOfType(type: CoverTextMask['type']): CoverTextMask {
  switch (type) {
    case 'veil':
      return { type: 'veil', color: '#000000', alpha: 0.4 }
    case 'gradient':
      return {
        type: 'gradient',
        color: '#000000',
        maxAlpha: 0.85,
        direction: 'bottom',
        solidRatio: 0.1,
        transparentRatio: 0.4,
      }
    default:
      return defaultCoverTextMask()
  }
}

export const MAX_COVER_IMAGES = 6

export function defaultCoverImage(overrides: Partial<CoverImageElement> = {}): CoverImageElement {
  return {
    id: `cimg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    enabled: true,
    path: '',
    name: '',
    x: 0.5,
    y: 0.5,
    widthRatio: 0.4,
    aspect: 1,
    opacity: 1,
    placed: false,
    z: 0,
    ...overrides,
  }
}

export function defaultCoverItem(index = 1): CoverItem {
  const first = defaultCoverText({ text: index === 1 ? '' : `封面 ${index}` })
  return {
    id: `cover-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    enabled: true,
    texts: [first],
    images: [],
    layout: 'center',
    useOwnMask: false,
    mask: defaultCoverMask(),
    background: defaultCoverBackground(),
    intrusion: defaultCoverIntrusion(),
  }
}

export function defaultCoverSet(): CoverSet {
  const first = defaultCoverItem(1)
  return { items: [first], activeId: first.id }
}

/** 可用的背景混合模式（供 canvas 直接使用的取值） */
/**
 * blendMode → canvas 混合模式。`standalone` 不参与混合，任何调用方
 * 误把它传进来时退化为 source-over，绝不会产出非法的 composite 值。
 */
export function toCompositeOperation(mode: BlendMode): GlobalCompositeOperation {
  return mode === 'normal' || mode === 'standalone'
    ? 'source-over'
    : (mode as GlobalCompositeOperation)
}

export function defaultConfig(): StyleConfig {
  return {
    canvas: {
      preset: 'phone-9x16',
      width: 1080,
      height: 1920,
      scale: 1,
      format: 'png',
      quality: 0.92,
    },
    coverCanvas: defaultCoverCanvas(),
    background: {
      fillMode: 'cover',
      brightness: 1,
      contrast: 1,
      saturate: 1,
      blur: 0,
      vignette: 0,
      offsetX: 0,
      offsetY: 0,
    },
    mask: defaultMask(),
    forum: {
      padding: defaultForumPadding(),
      titleFontSize: 60,
      titleColor: '',
      titleEffects: defaultTextEffects(),
      titleMarginTop: 0,
      titleMarginBottom: 0.7,
      titleGap: 0.3,
      defaultSite: '小说',
      defaultAuthor: '匿名用户',
      defaultAvatarPath: '',
      siteFontSize: 38,
      siteColor: '',
      siteEffects: defaultTextEffects(),
      siteInset: 0.05,
      textColor: '',
      backgroundTone: DEFAULT_FORUM_BG,
      customBg: '',
      bgAlpha: 1,
    },
    chat: defaultChatConfig(),
    qa: defaultQaConfig(),
    text: {
      fontFamily: '',
      fontSource: 'system',
      fontPath: '',
      fontSize: 48,
      fontWeight: 400,
      color: '#FFFFFF',
      lineHeightRatio: 1.75,
      letterSpacing: 0,
      paragraphSpacingRatio: 0.9,
      textAlign: 'left',
      textIndent: 0,
      padding: 96,
      minOrphanLines: 2,
    },
    cover: defaultCoverSet(),
    constraint: {
      enable: true,
      minPages: 1,
      maxPages: 18,
      autoFont: true,
    },
    export: {
      dir: '',
      filenameTemplate: '{index}',
      alsoZip: false,
      pad: 2,
      book: '',
    },
    channel: {
      name: '',
      subfolderPattern: '{book}',
      sizes: [],
    },
    overlay: {
      items: [],
    },
  }
}

/** 读取字形校验所需的最少采样汉字数 */
export const CJK_SAMPLE = '中文字体测试汉阅读'

// ------------------------------------------------------------------ 模板

/** 模板列表项（不含完整配置，用于列表渲染） */
export interface TemplateMeta {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  /** 生成时的画布尺寸，列表里作为副标题展示 */
  canvas: { width: number; height: number }
  maskType: MaskType
}

/** 完整模板 = 元信息 + 配置快照 */
export interface Template extends TemplateMeta {
  config: StyleConfig
}

/** 模板分享载荷（导出为 .json 时使用，可读、可归档） */
export interface TemplateSharePayload {
  /** 协议标识，用于识别本应用的分享内容 */
  $tw: 'template'
  /** 载荷版本，用于未来兼容迁移 */
  v: number
  name: string
  /** 创建时间戳 */
  ts: number
  config: StyleConfig
}

/** 分享码前缀。带前缀的短串走紧凑编码，其余按 JSON 解析 */
export const SHARE_CODE_PREFIX = 'TW1-'

/**
 * 分享载荷版本。
 *  v1 —— 单封面结构（cover.enable / title / ...）
 *  v2 —— 封面集合结构（cover.items[]，每张封面带独立背景）
 *  v3 —— 新增渠道节（channel.name / subfolderPattern / sizes，O-03 渠道模板包）。
 *  v4 —— 封面文本元素化（cover.items[].texts[]，可拖拽定位），副标题下线。
 *  v5 —— 封面画布独立（coverCanvas：宽/高/单位/朝向/是否跟随正文），与正文尺寸解耦。
 *  v6 —— 文本蒙版独立编码，内边距拆为 padX（水平）/ padY（垂直）；旧码的单一 pad
 *        在解码时迁移到两个字段，外观与升级前一致。
 *        引导元素（overlay）含本机图片路径，**不进分享码**，与输出目录同策略。
 *  v7 —— 封面文本可独立指定字体（family + 来源，v0.5.1）；卡片蒙版追加自定义矩形
 *        （position='custom' + 归一化 cx/cy/cw/ch）。两者都只追加在各自数组尾部，
 *        旧码解码时按缺省值补齐，外观不变。
 *  v8 —— 底衬卡片蒙版的内边距同样拆为 padX（水平）/ padY（垂直）：数组第 5 格原本
 *        的单一 pad 改作 padX，padY 追加到尾部；旧码缺失 padY 时按 padX 补齐。
 *  v9 —— 张数约束新增 autoFont（是否自动调整字号），追加在数组最末；旧码缺省为开启。
 *  v10 —— 底衬卡片内边距再拆成上 / 下 / 左 / 右四边：原 padX 格改存左、padY 格改存右，
 *         上 / 下追加到尾部；旧码按「本边 → 本轴 → 单一 pad」的顺序回退。
 * 解码端必须保留旧版分支，否则老分享码会解出一堆错位的值。
 */
export const SHARE_PAYLOAD_VERSION = 10

/** 封面数量上限 */
export const MAX_COVERS = 20

/** 模板存储的 schema 版本，用于本地数据迁移 */
export const TEMPLATE_STORE_VERSION = 2

/** 本地模板数量上限，防止 localStorage 被写满 */
export const MAX_TEMPLATES = 60

/** localStorage 的键名 */
export const TEMPLATE_STORAGE_KEY = 'textweave.templates.v1'
