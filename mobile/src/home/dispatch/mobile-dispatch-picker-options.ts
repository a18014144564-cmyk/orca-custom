import {
  resolveMobileDispatchHost,
  type DispatchPeerIdentity
} from '../../../../src/shared/dispatch/dispatch-host-route'
import type {
  DispatchTask,
  DispatchWindowRef,
  DispatchWindowStatus
} from '../../../../src/shared/dispatch/dispatch-model'
import {
  formatDispatchWindowShortTitle,
  upgradeDispatchWindowLabel
} from '../../../../src/shared/dispatch/dispatch-session-binding'
import {
  formatDispatchSubTabTitle,
  hasLiveDispatchChildWork,
  resolveDispatchLiveWindowStatus,
  type DispatchChatBotItemState
} from '../../../../src/shared/dispatch/dispatch-window-sync'
import { isDispatchWindowDoneSeen } from '../../../../src/shared/dispatch/dispatch-seen-windows'
import { agentTurnEndedUncleanly } from '../../../../src/shared/agent-status/lifecycle/agent-main-agent-verdict'
import { chatPaneKeySessionId } from '../../../../src/shared/agent-session/view/chat-pane-address'
import type { GeminiHubViewMode } from '../../../../src/shared/dispatch/dispatch-gemini-hub'
import type { PickerOption } from '../../components/sheets/PickerModal'
import type { HomeBotRow } from '../bots/home-bot-rows'
import type { HostWorktreeInfo } from '../../worktree/catalog/home-worktree-info'
import type { MobileDispatchTargetHost } from './use-mobile-dispatch-targets'
import type { MobileHubProbeStatus } from './use-mobile-gemini-hub-target'

type Translate = (key: string, fallback: string, vars?: Record<string, string | number>) => string

export function buildMobileSourcePickerOptions(args: {
  hosts: readonly MobileDispatchTargetHost[]
  hubMode: GeminiHubViewMode
  remoteHubHost: { hostId: string; label: string; loggedIn: boolean | null } | null
  probeByHostId: Readonly<Record<string, MobileHubProbeStatus>>
  t: Translate
}): PickerOption[] {
  const { hosts, hubMode, remoteHubHost, probeByHostId, t } = args
  const geminiWord = t('dispatch.stepGemini', 'Gemini')
  const items: PickerOption[] = hosts
    .filter((h) => h.connected)
    .map((h) => ({
      value: `hub:${h.id}`,
      label: `${h.label} ${geminiWord}`,
      subtitle: probeByHostId[h.id]?.loggedIn
        ? t('dispatch.hubSignedIn', 'signed in')
        : t('dispatch.hubSignedOut', 'signed out')
    }))
  items.push({ value: 'local', label: t('dispatch.hubLocalWebOption', 'Local Gemini web') })
  if (hubMode === 'remote') {
    items.push({ value: 'act:reload', label: t('dispatch.hubRefresh', 'Refresh') })
    if (remoteHubHost && remoteHubHost.loggedIn === false) {
      items.push({
        value: 'act:login',
        label: t('dispatch.remoteLoginBtn', 'Remote sign in to {{host}}', {
          host: remoteHubHost.label
        })
      })
    }
  } else {
    items.push(
      {
        value: 'act:bookmark',
        label: t('dispatch.bookmarkNotebookTitle', 'Save current Gemini notebook')
      },
      {
        value: 'act:external',
        label: t('dispatch.openInDefaultBrowser', 'Open in default browser')
      }
    )
  }
  return items
}

export function buildMobileTargetPickerOptions(
  activeTask: DispatchTask | null,
  t: Translate
): PickerOption[] {
  if (!activeTask) {
    return []
  }
  const items: PickerOption[] =
    activeTask.windows.length > 1
      ? activeTask.windows.map((win, idx) => ({ value: `win:${idx}`, label: win.label }))
      : []
  items.push(
    { value: 'act:replace', label: t('dispatch.switchBoundMenu', 'Switch bound window…') },
    { value: 'act:add', label: t('dispatch.addBoundMenu', 'Add sub-window…') },
    { value: 'act:compose', label: t('dispatch.manualComposeMenu', 'Compose dispatch…') }
  )
  return items
}

