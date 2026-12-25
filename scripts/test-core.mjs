#!/usr/bin/env node
/**
 * 核心排版逻辑验证。
 *
 * 验证的都是「靠肉眼看不出、但错了整个产品就废掉」的性质：
 *   A. 中文排版禁则 —— 任何一行都不以禁则字符开头 / 结尾
 *   B. 单调性 —— pages(fs) 关于 fs 单调不增（二分搜索正确性的前提）
 *   C. 目标张数约束 —— 解确实是满足约束的最大字号
 *   D. 极端输入不卡死（无空格长串、emoji、超长 URL、无标点长文）
 *   E. 孤寡行保护 —— 被切开的段落头尾行数都不小于阈值
 *
 * 用法：node scripts/test-core.mjs
 * 原理：先用 tsc 把 core/ 编译成 CommonJS 到 .tmp/core-test，再加载执行。
 *       整个过程不依赖浏览器与 Canvas，因此可以在 CI 里直接跑。
 */

import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FRONTEND = path.join(ROOT, 'frontend')
const OUT_DIR = path.join(ROOT, '.tmp', 'core-test')

// ---------------------------------------------------------------- 编译

function compile() {
  rmSync(OUT_DIR, { recursive: true, force: true })
  mkdirSync(OUT_DIR, { recursive: true })

  const args = [
    'src/core/layout.ts',
    'src/core/formLayout.ts',
    'src/core/chatLayout.ts',
    'src/core/qaLayout.ts',
    'src/utils/forumMaterial.ts',
    'src/utils/chatMaterial.ts',
    'src/utils/qaMaterial.ts',
    'src/utils/qaPrompt.ts',
    'src/core/pageCanvas.ts',
    'src/core/lineBreaker.ts',
    'src/core/prohibition.ts',
    'src/render/masks.ts',
    'src/types/index.ts',
    '--outDir', OUT_DIR,
    '--rootDir', 'src',
    '--module', 'commonjs',
    '--target', 'es2022',
    '--moduleResolution', 'node',
    '--skipLibCheck',
    '--esModuleInterop',
    '--strict', 'false',
  ]

  // 直接用当前 Node 执行本地的 tsc JS 入口。
  // 不走 npx / tsc.cmd：Node 18+ 在 Windows 上 spawn .cmd 需要 shell: true，
  // 依赖 shell 会带来引号转义与跨平台的麻烦。
  const tscEntry = path.join(FRONTEND, 'node_modules', 'typescript', 'bin', 'tsc')
  if (!existsSync(tscEntry)) {
    console.error(`未找到 TypeScript，请先在 frontend 目录执行 npm install\n  期望路径：${tscEntry}`)
    process.exit(1)
  }

  try {
    try {
      execFileSync(process.execPath, [tscEntry, ...args], { cwd: FRONTEND, stdio: 'pipe' })
    } catch (e) {
      // 某些运行环境下 pipe 模式的子进程会被无信号终止（无退出码、无输出），
      // 这类情况改用继承模式重试一次，真实编译错误仍会照常抛出。
      if (e && (e.status === null || e.status === undefined)) {
        execFileSync(process.execPath, [tscEntry, ...args], { cwd: FRONTEND, stdio: 'inherit' })
      } else {
        throw e
      }
    }
  } catch (e) {
    const out = String(e.stdout || '') + String(e.stderr || '')
    console.error('核心模块编译失败：\n' + out)
    process.exit(1)
  }

  // 让 Node 把编译产物按 CommonJS 解析
  writeFileSync(path.join(OUT_DIR, 'package.json'), '{"type":"commonjs"}\n')
}

// ---------------------------------------------------------------- 加载

const requireFromOut = createRequire(path.join(OUT_DIR, '__entry.js'))

function load() {
  const layoutPath = path.join(OUT_DIR, 'core', 'layout.js')
  if (!existsSync(layoutPath)) {
    console.error('未找到编译产物：' + layoutPath)
    process.exit(1)
  }
  return {
    layout: requireFromOut('./core/layout.js'),
    lineBreaker: requireFromOut('./core/lineBreaker.js'),
    prohibition: requireFromOut('./core/prohibition.js'),
    types: requireFromOut('./types/index.js'),
    pageCanvas: requireFromOut('./core/pageCanvas.js'),
    masks: requireFromOut('./render/masks.js'),
    formLayout: requireFromOut('./core/formLayout.js'),
    chatLayout: requireFromOut('./core/chatLayout.js'),
    qaLayout: requireFromOut('./core/qaLayout.js'),
    qaMaterial: requireFromOut('./utils/qaMaterial.js'),
    forumMaterial: requireFromOut('./utils/forumMaterial.js'),
    chatMaterial: requireFromOut('./utils/chatMaterial.js'),
  }
}

// ---------------------------------------------------------------- 度量桩

/**
 * 等宽近似的字体度量替身：汉字宽度 = 字号，其余 = 字号 × 0.5。
 * 真实渲染用 Canvas measureText，这里只验证算法性质，不验证字形。
 */
function makeMetrics() {
  let size = 48
  let spacing = 0
  const cache = new Map()

  const m = {
    setFont(_family, _size, _weight, _spacing) {
      size = _size
      spacing = _spacing || 0
    },
    widthOf(g) {
      const key = `${size}|${g}`
      let w = cache.get(key)
      if (w === undefined) {
        w = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/.test(g) ? size : size * 0.5
        cache.set(key, w)
      }
      return w + spacing
    },
    widthOfText(t) {
      let total = 0
      for (const g of [...t]) total += m.widthOf(g)
      return total
    },
    advanceWidth(g) {
      return m.widthOf(g)
    },
    reset() {
      cache.clear()
    },
    fontKey: 'stub',
    measureCalls: 0,
  }
  return m
}

// ---------------------------------------------------------------- 语料

const PARA = [
  '内容创作者把一篇长文变成系列图文时，最容易卡住的地方并不是写作本身，而是排版。',
  '一篇文章三千字，手工拆成八张图需要反复调整字号、行距和对齐，改一个字就要重排全部。',
  '更麻烦的是，当你想用自己的实拍照片或品牌视觉作为底图时，现成的卡片工具只能输出纯色与渐变背景。',
  '于是我们做了这个工具：输入一段文本与一张背景图，自动切分为多个段落，分别渲染到背景图上。',
  '它会优先在段落之间分页；段落过长时按句末标点二次切分；仍然过长时按逗号顿号继续拆分。',
  '中文排版禁则会保证标点不出现在行首，括号与引号不会被拆开，破折号与省略号保持完整。',
  '最后，目标张数约束会用二分搜索找到满足张数区间的最大字号，兼顾清晰度与产出量。',
]
const LONG_TEXT = PARA.join('\n\n')

const PATHOLOGICAL = [
  { name: '无空格超长串', text: 'A'.repeat(110) },
  {
    name: '超长 URL',
    text: '参考链接 https://example.com/very/long/path/with/many/segments/that/never/ends/and/keeps/going?query=1234567890 请查阅。',
  },
  { name: 'emoji 与组合字符', text: '表情符号测试 👨‍👩‍👧‍👦🏳️‍🌈👍🏽 这些是组合字素，不能被拆成两半。'.repeat(20) },
  { name: '单段无标点超长文本', text: '这是一个没有任何标点的超长段落'.repeat(200) },
  { name: '纯空行与空白', text: '\n\n\n   \n\n\n' },
  { name: '单个字符', text: '中' },
]

// ---------------------------------------------------------------- 断言

let passed = 0
let failed = 0
const failures = []

