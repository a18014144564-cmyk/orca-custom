import { z } from 'zod'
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

export const GEMINI_HUB_LOCAL_MODE_KEY = 'orca.custom.dispatch.geminiHubMode.v1'
export type GeminiHubViewMode = 'remote' | 'local'
