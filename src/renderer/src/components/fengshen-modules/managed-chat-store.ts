import { useSyncExternalStore } from 'react'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { appStoreActions } from '@/store/actions'
import { startStructuredAgentLaunch } from '@/lib/agent-session/launch/structured-agent-session-launch'
import { callFengshenRpc, getActiveManagedRuntimeBinding } from './fengshen-rpc-client'
import { sanitizeUiErrorMessage } from './types'

export type ManagedChatSessionEntry = {
  sessionId: string
  title: string
  createdAt: number
}

type ManagedChatStoreState = {
  sessions: ManagedChatSessionEntry[]
  activeSessionId: string | null
  creating: boolean
  historyLoaded: boolean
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
    return parsed.filter(
      (item): item is ManagedChatSessionEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.sessionId === 'string' &&
        item.sessionId.length > 0 &&
        typeof item.title === 'string'
    )
  } catch {
    return []
  }
}

function persistSessions(sessions: readonly ManagedChatSessionEntry[]): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(sessions.slice(0, 30)))
  } catch {
    // Ignore storage restrictions.
  }
}

let state: ManagedChatStoreState = {
  sessions: typeof window !== 'undefined' ? readStoredSessions() : [],
  activeSessionId: null,
  creating: false,
  historyLoaded: false,
  error: null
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

export function useManagedChatStore(): ManagedChatStoreState {
  return useSyncExternalStore(
    subscribeManagedChatStore,
    getManagedChatStoreSnapshot,
    getManagedChatStoreSnapshot
  )
}

export function selectManagedChatSession(sessionId: string | null): void {
  setState((prev) => ({ ...prev, activeSessionId: sessionId, error: null }))
  appStoreActions.setActiveView('terminal')
}

export function startNewManagedAdvisorChat(options?: {
  title?: string
  prompt?: string
}): ManagedChatSessionEntry | null {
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
    const trimmedPrompt = options?.prompt?.trim()
    const launch = startStructuredAgentLaunch(FLOATING_TERMINAL_WORKTREE_ID, 'opencode', {
      requestId: createNonSecureContextUuid(),
      executionHostId: binding.executionHostId,
      activate: true,
      ...(trimmedPrompt
        ? {
            prompt: trimmedPrompt,
            promptDelivery: 'draft' as const
          }
        : {})
    })
    const cleanTitle = options?.title?.trim()
    const entry: ManagedChatSessionEntry = {
      sessionId: launch.sessionId,
      title: cleanTitle ? cleanTitle.slice(0, 32) : `参谋对话 ${state.sessions.length + 1}`,
      createdAt: Date.now()
    }
    setState((prev) => {
      const nextSessions = [
        entry,
        ...prev.sessions.filter((s) => s.sessionId !== entry.sessionId)
      ]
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
  } catch (err) {
    setState((prev) => ({
      ...prev,
      creating: false,
      error: sanitizeUiErrorMessage(err, '创建参谋对话失败，请稍后重试。')
    }))
    return null
  }
}

export async function refreshManagedChatHistory(): Promise<void> {
  if (state.historyLoaded) {
    return
  }
  setState((prev) => ({ ...prev, historyLoaded: true }))
  try {
    const raw = await callFengshenRpc<unknown>('aiVault.listSessions', {}, 10_000)
    const rows = Array.isArray(raw)
      ? raw
      : raw && typeof raw === 'object' && Array.isArray((raw as { sessions?: unknown[] }).sessions)
        ? (raw as { sessions: unknown[] }).sessions
        : []
    const parsed: ManagedChatSessionEntry[] = []
    for (const row of rows) {
      if (!row || typeof row !== 'object') {
        continue
      }
      const rec = row as Record<string, unknown>
      const structured =
        rec.structuredSession && typeof rec.structuredSession === 'object'
          ? (rec.structuredSession as Record<string, unknown>)
          : null
      const sid =
        (typeof structured?.sessionId === 'string' && structured.sessionId) ||
        (typeof rec.sessionId === 'string' && rec.sessionId) ||
        ''
      if (!sid) {
        continue
      }
      const title =
        (typeof rec.title === 'string' && rec.title.trim()) ||
        (typeof rec.firstUserMessage === 'string' && rec.firstUserMessage.trim().slice(0, 28)) ||
        '历史参谋对话'
      const createdAt = typeof rec.updatedAt === 'number' ? rec.updatedAt : Date.now()
      parsed.push({ sessionId: sid, title, createdAt })
    }
    if (parsed.length > 0) {
      setState((prev) => {
        const byId = new Map<string, ManagedChatSessionEntry>()
        for (const item of [...prev.sessions, ...parsed]) {
          if (!byId.has(item.sessionId)) {
            byId.set(item.sessionId, item)
          }
        }
        const merged = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt)
        persistSessions(merged)
        return { ...prev, sessions: merged }
      })
    }
  } catch {
    // Non-fatal: history stays empty until user creates a new session.
  }
}