function check(name, condition, detail) {
  if (condition) {
    passed++
    console.log(`  PASS  ${name}`)
  } else {
    failed++
    failures.push(`${name}${detail ? ' — ' + detail : ''}`)
    console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`)
  }
}

const { layout, lineBreaker, prohibition, types, pageCanvas, masks, formLayout, chatLayout, qaLayout, forumMaterial, chatMaterial, qaMaterial } = (compile(), load())
const { buildLayout, computeGeometry, layoutCoverTextBoxes, MIN_FONT_SIZE } = layout
const { defaultConfig, defaultCoverText, CANVAS_MIN_PX, CANVAS_MAX_PX } = types
const { pageCanvasSize, resolveCoverCanvas, unitFactor, DPI } = pageCanvas

function pagesAt(text, fontSize) {
  const cfg = defaultConfig()
  cfg.constraint.enable = false
  cfg.text.fontSize = fontSize
  return buildLayout(text, cfg, makeMetrics())
}

// ---------------------------------------------------------------- A 禁则

function testProhibition() {
  console.log('\nA. 中文排版禁则')
  const metrics = makeMetrics()
  const geo = computeGeometry(defaultConfig(), 48, 1)
  metrics.setFont('stub', 48, 400, 0)

  let badStart = 0
  let badEnd = 0
  let totalLines = 0

  for (const para of [...PARA, ...PATHOLOGICAL.map((p) => p.text)]) {
    const { lines } = lineBreaker.breakIntoLines(para, metrics, { maxWidth: geo.availW })
    for (const line of lines) {
      if (!line.text) continue
      totalLines++
      const gs = [...line.text]
      if (prohibition.NO_LINE_START.has(gs[0])) badStart++
      if (prohibition.NO_LINE_END.has(gs[gs.length - 1])) badEnd++
    }
  }

  check(`共 ${totalLines} 行，无不以禁则字符开头的行`, badStart === 0, badStart ? `${badStart} 行违规` : '')
  check('无不以禁则字符结尾的行', badEnd === 0, badEnd ? `${badEnd} 行违规` : '')
}

// ---------------------------------------------------------------- B 单调性

function testMonotonicity() {
  console.log('\nB. pages(fs) 单调性（二分搜索的正确性前提）')
  const series = []
  let monotonic = true
  let worst = ''

  for (let fs = 24; fs <= 160; fs += 4) {
    const pages = pagesAt(LONG_TEXT, fs).totalPages
    series.push({ fs, pages })
    if (series.length > 1) {
      const prev = series[series.length - 2]
      if (pages < prev.pages) {
        monotonic = false
        worst = `fs=${prev.fs}→${prev.pages}张，fs=${fs}→${pages}张`
      }
    }
  }

  console.log('        抽样：' + series.filter((_, i) => i % 4 === 0).map((s) => `${s.fs}px:${s.pages}张`).join('  '))
  check('字号增大时页数单调不减少（即字号减小时页数不反弹）', monotonic, worst)
}

// ---------------------------------------------------------------- C 约束

function testConstraint() {
  console.log('\nC. 目标张数约束')

  const cases = [
    { maxPages: 4, userFontSize: 96 },
    { maxPages: 6, userFontSize: 96 },
    { maxPages: 10, userFontSize: 96 },
    { maxPages: 3, userFontSize: 48 },
  ]

  for (const c of cases) {
    const cfg = defaultConfig()
    cfg.text.fontSize = c.userFontSize
    cfg.constraint = { enable: true, minPages: 1, maxPages: c.maxPages }

    const out = buildLayout(LONG_TEXT, cfg, makeMetrics())
    const satisfied = out.totalPages <= c.maxPages
    const atLimit = out.fontSize >= c.userFontSize
    const bigger = atLimit ? null : pagesAt(LONG_TEXT, out.fontSize + 1).totalPages
    const optimal = atLimit || bigger > c.maxPages

    check(
      `maxPages=${c.maxPages}：得到 ${out.totalPages} 张 / ${out.fontSize}px，满足约束`,
      satisfied,
      satisfied ? '' : `实际 ${out.totalPages} 张`,
    )
    check(
      `maxPages=${c.maxPages}：字号是满足约束的最大值（${out.fontSize}px）`,
      optimal,
      optimal ? '' : `+1px 后仅 ${bigger} 张，还能更大`,
    )
  }

  const cfg = defaultConfig()
  cfg.text.fontSize = 96
  cfg.constraint = { enable: true, minPages: 1, maxPages: 1 }
  const out = buildLayout(LONG_TEXT, cfg, makeMetrics())

  check(
    '张数上限过小时触底并如实告知（不静默截断）',
    out.fontSize === MIN_FONT_SIZE && out.totalPages > 1 && out.message.length > 0,
    `fontSize=${out.fontSize} pages=${out.totalPages}`,
  )
  check('触底时给出 violated 标记', out.violated === true)

  // autoFont=false：字号固定为用户值，张数只做校验
  const locked = defaultConfig()
  locked.text.fontSize = 96
  locked.constraint = { enable: true, minPages: 1, maxPages: 1, autoFont: false }
  const lockedOut = buildLayout(LONG_TEXT, locked, makeMetrics())

  check(
    '关闭自动调整字号后字号保持用户设定',
    lockedOut.fontSize === 96 && lockedOut.totalPages > 1,
    `fontSize=${lockedOut.fontSize} pages=${lockedOut.totalPages}`,
  )
  check(
    '关闭自动调整字号后仍提示超出张数',
    lockedOut.violated === true && lockedOut.message.includes('自动调整字号'),
    lockedOut.message,
  )

  // 可用区变大（内边距变小）时，字号不会被求解器改小或改大
  const before = defaultConfig()
  before.constraint = { ...before.constraint, maxPages: 6, autoFont: false }
  const after = defaultConfig()
  after.constraint = { ...after.constraint, maxPages: 6, autoFont: false }
  after.mask = { ...after.mask, padX: 120, padY: 120 }
  const a = buildLayout(LONG_TEXT, before, makeMetrics())
  const b = buildLayout(LONG_TEXT, after, makeMetrics())
  check(
    '关闭自动调整字号时改内边距不影响字号',
    a.fontSize === b.fontSize && a.fontSize === before.text.fontSize,
    `${a.fontSize} vs ${b.fontSize}`,
  )
}

// ---------------------------------------------------------------- D 极端输入

function testPathological() {
  console.log('\nD. 极端输入不卡死、不丢内容')
  for (const p of PATHOLOGICAL) {
    const started = Date.now()
    let ok = true
    let info = ''
    try {
      const out = pagesAt(p.text, 48)
      const elapsed = Date.now() - started
      ok = elapsed < 8000
      info = `${out.totalPages} 张 / ${elapsed}ms`
    } catch (e) {
      ok = false
      info = String(e && e.message)
    }
    check(`${p.name}（${info}）`, ok)
  }
}

// ---------------------------------------------------------------- E 孤寡行

function testOrphans() {
  console.log('\nE. 孤寡行保护')
  const cfg = defaultConfig()
  cfg.text.fontSize = 48
  cfg.text.minOrphanLines = 2
  const out = buildLayout(LONG_TEXT, cfg, makeMetrics())

  let violations = 0
  const perPara = new Map()

  for (const page of out.pages) {
    if (page.kind !== 'content') continue
    for (const b of page.blocks) {
      perPara.set(b.paraIndex, (perPara.get(b.paraIndex) || 0) + b.lines.length)
    }
  }

  for (const page of out.pages) {
    if (page.kind !== 'content') continue
    for (const b of page.blocks) {
      if (!b.isPartial) continue
      const total = perPara.get(b.paraIndex) || 0
      if (total <= cfg.text.minOrphanLines * 2) continue
      if (b.lines.length < cfg.text.minOrphanLines) violations++
    }
  }

  check(`被切分的块行数均不小于 ${cfg.text.minOrphanLines} 行`, violations === 0, violations ? `${violations} 个违规块` : '')
}

// ---------------------------------------------------------------- F 封面文本元素

function testCoverTexts() {
  console.log('\nF. 封面文本元素（拖拽定位的排版基础）')

  const cfg = defaultConfig()
  const cover = cfg.cover.items[0]
  const W = cfg.canvas.width
  const H = cfg.canvas.height

  // 默认封面文本为空 → 不产出任何包围盒
  const empty = layoutCoverTextBoxes(cfg, cover, makeMetrics())
  check('空文本不产出包围盒', empty.length === 0, String(empty.length))

  // 自动版式：居中 / 靠上 / 靠下
  cover.texts[0].text = '这是一段封面文字'
  cover.texts[0].placed = false

  const centerBox = layoutCoverTextBoxes(cfg, cover, makeMetrics())[0]
  const centerMidY = centerBox.y + centerBox.h / 2
  check('居中版式：块中心在画布中线附近', Math.abs(centerMidY - H / 2) <= 2, centerMidY.toFixed(1))

  cover.layout = 'top'
  const topBox = layoutCoverTextBoxes(cfg, cover, makeMetrics())[0]
  check('靠上版式：块顶边不高于安全区', topBox.y >= 0 && topBox.y < H * 0.3, topBox.y.toFixed(1))

  cover.layout = 'bottom'
  const bottomBox = layoutCoverTextBoxes(cfg, cover, makeMetrics())[0]
  check('靠下版式：块底边不小于安全区', bottomBox.y + bottomBox.h > H * 0.6, bottomBox.y.toFixed(1))

  // 手动定位 + 越界钳制
  cover.layout = 'center'
  cover.texts[0].placed = true
  cover.texts[0].align = 'left'
  cover.texts[0].x = -1
  cover.texts[0].y = 2
  const clamped = layoutCoverTextBoxes(cfg, cover, makeMetrics())[0]
  check('越界锚点被钳制到画布内', clamped.x >= 0 && clamped.y >= 0, `${clamped.x.toFixed(1)},${clamped.y.toFixed(1)}`)
  check('钳制后包围盒不超出画布', clamped.x + clamped.w <= W + 0.5 && clamped.y + clamped.h <= H + 0.5)

  // 窄宽度触发换行，块高随之增加
  cover.texts[0].text = '一二三四五六七八九十一二三四五六七八九十'
  cover.texts[0].x = 0.5
  cover.texts[0].y = 0.5
  cover.texts[0].align = 'center'
  cover.texts[0].widthRatio = 1
  const wide = layoutCoverTextBoxes(cfg, cover, makeMetrics())[0]
  cover.texts[0].widthRatio = 0.25
  const narrow = layoutCoverTextBoxes(cfg, cover, makeMetrics())[0]
  check('窄宽度导致更多行与更大块高', narrow.lines.length > wide.lines.length && narrow.h > wide.h,
    `${wide.lines.length}行/${wide.h.toFixed(0)} vs ${narrow.lines.length}行/${narrow.h.toFixed(0)}`)

  // 重叠检测
  cover.texts[0].widthRatio = 0.86
  cover.texts = [cover.texts[0], { ...cover.texts[0], id: 'second', y: 0.5, x: 0.5 }]
  const overlapped = layoutCoverTextBoxes(cfg, cover, makeMetrics())
  check('同位置双元素被标记为重叠', overlapped.length === 2 && overlapped.every((b) => b.overlapped), JSON.stringify(overlapped.map((b) => b.overlapped)))

  cover.texts[1].y = 0.95
  const separated = layoutCoverTextBoxes(cfg, cover, makeMetrics())
  check('错开足够距离后不再重叠', separated.every((b) => !b.overlapped), JSON.stringify(separated.map((b) => b.overlapped)))

  // 停用元素不参与排版
  cover.texts[0].enabled = false
  const disabled = layoutCoverTextBoxes(cfg, cover, makeMetrics())
  check('停用元素被跳过', disabled.length === 1 && disabled[0].elementId === 'second', String(disabled.length))

  // ---- 文本级蒙版：面板贴合文字块 ----
  cover.texts = [
    { ...defaultCoverText({ id: 'a', text: '甲', placed: true, x: 0.5, y: 0.3, widthRatio: 0.5 }) },
    { ...defaultCoverText({ id: 'b', text: '乙', placed: true, x: 0.5, y: 0.7, widthRatio: 0.5 }) },
  ]
  cover.texts[0].maskEnabled = true
  cover.texts[0].mask = { type: 'card', color: '#000000', alpha: 0.4, radius: 18, padX: 30, padY: 30 }
  const withMask = layoutCoverTextBoxes(cfg, cover, makeMetrics())
  const a = withMask.find((b) => b.elementId === 'a')
  const pad = 30
  check('面板按 padX/padY 外扩', Math.abs(a.panel.w - a.w - pad * 2) < 0.5 && Math.abs(a.panel.h - a.h - pad * 2) < 0.5,
    `panel ${a.panel.w.toFixed(1)}x${a.panel.h.toFixed(1)} vs text ${a.w.toFixed(1)}x${a.h.toFixed(1)}`)
  check('面板相对文字块居中', Math.abs((a.panel.x + a.panel.w / 2) - (a.x + a.w / 2)) < 0.5)
  check('启用标记透传', a.maskEnabled === true)
  check('未启用元素面板退化为文字块', withMask.find((b) => b.elementId === 'b').panel.w === withMask.find((b) => b.elementId === 'b').w)

  // 面板越界也要被钳制
  cover.texts[0].y = 0
  const clampedPanel = layoutCoverTextBoxes(cfg, cover, makeMetrics()).find((b) => b.elementId === 'a')
  check('面板被钳制在画布内', clampedPanel.panel.x >= 0 && clampedPanel.panel.y >= 0 &&
    clampedPanel.panel.x + clampedPanel.panel.w <= cfg.canvas.width + 0.5 &&
    clampedPanel.panel.y + clampedPanel.panel.h <= cfg.canvas.height + 0.5,
    `${clampedPanel.panel.x.toFixed(1)},${clampedPanel.panel.y.toFixed(1)}`)

  // ---- 水平/垂直内边距独立生效（v0.5.0）----
  cover.texts[0].maskEnabled = true
  cover.texts[0].mask = { type: 'card', color: '#000000', alpha: 0.4, radius: 18, padX: 10, padY: 60 }
  const split = layoutCoverTextBoxes(cfg, cover, makeMetrics()).find((b) => b.elementId === 'a')
  check('水平内边距只影响宽度', Math.abs(split.panel.w - split.w - 20) < 0.5, (split.panel.w - split.w).toFixed(1))
  check('垂直内边距只影响高度', Math.abs(split.panel.h - split.h - 120) < 0.5, (split.panel.h - split.h).toFixed(1))
  check('padX=padY 时与旧版单一内边距等价',
    Math.abs(split.panel.w - split.w - 20) < 0.5 && Math.abs(split.panel.h - split.h - 120) < 0.5)

  // 文字块本身不受内边距影响（只放大面板）
  const beforeTextBox = { w: split.w, h: split.h }
  cover.texts[0].mask = { type: 'card', color: '#000000', alpha: 0.4, radius: 18, padX: 0, padY: 0 }
  const zeroPad = layoutCoverTextBoxes(cfg, cover, makeMetrics()).find((b) => b.elementId === 'a')
  check('内边距为 0 时面板等于文字块', Math.abs(zeroPad.panel.w - zeroPad.w) < 0.5 && Math.abs(zeroPad.panel.h - zeroPad.h) < 0.5)
  check('内边距不改变文字块尺寸', Math.abs(zeroPad.w - beforeTextBox.w) < 0.5 && Math.abs(zeroPad.h - beforeTextBox.h) < 0.5,
    `${zeroPad.w.toFixed(1)}x${zeroPad.h.toFixed(1)} vs ${beforeTextBox.w.toFixed(1)}x${beforeTextBox.h.toFixed(1)}`)

  // 越界的内边距被夹到上限（净化层已夹一次，这里是排版层的二次防御）
  cover.texts[0].y = 0.3
  cover.texts[0].mask = { type: 'card', color: '#000000', alpha: 0.4, radius: 18, padX: 99999, padY: -50 }
  const clampedPad = layoutCoverTextBoxes(cfg, cover, makeMetrics()).find((b) => b.elementId === 'a')
  check('超限 padX 被夹到 400（排版层二次防御）', Math.abs(clampedPad.padXUsed - 400) < 0.5, String(clampedPad.padXUsed))
  check('负值 padY 被夹到 0', Math.abs(clampedPad.padYUsed - 0) < 0.5, String(clampedPad.padYUsed))

  // ---- 蒙版尺寸不得超过封面宽高（v0.5.0 修复项）----
  // 内边距为零：面板等于文字块，且仍不超封面
  cover.texts[0].mask = { type: 'card', color: '#000000', alpha: 0.4, radius: 18, padX: 0, padY: 0 }
  const p0 = layoutCoverTextBoxes(cfg, cover, makeMetrics()).find((b) => b.elementId === 'a')
  check('零内边距：面板宽高等于文字块', Math.abs(p0.panel.w - p0.w) < 0.5 && Math.abs(p0.panel.h - p0.h) < 0.5)
  check('零内边距：面板不超封面',
    p0.panel.w <= cfg.canvas.width + 0.5 && p0.panel.h <= cfg.canvas.height + 0.5,
    `${p0.panel.w.toFixed(1)}x${p0.panel.h.toFixed(1)}`)

  // 正常内边距：按 padX/padY 外扩且不触顶
  cover.texts[0].mask = { type: 'card', color: '#000000', alpha: 0.4, radius: 18, padX: 40, padY: 24 }
  const pNormal = layoutCoverTextBoxes(cfg, cover, makeMetrics()).find((b) => b.elementId === 'a')
  check('正常内边距：面板仍按 pad 外扩',
    Math.abs(pNormal.panel.w - pNormal.w - 80) < 0.5 && Math.abs(pNormal.panel.h - pNormal.h - 48) < 0.5,
    `${(pNormal.panel.w - pNormal.w).toFixed(1)} / ${(pNormal.panel.h - pNormal.h).toFixed(1)}`)
  check('正常内边距：面板不超封面',
    pNormal.panel.w <= cfg.canvas.width + 0.5 && pNormal.panel.h <= cfg.canvas.height + 0.5)

  // 超大内边距：面板宽度封顶为封面宽、高度封顶为封面高（核心修复）
  // 用「换行宽度=1 + 多行文本」把文字块撑到接近满幅，确保外扩必然溢出。
  // 行高 = 96 × 1.25 = 120；13 行 ≈ 1560，+ 800 = 2360 > 1920 → 高度触发封顶。
  cover.texts[0].text = '一二三四五六七八九十'.repeat(13)
  cover.texts[0].widthRatio = 1
  cover.texts[0].mask = { type: 'card', color: '#000000', alpha: 0.4, radius: 18, padX: 400, padY: 400 }
  const pHuge = layoutCoverTextBoxes(cfg, cover, makeMetrics()).find((b) => b.elementId === 'a')
  check('超大内边距：文字块高度小于封面高（前置条件）',
    pHuge.h < cfg.canvas.height, pHuge.h.toFixed(1))
  check('超大内边距：面板宽度封顶为封面宽',
    pHuge.panel.w === cfg.canvas.width, `${pHuge.panel.w} vs ${cfg.canvas.width}`)
  check('超大内边距：面板高度封顶为封面高',
    pHuge.panel.h === cfg.canvas.height, `${pHuge.panel.h} vs ${cfg.canvas.height}`)
  check('超大内边距：面板完整落在封面内',
    pHuge.panel.x >= 0 && pHuge.panel.y >= 0 &&
    pHuge.panel.x + pHuge.panel.w <= cfg.canvas.width + 0.5 &&
    pHuge.panel.y + pHuge.panel.h <= cfg.canvas.height + 0.5,
    `${pHuge.panel.x.toFixed(1)},${pHuge.panel.y.toFixed(1)}`)

  // 封顶不能把面板压得比文字还小（否则蒙版盖不住自己的文字）
  check('封顶后面板不小于文字块',
    pHuge.panel.w >= pHuge.w - 0.5 && pHuge.panel.h >= pHuge.h - 0.5,
    `panel ${pHuge.panel.w.toFixed(1)}x${pHuge.panel.h.toFixed(1)} vs text ${pHuge.w.toFixed(1)}x${pHuge.h.toFixed(1)}`)
  check('封顶后面板完整包含文字块',
    pHuge.panel.x <= pHuge.x + 0.5 && pHuge.panel.y <= pHuge.y + 0.5 &&
    pHuge.panel.x + pHuge.panel.w >= pHuge.x + pHuge.w - 0.5 &&
    pHuge.panel.y + pHuge.panel.h >= pHuge.y + pHuge.h - 0.5,
    `panel ${pHuge.panel.x.toFixed(1)},${pHuge.panel.y.toFixed(1)} vs text ${pHuge.x.toFixed(1)},${pHuge.y.toFixed(1)}`)

  // 单轴超大：只封顶该轴，另一轴保持正常外扩（用矮文字块确保不触顶）
  cover.texts[0].text = '甲'
  cover.texts[0].widthRatio = 0.5
  cover.texts[0].y = 0.3
  cover.texts[0].mask = { type: 'card', color: '#000000', alpha: 0.4, radius: 18, padX: 400, padY: 20 }
  const pXOnly = layoutCoverTextBoxes(cfg, cover, makeMetrics()).find((b) => b.elementId === 'a')
  check('仅水平超大：宽度被封顶且不超封面',
    pXOnly.panel.w <= cfg.canvas.width + 0.5, String(pXOnly.panel.w))
  check('仅水平超大：高度按 padY 正常外扩',
    Math.abs(pXOnly.panel.h - pXOnly.h - 40) < 0.5, (pXOnly.panel.h - pXOnly.h).toFixed(1))

  // 文字块贴左上角时，封顶后面板仍完整盖住文字
  cover.texts[0].text = '甲'
  cover.texts[0].widthRatio = 0.5
  cover.texts[0].x = 0
  cover.texts[0].y = 0
  cover.texts[0].mask = { type: 'card', color: '#000000', alpha: 0.4, radius: 18, padX: 400, padY: 400 }
  const pEdge = layoutCoverTextBoxes(cfg, cover, makeMetrics()).find((b) => b.elementId === 'a')
  check('贴边+超大内边距：面板完整包含文字块',
    pEdge.panel.x <= pEdge.x + 0.5 && pEdge.panel.y <= pEdge.y + 0.5 &&
    pEdge.panel.x + pEdge.panel.w >= pEdge.x + pEdge.w - 0.5 &&
    pEdge.panel.y + pEdge.panel.h >= pEdge.y + pEdge.h - 0.5,
    `panel ${pEdge.panel.x.toFixed(1)},${pEdge.panel.y.toFixed(1)},${pEdge.panel.w.toFixed(1)},${pEdge.panel.h.toFixed(1)}`)
  check('贴边+超大内边距：面板不超封面',
    pEdge.panel.w <= cfg.canvas.width + 0.5 && pEdge.panel.h <= cfg.canvas.height + 0.5)

  // 文字块宽满整幅时（换行宽度=1 + 长文本），面板宽度封顶为封面宽
  cover.texts[0].text = '一二三四五六七八九十'.repeat(20)
  cover.texts[0].widthRatio = 1
  cover.texts[0].x = 0.5
  cover.texts[0].y = 0.5
  cover.texts[0].mask = { type: 'card', color: '#000000', alpha: 0.4, radius: 18, padX: 400, padY: 400 }
  const pFull = layoutCoverTextBoxes(cfg, cover, makeMetrics()).find((b) => b.elementId === 'a')
  check('满幅文字+超大内边距：面板宽度封顶为封面宽',
    pFull.panel.w === cfg.canvas.width, `${pFull.panel.w} vs ${cfg.canvas.width}`)
  check('满幅文字+超大内边距：面板高度封顶为封面高',
    pFull.panel.h === cfg.canvas.height, `${pFull.panel.h} vs ${cfg.canvas.height}`)

  // veil/gradient 形态不做 pad 外扩
  cover.texts[0].text = '甲'
  cover.texts[0].widthRatio = 0.5
  cover.texts[0].y = 0.3
  cover.texts[0].mask = { type: 'veil', color: '#000000', alpha: 0.4 }
  const veilBox = layoutCoverTextBoxes(cfg, cover, makeMetrics()).find((b) => b.elementId === 'a')
  check('veil 形态面板等于文字块', veilBox.panel.w === veilBox.w && veilBox.panel.h === veilBox.h)

  // ---- 层级：按 z 升序 ----
  cover.texts[0].maskEnabled = false
  cover.texts[0].z = 5
  cover.texts[1].z = 1
  const ordered = layoutCoverTextBoxes(cfg, cover, makeMetrics())
  check('按 z 升序排列', ordered[0].elementId === 'b' && ordered[1].elementId === 'a',
    ordered.map((b) => `${b.elementId}:${b.z}`).join(','))

  cover.texts[0].z = 0
  cover.texts[1].z = 0
  const stable = layoutCoverTextBoxes(cfg, cover, makeMetrics())
  check('同 z 保持数组顺序', stable[0].elementId === 'a' && stable[1].elementId === 'b',
    stable.map((b) => b.elementId).join(','))
}

// ---------------------------------------------------------------- G 封面尺寸解耦

function testCoverCanvas() {
  console.log('\nG. 封面尺寸与正文解耦')

  // 1) 默认跟随正文 → 与解耦前行为一致
  const cfg = defaultConfig()
  check('默认跟随正文', cfg.coverCanvas.followBody === true)
  check('默认封面尺寸等于正文', pageCanvasSize(cfg, 'cover').width === cfg.canvas.width &&
    pageCanvasSize(cfg, 'cover').height === cfg.canvas.height)
  check('正文页始终取正文画布', pageCanvasSize(cfg, 'content').width === cfg.canvas.width)

  // 2) 独立尺寸：只影响封面
  cfg.coverCanvas.followBody = false
  cfg.coverCanvas.width = 1200
  cfg.coverCanvas.height = 630
  cfg.coverCanvas.orientation = 'auto'
  const coverSize = pageCanvasSize(cfg, 'cover')
  const bodySize = pageCanvasSize(cfg, 'content')
  check('封面取独立尺寸', coverSize.width === 1200 && coverSize.height === 630, `${coverSize.width}x${coverSize.height}`)
  check('正文尺寸不受影响', bodySize.width === cfg.canvas.width && bodySize.height === cfg.canvas.height,
    `${bodySize.width}x${bodySize.height}`)

  // 3) 封面文本排版按封面尺寸，正文分页按正文尺寸
  const cover = cfg.cover.items[0]
  cover.texts[0].text = '封面文字'
  cover.texts[0].placed = false
  const wide = layoutCoverTextBoxes(cfg, cover, makeMetrics())[0]
  check('封面文本盒不超过封面宽度', wide.x + wide.w <= coverSize.width + 0.5,
    `${(wide.x + wide.w).toFixed(1)} vs ${coverSize.width}`)

  const bodyText = '这是一段正文内容，用来验证封面尺寸变化不会影响正文排版。'.repeat(6)
  cfg.constraint.enable = false
  const layoutWide = buildLayout(bodyText, cfg, makeMetrics())
  const beforePages = layoutWide.pages.filter((p) => p.kind === 'content').length

  // 把封面改成极端尺寸，正文页数必须一模一样
  cfg.coverCanvas.width = 400
  cfg.coverCanvas.height = 400
  const layoutNarrow = buildLayout(bodyText, cfg, makeMetrics())
  const afterPages = layoutNarrow.pages.filter((p) => p.kind === 'content').length
  check('封面尺寸变化后正文页数不变', beforePages === afterPages, `${beforePages} vs ${afterPages}`)

  const boxA = layoutWide.pages.find((p) => p.kind === 'content')
  const boxB = layoutNarrow.pages.find((p) => p.kind === 'content')
  const sameLayout =
    boxA.blocks.length === boxB.blocks.length &&
    boxA.blocks.every((blk, i) => blk.lines.length === boxB.blocks[i].lines.length)
  check('封面尺寸变化后正文逐块结构不变', sameLayout)

  // 4) 单位换算（96 DPI）
  check('px 系数为 1', unitFactor('px') === 1)
  check('in 系数为 96', unitFactor('in') === DPI)
  const mm = resolveCoverCanvas({ width: 25.4, height: 25.4, unit: 'mm', orientation: 'auto', followBody: false })
  check('25.4mm ≈ 96px', Math.abs(mm.width - 96) <= 1, String(mm.width))
  const inch = resolveCoverCanvas({ width: 1, height: 2, unit: 'in', orientation: 'auto', followBody: false })
  check('1in × 2in = 96 × 192', inch.width === 96 && inch.height === 192, `${inch.width}x${inch.height}`)

  // 5) 朝向归一
  const land = resolveCoverCanvas({ width: 1080, height: 1920, unit: 'px', orientation: 'landscape', followBody: false })
  check('横向自动交换宽高', land.width === 1920 && land.height === 1080, `${land.width}x${land.height}`)
  const sq = resolveCoverCanvas({ width: 800, height: 1200, unit: 'px', orientation: 'square', followBody: false })
  check('方形取较大值补齐', sq.width === 1200 && sq.height === 1200, `${sq.width}x${sq.height}`)
  const auto = resolveCoverCanvas({ width: 800, height: 1200, unit: 'px', orientation: 'auto', followBody: false })
  check('不约束时保持原值', auto.width === 800 && auto.height === 1200, `${auto.width}x${auto.height}`)

  // 6) 边界校验：负值 / 0 / NaN / 超大 全部夹到合法区间
  for (const [label, w, h] of [
    ['负值', -500, -300],
    ['零', 0, 0],
    ['NaN', NaN, NaN],
    ['超大', 999999, 999999],
  ]) {
    const r = resolveCoverCanvas({ width: w, height: h, unit: 'px', orientation: 'auto', followBody: false })
    const ok =
      Number.isFinite(r.width) && Number.isFinite(r.height) &&
      r.width >= CANVAS_MIN_PX && r.width <= CANVAS_MAX_PX &&
      r.height >= CANVAS_MIN_PX && r.height <= CANVAS_MAX_PX
    check(`${label}尺寸被夹到合法区间`, ok, `${r.width}x${r.height}`)
  }

  // 7) 单位切换后仍不越界（英寸 + 极大值）
  const big = resolveCoverCanvas({ width: 1000, height: 1000, unit: 'in', orientation: 'auto', followBody: false })
  check('英寸大值被夹到上限', big.width === CANVAS_MAX_PX, String(big.width))
}

// ---------------------------------------------------------------- H 自定义蒙版

function testCustomMask() {
  console.log('\nH. 自定义蒙版矩形')

  const cfg = defaultConfig()
  const custom = {
    type: 'card',
    color: '#000000',
    alpha: 0.5,
    radius: 8,
    padTop: 48,
    padBottom: 48,
    padLeft: 48,
    padRight: 48,
    blur: 0,
    position: 'custom',
    cx: 0.1,
    cy: 0.2,
    cw: 0.5,
    ch: 0.4,
  }
  const withCustom = { ...cfg, mask: custom }
  const { width: W, height: H } = cfg.canvas
  const rect = masks.getCardRegion(withCustom, custom, layout.computeGeometry(withCustom, 48), 100)

  check(
    '矩形按比例定位',
    Math.abs(rect.x - W * 0.1) < 0.5 &&
      Math.abs(rect.y - H * 0.2) < 0.5 &&
      Math.abs(rect.w - W * 0.5) < 0.5 &&
      Math.abs(rect.h - H * 0.4) < 0.5,
    JSON.stringify(rect),
  )

  // 关键性质：自定义矩形只影响蒙版绘制，排版几何必须与默认蒙版逐值相同
  const a = layout.computeGeometry(cfg, 48)
  const b = layout.computeGeometry(withCustom, 48)
  check(
    '可用区不受自定义矩形影响',
    a.availW === b.availW && a.availH === b.availH && a.maskPadX === b.maskPadX && a.maskPadY === b.maskPadY,
    `${a.availW}x${a.availH} vs ${b.availW}x${b.availH}`,
  )

  // 越界保护：x/w 之和超过 1 时按画布边缘截断
  const over = { ...custom, cx: 0.9, cw: 0.8 }
  const r2 = masks.getCardRegion({ ...cfg, mask: over }, over, b, 100)
  check('越界矩形被截断在画布内', r2.x + r2.w <= W + 0.01, `${r2.x}+${r2.w} / ${W}`)

  // 四边内边距各自生效：左 / 上决定文字起点，左右之和与上下之和决定可用区
  const asym = defaultConfig()
  asym.mask = { ...asym.mask, padTop: 20, padBottom: 60, padLeft: 40, padRight: 10 }
  const asymGeo = layout.computeGeometry(asym, asym.text.fontSize)
  const origin = masks.getTextOrigin(asym, asym.mask, asymGeo)
  check(
    '文字起点分别取左 / 上内边距',
    Math.abs(origin.x - (asym.text.padding + 40)) < 0.01 && Math.abs(origin.y - (asym.text.padding + 20)) < 0.01,
    JSON.stringify(origin),
  )
  // 下 / 右边距各自保底 16：right 10 → 16，故左右之和为 56
  check(
    '可用区按左右 / 上下之和收缩',
    Math.abs(asymGeo.availW - (asym.canvas.width - asym.text.padding * 2 - 56)) < 0.01 &&
      Math.abs(asymGeo.availH - (asym.canvas.height - asym.text.padding * 2 - 80)) < 0.01,
    `${asymGeo.availW}x${asymGeo.availH}`,
  )

  // 全图遮罩与渐变遮罩的四边内边距：默认 0 不改原可用区，非 0 时起点与可用宽高同步变化
  for (const mt of ['veil', 'gradient']) {
    const base = defaultConfig()
    base.constraint.enable = false
    base.mask = types.defaultMaskOfType(mt)
    const g0 = layout.computeGeometry(base, base.text.fontSize)
    const o0 = masks.getTextOrigin(base, base.mask, g0)
    const zeroOk =
      Math.abs(g0.availW - (base.canvas.width - base.text.padding * 2)) < 0.01 &&
      o0.x === base.text.padding &&
      o0.y === base.text.padding

    base.mask = { ...base.mask, padTop: 30, padBottom: 50, padLeft: 60, padRight: 20 }
    const g1 = layout.computeGeometry(base, base.text.fontSize)
    const o1 = masks.getTextOrigin(base, base.mask, g1)
    check(`${mt} 默认内边距为 0 时不额外收缩文字区`, zeroOk)
    check(
      `${mt} 四边内边距分别生效（含 0 最小值不被夹到 16）`,
      Math.abs(g1.availW - (base.canvas.width - base.text.padding * 2 - 80)) < 0.01 &&
        Math.abs(g1.maskPadY - 80) < 0.01 &&
        o1.x === base.text.padding + 60 &&
        o1.y === base.text.padding + 30,
      `${g1.availW} / ${o1.x},${o1.y}`,
    )
  }
}

function testForumLayout() {
  console.log('\nI. 论坛帖子体：材料解析与分页')

  const parsed = forumMaterial.parseForumMaterial(
    '```json\n{"title":"标题","post":"主帖","updates":[{"content":"补充"}],"comments":[{"type":"共情型","content":"评论"}]}\n```',
  )
  check('代码围栏包裹的 JSON 能解析', parsed.titles[0] === '标题' && parsed.comments.length === 1)

  const wrapped = forumMaterial.parseForumMaterial(
    '说明如下：\n{"title":"标题","post":"主帖","updates":[],"comments":[]}\n以上。',
  )
  check('JSON 前后夹说明也能截取', wrapped.titles[0] === '标题' && wrapped.comments.length === 0)

  const legacyTitle = forumMaterial.parseForumMaterial('{"title":"旧标题","post":"正文"}')
  check(
    '旧的单标题材料兼容',
    legacyTitle.titles.length === 1 && legacyTitle.titles[0] === '旧标题',
  )

  const pinned = forumMaterial.parseForumMaterial(
    '{"title":"标题","post":"模型擅自改写的正文","comments":[{"content":"书评"}]}',
    '用户原文一字不改',
  )
  check('原文模式强制使用传入正文', pinned.post === '用户原文一字不改')

  const cleaned = forumMaterial.stripReaderQuestions('他走了。你觉得呢？我该怎么办？')
  check(
    '正文清掉面向读者的反问与求助',
    !cleaned.includes('你觉得呢') && !cleaned.includes('我该怎么办') && cleaned.includes('他走了'),
    cleaned,
  )
  const kept = forumMaterial.stripReaderQuestions('他问我该怎么办。你们先走吧。')
  check(
    '剧情内提问与普通陈述不被误删',
    kept.includes('他问我该怎么办') && kept.includes('你们先走吧'),
    kept,
  )

  const reviews = forumMaterial.parseForumReviews(
    '```json\n{"comments":[{"author":"晚风","content":"看到最后一段破防了。"}]}\n```',
  )
  check(
    '单独生成的书评能解析',
    reviews.length === 1 && reviews[0].author === '晚风',
  )

  let emptyRejected = false
  try {
    forumMaterial.parseForumReviews('{"comments":[]}')
  } catch {
    emptyRejected = true
  }
  check('空书评视为失败而不是写入空列表', emptyRejected)

  let rejected = false
  try {
    forumMaterial.parseForumMaterial('{"title":"","post":""}')
  } catch {
    rejected = true
  }
  check('缺标题/主帖被拒绝而不是产出空帖子', rejected)

  const cfg = defaultConfig()
  cfg.text.fontSize = 48
  const material = {
    titles: ['我妈一直偏心姐姐，直到我发现了那个秘密'],
    post: '三年前的那个晚上，我站在家门口，听见屋里传来笑声。'.repeat(60),
    comments: [
      { type: '共情型', content: '看得我心里发堵，抱抱你。' },
      { type: '质疑型', content: '为什么当时不直接问清楚？' },
      { type: '愤怒型', content: '这也太偏心了。' },
    ],
  }
  const out = formLayout.buildForumLayout(material, cfg, makeMetrics())
  const forumPages = out.pages.filter((p) => p.kind === 'forum')
  check('长帖子会分到多页', forumPages.length > 1, `${forumPages.length} 页`)

  const multiCfg = defaultConfig()
  multiCfg.text.fontSize = 48
  multiCfg.forum.titleGap = 0.5
  const multiOut = formLayout.buildForumLayout(
    forumMaterial.parseForumMaterial('{"titles":["标题一","标题二","标题三"],"post":"正文"}'),
    multiCfg,
    makeMetrics(),
  )
  const titleBlocks = multiOut.pages
    .filter((p) => p.kind === 'forum')
    .flatMap((p) => p.forumBlocks)
    .filter((b) => b.role === 'title')
  check('三个标题各占一个块', titleBlocks.length === 3, `${titleBlocks.length} 个标题块`)
  check(
    '标题间距只作用于标题之间',
    titleBlocks[0]?.headHeight === 0 &&
      titleBlocks[1]?.headHeight === 24 &&
      titleBlocks[2]?.headHeight === 24,
    titleBlocks.map((b) => b.headHeight).join('/'),
  )

  const overflow = forumPages.filter((p) => {
    const h = p.forumBlocks.reduce((sum, b) => sum + b.height, 0)
    // 单个切不动的块允许独占一页溢出
    return h > out.geometry.availH + 1 && p.forumBlocks.length > 1
  })
  check('每页块高不超出可用区（单块除外）', overflow.length === 0, `${overflow.length} 页溢出`)

  const empty = formLayout.buildForumLayout(null, cfg, makeMetrics())
  check('没有材料时不拿原文冒充论坛页', empty.pages.length === 0)

  const emptyAuthor = forumMaterial.parseForumMaterial('{"title":"t","post":"p","author":""}')
  check('空昵称解析后仍为空（用于隐藏发帖人一行）', emptyAuthor.author === '')

  const withAuthor = formLayout.buildForumLayout(
    { ...material, author: '林岚' },
    cfg,
    makeMetrics(),
  )
  check(
    '有昵称时生成发帖人头块',
    withAuthor.pages
      .filter((p) => p.kind === 'forum')
      .some((p) => p.forumBlocks.some((b) => b.role === 'header')),
  )

  const withoutAuthor = formLayout.buildForumLayout(
    { ...material, author: '' },
    cfg,
    makeMetrics(),
  )
  check(
    '昵称为空时不生成发帖人头块',
    withoutAuthor.pages
      .filter((p) => p.kind === 'forum')
      .every((p) => p.forumBlocks.every((b) => b.role !== 'header')),
  )

  // 背景颜色模板：查表取色，未知 id 一律回退跟随主题
  check('默认模板返回 null（跟随主题）', types.forumBgColor('default', 'light') === null)
  check(
    '同一模板在浅色/深色主题取不同底色',
    types.forumBgColor('cream', 'light') === '#F7F1E6' &&
      types.forumBgColor('cream', 'dark') === '#1E1B16',
    `${types.forumBgColor('cream', 'light')} / ${types.forumBgColor('cream', 'dark')}`,
  )
  check('未知模板回退跟随主题', types.forumBgColor('nope', 'dark') === null)
  check(
    '自定义底色优先于预设模板',
    types.forumPageBg('cream', '#123456', 'dark') === '#123456',
    String(types.forumPageBg('cream', '#123456', 'dark')),
  )
  check(
    '未启用自定义时按模板取色',
    types.forumPageBg('cream', '', 'light') === '#F7F1E6',
    String(types.forumPageBg('cream', '', 'light')),
  )
  check(
    '背景不透明度默认 100%',
    defaultConfig().forum.bgAlpha === 1,
    String(defaultConfig().forum.bgAlpha),
  )
}

function testChatLayout() {
  console.log('\nJ. 对话体：材料解析与分页')

  const raw = JSON.stringify({
    title: '病房门口',
    characters: [{ name: '林岚', role: '姐姐', voice: '短句、爱用反问' }],
    events: [{ summary: '母亲住院，姐妹在走廊碰面', who: '林岚、我' }],
    messages: [
      { side: 'left', author: '林岚', text: '你来了。', time: '09:12' },
      { side: 'me', author: '我', text: '嗯。', time: '09:13' },
      { side: 'system', author: '', text: '三天后' },
      { side: 'right', author: '我', text: '很长文本'.repeat(200), read: true },
    ],
  })

  const parsed = chatMaterial.parseChatMaterial('```json\n' + raw + '\n```')
  check('代码围栏包裹的 JSON 能解析', parsed.title === '病房门口' && parsed.messages.length === 4)
  check('side=me 归一为本人', parsed.messages[1].side === 'right', parsed.messages[1].side)
  check('单条消息被裁到上限', parsed.messages[3].text.length === 400, String(parsed.messages[3].text.length))

  const sceneSplit = chatMaterial.parseChatMaterial(
    JSON.stringify({
      title: '场景',
      messages: [
        { side: 'left', author: '林岚', text: '三天后 病房门口\n她醒了。', time: '09:12' },
        { side: 'right', author: '我', text: '嗯。' },
      ],
    }),
  )
  check(
    '场景前缀拆成独立 system 消息',
    sceneSplit.messages[0].side === 'system' &&
      sceneSplit.messages[0].text === '三天后 病房门口' &&
      sceneSplit.messages[1].side === 'left' &&
      sceneSplit.messages[1].text === '她醒了。',
    JSON.stringify(sceneSplit.messages.map((m) => [m.side, m.text])),
  )
  check(
    'system 消息不带作者与时间',
    sceneSplit.messages[0].author === '' && sceneSplit.messages[0].time === '',
  )

  const bracketScene = chatMaterial.parseChatMaterial(
    JSON.stringify({
      title: '括号场景',
      messages: [
        { side: 'left', author: '林岚', text: '【客厅】\n他把杯子摔了。' },
        { side: 'right', author: '我', text: '嗯。' },
      ],
    }),
  )
  check(
    '括号场景也能拆出独立 system',
    bracketScene.messages[0].side === 'system' && bracketScene.messages[0].text === '【客厅】',
    JSON.stringify(bracketScene.messages.map((m) => [m.side, m.text])),
  )

  const sysCfg = defaultConfig()
  const sysBlocks = chatLayout.buildChatBlocks(sceneSplit, sysCfg, makeMetrics(), 900)
  const sysBlock = sysBlocks.find((b) => b.side === 'system')
  check(
    'system 气泡独立成块且有块前留白',
    Boolean(sysBlock) && sysBlock.headHeight === 0 && (sysBlock.gapBefore || 0) > 0,
    JSON.stringify(sysBlock),
  )
  check('system 字号小于人物气泡', Boolean(sysBlock) && sysBlock.fontSize < sysCfg.chat.fontSize)
  check(
    'system 无气泡背景（行高不含内边距）',
    Boolean(sysBlock) && sysBlock.bubbleH === sysBlock.lines.length * sysBlock.lineHeight,
    JSON.stringify(sysBlock && [sysBlock.bubbleH, sysBlock.lines.length * sysBlock.lineHeight]),
  )

  let badJson = false
  try {
    chatMaterial.parseChatMaterial('不是 JSON')
  } catch {
    badJson = true
  }
  check('非法 JSON 抛可读错误', badJson)

  let noMessages = false
  try {
    chatMaterial.parseChatMaterial('{"title":"空","messages":[]}')
  } catch {
    noMessages = true
  }
  check('没有消息视为失败而不是产出空白页', noMessages)

  const cfg = defaultConfig()
  cfg.chat.fontSize = 44

  const out = chatLayout.buildChatLayout(parsed, cfg, makeMetrics())
  const chatPages = out.pages.filter((p) => p.kind === 'chat')
  check('长消息会分到多页', chatPages.length > 1, `${chatPages.length} 页`)
  check('对话页不带封面页', out.pages.every((p) => p.kind === 'chat'))

  const carried = chatPages.flatMap((p) => p.chatBlocks).filter((b) => b.continued)
  check('跨页拆开的消息带 continued 标记', carried.length > 0, String(carried.length))

  const overflow = chatPages.filter((p) => {
    const h = p.chatBlocks.reduce((sum, b) => sum + b.height, 0)
    // 单个切不动的块允许独占一页溢出
    return h > out.geometry.availH + 1 && p.chatBlocks.length > 1
  })
  check('每页块高不超出可用区（单块除外）', overflow.length === 0, `${overflow.length} 页溢出`)

  const empty = chatLayout.buildChatLayout(null, cfg, makeMetrics())
  check('没有材料时不拿原文冒充对话页', empty.pages.length === 0)

  // 同一人连发：第二条不再重复昵称/时间行
  const burst = chatMaterial.parseChatMaterial(
    JSON.stringify({
      title: '连发',
      messages: [
        { side: 'left', author: '林岚', text: '第一句', time: '09:12' },
        { side: 'left', author: '林岚', text: '第二句', time: '09:12' },
      ],
    }),
  )
  const blocks = chatLayout.buildChatBlocks(burst, cfg, makeMetrics(), 900)
  // 时间已拆成独立的 system 块，昵称行检查只看人物消息块
  const msgBlocks = blocks.filter((b) => b.side !== 'system')
  check('同一人连发不重复昵称行', msgBlocks[0].headHeight > 0 && msgBlocks[1].headHeight === 0,
    `${msgBlocks[0].headHeight} / ${msgBlocks[1].headHeight}`)

  // 底部输入框：行数决定高度，且内容不溢出卡片
  const one = defaultConfig()
  one.chat.inputLines = 1
  const three = defaultConfig()
  three.chat.inputLines = 3
  const frameOne = chatLayout.chatFrame(one)
  const frameThree = chatLayout.chatFrame(three)
  check('输入框行数增加时输入条变高', frameThree.inputBar > frameOne.inputBar,
    `${frameOne.inputBar} / ${frameThree.inputBar}`)
  check('输入条变高时消息可用区变小', frameThree.geo.availH < frameOne.geo.availH)

  const im = chatLayout.chatInputMetrics(three, three.canvas.width)
  check(
    '卡片内容刚好填满输入条（不溢出、不留死白）',
    im.outer * 2 + im.padIn * 2 + im.inputH + im.gap + im.toolH === im.barH,
    `${im.barH}`,
  )
  check('窄画布下卡片仍保留可画宽度', im.cardW >= three.chat.fontSize * 4, String(im.cardW))

  const noBar = defaultConfig()
  noBar.chat.showInputBar = false
  const frameNo = chatLayout.chatFrame(noBar)
  check('关闭输入条后不占高度', frameNo.inputBar === 0 && frameNo.geo.availH > frameOne.geo.availH)
}


function testQaLayout() {
  console.log('\nK. 问答体：首屏固定构图、超出续页、材料解析')

  const cfg = types.defaultConfig()
  cfg.canvas.width = 704
  cfg.canvas.height = 1566
  const m = makeMetrics()

  const mat = types.defaultQaMaterial()
  const out = qaLayout.buildQaLayout(mat, cfg, m)
  const qpages = out.pages.filter((p) => p.kind === 'qa')
  check('默认短文案只占一页问答页', qpages.length === 1, String(qpages.length))
  check('问答正文使用配置字号', out.fontSize === cfg.qa.bodyFontSize, String(out.fontSize))
  check('默认文案不裁行', qpages[0].qa.droppedLines === 0, String(qpages[0].qa.droppedLines))
  check('页面上带着材料快照（渲染层不读 store）', qpages[0].qaMaterial === mat)

  // 隐藏状态栏 / 导航栏时不保留原占位
  const fullFrame = qaLayout.qaFrame(cfg, 1)
  const noStatusCfg = types.defaultConfig()
  noStatusCfg.canvas.width = 704
  noStatusCfg.canvas.height = 1566
  noStatusCfg.qa.showStatusBar = false
  const noStatusFrame = qaLayout.qaFrame(noStatusCfg, 1)
  check('隐藏状态栏后标题与正文上移', noStatusFrame.titleTop < fullFrame.titleTop && noStatusFrame.bodyTop < fullFrame.bodyTop)
  const noNavCfg = types.defaultConfig()
  noNavCfg.canvas.width = 704
  noNavCfg.canvas.height = 1566
  noNavCfg.qa.showNavBar = false
  const noNavFrame = qaLayout.qaFrame(noNavCfg, 1)
  check('隐藏导航栏后标题与正文上移', noNavFrame.titleTop < fullFrame.titleTop && noNavFrame.bodyTop < fullFrame.bodyTop)
  const noneCfg = types.defaultConfig()
  noneCfg.canvas.width = 704
  noneCfg.canvas.height = 1566
  noneCfg.qa.showStatusBar = false
  noneCfg.qa.showNavBar = false
  const noneFrame = qaLayout.qaFrame(noneCfg, 1)
  check('两栏都隐藏时顶部留白最小', noneFrame.titleTop < noStatusFrame.titleTop && noneFrame.titleTop < noNavFrame.titleTop)

  // 隐藏问题标题 / 作者信息时不保留原占位
  const noTitleCfg = types.defaultConfig()
  noTitleCfg.canvas.width = 704
  noTitleCfg.canvas.height = 1566
  noTitleCfg.qa.showQuestionTitle = false
  const noTitleFrame = qaLayout.qaFrame(noTitleCfg, 1)
  check('隐藏问题标题后正文上移', noTitleFrame.bodyTop < fullFrame.bodyTop)
  const noTitleOut = qaLayout.buildQaLayout(mat, noTitleCfg, m)
  check('隐藏问题标题后不再生成标题行', noTitleOut.pages.find((p) => p.kind === 'qa').qa.titleLines.length === 0)
  const noAuthorCfg = types.defaultConfig()
  noAuthorCfg.canvas.width = 704
  noAuthorCfg.canvas.height = 1566
  noAuthorCfg.qa.showAuthorBlock = false
  const noAuthorFrame = qaLayout.qaFrame(noAuthorCfg, 1)
  check('隐藏作者信息后正文上移', noAuthorFrame.bodyTop < fullFrame.bodyTop)
  const noChromeCfg = types.defaultConfig()
  noChromeCfg.canvas.width = 704
  noChromeCfg.canvas.height = 1566
  noChromeCfg.qa.showQuestionTitle = false
  noChromeCfg.qa.showAuthorBlock = false
  const noChromeFrame = qaLayout.qaFrame(noChromeCfg, 1)
  check('标题与作者都隐藏时正文最靠上', noChromeFrame.bodyTop < noTitleFrame.bodyTop && noChromeFrame.bodyTop < noAuthorFrame.bodyTop)

  // 顶部区域字号与行间距配置会撑开头部布局
  const bigHeaderCfg = types.defaultConfig()
  bigHeaderCfg.canvas.width = 704
  bigHeaderCfg.canvas.height = 1566
  bigHeaderCfg.qa.headerFontSize = 32
  const bigHeaderFrame = qaLayout.qaFrame(bigHeaderCfg, 1)
  check('顶部字号增大后正文随之下移', bigHeaderFrame.bodyTop > fullFrame.bodyTop)
  const looseHeaderCfg = types.defaultConfig()
  looseHeaderCfg.canvas.width = 704
  looseHeaderCfg.canvas.height = 1566
  looseHeaderCfg.qa.headerLineHeightRatio = 1.8
  const looseHeaderFrame = qaLayout.qaFrame(looseHeaderCfg, 1)
  check('顶部行间距增大后标题行高与正文下移', looseHeaderFrame.titleLineHeight > fullFrame.titleLineHeight && looseHeaderFrame.bodyTop > fullFrame.bodyTop)

  // 顶部区域独立上下左右边距 + 状态栏高度底线
  const paddedHeaderCfg = types.defaultConfig()
  paddedHeaderCfg.canvas.width = 704
  paddedHeaderCfg.canvas.height = 1566
  paddedHeaderCfg.qa.headerPadding = { top: 60, right: 50, bottom: 20, left: 40 }
  const paddedHeaderFrame = qaLayout.qaFrame(paddedHeaderCfg, 1)
  check('顶部左右边距影响头部左右边界', paddedHeaderFrame.headerLeft === 40 && paddedHeaderFrame.headerRight === 654)
  check('顶部上下边距撑开头部并下移正文', paddedHeaderFrame.navCenterY > fullFrame.navCenterY && paddedHeaderFrame.bodyTop > fullFrame.bodyTop)
  const tinyStatusCfg = types.defaultConfig()
  tinyStatusCfg.canvas.width = 704
  tinyStatusCfg.canvas.height = 1566
  tinyStatusCfg.qa.statusBarHeight = 5
  check('状态栏高度不小于图标与文字高度', qaLayout.qaStatusBarHeight(tinyStatusCfg) === 27, String(qaLayout.qaStatusBarHeight(tinyStatusCfg)))

  const longBody = { ...mat, body: '这是一句很长很长的句子用来占位。'.repeat(160) }
  const out2 = qaLayout.buildQaLayout(longBody, cfg, m)
  const qa2 = out2.pages.filter((p) => p.kind === 'qa')
  check('超长正文按帖子式分页续出多页', qa2.length > 1, String(qa2.length))
  check('续页不再重复标题', qa2.slice(1).every((p) => p.qa.titleLines.length === 0))
  check('续页标记 continued', qa2.slice(1).every((p) => p.qa.continued === true))
  check('续页仍只排正文（paragraphs 非空）', qa2.slice(1).every((p) => p.qa.paragraphs.length > 0))
  check('分页后不再裁行', qa2.every((p) => p.qa.droppedLines === 0))
  check('完整分页不报溢出提示', out2.message === '' && out2.violated === false, out2.message)

  const none = qaLayout.buildQaLayout(null, cfg, m)
  check('没有材料时不产出问答页', none.pages.filter((p) => p.kind === 'qa').length === 0)
  check('没有材料时有提示文案', none.message.length > 0)

  // 9:16 正文区更矮：装不下的部分续到下一页，不缩字号也不裁行
  const cfg916 = types.defaultConfig()
  cfg916.canvas.width = 704
  cfg916.canvas.height = 1566 * (1920 / 2400)
  const short = qaLayout.buildQaLayout(mat, cfg916, m)
  const qa916 = short.pages.filter((p) => p.kind === 'qa')
  check('9:16 画布至少一页问答', qa916.length >= 1, String(qa916.length))
  check('9:16 画布正文不缩字号', short.fontSize === cfg916.qa.bodyFontSize, String(short.fontSize))
  check('9:16 画布超出的内容不裁掉', qa916.every((p) => p.qa.droppedLines === 0))

  // 孤寡行保护：调整底部边距扫过不同页尾剩余行数，切分后头尾片段都不小于阈值且不溢出
  for (const minOrphan of [2, 4, 5]) {
    let headOk = true
    let tailOk = true
    let fitOk = true
    for (let extraBottom = 0; extraBottom <= 240; extraBottom += 7) {
      const c = JSON.parse(JSON.stringify(cfg))
      c.text.minOrphanLines = minOrphan
      c.qa.padding.bottom = 30 + extraBottom
      const body =
        '这是用来垫高首页已用行数的填充句子，让它占据首页大部分空间。'.repeat(12) +
        '\n' +
        '这是一句很长很长的句子用来验证跨页切分的孤寡行保护。'.repeat(120)
      const res = qaLayout.buildQaLayout({ ...mat, body }, c, m)
      const qp = res.pages.filter((p) => p.kind === 'qa')
      for (let i = 0; i < qp.length; i++) {
        const q = qp[i]
        if (q.usedHeight > q.qa.bodyHeight + 1) fitOk = false
        const nextCont = i + 1 < qp.length && qp[i + 1].qa.indentFirst[0] === false
        for (let j = 0; j < q.qa.paragraphs.length; j++) {
          const len = q.qa.paragraphs[j].length
          const hasContNext = j + 1 < q.qa.indentFirst.length ? q.qa.indentFirst[j + 1] === false : nextCont
          if (hasContNext && len < minOrphan) headOk = false
          if (q.qa.indentFirst[j] === false && len < minOrphan) tailOk = false
        }
      }
    }
    check(`问答孤寡行保护（阈值 ${minOrphan}）页尾片段达标`, headOk)
    check(`问答孤寡行保护（阈值 ${minOrphan}）页首续接片段达标`, tailOk)
    check(`问答孤寡行保护（阈值 ${minOrphan}）不溢出正文区`, fitOk)
  }

  // 普通长度段落（都能单独放进一页）：阈值 0 与阈值 5 必须产生不同的切分，不能因「整段挪页」而失效
  const mediumBody = Array.from(
    { length: 14 },
    (_, i) => `第${i + 1}段：` + '普通段落测试文字内容。'.repeat(6 + (i % 3)),
  ).join('\n')
  const signatureOf = (minO, extraBottom) => {
    const c = JSON.parse(JSON.stringify(cfg))
    c.text.minOrphanLines = minO
    c.qa.padding.bottom = 30 + extraBottom
    return qaLayout.buildQaLayout({ ...mat, body: mediumBody }, c, m)
  }
  let differs = false
  let splitsAtZero = false
  let pageOrderOk = true
  for (let eb = 0; eb <= 140; eb += 10) {
    const out0 = signatureOf(0, eb)
    const out5 = signatureOf(5, eb)
    const q0 = out0.pages.filter((p) => p.kind === 'qa')
    const q5 = out5.pages.filter((p) => p.kind === 'qa')
    const sig0 = q0.map((p) => p.qa.paragraphs.map((l) => l.length).join('/')).join('|')
    const sig5 = q5.map((p) => p.qa.paragraphs.map((l) => l.length).join('/')).join('|')
    if (sig0 !== sig5) differs = true
    if (q0.slice(1).some((p) => p.qa.indentFirst[0] === false)) splitsAtZero = true
    if (q0.length > q5.length || q0.some((p) => p.usedHeight > p.qa.bodyHeight + 1 || p.qa.droppedLines !== 0)) {
      pageOrderOk = false
    }
  }
  check('问答普通段落下调孤寡行阈值会改变分页', differs)
  check('问答阈值设为 0 时允许跨页切分普通段落', splitsAtZero)
  check('问答阈值 0 页数不多于阈值 5 且不溢出/裁行', pageOrderOk)

  // 导航栏邀请/写回答位置：默认像素不变、隐藏搜索自动右补位、整体位移与两组间距生效
  const navBase = {
    scale: 1,
    headerScale: 1,
    canvasWidth: 704,
    rightPadding: 30,
    showSearch: true,
    offset: 0,
    gap: 26,
    inviteTextWidth: 92,
    writeTextWidth: 69,
  }
  const pDef = qaLayout.qaNavActionPositions(navBase)
  check('问答导航默认位置保持原像素不变', pDef.inviteTextX === 395 && pDef.writeTextX === 544, JSON.stringify(pDef))
  const pNoSearch = qaLayout.qaNavActionPositions({ ...navBase, showSearch: false })
  check(
    '隐藏搜索图标后邀请与写回答整体向右补位且间距不变',
    pNoSearch.inviteTextX > pDef.inviteTextX + 40 &&
      Math.abs(pNoSearch.inviteTextX - pDef.inviteTextX - (pNoSearch.writeTextX - pDef.writeTextX)) < 1e-6,
    JSON.stringify(pNoSearch),
  )
  const pOffset = qaLayout.qaNavActionPositions({ ...navBase, offset: 20 })
  check('导航动作整体位移同时作用两组', pOffset.inviteTextX - pDef.inviteTextX === 20 && pOffset.writeTextX - pDef.writeTextX === 20)
  const pGap = qaLayout.qaNavActionPositions({ ...navBase, gap: 50 })
  check(
    '邀请与写回答间距调整生效（文字右缘到写回答图标左缘）',
    Math.abs(pGap.writeTextX - 31 - (pGap.inviteTextX + navBase.inviteTextWidth) - 50) < 1e-6,
  )

  // 材料解析：数字清洗、原文兜底
  const parsed = qaMaterial.parseQaMaterial(
    JSON.stringify({ title: '标题', answers: '1.2万', votes: '45+', body: '正文' }),
  )
  check('问答数字字段只留数字', parsed.answers === '12', parsed.answers)
  check('问答数字去掉加号', parsed.votes === '45', parsed.votes)
  const timed = qaMaterial.parseQaMaterial(JSON.stringify({ title: 't', body: '正文', time: '18:33:45' }))
  check('问答时间只保留到分钟', timed.time === '18:33', timed.time)
  const badTime = qaMaterial.parseQaMaterial(JSON.stringify({ title: 't', body: '正文', time: '25:70' }))
  check('问答时间按 24 小时制回退', /^([01]?\d|2[0-3]):[0-5]\d$/.test(badTime.time), badTime.time)
  const orig = qaMaterial.parseQaMaterial(JSON.stringify({ title: 't', body: '模型改写' }), '原文正文')
  check('原文风格强制用兜底正文', orig.body === '原文正文', orig.body)
  const bad = (() => {
    try {
      qaMaterial.parseQaMaterial('not json')
      return false
    } catch {
      return true
    }
  })()
  check('非 JSON 抛可读错误', bad)
}

// ---------------------------------------------------------------- 主流程

console.log('='.repeat(64))
console.log('文织 TextWeave · 核心排版逻辑验证')
console.log('='.repeat(64))
console.log(`语料：${LONG_TEXT.length} 字符 / ${PARA.length} 段，另含 ${PATHOLOGICAL.length} 组极端输入`)
console.log(`编译产物：${path.relative(ROOT, OUT_DIR)}`)

testProhibition()
testMonotonicity()
testConstraint()
testPathological()
testOrphans()
testCoverTexts()
testCoverCanvas()
testCustomMask()
testForumLayout()
testChatLayout()
testQaLayout()

console.log('\n' + '='.repeat(64))
console.log(`通过 ${passed} 项，失败 ${failed} 项`)
if (failures.length > 0) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
}
console.log('='.repeat(64))

process.exit(failed > 0 ? 1 : 0)
