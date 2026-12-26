import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { DISPATCH_LIMITS, type DispatchNotebook } from './dispatch-model'

export type GeminiHubMessage = {
  id: string
  role: 'user' | 'model'
  text: string
}

export type GeminiHubStatusResult = {
  available: boolean
  platform: string
  loggedIn: boolean
  reason?: string
  currentUrl: string
  notebooks: DispatchNotebook[]
}

export type GeminiHubScanResult = {
  available: boolean
  loggedIn: boolean
  reason?: string
  notebooks: DispatchNotebook[]
}

export type GeminiHubConversationResult = {
  available: boolean
  loggedIn: boolean
  reason?: string
  conversationUrl: string
  title: string
  generating: boolean
  messages: GeminiHubMessage[]
}

export type GeminiHubSendResult = GeminiHubConversationResult & {
  ok: boolean
}

export type GeminiHubPartitionResult = {
  ok: boolean
  partition: string
}

/** Strict SSRF boundary: only allow https://gemini.google.com/... URLs into the hub browser. */
export function validateGeminiHubUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return null
  }
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.length > DISPATCH_LIMITS.geminiUrl) {
    return null
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') {
      return null
    }
    if (parsed.hostname.toLowerCase() !== 'gemini.google.com') {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
}

export function sanitizeGeminiHubPartition(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') {
    return null
  }
  const trimmed = raw.trim()
  if (!trimmed.startsWith('persist:') || trimmed.length > 256) {
    return null
  }
  if (/[\r\n\t\0]/.test(trimmed)) {
    return null
  }
  return trimmed
}

export const DispatchGeminiStatusParams = lazyZodSchema(() => z.object({}))

export const DispatchGeminiScanParams = lazyZodSchema(() =>
  z.object({
    forceOpenMenu: z.boolean().optional()
  })
)

export const DispatchGeminiReadParams = lazyZodSchema(() =>
  z.object({
    conversationUrl: z.string().max(DISPATCH_LIMITS.geminiUrl).optional(),
    notebookName: z.string().max(DISPATCH_LIMITS.notebookName).optional()
  })
)

export const DispatchGeminiSendParams = lazyZodSchema(() =>
  z.object({
    text: z.string().min(1).max(32_000),
    conversationUrl: z.string().max(DISPATCH_LIMITS.geminiUrl).optional(),
    notebookName: z.string().max(DISPATCH_LIMITS.notebookName).optional()
  })
)

export const DispatchGeminiSetPartitionParams = lazyZodSchema(() =>
  z.object({
    partition: z.string().min(1).max(256)
  })
)

export type GeminiLoginSnapshotResult = {
  available: boolean
  loggedIn: boolean
  reason?: string
  currentUrl: string
  width: number
  height: number
  focusedIsPassword: boolean
  imageDataUrl: string
}

export const DispatchGeminiLoginSnapshotParams = lazyZodSchema(() =>
  z.object({
    openSignIn: z.boolean().optional()
  })
)

export const DispatchGeminiLoginInteractParams = lazyZodSchema(() =>
  z.discriminatedUnion('action', [
    z.object({
      action: z.literal('tap'),
      xRatio: z.number().min(0).max(1),
      yRatio: z.number().min(0).max(1)
    }),
    z.object({
      action: z.literal('text'),
      text: z.string().min(1).max(512),
      submit: z.boolean().optional()
    }),
    z.object({
      action: z.literal('key'),
      key: z.enum(['Enter', 'Backspace', 'Tab'])
    }),
    z.object({
      action: z.literal('back')
    })
  ])
)

export type DispatchGeminiLoginInteractInput = z.infer<typeof DispatchGeminiLoginInteractParams>

export const GEMINI_HUB_LOCAL_MODE_KEY = 'orca.custom.dispatch.geminiHubPref.v3'
export type GeminiHubViewMode = 'remote' | 'local'

export type GeminiHubCandidate = {
  id: string
  platform: 'win' | 'mac' | 'other'
  isLocal: boolean
  connected: boolean
  loggedIn: boolean | null
  itemCount: number
}

/** Auto-picks the best Gemini Hub host across multiple Windows PCs, Mac, and mobile. */
export function pickBestGeminiHubHost(args: {
  isWinDesktop: boolean
  candidates: readonly GeminiHubCandidate[]
}): { mode: GeminiHubViewMode; hostId: string | null } {
  const local = args.candidates.find((c) => c.isLocal) ?? null
  const remotes = args.candidates.filter((c) => !c.isLocal && c.connected)

  const scoreRemote = (a: GeminiHubCandidate, b: GeminiHubCandidate): number => {
    const aWin = a.platform === 'win' ? 1 : 0
    const bWin = b.platform === 'win' ? 1 : 0
    if (aWin !== bWin) {
      return bWin - aWin
    }
    return b.itemCount - a.itemCount
  }

  const loggedInRemotes = remotes.filter((c) => c.loggedIn === true).sort(scoreRemote)
  const bestRemoteWin =
    remotes.filter((c) => c.platform === 'win' && c.itemCount > 0).sort(scoreRemote)[0] ?? null
  const bestRemote = [...remotes].sort(scoreRemote)[0] ?? null

  if (args.isWinDesktop) {
    if (local?.loggedIn === true) {
      return { mode: 'local', hostId: local.id }
    }
    if (loggedInRemotes[0]) {
      return { mode: 'remote', hostId: loggedInRemotes[0].id }
    }
    if ((local?.itemCount ?? 0) === 0 && bestRemoteWin) {
      return { mode: 'remote', hostId: bestRemoteWin.id }
    }
    return { mode: 'local', hostId: local?.id ?? null }
  }

  if (loggedInRemotes[0]) {
    return { mode: 'remote', hostId: loggedInRemotes[0].id }
  }
  return { mode: 'remote', hostId: bestRemote?.id ?? null }
}

/** Picks the best default target host for Step 2: real projects/bots first, never empty Local over Win. */
export function pickDefaultDispatchHostId<
  T extends { id: string; itemCount: number; connected: boolean; isLocal?: boolean }
>(hosts: readonly T[]): string {
  const sorted = [...hosts].sort((a, b) => {
    const aHas = a.itemCount > 0 ? 1 : 0
    const bHas = b.itemCount > 0 ? 1 : 0
    if (aHas !== bHas) {
      return bHas - aHas
    }
    if (a.connected !== b.connected) {
      return a.connected ? -1 : 1
    }
    if (a.itemCount !== b.itemCount) {
      return b.itemCount - a.itemCount
    }
    return Number(Boolean(b.isLocal)) - Number(Boolean(a.isLocal))
  })
  return sorted[0]?.id ?? ''
}

export type AggregatedProjectWindow<W> = {
  window: W
  worktreeId: string
  worktreeLabel: string
}

/** Aggregates all open windows across every worktree/branch of a project. */
export function aggregateProjectWindows<
  WT extends { id: string; name: string; branch?: string | null; windows: readonly unknown[] }
>(worktrees: readonly WT[]): AggregatedProjectWindow<WT['windows'][number]>[] {
  const out: AggregatedProjectWindow<WT['windows'][number]>[] = []
  for (const wt of worktrees) {
    const cleanBranch = (wt.branch ?? '')
      .trim()
      .replace(/^refs\/heads\//, '')
      .replace(/^refs\/remotes\/origin\//, '')
    const label = cleanBranch || wt.name
    for (const win of wt.windows) {
      out.push({ window: win, worktreeId: wt.id, worktreeLabel: label })
    }
  }
  return out
}