function compactMobileHostLabel(rawHostLabel: string, fallbackWinHost: string): string {
  const shortFallback = fallbackWinHost.trim()
  if (shortFallback && shortFallback.length <= 8 && !/^desktop-/i.test(shortFallback)) {
    return shortFallback
  }
  const clean = rawHostLabel.trim()
  if (/^desktop-/i.test(clean) || /^win/i.test(clean)) {
    return 'win'
  }
  return clean || shortFallback || 'host'
}

export function resolveMobileDispatchWindowLabel(
  task: DispatchTask,
  peers: readonly DispatchPeerIdentity[],
  t: Translate
): string {
  const win = task.windows[task.activeWindowIndex] ?? task.windows[0]
  if (!win) {
    return t('dispatch.noBoundWindow', 'No window bound yet')
  }
  const r = resolveMobileDispatchHost(win.hostRuntimeId, peers, win.hostLabel)
  const tail =
    formatDispatchSubTabTitle(win) || win.repoName || win.worktreeName || win.botName || win.label
  const hostTag =
    r.kind === 'unresolved'
      ? `${compactMobileHostLabel(r.hostLabel, win.hostLabel)}(${r.reason === 'legacy' ? '旧版' : '未连接'})`
      : compactMobileHostLabel(r.hostLabel, win.hostLabel)
  const closedTag = win.closed ? ' (已关闭)' : ''
  return `${hostTag} · ${tail}${task.windows.length > 1 ? ` (+${task.windows.length - 1})` : ''}${closedTag}`
}

export function resolveMobileDispatchWindowShortPill(
  task: DispatchTask | null,
  t: Translate
): string {
  const win = task ? (task.windows[task.activeWindowIndex] ?? task.windows[0]) : null
  if (!win) {
    return t('dispatch.chatTabShort', '聊天窗口')
  }
  const tail =
    formatDispatchSubTabTitle(win) || win.repoName || win.worktreeName || win.botName || '聊天'
  return task && task.windows.length > 1 ? `${tail} +${task.windows.length - 1}` : tail
}

const MAX_DISPLAY_HOSTNAME_LENGTH = 64

export function parseSafeExternalUrl(rawUrl: string): { url: string; hostname: string } | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    const hostname =
      parsed.hostname.length > MAX_DISPLAY_HOSTNAME_LENGTH
        ? `${parsed.hostname.slice(0, MAX_DISPLAY_HOSTNAME_LENGTH)}…`
        : parsed.hostname
    return { url: parsed.toString(), hostname }
  } catch {
    return null
  }
}

export function extractDispatchWindowShortTitle(win: DispatchWindowRef): string {
  return formatDispatchWindowShortTitle(win)
}

type LiveAgentSnapshot = {
  rawState: string
  title: string
  runningChildren: boolean
  waitingChildren: boolean
  unread: boolean | null
  activityStatus: string | null
  stateStartedAt: number | null
  uncleanEnd: boolean
}

