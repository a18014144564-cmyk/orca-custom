import type { AgentPaneThread } from '@/components/activity/threads/activity-thread-types'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import {
  getAgentRowPrimaryText,
  isOrcaDispatchPrompt
} from '../../../../../shared/agent-status/presentation/agent-row-primary-text'
import {
  BOT_CREATED_STATUS_LABEL,
  isBotCreatedKickoff
} from '../../../../../shared/bot-created-kickoff'
import { withoutNativeChatVisualDirectiveLines } from '../../../../../shared/native-chat/visuals/native-chat-visual-directive'
import { isDesktopOrchestrationDispatchedPrompt } from './sidebar-running-filters'

const RAW_NOISE_MARKER_RE =
  /(?:^|[\s,\uff0c·{"])(?:orcaTabId|orcaPaneId|paneKey|toolInput|shell|exec_command|command|cmd|powershell|bash)["']?\s*[:=]|(?:[a-z]:[\\/]+windows[\\/]+|(?:powershell|pwsh|cmd)\.exe\b)|^\s*(?:\{["']|```|[$>]\s)/i

function toReadablePrompt(text: string | null | undefined): string {
  if (!text) {
    return ''
  }
  const line = withoutNativeChatVisualDirectiveLines(text.slice(0, 2048))
    .replace(/^\u2500+\s*From:[^\n]*\n/i, '')
    .trim()
  const marker = line.search(RAW_NOISE_MARKER_RE)
  return (marker < 0 ? line : line.slice(0, marker).replace(/[\s,\uff0c·]+$/, ''))
    .replace(/\s+/g, ' ')
    .trim()
}

/** Extracts a clean, user-facing latest question from a raw prompt (mirrors mobile `runningQuestion`). */
export function resolveDesktopRunningQuestion(rawPrompt: string | null | undefined): string {
  if (
    !rawPrompt ||
    rawPrompt === BOT_CREATED_STATUS_LABEL ||
    isBotCreatedKickoff(rawPrompt) ||
    isDesktopOrchestrationDispatchedPrompt(rawPrompt) ||
    isOrcaDispatchPrompt(rawPrompt)
  ) {
    return ''
  }
  return toReadablePrompt(getAgentRowPrimaryText({ prompt: rawPrompt }))
}

export function resolveDesktopThreadQuestion(
  thread: AgentPaneThread,
  agentStatusByPaneKey: ReadonlyMap<string, AgentStatusEntry>
): string {
  const candidates = [
    thread.currentAgentEntry?.prompt,
    thread.paneEntry?.prompt,
    agentStatusByPaneKey.get(thread.paneKey)?.prompt,
    thread.latestEvent?.entry.prompt
  ]
  for (const candidate of candidates) {
    const cleaned = resolveDesktopRunningQuestion(candidate)
    if (cleaned) {
      return cleaned
    }
  }
  return ''
}
