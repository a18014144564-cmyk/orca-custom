import {
  resolveMobileDispatchHost,
  type DispatchPeerIdentity
} from '../../../../src/shared/dispatch/dispatch-host-route'
import {
  mapRawAgentStatus,
  type DispatchTask,
  type DispatchWindowRef,
  type DispatchWindowStatus
} from '../../../../src/shared/dispatch/dispatch-model'
import type { GeminiHubViewMode } from '../../../../src/shared/dispatch/dispatch-gemini-hub'
import type { PickerOption } from '../../components/sheets/PickerModal'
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
  const tail = win.repoName || win.worktreeName || win.botName || win.label
  const hostTag =
    r.kind === 'unresolved'
      ? `${r.hostLabel}(${r.reason === 'legacy' ? '旧版' : '未连接'})`
      : r.hostLabel
  const closedTag = win.closed ? ' (已关闭)' : ''
  return `${hostTag} / ${tail}${task.windows.length > 1 ? ` (+${task.windows.length - 1})` : ''}${closedTag}`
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
  const parts = win.label
    .split('·')
    .map((s) => s.trim())
    .filter(Boolean)
  const last = parts.at(-1)
  if (last && last !== win.hostLabel && last !== win.repoName && last !== win.worktreeName) {
    return last
  }
  return win.botName || win.repoName || win.worktreeName || win.agent || win.label
}

export function enrichMobileDispatchTasksWithLiveAgents(
  tasks: readonly DispatchTask[],
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>,
  hostStates?: Readonly<Record<string, string>>,
  peers?: readonly DispatchPeerIdentity[]
): DispatchTask[] {
  const byPaneKey = new Map<string, { status: DispatchWindowStatus; title: string }>()
  const bySessionId = new Map<string, { status: DispatchWindowStatus; title: string }>()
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
      const status = mapRawAgentStatus(entry.agent.state)
      const title =
        entry.agent.conversationName || entry.agent.displayName || entry.agent.taskTitle || ''
      const item = { status, title }
      byPaneKey.set(entry.agent.paneKey, item)
      const prefix = 'structured-agent-session-'
      if (entry.agent.paneKey.startsWith(prefix)) {
        const rest = entry.agent.paneKey.slice(prefix.length)
        const sid = rest.split(':')[0]
        if (sid) {
          bySessionId.set(sid, item)
        }
      }
    }
  }
  if (byPaneKey.size === 0 && authoritativeHosts.size === 0) {
    return [...tasks]
  }
  return tasks.map((task) => {
    let changed = false
    const windows = task.windows.map((win) => {
      const live =
        (win.paneKey ? byPaneKey.get(win.paneKey) : undefined) ??
        (win.orcaSessionId ? bySessionId.get(win.orcaSessionId) : undefined)
      if (!live) {
        let nextClosed = win.closed
        if (win.kind === 'project' && (win.paneKey || win.orcaSessionId) && peers) {
          const resolved = resolveMobileDispatchHost(win.hostRuntimeId, peers, win.hostLabel)
          if (resolved.kind === 'peer' && authoritativeHosts.has(resolved.hostId)) {
            nextClosed = true
          }
        }
        const nextStatus: DispatchWindowStatus = nextClosed ? 'idle' : win.status
        if (Boolean(nextClosed) === Boolean(win.closed) && nextStatus === win.status) {
          return win
        }
        changed = true
        return { ...win, status: nextStatus, closed: nextClosed }
      }
      const nextStatus = live.status
      const currentShort = extractDispatchWindowShortTitle(win)
      const isGeneric =
        currentShort === 'antigravity' ||
        currentShort.startsWith('子标签') ||
        currentShort.startsWith('Tab ') ||
        currentShort === 'Main' ||
        currentShort === '主窗口'
      const nextLabel =
        live.title && isGeneric
          ? [win.hostLabel, win.repoName || win.worktreeName, live.title]
              .filter(Boolean)
              .join(' · ')
          : win.label
      if (nextStatus === win.status && nextLabel === win.label && !win.closed) {
        return win
      }
      changed = true
      return { ...win, status: nextStatus, label: nextLabel, closed: undefined }
    })
    return changed ? { ...task, windows } : task
  })
}
