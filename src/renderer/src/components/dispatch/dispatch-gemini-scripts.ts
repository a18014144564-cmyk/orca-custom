import {
  isGoogleInternalRedirectHost,
  parseDispatchBridgePayload,
  parseDispatchGeminiStatePayload,
  parseDispatchNotebookSyncPayload,
  type ScannedGeminiNotebook
} from '../../../../shared/dispatch/dispatch-gemini-scripts'
import { setDispatchGeminiGenerating } from '../../../../shared/dispatch/dispatch-gemini-live-state'
import { applyScannedDispatchNotebooks } from './dispatch-model'

export type DisallowedNavGuardState = {
  lastBlockedAt: number
  lastExternalUrl: string
  lastExternalAt: number
}

/** Prevents background tabs or server redirect loops from repeatedly popping open the system browser. */
export function decideDisallowedDispatchNavigation(args: {
  url: string
  lastAllowedUrl: string
  isVisible: boolean
  guard: DisallowedNavGuardState
  now?: number
}): { openExternal: boolean; reloadLastAllowed: boolean } {
  const now = args.now ?? Date.now()
  const inRedirectLoop = now - args.guard.lastBlockedAt < 10_000
  args.guard.lastBlockedAt = now
  const openExternal =
    args.isVisible &&
    !inRedirectLoop &&
    !isGoogleInternalRedirectHost(args.url) &&
    args.url !== args.lastAllowedUrl &&
    (args.url !== args.guard.lastExternalUrl || now - args.guard.lastExternalAt > 15_000)
  if (openExternal) {
    args.guard.lastExternalUrl = args.url
    args.guard.lastExternalAt = now
  }
  return { openExternal, reloadLastAllowed: !inRedirectLoop }
}

export function handleDispatchWebviewConsoleMessage(args: {
  message: string
  token: string
  taskId?: string | null
  getUrl: () => string
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
}): void {
  let currentHostUrl = ''
  try {
    currentHostUrl = args.getUrl()
  } catch {
    return
  }
  const geminiState = parseDispatchGeminiStatePayload(args.message, args.token, currentHostUrl)
  if (geminiState) {
    setDispatchGeminiGenerating(args.taskId, geminiState.generating)
    return
  }
  const nbSync = parseDispatchNotebookSyncPayload(args.message, args.token, currentHostUrl)
  if (nbSync) {
    applyScannedDispatchNotebooks(nbSync.notebooks, nbSync.activeNotebook)
    return
  }
  const parsed = parseDispatchBridgePayload(args.message, args.token, currentHostUrl)
  if (parsed) {
    args.onActionFromGemini(parsed.action, parsed.text)
  }
}

export {
  buildActivateGeminiNotebookScript,
  buildAttachGeminiImagesScript,
  buildDispatchInjectScript,
  buildFillGeminiInputScript,
  buildScrollGeminiToBottomScript,
  buildRescanGeminiNotebooksBridgeScript,
  buildRescanGeminiNotebooksScript,
  DISPATCH_CONSOLE_PREFIX,
  isAllowedGoogleUrl,
  isGeminiOriginUrl,
  parseDispatchBridgePayload,
  parseDispatchNotebookSyncPayload,
  parseDispatchRescanResult,
  type DispatchGeminiImageAttachment,
  type ScannedGeminiNotebook
} from '../../../../shared/dispatch/dispatch-gemini-scripts'

export function toScannedNotebookList(raw: unknown): {
  notebooks: ScannedGeminiNotebook[]
  activeNotebook?: ScannedGeminiNotebook
} {
  if (!raw || typeof raw !== 'object') {
    return { notebooks: [] }
  }
  const rawList = 'notebooks' in raw && Array.isArray(raw.notebooks) ? raw.notebooks : []
  const notebooks = rawList
    .filter(
      (item): item is ScannedGeminiNotebook =>
        Boolean(item) &&
        typeof item === 'object' &&
        'name' in item &&
        typeof item.name === 'string' &&
        item.name.trim().length > 0
    )
    .map((item) => ({
      name: item.name.trim(),
      url: typeof item.url === 'string' ? item.url.trim() : ''
    }))
  const activeRaw = 'activeNotebook' in raw ? raw.activeNotebook : undefined
  const activeNotebook =
    activeRaw &&
    typeof activeRaw === 'object' &&
    'name' in activeRaw &&
    typeof activeRaw.name === 'string' &&
    activeRaw.name.trim().length > 0
      ? {
          name: activeRaw.name.trim(),
          url: 'url' in activeRaw && typeof activeRaw.url === 'string' ? activeRaw.url.trim() : ''
        }
      : undefined
  return { notebooks, activeNotebook }
}
