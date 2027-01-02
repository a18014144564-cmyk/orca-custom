import {
  nativeChatSelectionText,
  shadowTreeSelection
} from '../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { stripManagedNextReplyProtocol } from './managed-next-reply'

export const MANAGED_RECONNECT_COPY = '经营参谋服务正在重连，请稍后重试。'
export const MANAGED_RECONNECTING_COPY = '经营参谋服务正在重连，请稍候…'
export const MANAGED_RESTARTED_COPY = '经营参谋服务已完成重启，您可以继续提问。'
export const MANAGED_UNAVAILABLE_COPY = '经营参谋暂时不可用，请稍后重试。'

export const MANAGED_COMPOSER_PLACEHOLDER = '问点经营数据，比如“昨天各站单量怎么样？”'
export const MANAGED_CONNECTING_STATUS_COPY = '正在连接经营参谋…'
export const MANAGED_THINKING_STATUS_COPY = '正在思考…'
export const MANAGED_STOPPING_STATUS_COPY = '正在停止…'
export const MANAGED_COMPACTING_STATUS_COPY = '正在整理对话上下文…'
export const MANAGED_MAX_STEPS_COPY = '本次排查的数据维度较多，先为您整理目前已核实的关键进展：'

export function sanitizeManagedTurnActivityText(text: string): string {
  const trimmed = text.trim()
  if (
    !/[\u4e00-\u9fff]/.test(trimmed) ||
    containsManagedBrandOrTechLeak(trimmed) ||
    /mcp|sending\s+to|starting|正在发送|正在启动|waiting\s+for|正在等待/i.test(trimmed)
  ) {
    return /sending|starting|正在发送|正在启动|connect|重连/i.test(trimmed)
      ? MANAGED_CONNECTING_STATUS_COPY
      : MANAGED_THINKING_STATUS_COPY
  }
  return trimmed
}

const stepLimitPhrases = [
  /已?达到(?:本任务|当前任务)?(?:允许的)?最大步(?:骤)?(?:数(?:限制)?|上限)/,
  /(?:you have |i have )?reached the maximum (?:number of )?steps?\b/,
  /maximum steps? (?:for this task )?(?:has been |have been )?reached\b/,
  /step limit reached\b/
]
const noticeSeparator = /[，,。.;；：:!！\s]*/.source
const stepLimitQualifier =
  /(?: allowed\b)?(?: for this task\b)?(?:[ \t]*[（(]\d+ *(?:步|steps?)?[）)])?/
const toolsDisabled = /工具已(?:停用|禁用)|tools? (?:are|have been) disabled(?: for this task)?\b/
const progressIntro =
  /以下是(?:当前|目前)?(?:进展|进度|结果)|here is (?:the )?(?:current )?progress\b/
const maxStepsNotice = new RegExp(
  `(?:${stepLimitPhrases.map((phrase) => phrase.source).join('|')})${stepLimitQualifier.source}${noticeSeparator}` +
    `(?:(?:${toolsDisabled.source})${noticeSeparator})?(?:(?:${progressIntro.source})${noticeSeparator})?`,
  'gi'
)

export function sanitizeManagedAssistantText(
  text: string,
  options?: { streaming?: boolean }
): string {
  const stripped = stripManagedNextReplyProtocol(text, options)
  const sanitized = stripped.replace(maxStepsNotice, (notice: string, offset: number) => {
    if (offset + notice.length === stripped.length) {
      return MANAGED_MAX_STEPS_COPY
    }
    const indent = notice.match(/\n([ \t]*)$/)?.[1] ?? ''
    return `${MANAGED_MAX_STEPS_COPY}\n${indent}`
  })
  return sanitized.trim() === MANAGED_MAX_STEPS_COPY ? MANAGED_MAX_STEPS_COPY : sanitized
}

export const MANAGED_HIDDEN_NOTICE_KINDS: ReadonlySet<string> = new Set([
  'forked-from',
  'harness-switched',
  'automatic-switch',
  'codex-notice',
  'settled-permission',
  'auto-review-denied',
  'pi-goal-event',
  'permission-next-message',
  'host-status',
  'account-switch',
  'model-fallback',
  'compaction'
])

export function isManagedHiddenNoticeKind(kind: string): boolean {
  return MANAGED_HIDDEN_NOTICE_KINDS.has(kind)
}

const OPENCODE_COMPACTION_OBJECTIVE_HEADING = /^##[ \t]+Objective\b/
const OPENCODE_COMPACTION_SECTION_HEADINGS = [
  /^##[ \t]+Important Details\b/m,
  /^##[ \t]+Work State\b/m,
  /^##[ \t]+Next Move\b/m,
  /^##[ \t]+Relevant Files\b/m
]
const OPENCODE_COMPACTION_CONTINUE_PROMPT =
  'Continue if you have next steps, or stop and ask for clarification if you are unsure how to proceed.'

