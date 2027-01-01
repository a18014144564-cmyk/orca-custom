import { useSyncExternalStore } from 'react'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { appStoreActions } from '@/store/actions'
import { callFengshenRpc, getActiveManagedRuntimeBinding } from './fengshen-rpc-client'
import { setActiveGuanlanModelTier } from './GuanlanModelTierSelect'
import {
  bindSessionProjectAction,
  getManagedProjectsStoreSnapshot,
  recordSessionProjectBinding,
  removeSessionProjectBindingLocally,
  setPendingProjectId
} from './managed-projects-store'

export const GUANLAN_MODEL_TIERS = [
  { value: 'tenant/guanlan-auto', label: '自动' },
  { value: 'tenant/guanlan-simple', label: '简单' },
  { value: 'tenant/guanlan-pro', label: '高级' },
  { value: 'tenant/guanlan-ultra', label: '旗舰' }
] as const

export type GuanlanModelTierValue = (typeof GUANLAN_MODEL_TIERS)[number]['value']

export const DEFAULT_GUANLAN_MODEL_TIER: GuanlanModelTierValue = 'tenant/guanlan-auto'

export type ManagedChatSessionEntry = {
  sessionId: string
  title: string
  createdAt: number
  initialPrompt?: string
  kind?: 'advisor' | 'collection_diagnosis'
  filePath?: string
  agent?: string
  vaultSessionId?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object'
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export type ManagedChatSessionGroup<T> = {
  key: 'today' | 'yesterday' | 'earlier'
  label: '今天' | '昨天' | '更早'
  items: T[]
}

export function groupChatSessionsByRecency<T extends { createdAt: number }>(
  sessions: readonly T[],
  nowMs = Date.now()
): ManagedChatSessionGroup<T>[] {
  const localDate = new Date(nowMs)
  const todayStart = localDate.setHours(0, 0, 0, 0)
  localDate.setDate(localDate.getDate() - 1)
  const yesterdayStart = localDate.setHours(0, 0, 0, 0)
  const todayGroup: ManagedChatSessionGroup<T> = { key: 'today', label: '今天', items: [] }
  const yesterdayGroup: ManagedChatSessionGroup<T> = { key: 'yesterday', label: '昨天', items: [] }
  const earlierGroup: ManagedChatSessionGroup<T> = { key: 'earlier', label: '更早', items: [] }
  const sortedSessions = [...sessions].sort((a, b) => b.createdAt - a.createdAt)
  for (const session of sortedSessions) {
    const group =
      session.createdAt >= todayStart
        ? todayGroup
        : session.createdAt >= yesterdayStart
          ? yesterdayGroup
          : earlierGroup
    group.items.push(session)
  }
  return [todayGroup, yesterdayGroup, earlierGroup].filter(({ items }) => items.length > 0)
}

type ManagedChatStoreState = {
  sessions: ManagedChatSessionEntry[]
  activeSessionId: string | null
  creating: boolean
  historyLoaded: boolean
  historySettled: boolean
  historyLoadFailed: boolean
  error: string | null
}

const STORAGE_KEY = 'orca.managedChatSessions'

function readStoredSessions(): ManagedChatSessionEntry[] {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed
      .filter(
        (item): item is ManagedChatSessionEntry =>
          isRecord(item) &&
          nonEmptyString(item.sessionId) &&
          typeof item.title === 'string' &&
          (item.kind === undefined ||
            item.kind === 'advisor' ||
            item.kind === 'collection_diagnosis')
      )
      .map((item) => {
        const entry: ManagedChatSessionEntry = {
          sessionId: item.sessionId,
          title: item.title,
          createdAt: item.createdAt,
          ...(nonEmptyString(item.initialPrompt) ? { initialPrompt: item.initialPrompt } : {}),
          ...(item.kind ? { kind: item.kind } : {})
        }
        if (nonEmptyString(item.filePath)) {
          entry.filePath = item.filePath
        }
        if (nonEmptyString(item.agent)) {
          entry.agent = item.agent
        }
        if (nonEmptyString(item.vaultSessionId)) {
          entry.vaultSessionId = item.vaultSessionId
        }
        return entry
      })
  } catch {
    return []
  }
}

function persistSessions(sessions: readonly ManagedChatSessionEntry[]): void {
  try {
    const recentSessions = sessions.slice(0, 30).map((session) => {
      const stored: ManagedChatSessionEntry = {
        sessionId: session.sessionId,
        title: session.title,
        createdAt: session.createdAt,
        kind: session.kind
      }
      if (nonEmptyString(session.filePath)) {
        stored.filePath = session.filePath
      }
      if (nonEmptyString(session.agent)) {
        stored.agent = session.agent
      }
      if (nonEmptyString(session.vaultSessionId)) {
        stored.vaultSessionId = session.vaultSessionId
      }
      return stored
    })
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(recentSessions))
  } catch {
    // Ignore storage restrictions.
  }
}

function createInitialState(): ManagedChatStoreState {
  return {
    sessions: [],
    activeSessionId: null,
    creating: false,
    historyLoaded: false,
    historySettled: false,
    historyLoadFailed: false,
    error: null
  }
}

