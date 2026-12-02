import { stripFence } from './forumMaterial'
import { MAX_DETAIL_CHARS, MAX_DETAIL_ITEMS } from './promptShared'

/**
 * 女频细节抽取。
 *
 * 只抽「能写进广告句子的具体细节」，不做剧情概括。结果是一段可编辑文本，
 * 之后作为「已确认事实」注入图文风格、论坛与对话的提示词。
 */
export const DETAIL_PROMPT = `
# 角色
你是女频小说投流素材的选题编辑，任务是从原文里抽出「能直接写进广告句子」的具体细节。

# 抽取维度（每个维度至少 1 条，总数 6~12 条）
1. 称谓变化：谁怎么称呼谁，什么时候改口。
2. 关键物件：婚戒、旧手机、照片、病历、转账、钥匙等。
3. 时间点：具体到「结婚第三年」「她生日那天」「凌晨两点」。
4. 身体动作/表情：手指、眼神、停顿、关门声、把话咽回去。
5. 第三方评价/围观反应：亲戚、邻居、同事、评论区怎么说。
6. 金钱/身份信息：金额、职位、房产、家族关系，只写原文有的。

# 规则
- 每条一行，以「维度：细节」开头，不超过 30 字。
- 只写原文已有的事实，不推断、不补充、不评论。
- 不写「她很伤心」「他很后悔」这类总结，只写能被看见、听见的细节。
- 某个维度原文没有就跳过，不要编。

# 输出
只输出抽取结果，一行一条，不要编号、不要解释、不要代码块。
`.trim()

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.filter((x): x is string => typeof x === 'string').join('\n')
  return ''
}

/**
 * 解析抽取结果：容忍 JSON 包裹、代码围栏、项目符号、编号与前后说明。
 * 空结果返回空串，由调用方决定是否提示；不抛错，避免阻断主流程。
 */
export function parseStoryDetails(raw: string): string {
  let s = stripFence(raw ?? '').trim()
  if (!s) return ''

  if (s.startsWith('{') || s.startsWith('[')) {
    try {
      const data = JSON.parse(s) as unknown
      const obj = (data && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : null)
      const inner = obj ? (obj.details ?? obj.text) : data
      const parsedText = textOf(inner)
      if (parsedText) s = parsedText
    } catch {
      // 不是合法 JSON：按纯文本处理，宁可多留几行
    }
  }

  const lines = s
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^[-*•]\s*/, '')
        .replace(/^\d+[.、)]\s*/, ''),
    )
    .filter((line) => line.length > 0)
    .slice(0, MAX_DETAIL_ITEMS)
    .map((line) => line.slice(0, 120))

  return lines.join('\n').slice(0, MAX_DETAIL_CHARS)
}
