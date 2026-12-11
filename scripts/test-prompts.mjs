#!/usr/bin/env node
/**
 * 女频提示词验证。
 *
 * 验证的是「改坏了肉眼看不出来」的性质：
 *   A. 旧三风格仍在、名字未变，新三风格追加且不重名
 *   B. 风格/论坛/对话 prompt 能注入共享女频规则与细节块
 *   C. 「原文」风格仍走各自的安全分支（图文不请求、论坛只出标题）
 *   D. 细节解析能容忍围栏、JSON、裸数组、编号与前后说明
 *
 * 用法：node scripts/test-prompts.mjs
 * 原理与 test-core.mjs 相同：用本地 tsc 编译到 .tmp/prompt-test，再由 Node 执行。
 */

import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FRONTEND = path.join(ROOT, 'frontend')
const OUT_DIR = path.join(ROOT, '.tmp', 'prompt-test')

function compile() {
  rmSync(OUT_DIR, { recursive: true, force: true })
  mkdirSync(OUT_DIR, { recursive: true })

  const args = [
    'src/utils/textStyle.ts',
    'src/utils/promptShared.ts',
    'src/utils/detailPrompt.ts',
    'src/utils/forumPrompt.ts',
    'src/utils/chatPrompt.ts',
    'src/utils/forumMaterial.ts',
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

  const tscEntry = path.join(FRONTEND, 'node_modules', 'typescript', 'bin', 'tsc')
  if (!existsSync(tscEntry)) {
    console.error(`未找到 TypeScript，请先在 frontend 目录执行 npm install\n  期望路径：${tscEntry}`)
    process.exit(1)
  }

  try {
    try {
      execFileSync(process.execPath, [tscEntry, ...args], { cwd: FRONTEND, stdio: 'pipe' })
    } catch (e) {
      if (e && (e.status === null || e.status === undefined)) {
        execFileSync(process.execPath, [tscEntry, ...args], { cwd: FRONTEND, stdio: 'inherit' })
      } else {
        throw e
      }
    }
  } catch (e) {
    const out = String(e.stdout || '') + String(e.stderr || '')
    console.error('提示词模块编译失败：\n' + out)
    process.exit(1)
  }

  writeFileSync(path.join(OUT_DIR, 'package.json'), '{"type":"commonjs"}\n')
}

function load() {
  const requireFromOut = createRequire(path.join(OUT_DIR, '__entry.js'))
  return {
    textStyle: requireFromOut('./utils/textStyle.js'),
    promptShared: requireFromOut('./utils/promptShared.js'),
    detailPrompt: requireFromOut('./utils/detailPrompt.js'),
    forumPrompt: requireFromOut('./utils/forumPrompt.js'),
    chatPrompt: requireFromOut('./utils/chatPrompt.js'),
  }
}

let passed = 0

function check(name, fn) {
  fn()
  passed++
  console.log(`  ✓ ${name}`)
}

function main() {
  compile()
  const { textStyle, promptShared, detailPrompt, forumPrompt, chatPrompt } = load()
  const { TEXT_STYLES, ORIGINAL_STYLE, buildStylePrompt } = textStyle
  const { MAX_DETAIL_CHARS, MAX_DETAIL_ITEMS, NVREN_RULES, detailBlock } = promptShared
  const { DETAIL_PROMPT, parseStoryDetails } = detailPrompt
  const { buildForumPrompt, FORUM_REVIEW_PROMPT } = forumPrompt
  const { buildChatPrompt } = chatPrompt

  console.log('风格体系')

  check('旧三风格保留且顺序不变', () => {
    assert.deepEqual(
      TEXT_STYLES.slice(0, 3).map((s) => s.name),
      ['冲突型', '情感型', '悬念型'],
    )
  })

  check('新增委屈/反转/后悔三风格', () => {
    assert.deepEqual(
      TEXT_STYLES.slice(3).map((s) => s.name),
      ['委屈型', '反转型', '后悔型'],
    )
  })

  check('风格名不重复', () => {
    const names = TEXT_STYLES.map((s) => s.name)
    assert.equal(new Set(names).size, names.length)
  })

  check('buildStylePrompt 对原文/未知风格返回 null', () => {
    assert.equal(buildStylePrompt(ORIGINAL_STYLE), null)
    assert.equal(buildStylePrompt('不存在的风格'), null)
  })

  check('buildStylePrompt 注入共享规则与输出契约', () => {
    const p = buildStylePrompt('冲突型', '')
    assert.ok(p.includes(NVREN_RULES))
    assert.ok(p.includes('{"text"'))
    assert.ok(!p.includes('已确认的原文细节'))
  })

  check('buildStylePrompt 注入细节块', () => {
    const p = buildStylePrompt('委屈型', '称谓：她叫他顾先生\n时间点：结婚第三年')
    assert.ok(p.includes('已确认的原文细节'))
    assert.ok(p.includes('结婚第三年'))
  })

  console.log('论坛提示词')

  check('原文风格仍走只出标题的专用模板', () => {
    const p = buildForumPrompt(ORIGINAL_STYLE, '不应该出现的细节')
    assert.ok(p.includes('只生成标题'))
    assert.ok(!p.includes(NVREN_RULES))
    assert.ok(!p.includes('不应该出现的细节'))
  })

  check('提示词要求模型输出标题数组', () => {
    assert.ok(buildForumPrompt('冲突型').includes('"titles"'))
    assert.ok(buildForumPrompt(ORIGINAL_STYLE).includes('"titles"'))
  })

  check('新风格 hint 与细节能同时生效', () => {
    const p = buildForumPrompt('后悔型', '物件：她留下的钥匙')
    assert.ok(p.includes('# 表达侧重'))
    assert.ok(p.includes('留灯'))
    assert.ok(p.includes('她留下的钥匙'))
    assert.ok(p.includes('女频表达规则'))
  })

  check('未知风格回落到基础模板，不抛错', () => {
    const p = buildForumPrompt('未知')
    assert.ok(p.includes('女频社区帖子素材'))
    assert.ok(!p.includes('# 表达侧重'))
  })

  check('书评要求包含立场分布', () => {
    assert.ok(FORUM_REVIEW_PROMPT.includes('站当事人'))
    assert.ok(FORUM_REVIEW_PROMPT.includes('质疑另一方'))
    assert.ok(FORUM_REVIEW_PROMPT.includes('追问后续'))
  })

  console.log('对话提示词')

  check('原文风格也注入共享规则，但没有表达侧重', () => {
    const p = buildChatPrompt(ORIGINAL_STYLE, '')
    assert.ok(p.includes('女频表达规则'))
    assert.ok(!p.includes('# 表达侧重'))
  })

  check('新风格 hint 与细节能同时生效', () => {
    const p = buildChatPrompt('反转型', '身份：她是真正的继承人')
    assert.ok(p.includes('# 表达侧重'))
    assert.ok(p.includes('称呼改口'))
    assert.ok(p.includes('真正的继承人'))
  })

  console.log('细节解析')

  check('围栏 + JSON details 能解析', () => {
    const raw = '```json\n{"details":"称谓：她叫他顾先生\\n时间点：凌晨两点"}\n```'
    const out = parseStoryDetails(raw)
    assert.ok(out.includes('顾先生'))
    assert.ok(out.includes('凌晨两点'))
  })

  check('裸数组能解析', () => {
    const out = parseStoryDetails('["物件：旧手机","动作：把话咽回去"]')
    assert.ok(out.includes('旧手机'))
    assert.ok(out.includes('把话咽回去'))
  })

  check('项目符号与编号会被剥掉', () => {
    const out = parseStoryDetails('- 称谓：她改口叫妈\n2. 时间点：第三年')
    assert.deepEqual(out.split('\n'), ['称谓：她改口叫妈', '时间点：第三年'])
  })

  check('条数上限生效', () => {
    const raw = Array.from({ length: 20 }, (_, i) => `细节${i}`).join('\n')
    const out = parseStoryDetails(raw)
    assert.equal(out.split('\n').length, MAX_DETAIL_ITEMS)
  })

  check('字符上限生效', () => {
    const raw = '细'.repeat(MAX_DETAIL_CHARS + 200)
    assert.ok(parseStoryDetails(raw).length <= MAX_DETAIL_CHARS)
  })

  check('空输入返回空串', () => {
    assert.equal(parseStoryDetails('   \n  '), '')
    assert.equal(parseStoryDetails(''), '')
  })

  check('细节块超长会截断并带省略号', () => {
    const block = detailBlock('细'.repeat(MAX_DETAIL_CHARS + 100))
    assert.ok(block.includes('…'))
    assert.ok(block.length < MAX_DETAIL_CHARS + 200)
  })

  check('细节抽取提示词要求具体维度', () => {
    assert.ok(DETAIL_PROMPT.includes('称谓变化'))
    assert.ok(DETAIL_PROMPT.includes('第三方评价'))
  })

  console.log(`\n提示词验证通过：${passed} 项`)
}

main()
