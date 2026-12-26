import type { ScannedGeminiNotebook } from '../../../../shared/dispatch/dispatch-gemini-scripts'

export {
  buildActivateGeminiNotebookScript,
  buildAttachGeminiImagesScript,
  buildDispatchInjectScript,
  buildFillGeminiInputScript,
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
