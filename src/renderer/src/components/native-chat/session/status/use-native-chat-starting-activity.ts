import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatTurnActivity } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-activity'
import { isManagedWebClient } from '../../../fengshen-modules/guanlan-analysis-steps'
import { MANAGED_CONNECTING_STATUS_COPY } from '../../managed-web-whitelabel'

/** Names the servers without blaming one: the agent does not say which it waits on. */
export function useNativeChatStartingActivity(
  mcpServers: readonly string[] | null,
  agent: string
): NativeChatTurnActivity | null {
  const t = useTranslate()
  const managed = isManagedWebClient()
  return useMemo(() => {
    if (managed) {
      return mcpServers?.length
        ? { kind: 'description', text: MANAGED_CONNECTING_STATUS_COPY }
        : null
    }
    return mcpServers
      ? {
          kind: 'description',
          text: t(
            'components.native-chat.status.startingWithMcpServers',
            'Starting {{agent}} with MCP servers: {{servers}}…',
            { agent, servers: mcpServers.join(', ') }
          )
        }
      : null
  }, [agent, managed, mcpServers, t])
}
