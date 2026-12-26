import { useCallback, useEffect, useRef } from 'react'
import { shouldActivateNotebookOnTaskSwitch } from '../../../../shared/dispatch/dispatch-session-binding'
import {
  buildActivateGeminiNotebookScript,
  buildRescanGeminiNotebooksScript,
  isGeminiOriginUrl,
  toScannedNotebookList
} from './dispatch-gemini-scripts'
import {
  applyScannedDispatchNotebooks,
  DEFAULT_GEMINI_URL,
  isGeminiSpecificUrl
} from './dispatch-model'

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
    taskId,
    targetUrl,
    notebookName,
    hasDuplicateUrl,
    webviewRef,
    currentUrlRef,
    setDisplayUrl,
    onUrlStateChange
  } = args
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
