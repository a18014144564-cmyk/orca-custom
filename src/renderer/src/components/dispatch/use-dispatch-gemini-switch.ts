import { useCallback, useEffect, useRef } from 'react'
import {
  isSameGeminiUrl,
  shouldActivateNotebookOnTaskSwitch
} from '../../../../shared/dispatch/dispatch-session-binding'
import { buildHydrateGeminiSentScript } from '../../../../shared/dispatch/dispatch-sent-marks'
import {
  buildActivateGeminiNotebookScript,
  buildAttachGeminiImagesScript,
  buildDispatchInjectScript,
  buildFillGeminiInputScript,
  buildRescanGeminiNotebooksScript,
  buildScrollGeminiToBottomScript,
  isGeminiOriginUrl,
  toScannedNotebookList,
  type DispatchGeminiImageAttachment
} from './dispatch-gemini-scripts'

export function injectDispatchWebviewButtons(
  webview: Electron.WebviewTag | null,
  token: string
): void {
  if (!webview) {
    return
  }
  try {
    if (!isGeminiOriginUrl(webview.getURL())) {
      return
    }
  } catch {
    return
  }
  void webview
    .executeJavaScript(`${buildDispatchInjectScript(token)};${buildHydrateGeminiSentScript()}`)
    .catch(() => undefined)
}
import {
  applyScannedDispatchNotebooks,
  DEFAULT_GEMINI_URL,
  isGeminiSpecificUrl
} from './dispatch-model'

export function scrollDispatchWebviewToBottom(
  webview: Electron.WebviewTag | null,
  waitForContent = false
): void {
  if (!webview) {
    return
  }
  try {
    if (!isGeminiOriginUrl(webview.getURL())) {
      return
    }
  } catch {
    return
  }
  void webview
    .executeJavaScript(buildScrollGeminiToBottomScript({ waitForContent }))
    .catch(() => undefined)
}

export function getDispatchWebviewLiveUrl(
  webview: Electron.WebviewTag | null,
  fallbackUrl: string,
  requireGeminiOrigin = false
): string {
  try {
    const actual = webview?.getURL()
    if (actual && (!requireGeminiOrigin || isGeminiOriginUrl(actual))) {
      return actual
    }
  } catch {
    // Guest may not be ready yet.
  }
  return fallbackUrl
}

export async function fillDispatchWebviewInput(
  webview: Electron.WebviewTag | null,
  currentUrl: string,
  text: string,
  skipClipboardFallback?: boolean,
  images?: readonly DispatchGeminiImageAttachment[]
): Promise<{ ok: boolean; usedClipboard: boolean; attachedImages?: number }> {
  const trimmed = text.trim()
  const hasImages = Boolean(images && images.length > 0)
  if (webview && isGeminiOriginUrl(currentUrl)) {
    try {
      if (webview.isLoading()) {
        return { ok: false, usedClipboard: false }
      }
      webview.focus()
      let textOk = !trimmed
      if (trimmed) {
        textOk = Boolean(await webview.executeJavaScript(buildFillGeminiInputScript(text)))
      }
      let attachedImages = 0
      if (hasImages && images) {
        attachedImages = Number(
          (await webview.executeJavaScript(buildAttachGeminiImagesScript(images))) || 0
        )
      }
      if (textOk || attachedImages > 0) {
        return { ok: true, usedClipboard: false, attachedImages }
      }
    } catch {
      // Fall back to clipboard below.
    }
  }
  if (skipClipboardFallback || !trimmed) {
    return { ok: false, usedClipboard: false }
  }
  try {
    await navigator.clipboard.writeText(text)
    return { ok: false, usedClipboard: true }
  } catch {
    return { ok: false, usedClipboard: false }
  }
}

export function navigateDispatchWebview(args: {
  webview: Electron.WebviewTag | null
  currentUrlRef: React.MutableRefObject<string>
  setDisplayUrl: (url: string) => void
  onUrlStateChange?: (url: string) => void
  url: string
  force?: boolean
}): boolean {
  const next = args.url || DEFAULT_GEMINI_URL
  const liveUrl = getDispatchWebviewLiveUrl(args.webview, args.currentUrlRef.current)
  if (!args.force && isSameGeminiUrl(liveUrl, next)) {
    return false
  }
  args.currentUrlRef.current = next
  args.setDisplayUrl(next)
  args.onUrlStateChange?.(next)
  try {
    void args.webview?.loadURL(next)
    return true
  } catch {
    return false
  }
}

