import type {
  BlendMode,
  CardMask,
  CoverBackground,
  CoverItem,
  CoverImageElement,
  CoverIntrusion,
  CoverSet,
  CoverTextElement,
  TextEffects,
  GradientMask,
  MaskConfig,
  MaskType,
  StyleConfig,
  TemplateSharePayload,
  VeilMask,
} from '../types'
import type { CoverTextMask } from '../types'
import {
  COVER_TEXT_PAD_MAX,
  COVER_TEXT_PAD_MIN,
  DEFAULT_FORUM_BG,
  FORUM_BG_TEMPLATES,
  MAX_COVERS,
  MAX_COVER_TEXTS,
  MAX_COVER_IMAGES,
  MAX_EXPORT_SIZES,
  MAX_OVERLAY_ITEMS,
  SHARE_CODE_PREFIX,
  SHARE_PAYLOAD_VERSION,
  defaultConfig,
  defaultCoverBackground,
  defaultCoverCanvas,
  defaultCoverItem,
  defaultCoverMask,
  defaultCoverText,
  defaultCoverTextMask,
  defaultCoverTextMaskOfType,
  defaultMaskOfType,
} from '../types'

/**
 * 模板编解码与配置净化。
 *
 * 设计要点：
 *
 * 1. **单一校验闸门** —— localStorage 读取、分享码导入、JSON 文件导入三条路径
 *    全部经过 `sanitizeConfig()`。绝不各自实现一套校验，否则规则迟早漂移，
 *    而「导入一份来路不明的配置」恰恰是最容易把应用搞崩的地方。
 *
 * 2. **分享码用位置数组而非对象** —— 配置里字段名重复度极高（brightness、
 *    contrast 之类），对象形式光键名就要占掉一半体积。改成固定顺序的数组 +
 *    枚举短码映射后，一个典型配置的分享码在 400 字符上下，可以直接粘贴到聊天窗口。
 *
 * 3. **不分享本地路径** —— 字体文件路径与输出目录是机器相关的，
 *    分享出去在别人机器上必然失效，因此不进分享载荷。
 */

// ---------------------------------------------------------------- 枚举短码

type EnumMap = Record<string, string>

const FILL_MODE: EnumMap = { cover: 'c', contain: 'o', stretch: 's' }
const FORMAT: EnumMap = { png: 'p', jpeg: 'j', webp: 'w' }
const ALIGN: EnumMap = { left: 'l', justify: 'j', center: 'c' }
const MASK_TYPE: EnumMap = { card: 'c', veil: 'v', gradient: 'g' }
const GRADIENT_DIR: EnumMap = { top: 't', bottom: 'b', both: 'x' }
const CARD_POS: EnumMap = { stretchToFill: 's', center: 'c', top: 't', bottom: 'b', custom: 'x' }
const COVER_LAYOUT: EnumMap = { center: 'c', top: 't', bottom: 'b' }
/** 封面文本水平对齐（v4 新增） */
const COVER_TEXT_ALIGN: EnumMap = { left: 'l', center: 'c', right: 'r' }
const COVER_TEXT_ORIENT: EnumMap = {
  horizontal: 'h',
  'horizontal-reverse': 'hr',
  vertical: 'v',
  'vertical-reverse': 'vr',
}
const COVER_TEXT_INLINE_ALIGN: EnumMap = { left: 'l', center: 'c', right: 'r', justify: 'j' }
/** 尺寸单位（v5 新增） */
const SIZE_UNIT: EnumMap = { px: 'p', mm: 'm', cm: 'c', in: 'i' }
/** 朝向（v5 新增） */
const ORIENTATION: EnumMap = { auto: 'a', portrait: 'p', landscape: 'l', square: 's' }
const FONT_SOURCE: EnumMap = { system: 's', user: 'u' }
const BLEND: EnumMap = {
  normal: 'n',
  multiply: 'm',
  screen: 's',
  overlay: 'o',
  'soft-light': 'l',
  darken: 'd',
  lighten: 'h',
  color: 'k',
  // 'x' 为 v3 时代新增的「独立不叠加」。短码追加在尾部，
  // 旧版解码器遇到未知短码会回退 fallback，不会错位
  standalone: 'x',
}
const PRESET: EnumMap = {
  custom: '0',
  'phone-9x16': '1',
  'phone-195x9': '2',
  'phone-iphone': '3',
  'phone-2k': '4',
}

function enc(map: EnumMap, value: string, fallback: string): string {
  const hit = map[value]
  return hit === undefined ? fallback : hit
}

function dec(map: EnumMap, value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  for (const key of Object.keys(map)) {
    if (map[key] === value) return key
  }
  return fallback
}

// ---------------------------------------------------------------- 净化辅助

function num(value: unknown, def: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return def
  return Math.min(max, Math.max(min, n))
}

function int(value: unknown, def: number, min: number, max: number): number {
  return Math.round(num(value, def, min, max))
}

function str(value: unknown, def: string, maxLen = 200): string {
  if (typeof value !== 'string') return def
  return value.slice(0, maxLen)
}

function bool(value: unknown, def: boolean): boolean {
  return typeof value === 'boolean' ? value : def
}

/** 从白名单里挑值，不在白名单内一律回退到默认值 */
function pick<T extends string | number>(value: unknown, allowed: readonly T[], def: T): T {
  const list = allowed as readonly (string | number)[]
  return typeof value === 'string' || typeof value === 'number'
    ? list.includes(value)
      ? (value as T)
      : def
    : def
}

/** 只接受完整的 6 位十六进制颜色，其余一律回退，避免把非法值喂给 canvas */
function color(value: unknown, def: string): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : def
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

// ---------------------------------------------------------------- 配置净化

/**
 * 把任意来路的输入净化为一份合法可用的完整配置。
 *
 * 所有字段都会被裁剪到合法区间，缺失字段用默认值补齐。
 * 这是唯一的安全入口：localStorage、分享码、JSON 文件都走这里。
 *
 * @param keepLocalPaths 是否保留本机文件路径（字体文件、封面背景图）。
 *   **默认 false**：分享码与外部导入一律丢弃路径，既是安全考虑（防路径注入），
 *   也因为别人机器上的路径本来就没有意义。
 *   只有在处理**本机数据**时才传 true —— 本地模板库读取、当前配置快照、应用本地模板。
 */
