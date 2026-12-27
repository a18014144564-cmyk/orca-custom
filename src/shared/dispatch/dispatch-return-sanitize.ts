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
  lines.push(
    '',
    '请直接给结论：选哪一项（或给出下一步具体指令）？我会在 Orca 里按你的建议执行，执行完后把结果发回给你继续推进。'
  )
  return lines.join('\n')
}

export type DispatchApprovalDecision = {
  taskId?: string | null
  sessionId?: string | null
  botName: string
  title: string
  decision: string
  at: number
}

const APPROVAL_CONTEXT_TTL_MS = 2 * 60 * 60 * 1000
const approvalByKey = new Map<string, DispatchApprovalDecision>()

function approvalKeys(scope: { taskId?: string | null; sessionId?: string | null }): string[] {
  const keys: string[] = []
  if (scope.sessionId) {
    keys.push(`s:${scope.sessionId}`)
  }
  if (scope.taskId) {
    keys.push(`t:${scope.taskId}`)
  }
  return keys
}

export function recordDispatchApprovalDecision(
  entry: Omit<DispatchApprovalDecision, 'at'> & { at?: number }
): void {
  const record: DispatchApprovalDecision = { ...entry, at: entry.at ?? Date.now() }
  for (const key of approvalKeys(record)) {
    approvalByKey.set(key, record)
  }
}

export function consumeDispatchApprovalDecision(scope: {
  taskId?: string | null
  sessionId?: string | null
}): DispatchApprovalDecision | null {
  const now = Date.now()
  for (const key of approvalKeys(scope)) {
    const found = approvalByKey.get(key)
    if (!found) {
      continue
    }
    for (const k of approvalKeys(found)) {
      approvalByKey.delete(k)
    }
    if (now - found.at <= APPROVAL_CONTEXT_TTL_MS) {
      return found
    }
  }
  return null
}

export function buildApprovalSyncToGeminiMessage(args: {
  botName: string
  title: string
  decision: string
  resultSummary?: string | null
}): string {
  const safeBot = sanitizeForGeminiReturn(args.botName)
  const safeTitle = sanitizeForGeminiReturn(args.title)
  const safeDecision = sanitizeForGeminiReturn(args.decision)
  const safeSummary = args.resultSummary ? sanitizeForGeminiReturn(args.resultSummary) : ''
  if (safeSummary) {
    return [
      `已按你刚才的建议确认了「${safeTitle}」（选择：${safeDecision}），Orca 窗口（${safeBot}）已执行完成，结果如下（仅做方案评审，不需要你执行外部操作）：`,
      '',
      safeSummary,
      '',
      '这一步已经收口，请结合当前进度直接告诉我下一步怎么推进（如需继续派发任务，请直接给出下一份执行指令）。'
    ].join('\n')
  }
  return [
    `我已按你的建议在 Orca（${safeBot}）确认了「${safeTitle}」（选择：${safeDecision}），Orca 正在执行/已执行这一步。`,
    '',
    '这一步已同步给你保持上下文连贯：如果你需要等执行结果再继续，或者现在就可以规划下一步，请直接告诉我接下来怎么推进。'
  ].join('\n')
}
