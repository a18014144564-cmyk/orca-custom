import {
  parseDispatchBridgePayload,
  parseDispatchFillResult,
  parseDispatchNotebookSyncPayload,
  parseDispatchRescanResult
} from '../../../../src/shared/dispatch/dispatch-gemini-scripts'
import { applyScannedMobileDispatchNotebooks } from './mobile-dispatch-store'

export function handleMobileGeminiBridgeMessage(args: {
  data: string
  token: string
  curUrl: string
  pendingScans: Map<string, (count: number) => void>
  pendingFills: Map<string, (ok: boolean) => void>
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
}): void {
  const { data, token, curUrl, pendingScans, pendingFills, onActionFromGemini } = args
  const scanRes = parseDispatchRescanResult(data, token, curUrl)
  if (scanRes) {
    if (scanRes.notebooks.length > 0 || scanRes.activeNotebook) {
      applyScannedMobileDispatchNotebooks(scanRes.notebooks, scanRes.activeNotebook)
    }
    pendingScans.get(scanRes.replyId)?.(scanRes.notebooks.length)
    pendingScans.delete(scanRes.replyId)
    return
  }
  const fillResult = parseDispatchFillResult(data, token, curUrl)
  if (fillResult) {
    pendingFills.get(fillResult.replyId)?.(fillResult.ok)
    pendingFills.delete(fillResult.replyId)
    return
  }
  const nbSync = parseDispatchNotebookSyncPayload(data, token, curUrl)
  if (nbSync) {
    applyScannedMobileDispatchNotebooks(nbSync.notebooks, nbSync.activeNotebook)
    return
  }
  const parsed = parseDispatchBridgePayload(data, token, curUrl)
  if (parsed) {
    onActionFromGemini(parsed.action, parsed.text)
  }
}