let state: ManagedChatStoreState = {
  ...createInitialState(),
  sessions: typeof window !== 'undefined' ? readStoredSessions() : []
}
let historyGeneration = 0

export function resetManagedChatStoreForTest(override?: Partial<ManagedChatStoreState>): void {
  historyGeneration += 1
  setState(() => ({ ...createInitialState(), ...override }))
}

const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function setState(updater: (prev: ManagedChatStoreState) => ManagedChatStoreState): void {
  state = updater(state)
  emit()
}

export function subscribeManagedChatStore(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getManagedChatStoreSnapshot(): ManagedChatStoreState {
  return state
}

export function useManagedChatStore<T = ManagedChatStoreState>(
  selector?: (state: ManagedChatStoreState) => T
): T {
  return useSyncExternalStore(
    subscribeManagedChatStore,
    () =>
      selector
        ? selector(getManagedChatStoreSnapshot())
        : (getManagedChatStoreSnapshot() as unknown as T),
    () =>
      selector
        ? selector(getManagedChatStoreSnapshot())
        : (getManagedChatStoreSnapshot() as unknown as T)
  )
}

export function selectManagedChatSession(sessionId: string | null): void {
  setState((prev) => ({ ...prev, activeSessionId: sessionId, error: null }))
  appStoreActions.setActiveView('terminal')
}

export function resetToNewManagedChat(): void {
  setPendingProjectId(null)
  selectManagedChatSession(null)
}

export function startCollectionDiagnosisChat(options?: {
  title?: string
}): ManagedChatSessionEntry {
  const entry: ManagedChatSessionEntry = {
    sessionId: `diag-${createNonSecureContextUuid()}`,
    title: options?.title?.trim() || '数据采集诊断',
    createdAt: Date.now(),
    kind: 'collection_diagnosis'
  }
  setState((prev) => {
    const sessions = [entry, ...prev.sessions]
    persistSessions(sessions)
    return { ...prev, sessions, activeSessionId: entry.sessionId, error: null }
  })
  appStoreActions.setActiveView('terminal')
  return entry
}

export async function startNewManagedAdvisorChat(options?: {
  title?: string
  prompt?: string
  model?: string
  projectId?: string | null
}): Promise<ManagedChatSessionEntry | null> {
  const { pendingProjectId, projects } = getManagedProjectsStoreSnapshot()
  const effectiveProjectId = options?.projectId !== undefined ? options.projectId : pendingProjectId
  const projectId =
    effectiveProjectId &&
    (projects.some((project) => project.projectId === effectiveProjectId) ||
      /^proj_[a-z\d_-]+$/i.test(effectiveProjectId))
      ? effectiveProjectId
      : null
  const worktreeSelector = projectId ? `path:projects/${projectId}` : FLOATING_TERMINAL_WORKTREE_ID
  const binding = getActiveManagedRuntimeBinding()
  if (!binding) {
    setState((prev) => ({
      ...prev,
      error: '当前登录会话已断开，请重新登录后再发起对话。'
    }))
    return null
  }
  appStoreActions.setActiveView('terminal')
  setState((prev) => ({ ...prev, creating: true, error: null }))
  try {
    const { startStructuredAgentLaunch } =
      await import('@/lib/agent-session/launch/structured-agent-session-launch')
    const trimmedPrompt = options?.prompt?.trim()
    const selectedModel = options?.model?.trim() || DEFAULT_GUANLAN_MODEL_TIER
    setActiveGuanlanModelTier(selectedModel)
    const launch = startStructuredAgentLaunch(worktreeSelector, 'opencode', {
      requestId: createNonSecureContextUuid(),
      executionHostId: binding.executionHostId,
      activate: true,
      launchOptions: { model: selectedModel },
      ...(trimmedPrompt
        ? {
            prompt: trimmedPrompt,
            promptDelivery: 'submit-after-ready' as const
          }
        : {})
    })
    if (projectId) {
      recordSessionProjectBinding(launch.sessionId, projectId)
      void bindSessionProjectAction(launch.sessionId, projectId).catch(() => {})
    }
    if (getManagedProjectsStoreSnapshot().pendingProjectId === pendingProjectId) {
      setPendingProjectId(null)
    }
    const cleanTitle = options?.title?.trim().slice(0, 32)
    const entry: ManagedChatSessionEntry = {
      sessionId: launch.sessionId,
      title: cleanTitle || trimmedPrompt?.slice(0, 20) || `参谋对话 ${state.sessions.length + 1}`,
      createdAt: Date.now(),
      ...(trimmedPrompt ? { initialPrompt: trimmedPrompt } : {})
    }
    setState((prev) => {
      const nextSessions = [entry, ...prev.sessions.filter((s) => s.sessionId !== entry.sessionId)]
      persistSessions(nextSessions)
      return {
        ...prev,
        sessions: nextSessions,
        activeSessionId: entry.sessionId,
        creating: false,
        error: null
      }
    })
    return entry
  } catch {
    setState((prev) => ({
      ...prev,
      creating: false,
      error: '创建参谋对话失败，请稍后重试。'
    }))
    return null
  }
}

function parseVaultSessions(raw: unknown): ManagedChatSessionEntry[] {
  const rows = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.sessions)
      ? raw.sessions
      : []
  const parsed: ManagedChatSessionEntry[] = []
  for (const row of rows) {
    if (!isRecord(row)) {
      continue
    }
    const structured = isRecord(row.structuredSession) ? row.structuredSession : null
    const sid =
      (structured && nonEmptyString(structured.sessionId) ? structured.sessionId : '') ||
      (nonEmptyString(row.sessionId) ? row.sessionId : '')
    if (!sid) {
      continue
    }
    const title =
      (typeof row.title === 'string' && row.title.trim()) ||
      (typeof row.firstUserMessage === 'string' && row.firstUserMessage.trim().slice(0, 28)) ||
      '历史参谋对话'
    const createdAt = typeof row.updatedAt === 'number' ? row.updatedAt : Date.now()
    const entry: ManagedChatSessionEntry = { sessionId: sid, title, createdAt }
    if (nonEmptyString(row.filePath)) {
      entry.filePath = row.filePath
    }
    if (nonEmptyString(row.agent)) {
      entry.agent = row.agent
    }
    if (nonEmptyString(row.sessionId)) {
      entry.vaultSessionId = row.sessionId
    }
    parsed.push(entry)
  }
  return parsed
}

