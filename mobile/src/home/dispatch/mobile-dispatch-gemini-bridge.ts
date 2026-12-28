import * as Clipboard from 'expo-clipboard'
import type { WebView } from 'react-native-webview'
import {
  buildFillGeminiInputScript,
  isGeminiOriginUrl,
  parseDispatchBridgePayload,
  parseDispatchFillResult,
  parseDispatchGeminiStatePayload,
  parseDispatchNotebookSyncPayload,
  parseDispatchRescanResult
} from '../../../../src/shared/dispatch/dispatch-gemini-scripts'
import { setDispatchGeminiGenerating } from '../../../../src/shared/dispatch/dispatch-gemini-live-state'
import { createNonSecureContextUuid } from '../../../../src/shared/identifiers/non-secure-context-uuid'
import { applyScannedMobileDispatchNotebooks } from './mobile-dispatch-store'

export async function fillMobileGeminiWebViewInput(args: {
  webview: WebView | null
  currentUrl: string
  token: string
  pendingFills: Map<string, (ok: boolean) => void>
  text: string
  skipClipboardFallback?: boolean
}): Promise<{ ok: boolean; usedClipboard: boolean }> {
  const { webview, currentUrl, token, pendingFills, text, skipClipboardFallback } = args
  if (webview && isGeminiOriginUrl(currentUrl)) {
    const replyId = createNonSecureContextUuid()
    const ok = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => (pendingFills.delete(replyId), resolve(false)), 800)
      pendingFills.set(replyId, (okRes) => (clearTimeout(timer), resolve(okRes)))
      webview.injectJavaScript(`${buildFillGeminiInputScript(text, { token, replyId })}; true;`)
    })
    if (ok) {
      return { ok: true, usedClipboard: false }
    }
  }
  if (skipClipboardFallback) {
    return { ok: false, usedClipboard: false }
  }
  try {
    await Clipboard.setStringAsync(text)
    return { ok: false, usedClipboard: true }
  } catch {
    return { ok: false, usedClipboard: false }
  }
}

export function handleMobileGeminiBridgeMessage(args: {
  data: string
  token: string
  taskId?: string | null
  curUrl: string
  pendingScans: Map<string, (count: number) => void>
  pendingFills: Map<string, (ok: boolean) => void>
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
}): void {
  const { data, token, taskId, curUrl, pendingScans, pendingFills, onActionFromGemini } = args
  const geminiState = parseDispatchGeminiStatePayload(data, token, curUrl)
  if (geminiState) {
    setDispatchGeminiGenerating(taskId, geminiState.generating)
    return
  }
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