export function sanitizeConfig(
  raw: unknown,
  opts: { keepLocalPaths?: boolean } = {},
): StyleConfig {
  const keepPaths = opts.keepLocalPaths === true
  const d = defaultConfig()
  const src = obj(raw)

  const c = obj(src.canvas)
  const b = obj(src.background)
  const t = obj(src.text)
  const ct = obj(src.constraint)
  const ex = obj(src.export)
  const fo = obj(src.forum)
  const fp = obj(fo.padding)
  const ch = obj(src.chat)
  const cp = obj(ch.padding)

  const canvas: StyleConfig['canvas'] = {
    preset: pick(
      c.preset,
      ['custom', 'phone-9x16', 'phone-195x9', 'phone-iphone', 'phone-2k'],
      d.canvas.preset,
    ),
    width: int(c.width, d.canvas.width, 200, 8000),
    height: int(c.height, d.canvas.height, 200, 8000),
    scale: int(c.scale, d.canvas.scale, 1, 3),
    format: pick(c.format, ['png', 'jpeg', 'webp'], d.canvas.format),
    quality: num(c.quality, d.canvas.quality, 0.5, 1),
  }

  const background: StyleConfig['background'] = {
    fillMode: pick(b.fillMode, ['cover', 'contain', 'stretch'], d.background.fillMode),
    brightness: num(b.brightness, d.background.brightness, 0.3, 2),
    contrast: num(b.contrast, d.background.contrast, 0.3, 2),
    saturate: num(b.saturate, d.background.saturate, 0, 2),
    blur: num(b.blur, d.background.blur, 0, 40),
    vignette: num(b.vignette, d.background.vignette, 0, 1),
    offsetX: num(b.offsetX, d.background.offsetX, -1, 1),
    offsetY: num(b.offsetY, d.background.offsetY, -1, 1),
  }

  // 论坛正文边距：旧配置没有 forum 节，回退到图文的区边距，保持升级前的外观
  const legacyForumPad = int(t.padding, d.text.padding, 0, 400)
  const forum: StyleConfig['forum'] = {
    padding: {
      top: int(fp.top, legacyForumPad, 0, 400),
      right: int(fp.right, legacyForumPad, 0, 400),
      bottom: int(fp.bottom, legacyForumPad, 0, 400),
      left: int(fp.left, legacyForumPad, 0, 400),
    },
    // 标题/标签字号是绝对像素；边距仍是正文字号的倍数
    titleFontSize: int(fo.titleFontSize, d.forum.titleFontSize, 12, 400),
    titleColor: color(fo.titleColor, ''),
    titleEffects: sanitizeTextEffects(fo.titleEffects),
    titleMarginTop: num(fo.titleMarginTop, d.forum.titleMarginTop, 0, 3),
    titleMarginBottom: num(fo.titleMarginBottom, d.forum.titleMarginBottom, 0, 3),
    titleGap: num(fo.titleGap, d.forum.titleGap, 0, 3),
    defaultSite: str(fo.defaultSite, d.forum.defaultSite, 20),
    defaultAuthor: str(fo.defaultAuthor, d.forum.defaultAuthor, 30),
    // 头像路径是本机资源：只在本机模板/配置里保留，分享码与外部导入剥离
    defaultAvatarPath: keepPaths ? str(fo.defaultAvatarPath, '', 500) : '',
    siteFontSize: int(fo.siteFontSize, d.forum.siteFontSize, 8, 100),
    siteColor: color(fo.siteColor, ''),
    siteEffects: sanitizeTextEffects(fo.siteEffects),
    siteInset: num(fo.siteInset, d.forum.siteInset, 0, 0.9),
    // 空串表示跟随主题；只接受完整十六进制颜色
    textColor: color(fo.textColor, ''),
    // 背景颜色模板只认预设 id，未知值回退到跟随主题
    backgroundTone: pick(
      fo.backgroundTone,
      FORUM_BG_TEMPLATES.map((t) => t.id),
      DEFAULT_FORUM_BG,
    ),
    // 自定义底色只接受完整十六进制颜色，其余一律视为未启用
    customBg: color(fo.customBg, ''),
    // 不透明度夹到 0~1；0 等于完全露出主题底色
    bgAlpha: num(fo.bgAlpha, d.forum.bgAlpha, 0, 1),
  }

  // 问答版式：字段都是标量，沿用同一套夹取规则
  const qaCfg = obj(src.qa)
  const qp = obj(qaCfg.padding)
  const hp = obj(qaCfg.headerPadding)
  const qa: StyleConfig['qa'] = {
    // 正文字号按 704 宽参考稿记，范围放宽到 8~200 以适配自定义画布
    bodyFontSize: num(qaCfg.bodyFontSize, d.qa.bodyFontSize, 8, 200),
    titleFontSize: num(qaCfg.titleFontSize, d.qa.titleFontSize, 8, 200),
    paragraphIndent: num(qaCfg.paragraphIndent, d.qa.paragraphIndent, 0, 60),
    lineHeightRatio: num(qaCfg.lineHeightRatio, d.qa.lineHeightRatio, 1.05, 3),
    paragraphSpacingRatio: num(qaCfg.paragraphSpacingRatio, d.qa.paragraphSpacingRatio, 0, 3),
    headerFontSize: num(qaCfg.headerFontSize, d.qa.headerFontSize, 10, 60),
    headerLetterSpacing: num(qaCfg.headerLetterSpacing, d.qa.headerLetterSpacing, -2, 12),
    headerLineHeightRatio: num(qaCfg.headerLineHeightRatio, d.qa.headerLineHeightRatio, 1, 3),
    headerTitleColor: color(qaCfg.headerTitleColor, ''),
    statusBarHeight: num(qaCfg.statusBarHeight, d.qa.statusBarHeight, 20, 400),
    statusTimeLeft: num(qaCfg.statusTimeLeft, d.qa.statusTimeLeft, 0, 500),
    headerPadding: {
      top: int(hp.top, d.qa.headerPadding.top, 0, 400),
      right: int(hp.right, d.qa.headerPadding.right, 0, 400),
      bottom: int(hp.bottom, d.qa.headerPadding.bottom, 0, 400),
      left: int(hp.left, d.qa.headerPadding.left, 0, 400),
    },
    bodyGap: num(qaCfg.bodyGap, d.qa.bodyGap, 0, 200),
    padding: {
      top: int(qp.top, d.qa.padding.top, 0, 400),
      right: int(qp.right, d.qa.padding.right, 0, 400),
      bottom: int(qp.bottom, d.qa.padding.bottom, 0, 400),
      left: int(qp.left, d.qa.padding.left, 0, 400),
    },
    textColor: color(qaCfg.textColor, ''),
    secondaryColor: color(qaCfg.secondaryColor, ''),
    accentColor: color(qaCfg.accentColor, ''),
    backgroundTone: pick(
      qaCfg.backgroundTone,
      FORUM_BG_TEMPLATES.map((t) => t.id),
      DEFAULT_FORUM_BG,
    ),
    customBg: color(qaCfg.customBg, ''),
    bgAlpha: num(qaCfg.bgAlpha, d.qa.bgAlpha, 0, 1),
    showStatusBar: bool(qaCfg.showStatusBar, d.qa.showStatusBar),
    showNavBar: bool(qaCfg.showNavBar, d.qa.showNavBar),
    showBackIcon: bool(qaCfg.showBackIcon, d.qa.showBackIcon),
    showSearchIcon: bool(qaCfg.showSearchIcon, d.qa.showSearchIcon),
    backIconScale: num(qaCfg.backIconScale, d.qa.backIconScale, 0.5, 2),
    searchIconScale: num(qaCfg.searchIconScale, d.qa.searchIconScale, 0.5, 2),
    navActionsOffset: num(qaCfg.navActionsOffset, d.qa.navActionsOffset, -200, 200),
    navActionsGap: num(qaCfg.navActionsGap, d.qa.navActionsGap, 0, 200),
    showQuestionTitle: bool(qaCfg.showQuestionTitle, d.qa.showQuestionTitle),
    showAuthorBlock: bool(qaCfg.showAuthorBlock, d.qa.showAuthorBlock),
  }

  // 对话版式：与论坛一样只在本机模板与历史里保留，不进分享码
  const chat: StyleConfig['chat'] = {
    mode: pick(ch.mode, ['wechat', 'qq'], d.chat.mode),
    padding: {
      top: int(cp.top, d.chat.padding.top, 0, 400),
      right: int(cp.right, d.chat.padding.right, 0, 400),
      bottom: int(cp.bottom, d.chat.padding.bottom, 0, 400),
      left: int(cp.left, d.chat.padding.left, 0, 400),
    },
    fontSize: int(ch.fontSize, d.chat.fontSize, 12, 200),
    lineHeightRatio: num(ch.lineHeightRatio, d.chat.lineHeightRatio, 1.1, 2.5),
    bubbleRadius: int(ch.bubbleRadius, d.chat.bubbleRadius, 0, 200),
    tailLength: int(ch.tailLength, d.chat.tailLength, 0, 150),
    tailOffset: int(ch.tailOffset, d.chat.tailOffset, 0, 400),
    bubblePadX: int(ch.bubblePadX, d.chat.bubblePadX, 0, 200),
    bubblePadY: int(ch.bubblePadY, d.chat.bubblePadY, 0, 200),
    bubbleMaxWidth: num(ch.bubbleMaxWidth, d.chat.bubbleMaxWidth, 0.3, 0.95),
    gapRatio: num(ch.gapRatio, d.chat.gapRatio, 0, 3),
    selfBubble: color(ch.selfBubble, ''),
    selfText: color(ch.selfText, ''),
    otherBubble: color(ch.otherBubble, ''),
    otherText: color(ch.otherText, ''),
    systemBubble: color(ch.systemBubble, ''),
    systemText: color(ch.systemText, ''),
    systemBubbleRadius: int(ch.systemBubbleRadius, d.chat.systemBubbleRadius, 0, 200),
    systemOffsetX: int(ch.systemOffsetX, d.chat.systemOffsetX, -400, 400),
    showAvatar: bool(ch.showAvatar, d.chat.showAvatar),
    avatarSize: int(ch.avatarSize, d.chat.avatarSize, 24, 200),
    avatarGap: int(ch.avatarGap, d.chat.avatarGap, 0, 200),
    avatarAlign: pick(ch.avatarAlign, ['top', 'center', 'bottom'], d.chat.avatarAlign),
    showName: bool(ch.showName, d.chat.showName),
    showTime: bool(ch.showTime, d.chat.showTime),
    showRead: bool(ch.showRead, d.chat.showRead),
    showTitleBar: bool(ch.showTitleBar, d.chat.showTitleBar),
    showStatusBar: bool(ch.showStatusBar, d.chat.showStatusBar),
    showInputBar: bool(ch.showInputBar, d.chat.showInputBar),
    inputLines: int(ch.inputLines, d.chat.inputLines, 1, 4),
    inputStyle: pick(ch.inputStyle, ['qq', 'wechat', 'none'], d.chat.inputStyle),
    inputState: pick(
      ch.inputState,
      ['focus', 'normal', 'disabled'],
      d.chat.inputState,
    ),
    titleFontSize: int(ch.titleFontSize, d.chat.titleFontSize, 12, 120),
    titleColor: color(ch.titleColor, ''),
  }

  const mask = sanitizeMask(src.mask, d.mask)

  const text: StyleConfig['text'] = {
    fontFamily: str(t.fontFamily, d.text.fontFamily, 100),
    fontSource: pick(t.fontSource, ['system', 'user'], d.text.fontSource),
    // 字体路径是机器相关的，只有处理本机数据时才保留，避免外部载荷指向任意文件
    fontPath: keepPaths ? str(t.fontPath, '', 500) : '',
    fontSize: int(t.fontSize, d.text.fontSize, 16, 200),
    fontWeight: pick(t.fontWeight, [300, 400, 500, 700] as const, 400),
    color: color(t.color, d.text.color),
    lineHeightRatio: num(t.lineHeightRatio, d.text.lineHeightRatio, 1.2, 2.5),
    letterSpacing: num(t.letterSpacing, d.text.letterSpacing, -2, 10),
    paragraphSpacingRatio: num(
      t.paragraphSpacingRatio,
      d.text.paragraphSpacingRatio,
      0,
      2,
    ),
    textAlign: pick(t.textAlign, ['left', 'justify', 'center'], d.text.textAlign),
    textIndent: num(t.textIndent, d.text.textIndent, 0, 4),
    padding: int(t.padding, d.text.padding, 0, 400),
    minOrphanLines: int(t.minOrphanLines, d.text.minOrphanLines, 0, 5),
  }

  const cover = sanitizeCoverSet(src.cover, keepPaths)

  const constraint: StyleConfig['constraint'] = {
    enable: bool(ct.enable, d.constraint.enable),
    // 下限至少要 1，上限不能小于下限
    minPages: int(ct.minPages, d.constraint.minPages, 1, 100),
    maxPages: int(ct.maxPages, d.constraint.maxPages, 1, 200),
    autoFont: bool(ct.autoFont, d.constraint.autoFont),
  }
  if (constraint.maxPages < constraint.minPages) {
    constraint.maxPages = constraint.minPages
  }

  const exportCfg: StyleConfig['export'] = {
    // 输出目录同样是本机路径，只在处理本机数据时保留
    dir: keepPaths ? str(ex.dir, '', 1000) : '',
    filenameTemplate: str(ex.filenameTemplate, d.export.filenameTemplate, 120),
    alsoZip: bool(ex.alsoZip, d.export.alsoZip),
    pad: int(ex.pad, d.export.pad, 1, 5),
    book: str(ex.book, '', 60),
  }

  // 渠道节（v3 起随分享码传输）。兼容旧版 config.json：channel 字段曾挂在 export 下，
  // 迁移时作为缺失字段的回退来源。
  const cn = obj(src.channel)
  const legacyChannel = str(ex.channel, '', 60)
  const legacySubfolder = str(ex.subfolderPattern, '', 120)
  const channel: StyleConfig['channel'] = {
    name: str(cn.name, legacyChannel, 60),
    subfolderPattern: str(cn.subfolderPattern, legacySubfolder || d.channel.subfolderPattern, 120),
    sizes: sanitizeExportSizes(Array.isArray(cn.sizes) && cn.sizes.length > 0 ? cn.sizes : ex.sizes),
  }

  // 封面画布（v0.5 追加的独立字段）。旧数据无此节 → followBody=true，
  // 即封面跟随正文，与解耦前的行为完全一致。
  const coverCanvas = sanitizeCoverCanvas(src.coverCanvas)

  const overlay = sanitizeOverlay(src.overlay, keepPaths)

  return {
    canvas,
    coverCanvas,
    background,
    mask,
    text,
    cover,
    constraint,
    export: exportCfg,
    channel,
    overlay,
    forum,
    chat,
    qa,
  }
}

