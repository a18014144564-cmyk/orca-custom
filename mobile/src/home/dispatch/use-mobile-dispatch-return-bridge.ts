import { useCallback, useEffect } from 'react'
import {
  consumePendingMobileDispatchReturn,
  registerMobileGeminiReturnFiller,
  type PendingMobileDispatchReturn
} from './mobile-dispatch-return-bridge'
import type { MobileDispatchGeminiHandle } from './MobileDispatchGeminiPane'

export function useMobileDispatchGeminiReturnBridge(
  geminiRef: React.RefObject<MobileDispatchGeminiHandle | null>,
  setNotice: (notice: { tone: 'ok' | 'warn'; text: string } | null) => void,
  onSwitchToGemini?: () => void
): void {
  const applyReturnPayload = useCallback(
    (payload: PendingMobileDispatchReturn) => {
      onSwitchToGemini?.()
      let attempt = 0
      const tryFill = () => {
        attempt += 1
        void geminiRef.current
          ?.fillInput(payload.message, {
            taskId: payload.taskId,
            skipClipboardFallback: attempt < 6
          })
          .then((res) => {
            if (res?.ok) {
              setNotice({ tone: 'ok', text: '已填回 Gemini 输入框' })
            } else if (attempt < 6) {
              setTimeout(tryFill, 350)
            } else if (res?.usedClipboard) {
              setNotice({ tone: 'warn', text: '未能自动填入，已复制到剪贴板' })
            }
          })
      }
      setTimeout(tryFill, 150)
    },
    [geminiRef, onSwitchToGemini, setNotice]
  )

  useEffect(() => {
    registerMobileGeminiReturnFiller(applyReturnPayload)
    const pending = consumePendingMobileDispatchReturn()
    if (pending) {
      applyReturnPayload(pending)
    }
    return () => registerMobileGeminiReturnFiller(null)
  }, [applyReturnPayload])
}
