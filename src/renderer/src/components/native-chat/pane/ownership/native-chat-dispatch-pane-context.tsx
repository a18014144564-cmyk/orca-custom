import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  isMarkedReturnedToGemini,
  useDispatchSentMarksVersion
} from '../../../../../../shared/dispatch/dispatch-sent-marks'
import { nativeChatAgentRowWords } from '../../messages/rows/native-chat-message-row-words'

/** True only when NativeChatView is rendered inside the Dispatch right split pane. */
export const NativeChatInDispatchPaneContext = createContext(false)

/** Set of message IDs strictly preceding the latest returned-to-Gemini assistant reply in Dispatch. */
export const NativeChatDispatchArchivedIdsContext = createContext<ReadonlySet<string> | null>(null)

export function NativeChatDispatchArchiveProvider({
  messages,
  children
}: {
  messages: readonly NativeChatMessage[]
  children: ReactNode
}): React.JSX.Element {
  const inDispatchPane = useContext(NativeChatInDispatchPaneContext)
  const marksVersion = useDispatchSentMarksVersion()
  const archivedIds = useMemo<ReadonlySet<string> | null>(() => {
    if (!inDispatchPane || messages.length === 0) {
      return null
    }
    let lastReturnedIdx = -1
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i]
      if (
        m.role === 'assistant' &&
        isMarkedReturnedToGemini(nativeChatAgentRowWords(m), m.id, marksVersion)
      ) {
        lastReturnedIdx = i
        break
      }
    }
    if (lastReturnedIdx <= 0) {
      return null
    }
    const ids = new Set<string>()
    for (let i = 0; i < lastReturnedIdx; i += 1) {
      ids.add(messages[i].id)
    }
    return ids
  }, [inDispatchPane, marksVersion, messages])

  if (!inDispatchPane) {
    return <>{children}</>
  }
  return (
    <NativeChatDispatchArchivedIdsContext value={archivedIds}>
      {children}
    </NativeChatDispatchArchivedIdsContext>
  )
}