/**
 * 净化文本级蒙版（v0.5.0 起为独立类型，内边距拆 padX / padY）。
 *
 * 兼容旧数据：早期版本的文本蒙版复用了 `MaskConfig`，只有单一 `pad` 字段。
 * 这里显式做一次迁移 —— 旧的 `pad` 同时赋给 padX 与 padY，
 * 保证升级后**面板尺寸与升级前逐像素一致**（不会因为拆成两项而改变外观）。
 */
function sanitizeCoverTextMask(raw: unknown): CoverTextMask {
  const d = defaultCoverTextMask()
  const m = obj(raw)
  const type = pick(m.type, ['card', 'veil', 'gradient'] as const, d.type)

  if (type === 'veil') {
    return { type: 'veil', color: color(m.color, '#000000'), alpha: num(m.alpha, 0.4, 0, 1) }
  }
  if (type === 'gradient') {
    const grad = defaultCoverTextMaskOfType('gradient')
    return {
      type: 'gradient',
      color: color(m.color, grad.color),
      maxAlpha: num(m.maxAlpha, grad.maxAlpha, 0, 1),
      direction: pick(m.direction, ['top', 'bottom', 'both'] as const, grad.direction),
      solidRatio: num(m.solidRatio, grad.solidRatio, 0, 0.95),
      // transparentRatio 必须大于 solidRatio，否则渐变区间退化
      transparentRatio: num(m.transparentRatio, grad.transparentRatio, 0.01, 0.99),
    }
  }

  // ---- card：内边距两组独立 ----
  // 旧数据回退链：padX → padY → 旧 pad → 默认值
  const legacyPad = num(m.pad, NaN, 0, COVER_TEXT_PAD_MAX)
  const hasPadX = typeof m.padX === 'number' && Number.isFinite(m.padX)
  const hasPadY = typeof m.padY === 'number' && Number.isFinite(m.padY)
  const padX = hasPadX
    ? int(m.padX, d.padX, COVER_TEXT_PAD_MIN, COVER_TEXT_PAD_MAX)
    : hasPadY
      ? int(m.padY, d.padY, COVER_TEXT_PAD_MIN, COVER_TEXT_PAD_MAX)
      : Number.isFinite(legacyPad)
        ? int(legacyPad, d.padX, COVER_TEXT_PAD_MIN, COVER_TEXT_PAD_MAX)
        : d.padX
  const padY = hasPadY
    ? int(m.padY, d.padY, COVER_TEXT_PAD_MIN, COVER_TEXT_PAD_MAX)
    : hasPadX
      ? int(m.padX, d.padY, COVER_TEXT_PAD_MIN, COVER_TEXT_PAD_MAX)
      : Number.isFinite(legacyPad)
        ? int(legacyPad, d.padY, COVER_TEXT_PAD_MIN, COVER_TEXT_PAD_MAX)
        : d.padY

  return {
    type: 'card',
    color: color(m.color, d.color),
    alpha: num(m.alpha, d.alpha, 0, 1),
    radius: int(m.radius, d.radius, 0, 200),
    padX,
    padY,
  }
}

/** 文本级蒙版 → 紧凑数组（v6：card 形态为 6 项，水平/垂直内边距各占一格） */
function encodeCoverTextMask(m: CoverTextMask): unknown[] {
  switch (m.type) {
    case 'veil':
      return ['v', m.color, r2(m.alpha)]
    case 'gradient':
      return [
        'g',
        m.color,
        r2(m.maxAlpha),
        enc(GRADIENT_DIR, m.direction, 'b'),
        r2(m.solidRatio),
        r2(m.transparentRatio),
      ]
    default:
      // 'C' = v6 的 card 文本蒙版（padX/padY 分列）；旧版本用小写 'c' + 单一 pad
      return ['C', m.color, r2(m.alpha), r0(m.radius), r0(m.padX), r0(m.padY)]
  }
}

/** 紧凑数组 → 文本级蒙版（缺字段交给净化层补默认） */
function decodeCoverTextMask(raw: unknown): Record<string, unknown> {
  if (!Array.isArray(raw)) return {}
  const g = (i: number): unknown => raw[i]
  const kind = g(0)
  if (kind === 'v') return { type: 'veil', color: g(1), alpha: g(2) }
  if (kind === 'c') console.log('[DBG] decode legacy card mask:', JSON.stringify(raw))
  if (kind === 'C') {
    // v6 新格式：水平/垂直内边距各占一格
    return { type: 'card', color: g(1), alpha: g(2), radius: g(3), padX: g(4), padY: g(5) }
  }
  if (kind === 'g') {
    return {
      type: 'gradient',
      color: g(1),
      maxAlpha: g(2),
      direction: dec(GRADIENT_DIR, g(3), 'bottom'),
      solidRatio: g(4),
      transparentRatio: g(5),
    }
  }
  // v5 及更早：encodeMask 的 7 项数组
  // ['c', color, alpha, radius, pad, blur, position]，
  // 取前 4 项并把旧 pad（index 4）交给净化层迁移到 padX / padY
  return { type: 'card', color: g(1), alpha: g(2), radius: g(3), pad: g(4) }
}

/** 净化封面画布：单位/朝向走白名单，宽高先夹区间再由 resolveCoverCanvas 做像素夹取 */
function sanitizeCoverCanvas(raw: unknown): StyleConfig['coverCanvas'] {
  const d = defaultCoverCanvas()
  const o = obj(raw)
  return {
    width: num(o.width, d.width, 1, 100000),
    height: num(o.height, d.height, 1, 100000),
    unit: pick(o.unit, ['px', 'mm', 'cm', 'in'] as const, d.unit),
    orientation: pick(o.orientation, ['auto', 'portrait', 'landscape', 'square'] as const, d.orientation),
    // 默认 true：未显式开启「独立尺寸」的旧数据一律跟随正文
    followBody: bool(o.followBody, true),
  }
}

/** 净化多尺寸导出列表：逐项校验区间、按 id 去重、限量，非法输入整条丢弃。 */
function sanitizeExportSizes(raw: unknown): StyleConfig['channel']['sizes'] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: StyleConfig['channel']['sizes'] = []
  for (const item of raw.slice(0, MAX_EXPORT_SIZES * 2)) {
    if (out.length >= MAX_EXPORT_SIZES) break
    const it = obj(item)
    const id = str(it.id, '', 60)
    const width = int(it.width, 0, 200, 8000)
    const height = int(it.height, 0, 200, 8000)
    if (!id || seen.has(id) || width < 200 || height < 200) continue
    seen.add(id)
    out.push({ id, label: str(it.label, id, 40) || id, width, height })
  }
  return out
}

