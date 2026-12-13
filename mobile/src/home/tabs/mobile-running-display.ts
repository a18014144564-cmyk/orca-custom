import {
  BOT_CREATED_STATUS_LABEL,
  isBotCreatedKickoff
} from '../../../../src/shared/bot-created-kickoff'
import { isOrchestrationDispatchedPrompt } from './mobile-running-filters'
import type { Translate } from '../../i18n/mobile-i18n'
import {
  getAgentRowPrimaryText,
  isOrcaDispatchPrompt
} from '../../../../src/shared/agent-status/presentation/agent-row-primary-text'
import { withoutNativeChatVisualDirectiveLines } from '../../../../src/shared/native-chat/visuals/native-chat-visual-directive'
import type { MobileRunningWindowItem as Item } from './mobile-running-tree'

export function isCompleted(item: Item) {
  return item.status === 'idle' && item.completedUnseen === true
}

function readable(text?: string | null) {
  if (!text) {
    return ''
  }
  const line = withoutNativeChatVisualDirectiveLines(text.slice(0, 2048))
    .replace(/^─+\s*From:[^\n]*\n/i, '')
    .trim()
  const marker = line.search(
    /(?:^|[\s,，·{"])(?:orcaTabId|orcaPaneId|paneKey|toolInput|shell|exec_command|command|cmd|powershell|bash)["']?\s*[:=]|(?:[a-z]:[\\/]+windows[\\/]+|(?:powershell|pwsh|cmd)\.exe\b)|^\s*(?:\{["']|```|[$>]\s)/i
  )
  return (marker < 0 ? line : line.slice(0, marker).replace(/[\s,，·]+$/, ''))
    .replace(/\s+/g, ' ')
    .trim()
}

export function runningQuestion(item: Item) {
  if (item.botRow?.kind === 'bot' && item.botRow.pendingItemCount) {
    return ''
  }
  const raw = item.agentRow?.entry.agent.prompt ?? item.homePrompt
  if (
    !raw ||
    raw === BOT_CREATED_STATUS_LABEL ||
    isBotCreatedKickoff(raw) ||
    isOrchestrationDispatchedPrompt(raw) ||
    isOrcaDispatchPrompt(raw)
  ) {
    return ''
  }
  return readable(getAgentRowPrimaryText({ prompt: raw }))
}

export function runningTitle(item: Item, t: Translate) {
  if (item.botRow?.kind === 'bot' && item.botRow.pendingItemCount) {
    return t('bots.items.tab', 'Items') + ' · ' + item.botRow.pendingItemCount
  }
  const agent = item.agentRow?.entry.agent
  if (!agent && item.kind === 'bot') {
    return t('bots.chats.home', 'Home Chat')
  }
  if (item.kind === 'team') {
    return readable(item.title) || t('tasks.options.team', 'Team')
  }
  const candidates = [item.tabTitle, agent?.conversationName, agent?.displayName, agent?.taskTitle]
  const name = candidates
    .map(readable)
    .find((label) => label && !(item.kind === 'bot' && label === item.subtitle))
  return name || t('chat.mcp.source.session', 'Session')
}

export function runningDeviceId(item: Item) {
  return JSON.stringify([
    item.hostId,
    item.agentRow?.entry.executionHost?.id ?? item.botRow?.executionHost ?? 'local'
  ])
}

export function runningGroupName(item: Item) {
  return item.botRow?.title || item.subtitle || item.title
}

export function directRunningTarget(items: readonly Item[]): Item | undefined {
  const active = items.filter((i) => i.status !== 'idle')
  const asks = active.filter((i) => i.status === 'attention')
  if (asks.length === 1) {
    return asks[0]
  }
  return active.length === 1 ? active[0] : undefined
}
