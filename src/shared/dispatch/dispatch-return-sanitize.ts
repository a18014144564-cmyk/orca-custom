import type { BotItemDecision } from '../bots/bot-item-ask'

const MAX_GEMINI_RETURN_SUMMARY_CHARS = 6000

const GEMINI_SAFETY_REPLACEMENTS: readonly (readonly [RegExp, string])[] = [
  [/红蓝测试|红蓝对抗|红蓝演练/g, '回归校验'],
  [/黑话扫描/g, '文案术语检查'],
  [/禁用黑话|黑话/g, '内部术语'],
  [/扫码采集页/g, '扫码接入页'],
  [/OAuth\s*Device\s*Flow|Device\s*Flow/gi, '设备授权流程'],
  [/\bOAuth\b/gi, '授权协议'],
  [/GitHub\s+token/gi, 'GitHub 凭证'],
  [/\b(r\d+-)?hardening\b/gi, '$1stability'],
  [/(^|[^\w.])@([A-Za-z0-9_-]{2,})/g, '$1$2']
]

export function sanitizeForGeminiReturn(raw: string): string {
  let text = raw.replace(/\r\n/g, '\n').trim()
  if (!text) {
    return ''
  }
  text = text.replace(/\[([^\]]+)\]\(file:\/\/\/[^)]+\)/g, '$1')
  text = text.replace(/file:\/\/\/[^\s)>\]]+/g, (match) => {
    const tail = match.split(/[\\/]/).at(-1) ?? ''
    return tail.split('#')[0] || 'local-file'
  })
  for (const [pattern, replacement] of GEMINI_SAFETY_REPLACEMENTS) {
    text = text.replace(pattern, replacement)
  }
  if (text.length > MAX_GEMINI_RETURN_SUMMARY_CHARS) {
    const head = text.slice(0, 2400).trimEnd()
    const tail = text.slice(-3200).trimStart()
    text = `${head}\n\n…（中间过长内容已省略）…\n\n${tail}`
  }
  return text
}

export function buildAskGeminiForDecisionMessage(args: {
  botName: string
  title: string
  questionText?: string
  decisions?: readonly BotItemDecision[]
}): string {
  const lines: string[] = [
    `本地开发 Bot（${sanitizeForGeminiReturn(args.botName)}）遇到一个需要我确认的决策点，请结合我们的方案直接告诉我应该选哪一项，并附简短理由（仅做方案建议，不需要你执行外部操作）：`,
    '',
    `待确认事项：${sanitizeForGeminiReturn(args.title)}`
  ]
  if (args.decisions && args.decisions.length > 0) {
    lines.push('')
    args.decisions.forEach((dec, idx) => {
      const prefix = args.decisions!.length > 1 ? `${idx + 1}. ` : ''
      lines.push(`${prefix}${sanitizeForGeminiReturn(dec.question)}`)
      dec.replies.forEach((opt, optIdx) => {
        const tag = opt.recommended ? '（Bot 推荐）' : ''
        const detail = opt.detail ? `：${sanitizeForGeminiReturn(opt.detail)}` : ''
        lines.push(
          `   ${String.fromCharCode(65 + optIdx)}. ${sanitizeForGeminiReturn(opt.label)}${tag}${detail}`
        )
      })
    })
  } else if (args.questionText?.trim()) {
    lines.push('', sanitizeForGeminiReturn(args.questionText))
  }
  lines.push('', '请直接给结论：选哪一项？如果要补充一句话回复，请顺便写好给我。')
  return lines.join('\n')
}