/** 九宫格锚点合法值（与 types 的 OVERLAY_ANCHORS 保持一致） */
const OVERLAY_ANCHOR_VALUES = [
  'top-left', 'top-center', 'top-right',
  'middle-left', 'middle-center', 'middle-right',
  'bottom-left', 'bottom-center', 'bottom-right',
] as const

/** 生成引导元素 id（净化可能把原 id 裁坏，需要兜底） */
function overlayId(rawId: unknown): string {
  return str(rawId, '', 60) || `ovl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

/**
 * 净化引导元素列表（N-03）。
 *
 * 图片路径是本机资源：只在处理本机数据时保留，外部导入一律剥离，
 * 剥离后 path 为空的图片元素视为无效整条丢弃（渲染无意义）。
 */
function sanitizeTextEffects(raw: unknown): TextEffects {
  const e = obj(raw)
  return {
    bold: bool(e.bold, false),
    italic: bool(e.italic, false),
    underline: bool(e.underline, false),
    strike: bool(e.strike, false),
  }
}

function sanitizeOverlay(raw: unknown, keepPaths: boolean): StyleConfig['overlay'] {
  const o = obj(raw)
  const list = Array.isArray(o.items) ? o.items : []
  const items: StyleConfig['overlay']['items'] = []

  for (const entry of list.slice(0, MAX_OVERLAY_ITEMS)) {
    const it = obj(entry)
    const base = {
      id: overlayId(it.id),
      enabled: bool(it.enabled, true),
      anchor: pick(it.anchor, OVERLAY_ANCHOR_VALUES, 'bottom-center' as const),
      marginX: int(it.marginX, 96, 0, 2000),
      marginY: int(it.marginY, 96, 0, 2000),
      onCover: bool(it.onCover, false),
    }

    if (it.kind === 'text' || it.kind === undefined) {
      // barColor 允许空串（无底条），非法颜色一律回退为空
      const bar = color(it.barColor, '')
      items.push({
        ...base,
        kind: 'text',
        text: str(it.text, '', 200),
        fontFamily: str(it.fontFamily, '', 100),
        fontSource: pick(it.fontSource, ['system', 'user'], 'system'),
        fontPath: keepPaths ? str(it.fontPath, '', 500) : '',
        orientation: pick(
          it.orientation,
          ['horizontal', 'horizontal-reverse', 'vertical', 'vertical-reverse'],
          'horizontal',
        ),
        fontSize: int(it.fontSize, 34, 10, 200),
        fontWeight: pick(it.fontWeight, [300, 400, 500, 700] as const, 500),
        effects: sanitizeTextEffects(it.effects),
        color: color(it.color, '#FFFFFF'),
        barColor: bar,
        barAlpha: num(it.barAlpha, 0.45, 0, 1),
      })
      continue
    }

    if (it.kind === 'image') {
      const path = keepPaths ? str(it.path, '', 500) : ''
      if (!path) continue
      items.push({
        ...base,
        kind: 'image',
        path,
        name: str(it.name, '', 120),
        height: int(it.height, 120, 16, 1000),
        opacity: num(it.opacity, 1, 0, 1),
      })
    }
  }

  return { items }
}

/**
 * 底衬卡片内边距：上 / 下 / 左 / 右四边独立。
 * 回退链：本边 → 本轴旧字段（padX / padY）→ 更早的单一 pad → 默认值，
 * 老数据因此与升级前外观一致。
 */
function sanitizeCardPad(m: Record<string, unknown>, card: CardMask): {
  padTop: number
  padBottom: number
  padLeft: number
  padRight: number
} {
  const from = (v: unknown, def: number): number => int(v, def, 0, 400)
  const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

  const legacy = n(m.pad)
  const axisX = n(m.padX)
  const axisY = n(m.padY)
  // 单边缺失时先跟随同轴的另一边（半边数据不会变成 20 / 48 的错位），再退回本轴旧字段
  const resolve = (own: unknown, sibling: unknown, axis: number | null, def: number): number => {
    for (const c of [own, sibling, axis]) {
      const v = n(c)
      if (v !== null) return from(v, def)
    }
    return legacy !== null ? from(legacy, def) : def
  }

  return {
    padTop: resolve(m.padTop, m.padBottom, axisY, card.padTop),
    padBottom: resolve(m.padBottom, m.padTop, axisY, card.padBottom),
    padLeft: resolve(m.padLeft, m.padRight, axisX, card.padLeft),
    padRight: resolve(m.padRight, m.padLeft, axisX, card.padRight),
  }
}

/**
 * 净化蒙版配置，同时保证形态与字段一致（切形态时不会残留上一个形态的字段）。
 *
 * 默认值的选取规则：形态与 fallback 相同就沿用 fallback —— 这一点很关键，
 * 因为封面蒙版的默认浓度（0.65）与正文蒙版（0.55）不同，
 * 一律取 defaultMaskOfType 会把封面的默认值抹平。
 */
function sanitizeMask(raw: unknown, fallback: MaskConfig): MaskConfig {
  const m = obj(raw)
  const type = pick(m.type, ['card', 'veil', 'gradient'], fallback.type)
  const base = type === fallback.type ? fallback : defaultMaskOfType(type as MaskType)

  if (type === 'card') {
    const card = base as CardMask
    const position = pick(
      m.position,
      ['stretchToFill', 'center', 'top', 'bottom', 'custom'],
      card.position,
    )
    const out: CardMask = {
      type: 'card',
      color: color(m.color, card.color),
      alpha: num(m.alpha, card.alpha, 0, 1),
      radius: int(m.radius, card.radius, 0, 200),
      ...sanitizeCardPad(m, card),
      blur: int(m.blur, card.blur, 0, 40),
      position,
    }
    // 自定义矩形只在 custom 位置有意义，其余位置不写入，保持既有数据形状不变
    if (position === 'custom') {
      out.cx = num(m.cx, card.cx ?? 0.1, 0, 0.99)
      out.cy = num(m.cy, card.cy ?? 0.1, 0, 0.99)
      out.cw = num(m.cw, card.cw ?? 0.8, 0.01, 1)
      out.ch = num(m.ch, card.ch ?? 0.8, 0.01, 1)
    }
    return out
  }

  if (type === 'veil') {
    const veil = base as VeilMask
    return {
      type: 'veil',
      color: color(m.color, veil.color),
      alpha: num(m.alpha, veil.alpha, 0, 1),
      topBoost: num(m.topBoost, veil.topBoost, 0, 1),
      bottomBoost: num(m.bottomBoost, veil.bottomBoost, 0, 1),
      padTop: num(m.padTop, 0, 0, 400),
      padBottom: num(m.padBottom, 0, 0, 400),
      padLeft: num(m.padLeft, 0, 0, 400),
      padRight: num(m.padRight, 0, 0, 400),
    }
  }

  const grad = base as GradientMask
  const direction = pick(m.direction, ['top', 'bottom', 'both'], grad.direction)
  const solidRatio = num(m.solidRatio, grad.solidRatio, 0, 0.9)
  // transparentRatio 必须严格大于 solidRatio，否则渐变区间为空
  const transparentRatio = num(
    m.transparentRatio,
    grad.transparentRatio,
    Math.min(0.95, solidRatio + 0.01),
    0.95,
  )
  return {
    type: 'gradient',
    direction,
    color: color(m.color, grad.color),
    maxAlpha: num(m.maxAlpha, grad.maxAlpha, 0, 1),
    solidRatio,
    transparentRatio: Math.max(transparentRatio, solidRatio + 0.01),
    padTop: num(m.padTop, 0, 0, 400),
    padBottom: num(m.padBottom, 0, 0, 400),
    padLeft: num(m.padLeft, 0, 0, 400),
    padRight: num(m.padRight, 0, 0, 400),
  }
}

// ---------------------------------------------------------------- 封面净化

const BLEND_KEYS = [
  'standalone',
  'normal',
  'multiply',
  'screen',
  'overlay',
  'soft-light',
  'darken',
  'lighten',
  'color',
] as const

/** 净化封面背景。路径仅在 keepPaths 时保留。 */
function sanitizeCoverBackground(raw: unknown, keepPaths: boolean): CoverBackground {
  const d = defaultCoverBackground()
  const o = obj(raw)
  return {
    useOwn: bool(o.useOwn, d.useOwn),
    path: keepPaths ? str(o.path, '', 500) : '',
    name: str(o.name, '', 120),
    fit: pick(o.fit, ['cover', 'contain', 'stretch'], d.fit),
    scale: num(o.scale, d.scale, 0.1, 5),
    offsetX: num(o.offsetX, d.offsetX, -1, 1),
    offsetY: num(o.offsetY, d.offsetY, -1, 1),
    opacity: num(o.opacity, d.opacity, 0, 1),
    blendMode: pick(o.blendMode, BLEND_KEYS, d.blendMode) as BlendMode,
    tintColor: color(o.tintColor, d.tintColor),
    tintAlpha: num(o.tintAlpha, d.tintAlpha, 0, 1),
    brightness: num(o.brightness, d.brightness, 0.3, 2),
    contrast: num(o.contrast, d.contrast, 0.3, 2),
    saturate: num(o.saturate, d.saturate, 0, 2),
    blur: num(o.blur, d.blur, 0, 40),
    vignette: num(o.vignette, d.vignette, 0, 1),
  }
}

/**
 * 净化单个封面，并把 v0.3.x 的 title/subtitle 标量迁移为文本元素。
 *
 * 迁移规则（v0.4.0）：
 *  - `title` → `texts[0]`，继承 titleFontSize / titleWeight / color，`placed=false`
 *    （仍由 cover.layout 自动排布，升级后视觉不变）；
 *  - `subtitle` **丢弃** —— 副标题能力已下线，不再迁移为第二个元素。
 */
function sanitizeCoverItem(raw: unknown, index: number, keepPaths: boolean): CoverItem {
  const d = defaultCoverItem(index + 1)
  const o = obj(raw)

  const texts = sanitizeCoverTexts(
    Array.isArray(o.texts)
      ? o.texts
      : // 旧结构：把主标题搬进第一个元素
        [{ ...(o as Record<string, unknown>), text: o.title, legacy: true }],
    o,
    keepPaths,
  )

  return {
    id: str(o.id, d.id, 64) || d.id,
    enabled: bool(o.enabled, true),
    texts,
    images: sanitizeCoverImages(o.images, keepPaths),
    intrusion: sanitizeCoverIntrusion(o.intrusion),
    layout: pick(o.layout, ['center', 'top', 'bottom'], d.layout),
    useOwnMask: bool(o.useOwnMask, false),
    mask: sanitizeMask(o.mask, defaultCoverMask()),
    background: sanitizeCoverBackground(o.background, keepPaths),
  }
}

/** 净化封面文本元素：逐项夹取 + 限量；空数组补一个默认元素。 */
function sanitizeCoverTexts(
  raw: unknown,
  legacy: Record<string, unknown>,
  keepPaths: boolean,
): CoverTextElement[] {
  const list = Array.isArray(raw) ? raw : []
  const out: CoverTextElement[] = []
  const seen = new Set<string>()

  for (const entry of list.slice(0, MAX_COVER_TEXTS)) {
    if (out.length >= MAX_COVER_TEXTS) break
    const t = obj(entry)
    let id = str(t.id, '', 64)
    if (!id || seen.has(id)) id = `ctext-${out.length}-${Math.random().toString(36).slice(2, 6)}`
    seen.add(id)

    // legacy 元素从封面级字段继承字号/字重/颜色
    const isLegacy = t.legacy === true
    out.push({
      id,
      enabled: bool(t.enabled, true),
      text: str(t.text, '', 200),
      // 字体族可随分享码传递；字体路径是本机资源，规则与正文 text.fontPath 一致
      fontFamily: str(t.fontFamily, '', 100),
      fontSource: pick(t.fontSource, ['system', 'user'], 'system'),
      fontPath: keepPaths ? str(t.fontPath, '', 500) : '',
      fontSize: int(
        isLegacy ? legacy.titleFontSize : t.fontSize,
        isLegacy ? 96 : 96,
        16,
        300,
      ),
      fontWeight: pick(
        isLegacy ? legacy.titleWeight : t.fontWeight,
        [300, 400, 500, 700] as const,
        700,
      ),
      color:
        typeof (isLegacy ? legacy.color : t.color) === 'string' &&
        (isLegacy ? legacy.color : t.color) !== ''
          ? color(isLegacy ? legacy.color : t.color, '')
          : '',
      align: pick(t.align, ['left', 'center', 'right'], 'center'),
      orientation: pick(
        t.orientation,
        ['horizontal', 'horizontal-reverse', 'vertical', 'vertical-reverse'],
        'horizontal',
      ),
      x: num(t.x, 0.5, 0, 1),
      y: num(t.y, 0.5, 0, 1),
      widthRatio: num(t.widthRatio, 0.86, 0.2, 1),
      lineHeightRatio: num(t.lineHeightRatio, 1.25, 0.8, 3),
      letterSpacing: num(t.letterSpacing, 0, -5, 20),
      paragraphSpacingRatio: num(t.paragraphSpacingRatio, 0, 0, 3),
      textIndent: int(t.textIndent, 0, 0, 10),
      textAlign: pick(
        t.textAlign,
        ['left', 'center', 'right', 'justify'],
        pick(t.align, ['left', 'center', 'right'], 'center'),
      ),
      placed: bool(t.placed, false),
      // 文本自带蒙版：缺失时给一份默认（且默认关闭），旧数据外观不变
      mask: sanitizeCoverTextMask(t.mask),
      maskEnabled: bool(t.maskEnabled, false),
      // z 缺省按数组顺序，保证旧数据的叠放次序与升级前一致
      z: int(t.z, out.length, -MAX_COVER_TEXTS, MAX_COVER_TEXTS),
    })
  }

  if (out.length === 0) out.push(defaultCoverText())
  return out
}

/** 净化封面图片元素：路径属本机资源，keepPaths=false（分享码）时整项丢弃。 */
function sanitizeCoverImages(raw: unknown, keepPaths: boolean): CoverImageElement[] {
  const list = Array.isArray(raw) ? raw : []
  const out: CoverImageElement[] = []
  const seen = new Set<string>()

  for (const entry of list.slice(0, MAX_COVER_IMAGES)) {
    if (out.length >= MAX_COVER_IMAGES) break
    const it = obj(entry)
    let id = str(it.id, '', 64)
    if (!id || seen.has(id)) id = `cimg-${out.length}-${Math.random().toString(36).slice(2, 6)}`
    seen.add(id)
    const path = keepPaths ? str(it.path, '', 500) : ''
    if (!path) continue
    out.push({
      id,
      enabled: bool(it.enabled, true),
      path,
      name: str(it.name, '', 120),
      x: num(it.x, 0.5, 0, 1),
      y: num(it.y, 0.5, 0, 1),
      widthRatio: num(it.widthRatio, 0.4, 0.02, 1),
      aspect: num(it.aspect, 1, 0.01, 100),
      opacity: num(it.opacity, 1, 0, 1),
      placed: bool(it.placed, false),
      z: int(it.z, out.length, -MAX_COVER_IMAGES, MAX_COVER_IMAGES),
    })
  }
  return out
}

function sanitizeCoverIntrusion(raw: unknown): CoverIntrusion {
  const o = obj(raw)
  return {
    enable: bool(o.enable, false),
    lines: int(o.lines, 3, 1, 50),
    opacity: num(o.opacity, 1, 0, 1),
    offsetY: int(o.offsetY, 96, 0, 2000),
    keepInBody: bool(o.keepInBody, true),
  }
}

/**
 * 净化封面集合，并把 v1 的单封面结构迁移过来。
 *
 * 迁移判断依据：v2 一定带 `items` 数组；只要对象上出现过 v1 的字段
 * （enable / title / useDifferentMask 等）就按单封面迁移。
 */
function sanitizeCoverSet(raw: unknown, keepPaths: boolean): CoverSet {
  const r = obj(raw)
  let items: CoverItem[] = []

  if (Array.isArray(r.items)) {
    items = r.items
      .slice(0, MAX_COVERS)
      .map((it, i) => sanitizeCoverItem(it, i, keepPaths))
  } else if (
    'enable' in r ||
    'title' in r ||
    'useDifferentMask' in r ||
    'titleFontSize' in r
  ) {
    // v1 → v4：单封面结构迁移（副标题直接丢弃，由 sanitizeCoverTexts 处理）
    items = [
      sanitizeCoverItem(
        {
          enabled: r.enable,
          title: r.title,
          subtitle: r.subtitle,
          titleFontSize: r.titleFontSize,
          titleWeight: r.titleWeight,
          layout: r.layout,
          color: '',
          useOwnMask: r.useDifferentMask,
          mask: r.mask,
          background: undefined,
        },
        0,
        keepPaths,
      ),
    ]
  }

  // 至少保留一张封面，避免界面出现空列表导致无法录入
  if (items.length === 0) {
    items = [sanitizeCoverItem(undefined, 0, keepPaths)]
  }

  const activeId =
    typeof r.activeId === 'string' && items.some((it) => it.id === r.activeId)
      ? r.activeId
      : items[0].id

  return { items, activeId }
}

// ---------------------------------------------------------------- 紧凑编码

/** 把蒙版编码为定长数组（用短码压缩枚举值） */
function encodeMask(mask: MaskConfig): unknown[] {
  switch (mask.type) {
    case 'card': {
      const head: unknown[] = [
        'c',
        mask.color,
        r2(mask.alpha),
        r0(mask.radius),
        // 索引 4：左内边距（v8 是水平内边距，更早是单一 pad；解码时按轴回退）
        r0(mask.padLeft),
        r0(mask.blur),
        enc(CARD_POS, mask.position, 's'),
        // v7 追加：自定义矩形（归一化比例），非 custom 位置时全为默认值
        r3(mask.cx ?? 0.1),
        r3(mask.cy ?? 0.1),
        r3(mask.cw ?? 0.8),
        r3(mask.ch ?? 0.8),
      ]
      // 四边相等时省掉尾部三格：解码端按 11 项旧格式补回，分享码不必为默认值付费
      const uniform =
        mask.padRight === mask.padLeft &&
        mask.padTop === mask.padLeft &&
        mask.padBottom === mask.padLeft
      if (uniform) return head
      // v8 的 11 格改作右内边距，v10 追加 12 / 13 为上 / 下
      return [...head, r0(mask.padRight), r0(mask.padTop), r0(mask.padBottom)]
    }
    case 'veil': {
      const head: unknown[] = ['v', mask.color, r2(mask.alpha), r2(mask.topBoost), r2(mask.bottomBoost)]
      if (mask.padLeft === 0 && mask.padRight === 0 && mask.padTop === 0 && mask.padBottom === 0) return head
      return [...head, r0(mask.padLeft), r0(mask.padRight), r0(mask.padTop), r0(mask.padBottom)]
    }
    default: {
      const g = mask as GradientMask
      const head: unknown[] = [
        'g',
        enc(GRADIENT_DIR, g.direction, 'b'),
        mask.color,
        r2(g.maxAlpha),
        r2(g.solidRatio),
        r2(g.transparentRatio),
      ]
      if (g.padLeft === 0 && g.padRight === 0 && g.padTop === 0 && g.padBottom === 0) return head
      return [...head, r0(g.padLeft), r0(g.padRight), r0(g.padTop), r0(g.padBottom)]
    }
  }
}

/**
 * 蒙版数组 → 原始对象（**刻意不做净化**的例外已收回：这里直接净化）。
 */
function decodeMask(raw: unknown, fallback: MaskConfig): MaskConfig {
  if (!Array.isArray(raw) || raw.length === 0) return fallback
  const type = dec(MASK_TYPE, raw[0], fallback.type)
  if (type === 'card') {
    // 四边内边距是逐版长出来的：v7 只有 index 4 的单一 pad，v8 起 4 = 水平、11 = 垂直，
    // v10 起 4 / 11 / 12 / 13 = 左 / 右 / 上 / 下。按「有没有上边距那一格」区分两代格式，
    // 不必把版本号一路传下来。
    const splitted = raw.length > 12
    return sanitizeMask(
      {
        type: 'card',
        color: raw[1],
        alpha: raw[2],
        radius: raw[3],
        padLeft: raw[4],
        padRight: splitted ? raw[11] : raw[4],
        padTop: splitted ? raw[12] : (raw[11] ?? raw[4]),
        padBottom: splitted ? raw[13] : (raw[11] ?? raw[4]),
        blur: raw[5],
        position: dec(CARD_POS, raw[6], 'stretchToFill'),
        // v7 尾部四格；旧码缺失时交给 sanitize 补默认
        cx: raw[7],
        cy: raw[8],
        cw: raw[9],
        ch: raw[10],
      },
      fallback,
    )
  }
  if (type === 'veil') {
    return sanitizeMask(
      {
        type: 'veil',
        color: raw[1],
        alpha: raw[2],
        topBoost: raw[3],
        bottomBoost: raw[4],
        // 索引 5..8：追加的四边内边距，旧分享码缺失时交给 sanitize 补 0
        padLeft: raw[5],
        padRight: raw[6],
        padTop: raw[7],
        padBottom: raw[8],
      },
      fallback,
    )
  }
  return sanitizeMask(
    {
      type: 'gradient',
      direction: dec(GRADIENT_DIR, raw[1], 'bottom'),
      color: raw[2],
      maxAlpha: raw[3],
      solidRatio: raw[4],
      transparentRatio: raw[5],
      // 索引 6..9：追加的四边内边距
      padLeft: raw[6],
      padRight: raw[7],
      padTop: raw[8],
      padBottom: raw[9],
    },
    fallback,
  )
}

function r0(v: number): number {
  return Math.round(v)
}
function r2(v: number): number {
  return Math.round(v * 100) / 100
}
/** 归一化坐标保留 3 位小数：0.001 的精度对 1080 宽画布约等于 1px，肉眼不可辨但足以稳定还原。 */
function r3(v: number): number {
  return Math.round(v * 1000) / 1000
}

/** 截断尾部的默认值以压缩体积。解码端会按同样的默认值补齐缺失位置。 */
function trimTrailing(arr: unknown[], defaults: unknown[]): unknown[] {
  let last = arr.length - 1
  while (last >= 0 && arr[last] === defaults[last]) last--
  return arr.slice(0, last + 1)
}

/** 封面背景的编码默认值（写成短码形式，便于逐项比较） */
const BG_ENCODED_DEFAULTS: unknown[] = [
  0, 'c', 1, 0, 0, 1, 'n', '#000000', 0, 1, 1, 1, 0, 0,
]

function encodeCoverBackground(bg: CoverItem['background']): unknown[] {
  return trimTrailing(
    [
      bg.useOwn ? 1 : 0,
      enc(FILL_MODE, bg.fit, 'c'),
      r2(bg.scale),
      r2(bg.offsetX),
      r2(bg.offsetY),
      r2(bg.opacity),
      enc(BLEND, bg.blendMode, 'n'),
      bg.tintColor,
      r2(bg.tintAlpha),
      r2(bg.brightness),
      r2(bg.contrast),
      r2(bg.saturate),
      r0(bg.blur),
      r2(bg.vignette),
    ],
    BG_ENCODED_DEFAULTS,
  )
}

function decodeCoverBackground(raw: unknown, keepPaths: boolean): CoverBackground {
  const d = defaultCoverBackground()
  if (!Array.isArray(raw)) return d
  const g = (i: number, def: unknown): unknown => (raw[i] === undefined ? def : raw[i])
  // 解码后统一交给 sanitize 收口，保证夹取规则只有一处
  return sanitizeCoverBackground(
    {
      useOwn: g(0, 0) === 1,
      fit: dec(FILL_MODE, g(1, 'c'), 'cover'),
      scale: g(2, d.scale),
      offsetX: g(3, d.offsetX),
      offsetY: g(4, d.offsetY),
      opacity: g(5, d.opacity),
      blendMode: dec(BLEND, g(6, 'n'), 'normal'),
      tintColor: g(7, d.tintColor),
      tintAlpha: g(8, d.tintAlpha),
      brightness: g(9, d.brightness),
      contrast: g(10, d.contrast),
      saturate: g(11, d.saturate),
      blur: g(12, d.blur),
      vignette: g(13, d.vignette),
    },
    keepPaths,
  )
}

/** 单张封面 → 6 元数组（协议 v4）。未启用独立蒙版时蒙版位编码为空数组以省体积。 */
function encodeCover(c: CoverItem): unknown[] {
  // 防御：encodeShareCode 可能收到未经 sanitize 的外部对象
  const texts = Array.isArray(c.texts) ? c.texts : []
  return [
    c.enabled ? 1 : 0,
    texts.map(encodeCoverText),
    enc(COVER_LAYOUT, c.layout, 'c'),
    c.useOwnMask ? 1 : 0,
    c.useOwnMask ? encodeMask(c.mask) : [],
    encodeCoverBackground(c.background),
    // ---- 正文侵入封面：关闭时只存 0，避免撑大分享码 ----
    c.intrusion?.enable
      ? [
          r0(c.intrusion.lines),
          r2(c.intrusion.opacity),
          r0(c.intrusion.offsetY),
          c.intrusion.keepInBody ? 1 : 0,
        ]
      : 0,
  ]
}

/** 单个封面文本元素 → 紧凑数组（v4 尾部追加文本级蒙版三件套） */
function encodeCoverText(t: CoverTextElement): unknown[] {
  // 防御：encodeShareCode 可能收到未经 sanitize 的外部对象
  const mask = t.mask ?? defaultCoverTextMask()
  return [
    t.enabled ? 1 : 0,
    str(t.text, '', 200),
    r0(t.fontSize),
    r0(t.fontWeight),
    t.color || '',
    enc(COVER_TEXT_ALIGN, t.align, 'c'),
    r3(t.x),
    r3(t.y),
    r2(t.widthRatio),
    t.placed ? 1 : 0,
    // ---- v4 追加：文本级蒙版（v6 起为独立编码，padX/padY 分列）----
    t.maskEnabled ? 1 : 0,
    encodeCoverTextMask(mask),
    r0(t.z),
    // ---- v7 追加：元素字体（family + 来源；路径与本机相关，不进分享码）----
    str(t.fontFamily ?? '', '', 100),
    enc(FONT_SOURCE, t.fontSource ?? 'system', 's'),
    // ---- v8 追加：文字排列方向 ----
    enc(COVER_TEXT_ORIENT, t.orientation ?? 'horizontal', 'h'),
    // ---- v9 追加：通用文字样式（行高/字间距/段距/缩进/行内对齐）----
    r2(t.lineHeightRatio ?? 1.25),
    r2(t.letterSpacing ?? 0),
    r2(t.paragraphSpacingRatio ?? 0),
    r0(t.textIndent ?? 0),
    enc(COVER_TEXT_INLINE_ALIGN, t.textAlign ?? t.align ?? 'center', 'c'),
  ]
}

/**
 * v4 封面 → CoverItem。
 *
 * `legacy` 为 true 时按 v1~v3 的旧布局解码（标题/副标题/封面级字号字重颜色），
 * 再交给 sanitizeCoverItem 迁移成文本元素，副标题在这一步被丢弃。
 */
function decodeCover(raw: unknown, index: number, keepPaths: boolean, legacy = false): CoverItem {
  const d = defaultCoverItem(index + 1)
  if (!Array.isArray(raw)) return d
  const g = (i: number, def: unknown): unknown => (raw[i] === undefined ? def : raw[i])

  if (legacy) {
    const useOwnMask = g(7, 0) === 1
    return sanitizeCoverItem(
      {
        enabled: g(0, 1) === 1,
        title: g(1, ''),
        subtitle: g(2, ''),
        titleFontSize: g(3, 96),
        titleWeight: g(4, 700),
        layout: dec(COVER_LAYOUT, g(5, 'c'), 'center'),
        color: g(6, ''),
        useOwnMask,
        mask: useOwnMask ? decodeMask(raw[8], defaultCoverMask()) : defaultCoverMask(),
        background: decodeCoverBackground(raw[9], keepPaths),
      },
      index,
      keepPaths,
    )
  }

  const useOwnMask = g(3, 0) === 1
  const rawTexts = Array.isArray(g(1, [])) ? (g(1, []) as unknown[]) : []

  return sanitizeCoverItem(
    {
      id: d.id,
      enabled: g(0, 1) === 1,
      texts: rawTexts.map((t, i) => {
        const e = Array.isArray(t) ? (t as unknown[]) : []
        return {
          enabled: e[0] === 1,
          text: e[1],
          fontSize: e[2],
          fontWeight: e[3],
          color: e[4],
          align: dec(COVER_TEXT_ALIGN, e[5], 'center'),
          x: e[6],
          y: e[7],
          widthRatio: e[8],
          placed: e[9] === 1,
          // 尾部三件套在早期 v4 分享码里不存在 → 交给 sanitize 补默认（蒙版关闭）
          maskEnabled: e[10] === 1,
          mask: decodeCoverTextMask(e[11]),
          z: e[12] === undefined ? i : e[12],
          // v7 尾部两格；旧码缺失时 sanitize 补「跟随正文」
          fontFamily: e[13],
          fontSource: e[14] === undefined ? 'system' : dec(FONT_SOURCE, e[14], 'system'),
          // v8 尾部一格；旧码缺失时默认横向
          orientation:
            e[15] === undefined ? 'horizontal' : dec(COVER_TEXT_ORIENT, e[15], 'horizontal'),
          // v9 尾部五格；旧码缺失时交给 sanitize 补默认（行内对齐取锚点对齐）
          lineHeightRatio: e[16],
          letterSpacing: e[17],
          paragraphSpacingRatio: e[18],
          textIndent: e[19],
          textAlign:
            e[20] === undefined ? undefined : dec(COVER_TEXT_INLINE_ALIGN, e[20], 'center'),
        }
      }),
      layout: dec(COVER_LAYOUT, g(2, 'c'), 'center'),
      useOwnMask,
      mask: useOwnMask ? decodeMask(raw[4], defaultCoverMask()) : defaultCoverMask(),
      background: decodeCoverBackground(raw[5], keepPaths),
      intrusion: decodeCoverIntrusion(raw[6]),
    },
    index,
    keepPaths,
  )
}

function decodeCoverIntrusion(raw: unknown): Record<string, unknown> {
  if (!Array.isArray(raw)) return {}
  return {
    enable: true,
    lines: raw[0],
    opacity: raw[1],
    offsetY: raw[2],
    keepInBody: raw[3] === undefined ? true : raw[3] === 1,
  }
}

/**
 * 配置 → 位置数组（协议 v2）。
 *
 * 顺序即协议，**改动必须同步递增 SHARE_PAYLOAD_VERSION 并保留旧版解码分支**，
 * 否则老分享码会解出一堆错位的值。
 */
function configToArray(cfg: StyleConfig): unknown[] {
  return [
    SHARE_PAYLOAD_VERSION,
    enc(PRESET, cfg.canvas.preset, '0'),
    r0(cfg.canvas.width),
    r0(cfg.canvas.height),
    r0(cfg.canvas.scale),
    enc(FORMAT, cfg.canvas.format, 'p'),
    r2(cfg.canvas.quality),

    enc(FILL_MODE, cfg.background.fillMode, 'c'),
    r2(cfg.background.brightness),
    r2(cfg.background.contrast),
    r2(cfg.background.saturate),
    r0(cfg.background.blur),
    r2(cfg.background.vignette),
    r2(cfg.background.offsetX),
    r2(cfg.background.offsetY),

    enc(MASK_TYPE, cfg.mask.type, 'c'),

    str(cfg.text.fontFamily, '', 100),
    enc(FONT_SOURCE, cfg.text.fontSource, 's'),
    r0(cfg.text.fontSize),
    r0(cfg.text.fontWeight),
    cfg.text.color,
    r2(cfg.text.lineHeightRatio),
    r2(cfg.text.letterSpacing),
    r2(cfg.text.paragraphSpacingRatio),
    enc(ALIGN, cfg.text.textAlign, 'l'),
    r2(cfg.text.textIndent),
    r0(cfg.text.padding),
    r0(cfg.text.minOrphanLines),

    cfg.constraint.enable ? 1 : 0,
    r0(cfg.constraint.minPages),
    r0(cfg.constraint.maxPages),

    str(cfg.export.filenameTemplate, '{index}', 120),
    cfg.export.alsoZip ? 1 : 0,
    r0(cfg.export.pad),

    encodeMask(cfg.mask),
    cfg.cover.items.map(encodeCover),

    // ---- v3 追加：渠道节（O-03）。追加在尾部，旧版解码器按自身长度校验拒绝或忽略
    str(cfg.channel.name, '', 60),
    str(cfg.channel.subfolderPattern, '', 120),
    cfg.channel.sizes.map((s) => [s.id, s.label, r0(s.width), r0(s.height)]),

    // ---- v5 追加：封面画布（与正文解耦）----
    r0(cfg.coverCanvas.width),
    r0(cfg.coverCanvas.height),
    enc(SIZE_UNIT, cfg.coverCanvas.unit, 'p'),
    enc(ORIENTATION, cfg.coverCanvas.orientation, 'p'),
    cfg.coverCanvas.followBody ? 1 : 0,

    // ---- v9 追加：张数约束是否自动调整字号；旧码缺失时按 1（开启）处理 ----
    cfg.constraint.autoFont ? 1 : 0,
  ]
}

/**
 * v2 位置数组 → 配置对象。
 *
 * `legacyCovers` 为 true 时按 v1~v3 的旧封面布局解码（标题/副标题/封面级样式），
 * v4 起封面结构改为文本元素数组。
 */
function v2ArrayToConfig(arr: unknown[], legacyCovers = true): Record<string, unknown> {
  const at = (i: number): unknown => arr[i]
  const coverList = Array.isArray(at(35)) ? (at(35) as unknown[]) : []

  return {
    canvas: {
      preset: dec(PRESET, at(1), 'custom'),
      width: at(2),
      height: at(3),
      scale: at(4),
      format: dec(FORMAT, at(5), 'png'),
      quality: at(6),
    },
    background: {
      fillMode: dec(FILL_MODE, at(7), 'cover'),
      brightness: at(8),
      contrast: at(9),
      saturate: at(10),
      blur: at(11),
      vignette: at(12),
      offsetX: at(13),
      offsetY: at(14),
    },
    mask: decodeMask(at(34), defaultMaskOfType('card')),
    text: {
      fontFamily: at(16),
      fontSource: dec(FONT_SOURCE, at(17), 'system'),
      fontSize: at(18),
      fontWeight: at(19),
      color: at(20),
      lineHeightRatio: at(21),
      letterSpacing: at(22),
      paragraphSpacingRatio: at(23),
      textAlign: dec(ALIGN, at(24), 'left'),
      textIndent: at(25),
      padding: at(26),
      minOrphanLines: at(27),
    },
    cover: {
      items: coverList.map((c, i) => decodeCover(c, i, false, legacyCovers)),
      activeId: '',
    },
    constraint: {
      enable: at(28) === 1,
      minPages: at(29),
      maxPages: at(30),
    },
    export: {
      filenameTemplate: at(31),
      alsoZip: at(32) === 1,
      pad: at(33),
    },
  }
}

/** 渠道节解码（v3 起追加在尾部，v3/v4 共用） */
function decodeChannel(arr: unknown[]): Record<string, unknown> {
  const rawSizes = Array.isArray(arr[38]) ? (arr[38] as unknown[]) : []
  return {
    name: arr[36],
    subfolderPattern: arr[37],
    sizes: rawSizes.map((s) => {
      const e = Array.isArray(s) ? (s as unknown[]) : []
      return { id: e[0], label: e[1], width: e[2], height: e[3] }
    }),
  }
}

/** v3 位置数组 → 配置对象（v2 布局 + 渠道节，封面仍为旧结构） */
function v3ArrayToConfig(arr: unknown[]): Record<string, unknown> {
  return {
    ...v2ArrayToConfig(arr, true),
    channel: decodeChannel(arr),
    // overlay 含本机路径，不进分享码；缺失时 sanitizeConfig 补默认空列表
  }
}

/** v4 位置数组 → 配置对象（封面文本元素化；无封面画布节，走默认跟随正文） */
function v4ArrayToConfig(arr: unknown[]): Record<string, unknown> {
  return {
    ...v2ArrayToConfig(arr, false),
    channel: decodeChannel(arr),
  }
}

/** 封面画布解码（v5 追加在 39~43） */
function decodeCoverCanvas(arr: unknown[]): Record<string, unknown> {
  return {
    width: arr[39],
    height: arr[40],
    unit: dec(SIZE_UNIT, arr[41], 'px'),
    orientation: dec(ORIENTATION, arr[42], 'portrait'),
    followBody: arr[43] === 1,
  }
}

/** v5 位置数组 → 配置对象（v4 + 封面画布 + v9 的自动字号开关） */
function v5ArrayToConfig(arr: unknown[]): Record<string, unknown> {
  const cfg = v4ArrayToConfig(arr)
  const constraint = cfg.constraint as Record<string, unknown>
  // 索引 44 是 v9 追加的；旧码没有这一格，按默认「自动调整」处理
  constraint.autoFont = arr[44] !== 0
  return {
    ...cfg,
    coverCanvas: decodeCoverCanvas(arr),
  }
}

/**
 * v1 位置数组 → 配置对象（历史格式，字段索引与 v2 不同）。
 *
 * 产出的是 v1 的单封面结构，交给 sanitizeCoverSet 自动迁移成 v2 的封面集合。
 * 保留这条分支是为了让旧分享码继续可用。
 */
function legacyV1ArrayToConfig(arr: unknown[]): Record<string, unknown> {
  const at = (i: number): unknown => arr[i]
  return {
    canvas: {
      preset: dec(PRESET, at(1), 'custom'),
      width: at(2),
      height: at(3),
      scale: at(4),
      format: dec(FORMAT, at(5), 'png'),
      quality: at(6),
    },
    background: {
      fillMode: dec(FILL_MODE, at(7), 'cover'),
      brightness: at(8),
      contrast: at(9),
      saturate: at(10),
      blur: at(11),
      vignette: at(12),
      offsetX: at(13),
      offsetY: at(14),
    },
    mask: decodeMask(at(41), defaultMaskOfType('card')),
    text: {
      fontFamily: at(16),
      fontSource: dec(FONT_SOURCE, at(17), 'system'),
      fontSize: at(18),
      fontWeight: at(19),
      color: at(20),
      lineHeightRatio: at(21),
      letterSpacing: at(22),
      paragraphSpacingRatio: at(23),
      textAlign: dec(ALIGN, at(24), 'left'),
      textIndent: at(25),
      padding: at(26),
      minOrphanLines: at(27),
    },
    // 刻意用 v1 的字段名，让 sanitizeCoverSet 走迁移分支
    cover: {
      enable: at(28) === 1,
      title: at(29),
      subtitle: at(30),
      titleFontSize: at(31),
      titleWeight: at(32),
      layout: dec(COVER_LAYOUT, at(33), 'center'),
      useDifferentMask: at(34) === 1,
      mask: decodeMask(at(42), defaultMaskOfType('card')),
    },
    constraint: {
      enable: at(35) === 1,
      minPages: at(36),
      maxPages: at(37),
    },
    export: {
      filenameTemplate: at(38),
      alsoZip: at(39) === 1,
      pad: at(40),
    },
  }
}

/**
 * 各版本位置数组的最小长度。
 * 校验这个长度可以挡住字段错位的旧版本分享码。
 */
const ARRAY_MIN_LENGTH_V1 = 43
const ARRAY_MIN_LENGTH_V2 = 36
const ARRAY_MIN_LENGTH_V3 = 39
const ARRAY_MIN_LENGTH_V4 = 39
const ARRAY_MIN_LENGTH_V5 = 44

// ---------------------------------------------------------------- Base64URL

/** 字符串 → URL 安全的 Base64（去掉填充，换成 - 与 _） */
function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): string {
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/')
  const padLen = (4 - (normalized.length % 4)) % 4
  const binary = atob(normalized + '='.repeat(padLen))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new TextDecoder().decode(bytes)
}

// ---------------------------------------------------------------- 对外 API

/** 生成一个分享码。形如 TW1-eyJ... 可直接粘贴传递 */
export function encodeShareCode(config: StyleConfig, name: string): string {
  const envelope = [name.slice(0, 60), Math.floor(Date.now() / 1000), configToArray(config)]
  return SHARE_CODE_PREFIX + toBase64Url(JSON.stringify(envelope))
}

export interface DecodedTemplate {
  name: string
  config: StyleConfig
  ts: number
}

/**
 * 解析分享内容。自动识别两种形态：
 *   - 分享码：以 TW1- 开头
 *   - JSON 载荷：完整的 { $tw: 'template', ... } 对象（导出的文件内容）
 * 解析失败一律抛出带说明的错误，不做「静默导入个默认配置」这种坑人的事。
 */
export function decodeSharePayload(input: string): DecodedTemplate {
  const text = (input || '').trim()
  if (!text) {
    throw new Error('分享内容为空')
  }

  if (text.startsWith(SHARE_CODE_PREFIX)) {
    return decodeShareCode(text)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('无法识别的内容：既不是分享码，也不是合法的 JSON')
  }
  return decodeJsonPayload(parsed)
}

function decodeShareCode(code: string): DecodedTemplate {
  const body = code.slice(SHARE_CODE_PREFIX.length)
  let decoded: string
  try {
    decoded = fromBase64Url(body)
  } catch {
    throw new Error('分享码格式损坏，无法解码')
  }

  let envelope: unknown
  try {
    envelope = JSON.parse(decoded)
  } catch {
    throw new Error('分享码内容损坏，无法解析')
  }

  if (!Array.isArray(envelope) || envelope.length < 3) {
    throw new Error('分享码结构不完整')
  }

  const [name, ts, arr] = envelope as [unknown, unknown, unknown]
  if (!Array.isArray(arr)) {
    throw new Error('分享码缺少配置数据')
  }

  const version = arr[0]
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new Error('分享码缺少有效的版本标识，内容可能已损坏')
  }
  if (version > SHARE_PAYLOAD_VERSION) {
    throw new Error(
      `分享码版本 ${version} 高于当前应用支持的版本 ${SHARE_PAYLOAD_VERSION}，请升级应用后再导入`,
    )
  }

  // 按版本选择长度下限与解码分支：v1 / v2 / v3 / v4 的封面布局不同
  // （v3/v4 在 v2 基础上尾部追加渠道节，v4 起封面为文本元素数组）
  const minLength =
    version >= 5
      ? ARRAY_MIN_LENGTH_V5
      : version >= 4
        ? ARRAY_MIN_LENGTH_V4
      : version >= 3
        ? ARRAY_MIN_LENGTH_V3
        : version >= 2
          ? ARRAY_MIN_LENGTH_V2
          : ARRAY_MIN_LENGTH_V1
  if (arr.length < minLength) {
    throw new Error(
      `分享码字段数量不足（${arr.length} < ${minLength}），可能来自不兼容的版本`,
    )
  }

  const raw =
    version >= 5
      ? v5ArrayToConfig(arr)
      : version >= 4
        ? v4ArrayToConfig(arr)
      : version >= 3
        ? v3ArrayToConfig(arr)
        : version >= 2
          ? v2ArrayToConfig(arr, true)
          : legacyV1ArrayToConfig(arr)

  return {
    name: str(name, '未命名模板', 60) || '未命名模板',
    ts: typeof ts === 'number' ? ts * 1000 : Date.now(),
    // 外部内容一律走不保留本机路径的净化
    config: sanitizeConfig(raw),
  }
}

function decodeJsonPayload(parsed: unknown): DecodedTemplate {
  const p = obj(parsed)

  if (p.$tw !== 'template') {
    throw new Error('这不是文织的模板文件（缺少 $tw 标识）')
  }
  const version = num(p.v, 0, 0, 999)
  if (version > SHARE_PAYLOAD_VERSION) {
    throw new Error(
      `模板版本 ${version} 高于当前应用支持的版本 ${SHARE_PAYLOAD_VERSION}，请升级应用后再导入`,
    )
  }

  return {
    name: str(p.name, '未命名模板', 60) || '未命名模板',
    ts: num(p.ts, Date.now(), 0, Number.MAX_SAFE_INTEGER),
    config: sanitizeConfig(p.config),
  }
}

/** 构造可归档、可读的 JSON 载荷（导出为 .json 文件时使用） */
export function buildSharePayload(config: StyleConfig, name: string): TemplateSharePayload {
  return {
    $tw: 'template',
    v: SHARE_PAYLOAD_VERSION,
    name: name || '未命名模板',
    ts: Date.now(),
    config: sanitizeConfig(config),
  }
}

/** 生成模板 id。用时间戳 + 随机后缀，避免依赖 crypto.randomUUID 的可用性 */
export function makeTemplateId(): string {
  const rand = Math.random().toString(36).slice(2, 8)
  return `t${Date.now().toString(36)}${rand}`
}

/** 估算分享码长度，用于界面提示 */
export function shareCodeLength(config: StyleConfig, name: string): number {
  return encodeShareCode(config, name).length
}