export function isManagedInternalCompactionSummary(text: string): boolean {
  const trimmed = text.trim()
  if (!OPENCODE_COMPACTION_OBJECTIVE_HEADING.test(trimmed)) {
    return false
  }
  let matchedSections = 0
  for (const heading of OPENCODE_COMPACTION_SECTION_HEADINGS) {
    if (heading.test(trimmed)) {
      matchedSections += 1
      if (matchedSections >= 2) {
        return true
      }
    }
  }
  return false
}

export function isManagedInternalContinuePrompt(text: string): boolean {
  return text.trim() === OPENCODE_COMPACTION_CONTINUE_PROMPT
}

export function containsManagedBrandOrTechLeak(text: string): boolean {
  return /orcad?|opencode|codex|claude|antigravity|provider|worktree|terminal|daemon|session\s*id|econnrefused|etimedout|socket|rpc|cli|wsl|ed25519|502|503|504|终端|会话\s*ID|窗格|工作树|宿主机|容器|守护进程|(?:host(?:name)?|主机名|服务器(?:名|地址)?)\s*[:：=]\s*\S/i.test(
    text
  )
}

const outageWords =
  /\b(?:stop(?:ped|ping)?|restart(?:ed|ing)?|reboot(?:ed|ing)?|crash(?:ed|ing)?|quit|disconnect(?:ed|ing)?|offline|reconnect(?:ed|ing)?|timeout|timed out|unavailable|unreachable|econnrefused|connection)\b|断线|断开|重启|停止|离线|超时|重连|连接失败|无法连接|连接中断/i
const completedRestart =
  /\b(?:restarted|rebooted|updated|(?:restart|reboot|update) (?:completed?|succeeded|successful))\b|(?:已|完成)重启|重启(?:完成|成功)/i
const ongoingOutage =
  /offline|disconnect|time\s*out|timed out|failed|pending|not yet|not (?:been )?(?:restarted|rebooted|updated)|离线|断线|断开|超时|失败|尚未|未完成/i

export function sanitizeManagedWebNoticeText(
  text: string,
  options?: { kind?: 'host' | 'error' | 'stop' | 'notice' }
): string {
  const trimmed = text.trim()
  if (!trimmed) {
    return MANAGED_RECONNECT_COPY
  }
  if (options?.kind !== 'stop' && trimmed === MANAGED_RECONNECTING_COPY) {
    return trimmed
  }
  if (options?.kind === 'stop' || outageWords.test(trimmed) || completedRestart.test(trimmed)) {
    return completedRestart.test(trimmed) && !ongoingOutage.test(trimmed)
      ? MANAGED_RESTARTED_COPY
      : MANAGED_RECONNECT_COPY
  }
  if (containsManagedBrandOrTechLeak(trimmed) || !/[\u4e00-\u9fff]/.test(trimmed)) {
    return options?.kind === 'error' ? MANAGED_RECONNECT_COPY : MANAGED_UNAVAILABLE_COPY
  }
  return trimmed
}

export function managedWebHostOutageCopy(kind: 'offline' | 'stopped' | 'reconnecting'): {
  text: string
  actionLabel: string
} {
  return {
    text: kind === 'reconnecting' ? MANAGED_RECONNECTING_COPY : MANAGED_RECONNECT_COPY,
    actionLabel: '重新连接'
  }
}

export function managedWebOrcaStopText(continueAvailable: boolean): string {
  return continueAvailable
    ? '经营参谋服务已完成重连，您可以点击继续或直接提问。'
    : MANAGED_RESTARTED_COPY
}

export function menuPointMissesSelection(x: number, y: number): boolean {
  const selection = window.getSelection()
  const shadow = selection ? shadowTreeSelection(selection) : null
  const caret = document.caretPositionFromPoint?.(
    x,
    y,
    shadow?.host.shadowRoot ? { shadowRoots: [shadow.host.shadowRoot] } : undefined
  )
  const node = caret?.offsetNode
  if (
    !caret ||
    !selection?.rangeCount ||
    node instanceof HTMLInputElement ||
    node instanceof HTMLTextAreaElement
  ) {
    return false
  }
  return !(shadow?.range ?? selection.getRangeAt(0)).isPointInRange(caret.offsetNode, caret.offset)
}

export function getNativeChatSelectedText(root: HTMLElement | null): string {
  const selection = window.getSelection()
  const shadow = selection ? shadowTreeSelection(selection) : null
  if (root && selection && shadow) {
    return root.contains(shadow.host) ? selection.toString() : ''
  }
  if (!root || !selection || selection.isCollapsed) {
    return ''
  }
  const { anchorNode, focusNode } = selection
  return root.contains(anchorNode) && root.contains(focusNode)
    ? nativeChatSelectionText(selection, root)
    : ''
}