export async function refreshManagedChatHistory(): Promise<void> {
  if (state.historyLoaded) {
    return
  }
  const generation = historyGeneration
  setState((prev) => ({ ...prev, historyLoaded: true }))
  try {
    const raw = await callFengshenRpc<unknown>('aiVault.listSessions', {}, 10_000)
    if (generation !== historyGeneration) {
      return
    }
    const parsed = parseVaultSessions(raw)
    setState((prev) => {
      const settled = { ...prev, historySettled: true, historyLoadFailed: false }
      if (parsed.length === 0) {
        return settled
      }
      const parsedById = new Map(parsed.map((item) => [item.sessionId, item] as const))
      const byId = new Map<string, ManagedChatSessionEntry>()
      for (const item of [...prev.sessions, ...parsed]) {
        if (byId.has(item.sessionId)) {
          continue
        }
        const merged: ManagedChatSessionEntry = { ...item }
        const server = parsedById.get(item.sessionId)
        if (server) {
          if (!merged.filePath && server.filePath) {
            merged.filePath = server.filePath
          }
          if (!merged.agent && server.agent) {
            merged.agent = server.agent
          }
          if (!merged.vaultSessionId && server.vaultSessionId) {
            merged.vaultSessionId = server.vaultSessionId
          }
        }
        byId.set(item.sessionId, merged)
      }
      const sessions = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
      persistSessions(sessions)
      return { ...settled, sessions }
    })
  } catch {
    if (generation === historyGeneration) {
      setState((prev) => ({ ...prev, historySettled: true, historyLoadFailed: true }))
    }
  }
}

export async function deleteManagedChatSession(
  sessionId: string
): Promise<{ ok: boolean; error?: string }> {
  const target = state.sessions.find((s) => s.sessionId === sessionId)
  if (!target) {
    removeSessionProjectBindingLocally(sessionId)
    return { ok: true }
  }

  function removeSessionLocally(id: string): void {
    setState((prev) => {
      const nextSessions = prev.sessions.filter((s) => s.sessionId !== id)
      persistSessions(nextSessions)
      return {
        ...prev,
        sessions: nextSessions,
        activeSessionId: prev.activeSessionId === id ? null : prev.activeSessionId
      }
    })
    removeSessionProjectBindingLocally(id)
  }

  if (target.kind === 'collection_diagnosis' || sessionId.startsWith('diag-')) {
    removeSessionLocally(sessionId)
    return { ok: true }
  }

  let filePath = target.filePath
  let agent = target.agent
  let vaultSessionId = target.vaultSessionId
  if (!filePath) {
    try {
      const raw = await callFengshenRpc<unknown>('aiVault.listSessions', { force: true }, 10_000)
      const match = parseVaultSessions(raw).find(
        (item) => item.sessionId === sessionId || item.vaultSessionId === sessionId
      )
      if (match) {
        filePath = match.filePath
        agent = agent || match.agent
        vaultSessionId = vaultSessionId || match.vaultSessionId
      }
    } catch {
      return { ok: false, error: '暂时无法连接参谋服务，请稍后重试。' }
    }
  }
  if (!filePath) {
    removeSessionLocally(sessionId)
    return { ok: true }
  }
  try {
    const deleteResult = await callFengshenRpc<unknown>(
      'aiVault.deleteSession',
      {
        agent: agent || 'opencode',
        sessionId: vaultSessionId || sessionId,
        filePath
      },
      15_000
    )
    if (isRecord(deleteResult) && 'outcome' in deleteResult && deleteResult.outcome === 'deleted') {
      removeSessionLocally(sessionId)
      return { ok: true }
    }
    return { ok: false, error: '删除对话失败，请稍后重试。' }
  } catch {
    return { ok: false, error: '删除对话失败，请稍后重试。' }
  }
}
