import { useEffect } from 'react'
import { useRemoteRuntimeRecoveryTriggers } from '@/runtime/hosts/connections/use-remote-runtime-recovery-triggers'
import { useLocalStructuredSessionTabsSync } from '@/runtime/local-structured-session-tabs-sync/use-local-structured-session-tabs-sync'
import { useHostStructuredAgentsSync } from '@/runtime/native-chat/agent-catalogs/host-structured-agents-sync'
import { useHostModelCatalogSnapshotsSync } from '@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots-sync'
import { useAppStore } from '@/store/index'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { RuntimeHostStatusSnapshot } from '../../../../shared/remote-runtime/host-status/runtime-host-status'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import { LinkRoutingPreferenceDialogProvider } from '../link-actions/link-routing-preference-dialog'
import { NativeChatComposerEditorOwner } from '../native-chat/composer/editor/native-chat-composer-editor-owner'
import { startNativeChatDraftLoad } from '../native-chat/drafts/native-chat-draft-startup'
import { NativeChatHostOutageOwner } from '../native-chat/host-access/native-chat-host-outage-owner'
import NativeChatView from '../native-chat/NativeChatView'
import { NativeChatPaneLifetime } from '../native-chat/pane/ownership/native-chat-pane-lifetime'
import { NativeChatViewTabContext } from '../native-chat/pane/ownership/native-chat-view-memory'
import { StructuredAgentSessionStatusBridge } from '../native-chat/session/status/StructuredAgentSessionStatusBridge'

export type ManagedNativeChatPaneProps = {
  sessionId: string
  target: RuntimeClientTarget
  viewTab: {
    tabId: string
    worktreeId: string
    conversation: string
  }
}

let hydrated = false

function useManagedRuntimeHostStatusSync(): void {
  useEffect(() => {
    const statusApi = window.api?.runtimeEnvironments
    if (!statusApi?.onStatusChanged) {
      return
    }
    let stopped = false
    const apply = (snapshot: RuntimeHostStatusSnapshot): void => {
      if (!stopped) {
        useAppStore.getState().applyRuntimeHostStatusSnapshot(snapshot)
      }
    }
    const unsubscribe = statusApi.onStatusChanged(apply)
    void statusApi
      .getStatusSnapshots?.()
      .then((snapshots) => {
        if (!stopped && Array.isArray(snapshots)) {
          snapshots.forEach(apply)
        }
      })
      .catch(() => {})
    return () => {
      stopped = true
      unsubscribe?.()
    }
  }, [])
}

function useManagedChatRuntimeBootstrap(): void {
  useEffect(() => {
    if (hydrated) {
      return
    }
    hydrated = true
    void startNativeChatDraftLoad()
    useAppStore.setState({
      startupSessionHydrated: true,
      workspaceSessionReady: true,
      rightSidebarOpen: false,
      sidebarOpen: true
    })
    const state = useAppStore.getState()
    void state.fetchSettings?.({ deferOwnerWorktreeVisibilityDefaults: true }).catch(() => {})
    state.setHydrationSucceeded?.(true)
    state.setTerminalStartupRestorationReady?.(true)
  }, [])

  useManagedRuntimeHostStatusSync()
  useLocalStructuredSessionTabsSync()
  useHostStructuredAgentsSync()
  useHostModelCatalogSnapshotsSync()
  useRemoteRuntimeRecoveryTriggers()
}

function ManagedChatRuntime(): React.JSX.Element {
  useManagedChatRuntimeBootstrap()
  return <StructuredAgentSessionStatusBridge />
}

export default function ManagedNativeChatPane({
  sessionId,
  target,
  viewTab
}: ManagedNativeChatPaneProps): React.JSX.Element {
  return (
    <ConfirmationDialogProvider>
      <LinkRoutingPreferenceDialogProvider>
        {import.meta.env.VITE_ORCA_MANAGED === '1' && <ManagedChatRuntime />}
        <NativeChatViewTabContext value={viewTab}>
          <NativeChatPaneLifetime isVisible shown conversationKey={viewTab.conversation}>
            <NativeChatHostOutageOwner target={target}>
              <NativeChatComposerEditorOwner>
                <NativeChatView
                  mode="structured"
                  tabId={sessionId}
                  sessionId={sessionId}
                  target={target}
                  agent="opencode"
                  isVisible
                  isFocusedGroup
                />
              </NativeChatComposerEditorOwner>
            </NativeChatHostOutageOwner>
          </NativeChatPaneLifetime>
        </NativeChatViewTabContext>
      </LinkRoutingPreferenceDialogProvider>
    </ConfirmationDialogProvider>
  )
}
