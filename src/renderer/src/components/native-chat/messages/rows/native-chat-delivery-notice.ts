import type { AgentSessionAccountKind } from '../../../../../../shared/agent-session/failures/agent-session-availability'
import type { AgentType } from '../../../../../../shared/agent-status/contracts/agent-status-types'

/** Unconfirmed sending status or a failed-delivery notice with an optional dismissal. */
export type NativeChatDeliveryNotice =
  | {
      sending: true
      /** Cross-agent send target while the session's current agent has not switched yet. */
      targetAgent?: AgentType
      text?: never
      onDismiss?: never
      onEdit?: never
      onRetry?: never
      onSend?: never
      onSendAgain?: never
      waiting?: never
      detail?: never
      failureKind?: never
      signIn?: never
    }
  | {
      sending?: true
      targetAgent?: AgentType
      text: string
      content?: React.ReactNode
      detail?: string
      failureKind?: string
      /** A not-signed-in rejection, for the line's Sign in. */
      signIn?: { agentName: string; account?: AgentSessionAccountKind }
      onDismiss?: () => void
      onEdit?: () => void
      onRetry?: () => void
      onSend?: () => void
      onSendAgain?: () => void
      /** Not a failure: the message waits for its host or upload, so the line reads quiet. */
      waiting?: true
    }
