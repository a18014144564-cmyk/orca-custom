import { chatPaneKey, chatPaneKeySessionId } from '../agent-session/view/chat-pane-address'
import type { DispatchTask, DispatchWindowRef } from './dispatch-model'
import {
  formatDispatchWindowShortTitle,
  isGenericDispatchWindowTitle
} from './dispatch-session-binding'

export type DispatchBoundWindowIndex = {
  paneKeys: ReadonlySet<string>
  sessionIds: ReadonlySet<string>
  legacyBotHomeIds: ReadonlySet<string>
  boundBotIds: ReadonlySet<string>
}

export function collectDispatchBoundWindowIndex(
  tasks: readonly DispatchTask[]
): DispatchBoundWindowIndex {
  const paneKeys = new Set<string>()
  const sessionIds = new Set<string>()
  const legacyBotHomeIds = new Set<string>()
  const boundBotIds = new Set<string>()
  for (const task of tasks) {
    for (const win of task.windows) {
      if (win.closed) {
        continue
      }
      if (win.kind === 'bot' && win.botId) {
        boundBotIds.add(win.botId)
      }
      if (win.paneKey) {
        paneKeys.add(win.paneKey)
        const fromPane = chatPaneKeySessionId(win.paneKey)
        if (fromPane) {
          sessionIds.add(fromPane)
        }
      }
      if (win.orcaSessionId) {
        sessionIds.add(win.orcaSessionId)
        paneKeys.add(chatPaneKey(win.orcaSessionId))
      }
      if (win.botSessionId) {
        sessionIds.add(win.botSessionId)
        paneKeys.add(chatPaneKey(win.botSessionId))
      }
      if (win.kind === 'bot' && win.botId && !win.botSessionId && !win.orcaSessionId) {
        legacyBotHomeIds.add(win.botId)
      }
    }
  }
  return { paneKeys, sessionIds, legacyBotHomeIds, boundBotIds }
}

export function isDispatchBoundPaneOrSession(
  bound: DispatchBoundWindowIndex | undefined,
  paneKey?: string | null,
  sessionId?: string | null
): boolean {
  if (!bound) {
    return false
  }
  if (paneKey && bound.paneKeys.has(paneKey)) {
    return true
  }
  const sid = sessionId || (paneKey ? chatPaneKeySessionId(paneKey) : null)
  return Boolean(sid && bound.sessionIds.has(sid))
}

export function isDispatchBoundBotHome(
  bound: DispatchBoundWindowIndex | undefined,
  botId?: string | null,
  chatSessionId?: string | null,
  matchAnyBoundBot = false
): boolean {
  if (!bound) {
    return false
  }
  if (
    chatSessionId &&
    (bound.sessionIds.has(chatSessionId) || bound.paneKeys.has(chatPaneKey(chatSessionId)))
  ) {
    return true
  }
  if (matchAnyBoundBot && botId && bound.boundBotIds.has(botId)) {
    return true
  }
  return Boolean(botId && bound.legacyBotHomeIds.has(botId))
}

const GENERIC_SUBTAB_TAIL_RE = /^(子对话|新子对话|new chat|untitled|bot)$/i

export function applyDispatchWindowCustomTitle(win: DispatchWindowRef, nextTitle: string): string {
  const title = nextTitle.trim()
  if (!title) {
    return win.label
  }
  const owner = win.kind === 'bot' ? win.botName || 'Bot' : win.repoName || win.worktreeName
  return [win.hostLabel, owner, title].filter(Boolean).join(' · ')
}

/** Displays the chat's own custom/live name directly on the right sub-tab pill when available. */
export function formatDispatchSubTabTitle(
  win: Pick<
    DispatchWindowRef,
    'kind' | 'hostLabel' | 'repoName' | 'worktreeName' | 'botName' | 'agent' | 'label'
  >
): string {
  const parts = win.label
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean)
  const last = parts.at(-1) ?? ''
  const owner = win.kind === 'bot' ? win.botName : win.repoName || win.worktreeName
  const isCustomOrLive =
    Boolean(last) &&
    last !== win.hostLabel &&
    last !== owner &&
    last !== (win.botName ? `Bot ${win.botName}` : '') &&
    !isGenericDispatchWindowTitle(last) &&
    !GENERIC_SUBTAB_TAIL_RE.test(last)
  if (isCustomOrLive) {
    return last
  }
  return formatDispatchWindowShortTitle(win)
}

export type DispatchNeedsYouItemLike = {
  status: string
  chat: { id: string; kind: string }
}

/** Keeps only `needs_you` Bot items belonging to the currently bound Dispatch chat session. */
export function filterDispatchBotNeedsYouItems<T extends DispatchNeedsYouItemLike>(
  items: readonly T[],
  scope: { sessionId?: string | null; botHomeSessionId?: string | null }
): T[] {
  const sessionId = scope.sessionId?.trim() || null
  const botHomeSessionId = scope.botHomeSessionId?.trim() || null
  const isHomeScope = Boolean(!sessionId || (botHomeSessionId && sessionId === botHomeSessionId))
  return items.filter((item) => {
    if (item.status !== 'needs_you') {
      return false
    }
    if (sessionId && item.chat.id === sessionId) {
      return true
    }
    return isHomeScope && item.chat.kind === 'home'
  })
}