export function enrichMobileDispatchTasksWithLiveAgents(
  tasks: readonly DispatchTask[],
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>,
  hostStates?: Readonly<Record<string, string>>,
  peers?: readonly DispatchPeerIdentity[],
  botRows?: readonly HomeBotRow[],
  botItemStateBySession?: ReadonlyMap<string, DispatchChatBotItemState>
): DispatchTask[] {
  const byPaneKey = new Map<string, LiveAgentSnapshot>()
  const bySessionId = new Map<string, LiveAgentSnapshot>()
  const childRunningByParent = new Set<string>()
  const childWaitingByParent = new Set<string>()
  const botWorkersBySession = new Map<string, { count: number; waiting: boolean }>()
  for (const row of botRows ?? []) {
    if (row.kind !== 'bot' || !row.chatWorkers) {
      continue
    }
    for (const [sid, w] of row.chatWorkers.entries()) {
      const prev = botWorkersBySession.get(sid)
      botWorkersBySession.set(sid, {
        count: (prev?.count ?? 0) + w.count,
        waiting: Boolean(prev?.waiting || w.waiting)
      })
    }
  }
  const authoritativeHosts = new Set<string>()
  for (const [hostId, info] of Object.entries(worktreeInfo)) {
    if (
      hostStates?.[hostId] === 'connected' &&
      !info.catalogUnavailable &&
      !info.staleCounts &&
      Array.isArray(info.agents)
    ) {
      authoritativeHosts.add(hostId)
    }
    for (const entry of info.agents ?? []) {
      const parent = entry.agent.parentPaneKey
      if (parent) {
        if (entry.agent.state === 'working') {
          childRunningByParent.add(parent)
        } else if (entry.agent.state === 'waiting' || entry.agent.state === 'blocked') {
          childWaitingByParent.add(parent)
        }
      }
      const childWork = hasLiveDispatchChildWork(entry.agent.children, entry.agent.subagents)
      const act = entry.agent.activity
      const item: LiveAgentSnapshot = {
        rawState: entry.agent.state,
        title:
          entry.agent.conversationName || entry.agent.displayName || entry.agent.taskTitle || '',
        runningChildren: childWork.running,
        waitingChildren: childWork.waiting,
        unread: act ? (act.listed ? act.unread : Boolean(act.unread)) : null,
        activityStatus: act && act.listed ? act.status : null,
        stateStartedAt:
          typeof entry.agent.stateStartedAt === 'number' ? entry.agent.stateStartedAt : null,
        uncleanEnd: Boolean(entry.agent.interrupted || agentTurnEndedUncleanly(entry.agent))
      }
      byPaneKey.set(entry.agent.paneKey, item)
      const sid = entry.agent.orcaSessionId || chatPaneKeySessionId(entry.agent.paneKey)
      if (sid) {
        bySessionId.set(sid, item)
      }
    }
  }
  if (
    byPaneKey.size === 0 &&
    authoritativeHosts.size === 0 &&
    botWorkersBySession.size === 0 &&
    (!botItemStateBySession || botItemStateBySession.size === 0)
  ) {
    return [...tasks]
  }
  return tasks.map((task) => {
    let changed = false
    const windows = task.windows.map((win) => {
      const sid =
        win.orcaSessionId ||
        win.botSessionId ||
        (win.paneKey ? chatPaneKeySessionId(win.paneKey) : null)
      const live =
        (win.paneKey ? byPaneKey.get(win.paneKey) : undefined) ??
        (sid ? bySessionId.get(sid) : undefined)
      const botWorkers = sid ? botWorkersBySession.get(sid) : undefined
      const botItemState = sid ? botItemStateBySession?.get(sid) : undefined
      const hasRunningWorkers =
        Boolean(live?.runningChildren) ||
        Boolean(win.paneKey && childRunningByParent.has(win.paneKey)) ||
        Boolean(botWorkers && botWorkers.count > 0)
      const hasWaitingWorkers =
        Boolean(live?.waitingChildren) ||
        Boolean(win.paneKey && childWaitingByParent.has(win.paneKey)) ||
        Boolean(botWorkers?.waiting)
      const seenDone = isDispatchWindowDoneSeen(win, live?.stateStartedAt ?? null)
      if (!live) {
        let nextClosed = win.closed
        if (win.kind === 'project' && (win.paneKey || win.orcaSessionId) && peers) {
          const resolved = resolveMobileDispatchHost(win.hostRuntimeId, peers, win.hostLabel)
          if (resolved.kind === 'peer' && authoritativeHosts.has(resolved.hostId)) {
            nextClosed = true
          }
        }
        const nextStatus: DispatchWindowStatus =
          hasWaitingWorkers || botItemState === 'needs_you' || botItemState === 'waiting-open'
            ? 'waiting'
            : hasRunningWorkers || botItemState === 'working'
              ? 'working'
              : nextClosed || (win.status === 'done' && seenDone)
                ? 'idle'
                : win.status
        if (Boolean(nextClosed) === Boolean(win.closed) && nextStatus === win.status) {
          return win
        }
        changed = true
        return { ...win, status: nextStatus, closed: nextClosed }
      }
      const nextStatus = resolveDispatchLiveWindowStatus({
        rawState: live.rawState,
        hasRunningWorkers,
        hasWaitingWorkers,
        unread: seenDone ? false : live.unread,
        activityStatus: live.activityStatus,
        botItemState,
        uncleanEnd: live.uncleanEnd
      })
      const nextLabel = upgradeDispatchWindowLabel(win, live.title)
      if (nextStatus === win.status && nextLabel === win.label && !win.closed) {
        return win
      }
      changed = true
      return { ...win, status: nextStatus, label: nextLabel, closed: undefined }
    })
    return changed ? { ...task, windows } : task
  })
}
