import { Fragment, memo, useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { ChevronDown, ChevronRight, Users } from 'lucide-react-native'
import { MobileBotNeedsYouCount } from '../../bots/MobileBotRowBadges'
import { botHomeWorktreeId } from '../../bots/core/host-bots-read'
import { mobileBotRowLimitAndPane } from '../../bots/mobile-bot-row-line'
import { useMobileBotUsageLimitStop } from '../../bots/core/use-mobile-bot-usage-limit-stop'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../src/shared/execution-host/execution-host'
import { MobileBotRowView } from '../../bots/MobileBotRowView'
import { intlLocaleFor } from '../../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { radii, spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { areStructurallyEqual } from '../../worktree/catalog/structural-equality'
import { MobileHomeBotChatSubtree } from './MobileHomeBotChatSubtree'
import { openMobileHomeBotChat, useMobileHomeBotChats } from './use-mobile-home-bot-chats'
import { arrangeByFolders } from '../../../../src/shared/bots/bot-folder-mirror'
import { homeListStylesSheet } from '../home-list-styles'
import type { HomeBotFolder } from './home-bot-folders'
import type { HomeBots, HomeBotRow } from './home-bot-rows'
import { botFaceState, MobileHomeBotFace } from './MobileHomeBotFace'
import { MobileHomeBotFolderRow } from './MobileHomeBotFolderRow'
import { homeBotFolderSummary } from './home-bot-folders'
import { sameNameKeys } from './home-bot-duplicate-names'

const NO_ASKS: ReadonlySet<string> = new Set()

/** A live bot's usage-limit stop, which takes its line's place, and the pane its line opens. */
export function useHomeBotRowLimit(row: HomeBotRow): {
  limitText: string | null
  previewPaneKey: string | undefined
} {
  const t = useMobileTranslation()
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  // A kept row (no dot) isn't live, and a server's sessions aren't on its paired computer's feed.
  const live =
    row.kind === 'bot' && row.dot !== null && row.executionHost === LOCAL_EXECUTION_HOST_ID
  const homeId = row.kind === 'bot' ? botHomeWorktreeId(row.bot) : null
  const workspaceIds = useMemo(() => (homeId ? [homeId] : []), [homeId])
  const stop = useMobileBotUsageLimitStop(live ? row.pairedHostId : null, workspaceIds, 60_000)
  return row.kind === 'bot'
    ? mobileBotRowLimitAndPane(
        stop,
        row.line,
        { dot: row.dot, chatSessionId: row.bot.chatSessionId, chats: row.chats },
        stop?.now ?? 0,
        t,
        // Both of Home's rows say this line, never a count, so a tap opens the chat it comes from.
        intlLocale
      )
    : { limitText: null, previewPaneKey: undefined }
}

/** A bot or room on Home: the computer's Bots row. */
function HomeBotRowComponent(props: {
  row: HomeBotRow
  divider: boolean
  /** It sits on Feed's grouped panel, which its status ring matches. */
  grouped?: boolean
  /** Another row in its list has the same name on another computer, so its line names its own. */
  nameComputer?: boolean
  enableChatTree?: boolean
  clientOf?: (hostId: string) => RpcClient | null
  onNavigateHref?: (href: string) => void
  onOpen: (row: HomeBotRow, paneKey?: string) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const { row } = props
  const [treeCollapsed, setTreeCollapsed] = useState(false)
  const chatTreeEnabled = Boolean(props.enableChatTree && row.kind === 'bot' && !row.offline)
  const hostClient = chatTreeEnabled && props.clientOf ? props.clientOf(row.pairedHostId) : null
  const botChats = useMobileHomeBotChats({
    client: hostClient,
    pairedHostId: row.kind === 'bot' ? row.pairedHostId : null,
    botId: row.kind === 'bot' ? row.bot.id : null,
    enabled: chatTreeEnabled
  })
  const hasBotTree = chatTreeEnabled && botChats.length > 0
  const surface = props.grouped ? colors.sheetGroup : undefined
  const { limitText, previewPaneKey } = useHomeBotRowLimit(row)
  const state = botFaceState(row, NO_ASKS, row.needsYou > 0)
  // Counted asks stay off the line, as in the Bots tab: the ring says it asks.
  const said =
    limitText ?? (row.kind === 'bot' && row.lineText !== undefined ? row.lineText : row.preview)
  const Chevron = treeCollapsed ? ChevronRight : ChevronDown
  const rowView = (
    <MobileBotRowView
      avatar={
        <MobileHomeBotFace
          row={row}
          state={state}
          size="row"
          stopped={limitText !== null}
          surface={surface}
        />
      }
      title={row.title}
      strong={state === 'ask' || row.unread}
      unread={row.unread}
      preview={
        // A shared agent's row names no computer: it runs on its owner's.
        (props.nameComputer || row.offline) && row.kind !== 'shared'
          ? [row.hostLabel, said].filter(Boolean).join(' · ')
          : said
      }
      age={row.age}
      dimmed={state === 'asleep'}
      divider={props.divider}
      onPress={() => props.onOpen(row, previewPaneKey)}
      titleMark={
        row.kind === 'shared' ? (
          <Users size={14} color={colors.textSecondary} accessibilityLabel={row.preview} />
        ) : null
      }
      titleTrailing={
        row.needsYou > 0 || hasBotTree ? (
          <View style={styles.trailingRow}>
            {row.needsYou > 0 ? <MobileBotNeedsYouCount count={row.needsYou} /> : null}
            {hasBotTree ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  treeCollapsed
                    ? t('fourZone.expandHistoryTabsForValue', 'Expand history tabs for {{title}}', {
                        title: row.title
                      })
                    : t(
                        'fourZone.collapseHistoryTabsForValue',
                        'Collapse history tabs for {{title}}',
                        { title: row.title }
                      )
                }
                accessibilityState={{ expanded: !treeCollapsed }}
                onPress={(event) => {
                  event.stopPropagation()
                  setTreeCollapsed((prev) => !prev)
                }}
                hitSlop={6}
                style={({ pressed }) => [styles.treeToggle, pressed && styles.treeTogglePressed]}
              >
                <Text style={styles.treeToggleCount}>{botChats.length}</Text>
                <Chevron size={13} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>
        ) : null
      }
    />
  )
  if (!hasBotTree || row.kind !== 'bot') {
    return rowView
  }
  return (
    <View>
      {rowView}
      {!treeCollapsed ? (
        <MobileHomeBotChatSubtree
          chats={botChats}
          onSelectChat={(chat) => {
            if (props.onNavigateHref) {
              void openMobileHomeBotChat({
                client: hostClient,
                hostId: row.pairedHostId,
                bot: row.bot,
                chatId: chat.chatId,
                turnAt: chat.turnAt,
                onNavigate: props.onNavigateHref,
                onFallbackBot: () => props.onOpen(row)
              })
            } else {
              props.onOpen(row)
            }
          }}
        />
      ) : null}
    </View>
  )
}

// Each host refresh rebuilds the row objects, including bots whose data stayed the same.
export const MobileHomeBotRow = memo(HomeBotRowComponent, areStructurallyEqual)

/** Home's bot rows, kept from redrawing while their list is unchanged. */
export const MobileHomeBotRows = memo(function MobileHomeBotRows(props: {
  rows: readonly HomeBotRow[]
  grouped?: boolean
  /** No hairlines, as among the Bots tab's folders. */
  plain?: boolean
  /** Keys of the rows whose line names their computer. */
  nameComputer?: ReadonlySet<string>
  enableChatTree?: boolean
  clientOf?: (hostId: string) => RpcClient | null
  onNavigateHref?: (href: string) => void
  onOpen: (row: HomeBotRow, paneKey?: string) => void
}) {
  return props.rows.map((row, index) => (
    <MobileHomeBotRow
      key={row.key}
      row={row}
      divider={!props.plain && index > 0}
      grouped={props.grouped}
      nameComputer={props.nameComputer?.has(row.key)}
      enableChatTree={props.enableChatTree}
      clientOf={props.clientOf}
      onNavigateHref={props.onNavigateHref}
      onOpen={props.onOpen}
    />
  ))
})

export { sameNameKeys, spansComputers } from './home-bot-duplicate-names'

const stylesSheet = themedStyleSheet((colors) => ({
  trailingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs
  },
  treeToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.bgRaised
  },
  treeTogglePressed: {
    opacity: 0.7
  },
  treeToggleCount: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  }
}))