export async function rescanDispatchWebviewNotebooks(
  webview: Electron.WebviewTag | null
): Promise<{ count: number }> {
  if (!webview) {
    return { count: 0 }
  }
  try {
    const resPromise = webview.executeJavaScript(buildRescanGeminiNotebooksScript(true))
    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 4500))
    const raw = await Promise.race([resPromise, timeoutPromise])
    const parsed = toScannedNotebookList(raw)
    if (parsed.notebooks.length > 0 || parsed.activeNotebook) {
      applyScannedDispatchNotebooks(parsed.notebooks, parsed.activeNotebook)
    }
    return { count: parsed.notebooks.length }
  } catch {
    return { count: 0 }
  }
}

export function useDispatchGeminiSwitch(args: {
  visible?: boolean
  taskId: string | null
  targetUrl: string
  notebookName: string | null
  hasDuplicateUrl: boolean
  webviewRef: React.RefObject<Electron.WebviewTag | null>
  currentUrlRef: React.MutableRefObject<string>
  setDisplayUrl: (url: string) => void
  onUrlStateChange?: (url: string) => void
}) {
  const {
    visible = true,
    taskId,
    targetUrl,
    notebookName,
    hasDuplicateUrl,
    webviewRef,
    currentUrlRef,
    setDisplayUrl,
    onUrlStateChange
  } = args
  const wasVisibleRef = useRef(visible)
  useEffect(() => {
    if (visible && !wasVisibleRef.current) {
      scrollDispatchWebviewToBottom(webviewRef.current, false)
    }
    wasVisibleRef.current = visible
  }, [visible, webviewRef])
  const ownerTaskIdRef = useRef<string | null>(taskId)
  const prevTaskIdRef = useRef<string | null>(taskId)
  const staleUrlRef = useRef<string | null>(null)
  const switchingUntilRef = useRef(0)
  const pendingNotebookOnLoadRef = useRef<string | null>(null)
  const onUrlStateChangeRef = useRef(onUrlStateChange)
  useEffect(() => {
    onUrlStateChangeRef.current = onUrlStateChange
  }, [onUrlStateChange])

  const activateNotebookImpl = useCallback(
    (name: string) => {
      const webview = webviewRef.current
      if (!webview) {
        pendingNotebookOnLoadRef.current = name
        return
      }
      if (!isGeminiOriginUrl(currentUrlRef.current)) {
        pendingNotebookOnLoadRef.current = name
        currentUrlRef.current = DEFAULT_GEMINI_URL
        setDisplayUrl(DEFAULT_GEMINI_URL)
        void webview.loadURL(DEFAULT_GEMINI_URL)
        return
      }
      void webview.executeJavaScript(buildActivateGeminiNotebookScript(name)).catch(() => undefined)
    },
    [currentUrlRef, setDisplayUrl, webviewRef]
  )

  useEffect(() => {
    const next = targetUrl || DEFAULT_GEMINI_URL
    const taskChanged = prevTaskIdRef.current !== taskId
    prevTaskIdRef.current = taskId
    if (taskChanged) {
      staleUrlRef.current = currentUrlRef.current
      ownerTaskIdRef.current = taskId
      switchingUntilRef.current = Date.now() + 2500
      if (!taskId) {
        return
      }
      if (shouldActivateNotebookOnTaskSwitch(next, notebookName, hasDuplicateUrl) && notebookName) {
        activateNotebookImpl(notebookName)
        return
      }
      pendingNotebookOnLoadRef.current = notebookName ?? null
      if (next !== currentUrlRef.current) {
        currentUrlRef.current = next
        setDisplayUrl(next)
        onUrlStateChangeRef.current?.(next)
        try {
          void webviewRef.current?.loadURL(next)
        } catch {
          // Guest may still be initializing.
        }
      } else {
        staleUrlRef.current = null
        switchingUntilRef.current = 0
      }
      return
    }
    ownerTaskIdRef.current = taskId
    if (
      hasDuplicateUrl ||
      next === currentUrlRef.current ||
      isGeminiSpecificUrl(currentUrlRef.current) ||
      !isGeminiSpecificUrl(next)
    ) {
      return
    }
    currentUrlRef.current = next
    setDisplayUrl(next)
    onUrlStateChangeRef.current?.(next)
    try {
      void webviewRef.current?.loadURL(next)
    } catch {
      // Guest may still be initializing.
    }
  }, [
    activateNotebookImpl,
    currentUrlRef,
    hasDuplicateUrl,
    notebookName,
    setDisplayUrl,
    targetUrl,
    taskId,
    webviewRef
  ])

  return {
    ownerTaskIdRef,
    staleUrlRef,
    switchingUntilRef,
    pendingNotebookOnLoadRef,
    activateNotebookImpl
  }
}
