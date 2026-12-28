import {
  nativeChatSelectionText,
  shadowTreeSelection
} from '../../../../shared/native-chat/input/quotes/native-chat-quote-selection'

export const MANAGED_RECONNECT_COPY = '经营参谋服务正在重连，请稍后重试。'
export const MANAGED_RECONNECTING_COPY = '经营参谋服务正在重连，请稍候…'
export const MANAGED_RESTARTED_COPY = '经营参谋服务已完成重启，您可以继续提问。'
export const MANAGED_UNAVAILABLE_COPY = '经营参谋暂时不可用，请稍后重试。'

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
