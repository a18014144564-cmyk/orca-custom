import type { StructuredChatTabNames } from '@/runtime/native-chat/naming/structured-chat-tab-name'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import { isExcludedProjectSession } from './sidebar-codex-bot-filter'
import type { ArchivedCodexThread } from './sidebar-codex-thread-archive'
import type { CodexRecentRow } from './sidebar-codex-types'

type ProjectChat = ArchivedCodexThread & { userNamed: boolean; savedName: string | null }

export function projectChatTabs(
  names?: StructuredChatTabNames,
  excluded: ReadonlySet<string> = new Set()
): Map<string, ProjectChat> {
  const chats = new Map<string, ProjectChat>()
  for (const [tab, name] of names ?? []) {
    const { owner, sessionId, savedName } = name
    if (
      !owner ||
      !sessionId ||
      tab.contentType !== 'agent-session' ||
      isExcludedProjectSession(sessionId, excluded, owner)
    ) {
      continue
    }
    chats.set(JSON.stringify([owner, sessionId]), {
      key: `thread:${chatPaneKey(sessionId)}`,
      title: savedName || tab.generatedLabel?.trim() || tab.label,
      savedName,
      userNamed: Boolean(name.userNamed || tab.customLabel?.trim()),
      projectName: '',
      worktreeId: tab.worktreeId,
      hostId: owner,
      sessionId,
      agentType: tab.agentSessionAgent ?? null,
      timestamp: tab.lastFocusedAt ?? tab.createdAt
    })
  }
  return chats
}

export function projectThreadTitle(row: CodexRecentRow, locale: string): string {
  if (row.userNamed || row.thread?.tab.customTitle) {
    return row.title
  }
  if (locale.startsWith('zh') && /^(?:chat|new chat|conversation)$/i.test(row.title.trim())) {
    return '对话'
  }
  return row.title
}