function waiting(row: HomeBotRow): number {
  if (row.kind === 'group') {
    return Number(row.dot === 'permission')
  }
  return row.kind === 'bot' && !row.bot.paused ? row.needsYou : 0
}

/** Every computer's bots as one list: loose rows that need you, the desktops' folders, then the rest. */
export function MobileHomeBotList({
  rows,
  listedRows,
  folders,
  query,
  narrowed,
  enableChatTree,
  clientOf,
  onNavigateHref,
  onOpen
}: {
  rows: HomeBots['rows']
  listedRows: HomeBots['rows']
  folders: readonly HomeBotFolder[]
  query: string
  narrowed: boolean
  enableChatTree?: boolean
  clientOf?: (hostId: string) => RpcClient | null
  onNavigateHref?: (href: string) => void
  onOpen: (row: HomeBotRow, paneKey?: string) => void
}) {
  const list = useThemedStyles(homeListStylesSheet)
  const t = useMobileTranslation()
  const arranged = useMemo(() => {
    const { loose, folders: filed } = arrangeByFolders(
      listedRows,
      { folders: [...folders] },
      (row) => row.key
    )
    const hostLabels = new Map(folders.map((folder) => [folder.id, folder.hostLabel]))
    const names = new Map<string, number>()
    for (const { name } of filed) {
      names.set(name, (names.get(name) ?? 0) + 1)
    }
    const needsYou = (row: HomeBotRow) => row.needsYou > 0 || waiting(row) > 0
    return {
      first: loose.filter(needsYou),
      rest: loose.filter((row) => !needsYou(row)),
      folders: filed.map((folder) => ({
        ...folder,
        waiting: folder.rows.reduce((sum, row) => sum + waiting(row), 0),
        hostLabel: (names.get(folder.name) ?? 0) > 1 ? hostLabels.get(folder.id) : undefined
      }))
    }
  }, [listedRows, folders])
  const named = useMemo(() => {
    const keys = sameNameKeys(narrowed ? rows : listedRows)
    const words = query.trim().toLowerCase()
    if (narrowed && words) {
      // A row its computer's name found says which computer that is.
      for (const { key, title, hostLabel } of rows) {
        if (!title.toLowerCase().includes(words) && hostLabel.toLowerCase().includes(words)) {
          keys.add(key)
        }
      }
    }
    return keys
  }, [narrowed, rows, listedRows, query])
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  // Seed once per folder so a refresh cannot change the phone's disclosure state.
  let seeded: Map<string, boolean> | undefined
  for (const folder of arranged.folders) {
    if (!folds.has(folder.id)) {
      seeded ??= new Map(folds)
      seeded.set(folder.id, folder.folded)
    }
  }
  if (seeded) {
    setFolds(seeded)
  }
  if (rows.length === 0) {
    return null
  }
  const plainRows = (members: HomeBots['rows']) => (
    <MobileHomeBotRows
      {...{ enableChatTree, clientOf, onNavigateHref }}
      rows={members}
      grouped
      plain
      nameComputer={named}
      onOpen={onOpen}
    />
  )
  return (
    <View style={[list.group, { marginTop: spacing.sm }]}>
      {narrowed ? (
        plainRows(rows)
      ) : (
        <>
          {plainRows(arranged.first)}
          {arranged.folders.map((folder) => {
            const folded = folds.get(folder.id) ?? folder.folded
            return (
              <Fragment key={folder.id}>
                <MobileHomeBotFolderRow
                  {...folder}
                  {...homeBotFolderSummary(folder.rows, folded)}
                  t={t}
                  folded={folded}
                  onFoldChange={(id, next) => setFolds((prev) => new Map(prev).set(id, next))}
                />
                {folded ? null : (
                  <View style={{ paddingLeft: spacing.md }}>{plainRows(folder.rows)}</View>
                )}
              </Fragment>
            )
          })}
          {plainRows(arranged.rest)}
        </>
      )}
    </View>
  )
}
