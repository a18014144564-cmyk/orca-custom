import { useCallback, useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import {
  Archive,
  Check,
  FileText,
  Globe,
  MessageSquare,
  Plus,
  SquareTerminal,
  Users,
  X
} from 'lucide-react-native'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { LIST_LEADING_INSET, ListGroup, ListRow, SectionHeader } from '../components/list/ListGroup'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { sessionTabsListRead } from '../session/tabs/mobile-session-tab-read-operations'
import {
  sessionTabActivate,
  sessionTabClose
} from '../session/tabs/mobile-session-tab-write-operations'
import { useOpenMobileSession } from '../session/use-open-mobile-session'
import { useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { botGroupRoomBarStyles } from './mobile-bot-group-room-bar-styles'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { mobileTabCountLabel } from '../session/tabs/mobile-tab-count-label'
import type { MobileBotGroupThreadsState } from './use-closed-bot-group-threads'
import type { BotGroup } from '../../../src/shared/bots/bot-group'
import { botHomeWorktreeId } from './core/host-bots-read'
import { parseGroupWorkspaceTabs, type GroupWorkspaceTab } from './bot-group-hidden-threads'
import { MobileBotGroupCreateSheet } from './MobileBotGroupCreateSheet'

/** A group's rooms and workspace tabs (browser/terminal/notes): switch/close/reopen topics and create new ones. */
export function MobileBotGroupRoomBar({
  client,
  hostId,
  group,
  threads,
  latestUrl,
  connected,
  createDisabled,
  onNewThread,
  onError
}: {
  client: RpcClient
  hostId: string
  group: Pick<BotGroup, 'id' | 'name' | 'threads' | 'folderWorkspaceId'>
  threads: MobileBotGroupThreadsState
  latestUrl: string | null
  connected: boolean
  createDisabled: boolean
  onNewThread: () => void
  onError: (message: string) => void
}) {
  const { threadId, closedThreads, openRoom: onOpenRoom, closeThread: onCloseThread } = threads
  const colors = useMobileColors()
  const styles = useThemedStyles(botGroupRoomBarStyles)
  const t = useMobileTranslation()
  const openMobileSession = useOpenMobileSession()
  const [listing, setListing] = useState<'open' | 'closed' | null>(null)
  const [creating, setCreating] = useState(false)
  const [workspaceTabs, setWorkspaceTabs] = useState<readonly GroupWorkspaceTab[]>([])

  const worktreeId = botHomeWorktreeId(group)

  const refreshWorkspaceTabs = useCallback(async () => {
    if (!connected) {
      return
    }
    try {
      const response = await sessionTabsListRead.request(
        client,
        { worktree: `id:${worktreeId}` },
        { timeoutMs: 8_000 }
      )
      const parsed = sessionTabsListRead.interpret(response)
      setWorkspaceTabs(parseGroupWorkspaceTabs(parsed))
    } catch {
      // Keep the last known workspace tabs if the read fails.
    }
  }, [client, connected, worktreeId])

  useEffect(() => {
    if (connected) {
      void refreshWorkspaceTabs()
    }
  }, [connected, refreshWorkspaceTabs])

  useEffect(() => {
    if (listing === 'open' && connected) {
      void refreshWorkspaceTabs()
    }
  }, [connected, listing, refreshWorkspaceTabs])

  const openWorkspaceSession = useCallback(() => {
    openMobileSession({
      hostId,
      worktreeId,
      name: group.name,
      standalone: true
    })
  }, [group.name, hostId, openMobileSession, worktreeId])

  const openWorkspaceTab = useCallback(
    async (tab: GroupWorkspaceTab) => {
      setListing(null)
      try {
        await sessionTabActivate.request(client, {
          worktree: `id:${worktreeId}`,
          tabId: tab.id
        })
      } catch {
        // Still open the session view even if activate is ignored by older hosts.
      }
      openWorkspaceSession()
    },
    [client, openWorkspaceSession, worktreeId]
  )

  const closeWorkspaceTab = useCallback(
    async (tab: GroupWorkspaceTab) => {
      try {
        await sessionTabClose.request(client, {
          worktree: `id:${worktreeId}`,
          tabId: tab.id
        })
        setWorkspaceTabs((prev) => prev.filter((item) => item.id !== tab.id))
      } catch (error) {
        onError(error instanceof Error ? error.message : String(error))
      }
    },
    [client, onError, worktreeId]
  )

  const groupLabel = group.name || t('bots.groups.group', 'Group')
  const newThread = t('bots.groups.newThreadTab', 'New thread')
  const closedThreadsLabel = t('bots.groups.closedThreads', 'Closed threads')
  const threadRooms = (group.threads ?? []).map((thread) => ({
    id: thread.id,
    label: thread.title ?? newThread,
    icon: MessageSquare
  }))
  const closedRooms = threadRooms.filter(
    (room) => room.id !== threadId && closedThreads.has(room.id)
  )
  const listedOpenThreads = threadRooms.filter(
    (room) => room.id === threadId || !closedThreads.has(room.id)
  )
  const activeThreadListed = !threadId || listedOpenThreads.some((room) => room.id === threadId)
  const openRooms: { id: string | undefined; label: string; icon: typeof Users }[] = [
    { id: undefined, label: groupLabel, icon: Users },
    ...listedOpenThreads,
    // A thread just made shows before the read that lists it lands.
    ...(threadId && !activeThreadListed
      ? [{ id: threadId, label: newThread, icon: MessageSquare }]
      : [])
  ]
  const active = openRooms.find((room) => room.id === threadId) ?? openRooms[0]!
  const ActiveIcon = active.icon
  const count = openRooms.length + workspaceTabs.length
  const countLabel = mobileTabCountLabel(t, count)
  const view = listing === 'closed' && closedRooms.length === 0 ? 'open' : listing
  return (
    <View style={styles.bar}>
      <View style={styles.tabCell}>
        <Pressable
          style={({ pressed }) => [styles.tabPress, pressed && styles.cellPressed]}
          onPress={() => setListing('open')}
          accessibilityRole="button"
          accessibilityLabel={active.label}
          accessibilityHint={t('session.tabBar.hint', 'Shows all tabs')}
        >
          <View style={styles.tabContent}>
            <ActiveIcon size={14} color={colors.textSecondary} />
            <Text style={styles.title} numberOfLines={1}>
              {active.label}
            </Text>
          </View>
        </Pressable>
      </View>
      <Pressable
        style={({ pressed }) => [styles.sideCell, pressed && styles.cellPressed]}
        onPress={() => setListing('open')}
        accessibilityRole="button"
        accessibilityLabel={countLabel}
        accessibilityHint={t('session.tabBar.hint', 'Shows all tabs')}
      >
        <View style={styles.countBox}>
          <Text style={styles.countText}>{count}</Text>
        </View>
      </Pressable>
      <Pressable
        style={({ pressed }) => [
          styles.sideCell,
          styles.lastCell,
          pressed && styles.cellPressed,
          createDisabled && styles.cellDisabled
        ]}
        disabled={createDisabled}
        onPress={() => setCreating(true)}
        accessibilityRole="button"
        accessibilityLabel={t('session.sheets.newTab', 'New tab')}
        accessibilityState={{ disabled: createDisabled }}
      >
        <Plus size={18} color={colors.textPrimary} strokeWidth={2.2} />
      </Pressable>
      <BottomDrawer
        visible={view !== null}
        onClose={() => setListing(null)}
        scrollResetKey={view}
        dragContentToDismiss
      >
        {view === 'closed' ? (
          <>
            <SheetHeader
              title={closedThreadsLabel}
              onBack={{
                label: t('common.back', 'Back'),
                onPress: () => setListing('open')
              }}
            />
            <ListGroup separatorInset={LIST_LEADING_INSET} style={styles.titledGroup}>
              {closedRooms.map((room) => (
                <ListRow
                  key={room.id}
                  title={room.label}
                  leading={<MessageSquare size={16} color={colors.textSecondary} />}
                  onPress={() => {
                    onOpenRoom(room.id)
                    setListing(null)
                  }}
                />
              ))}
            </ListGroup>
          </>
        ) : (
          <>
            <SheetHeader title={groupLabel} />
            <ListGroup separatorInset={LIST_LEADING_INSET} style={styles.titledGroup}>
              {openRooms.map((room) => {
                const Icon = room.icon
                const current = room.id === threadId
                const roomThreadId = room.id
                if (roomThreadId === undefined) {
                  return (
                    <ListRow
                      key="room"
                      title={room.label}
                      leading={<Icon size={16} color={colors.textSecondary} />}
                      selected={current ? true : undefined}
                      onPress={() => {
                        onOpenRoom(undefined)
                        setListing(null)
                      }}
                    />
                  )
                }
                // Sibling buttons keep TalkBack and VoiceOver able to reach both the room and Close.
                return (
                  <View key={roomThreadId} style={styles.threadRow}>
                    <Pressable
                      style={({ pressed }) => [styles.threadSelect, pressed && styles.cellPressed]}
                      accessibilityRole="radio"
                      accessibilityLabel={room.label}
                      accessibilityState={{ checked: current, selected: current }}
                      onPress={() => {
                        onOpenRoom(roomThreadId)
                        setListing(null)
                      }}
                    >
                      <View style={styles.rowLeading}>
                        <Icon size={16} color={colors.textSecondary} />
                      </View>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {room.label}
                      </Text>
                      {current ? (
                        <Check size={17} color={colors.textPrimary} strokeWidth={2.4} />
                      ) : null}
                    </Pressable>
                    <Pressable
                      style={({ pressed }) => [styles.closeButton, pressed && styles.cellPressed]}
                      accessibilityRole="button"
                      accessibilityLabel={t('session.tabsSheet.closeTab', 'Close {{title}}', {
                        title: room.label
                      })}
                      onPress={() => onCloseThread(roomThreadId)}
                    >
                      <X size={15} color={colors.textMuted} strokeWidth={2.2} />
                    </Pressable>
                  </View>
                )
              })}
            </ListGroup>
            {closedRooms.length > 0 ? (
              <ListGroup separatorInset={LIST_LEADING_INSET} style={styles.laterGroup}>
                <ListRow
                  title={closedThreadsLabel}
                  value={String(closedRooms.length)}
                  leading={<Archive size={16} color={colors.textSecondary} />}
                  navigates
                  onPress={() => setListing('closed')}
                />
              </ListGroup>
            ) : null}
            {workspaceTabs.length > 0 ? (
              <>
                <SectionHeader
                  title={t('fourZone.openBrowsersAndTools', 'Open browsers and tools')}
                />
                <ListGroup separatorInset={LIST_LEADING_INSET}>
                  {workspaceTabs.map((tab) => {
                    const TabIcon =
                      tab.type === 'browser'
                        ? Globe
                        : tab.type === 'markdown'
                          ? FileText
                          : SquareTerminal
                    return (
                      <ListRow
                        key={tab.id}
                        title={tab.title}
                        subtitle={
                          tab.type === 'browser' && tab.url !== tab.title ? tab.url : undefined
                        }
                        leading={<TabIcon size={16} color={colors.textSecondary} />}
                        accessory={
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('fourZone.closeValue', 'Close {{title}}', {
                              title: tab.title
                            })}
                            hitSlop={8}
                            style={({ pressed }) => [
                              styles.deleteBtn,
                              pressed && styles.deleteBtnPressed
                            ]}
                            onPress={() => void closeWorkspaceTab(tab)}
                          >
                            <X size={15} color={colors.textMuted} />
                          </Pressable>
                        }
                        onPress={() => void openWorkspaceTab(tab)}
                      />
                    )
                  })}
                </ListGroup>
              </>
            ) : null}
          </>
        )}
      </BottomDrawer>

      <MobileBotGroupCreateSheet
        visible={creating}
        client={client}
        worktreeId={worktreeId}
        groupName={groupLabel}
        latestUrl={latestUrl}
        disabled={createDisabled}
        onClose={() => setCreating(false)}
        onNewThread={onNewThread}
        onOpenWorkspaceSession={openWorkspaceSession}
        onWorkspaceTabsChanged={() => void refreshWorkspaceTabs()}
        onError={onError}
      />
    </View>
  )
}
