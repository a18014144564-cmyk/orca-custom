import {
  AudioLines,
  Bot,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleCheck,
  Folder,
  Laptop,
  MessageCircleMore,
  Monitor,
  Pin,
  Server,
  Users
} from 'lucide-react-native'
import { RunningPendingItems } from './RunningPendingItems'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { ActionSheetModal } from '../../components/sheets/ActionSheetModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { pressedStyle, radii } from '../../theme/mobile-theme'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { formatMobileRelativeTime } from './mobile-codex-helpers'
import {
  directRunningTarget,
  isCompleted,
  runningGroupName,
  runningQuestion,
  runningSourceTag,
  runningTitle,
  type RunningCardSection
} from './mobile-running-display'
import { runningDeviceStyles } from './mobile-running-device-styles'
import type {
  MobileRunningWindowItem as Item,
  MobileRunningWindowTree as Tree
} from './mobile-running-tree'
import { getDismissibleRunningTreeItems } from './mobile-running-tree'
import { MobileRunningSwipeClearRow } from './MobileRunningSwipeClearRow'
import type { RunningViewProps } from './MobileHomeRunningTab'

type Actions = Pick<
  RunningViewProps,
  | 'clients'
  | 'now'
  | 'isSelected'
  | 'handleOpenItem'
  | 'handleLongPressItems'
  | 'handleDismissItems'
>

export function RunningSessionRow({
  item,
  actions,
  last,
  list = false
}: {
  item: Item
  actions: Actions
  last?: boolean
  list?: boolean
}) {
  const t = useMobileTranslation()
  const s = useThemedStyles(runningDeviceStyles)
  const colors = useMobileColors()
  const waiting = item.status === 'attention'
  const idle = item.status === 'idle'
  const done = isCompleted(item)
  const Icon = waiting ? MessageCircleMore : !idle ? AudioLines : done ? CircleCheck : Circle
  const title = runningTitle(item, t)
  const question = done ? '' : runningQuestion(item)
  const age = formatMobileRelativeTime(item.lastActivityAt, actions.now)
  const status = waiting
    ? t('runningPanel.replyDue', 'Reply')
    : done
      ? t('runningPanel.success', 'Run successful')
      : idle
        ? t('runningPanel.quiet', 'Idle')
        : t('runningPanel.executing', 'Working')
  const workerLabel = item.workerCount
    ? t('components.native-chat.workerDock.workerCount', '{{count}} workers', {
        count: item.workerCount
      })
    : ''
  const clearable = idle && !item.pinned
  return (
    <MobileRunningSwipeClearRow
      enabled={clearable}
      borderRadius={list ? 0 : radii.tile}
      accessibilityLabel={t('runningPanel.remove', 'Clear') + ' ' + title}
      onClear={() => actions.handleDismissItems([item])}
    >
      {(guard) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[title, question, status, workerLabel, item.deviceName]
            .filter(Boolean)
            .join(' · ')}
          accessibilityState={{ selected: actions.isSelected(item) }}
          onPress={guard(() => actions.handleOpenItem(item))}
          onLongPress={() => actions.handleLongPressItems(item, clearable ? [item] : [])}
          style={({ pressed }) => [!list && s.branch, pressed && pressedStyle]}
        >
          {!list && (
            <>
              {!last && <View style={s.stem} />}
              <View style={s.elbow} />
            </>
          )}
          <View
            style={[
              list ? s.listRow : s.leaf,
              waiting && s.wait,
              actions.isSelected(item) && s.selected
            ]}
          >
            <Icon
              size={list ? 18 : 16}
              color={
                waiting
                  ? colors.agentQuestionText
                  : idle && !done
                    ? colors.textMuted
                    : colors.statusGreen
              }
            />
            <View style={s.listInfo}>
              <View style={s.row}>
                <Text style={[s.text, s.flex, { fontWeight: '600' }]} numberOfLines={1}>
                  {title}
                </Text>
                {item.pinned && <Pin size={13} color={colors.skillToken} />}
                <Text numberOfLines={1} style={[s.meta, waiting && s.accent]}>
                  {workerLabel
                    ? [status, workerLabel].join(' ? ')
                    : !list && waiting
                      ? status
                      : age}
                </Text>
              </View>
              {!!question && question !== title && (
                <Text style={s.secondary} numberOfLines={waiting ? 2 : 1}>
                  {question}
                </Text>
              )}
              {list && (
                <Text style={s.meta} numberOfLines={1}>
                  {[runningGroupName(item), item.deviceName].filter((v) => v !== title).join(' · ')}
                </Text>
              )}
            </View>
          </View>
        </Pressable>
      )}
    </MobileRunningSwipeClearRow>
  )
}

function RunningBranch({
  tree,
  actions,
  embedded = false,
  sourceTag
}: {
  tree: Tree
  actions: Actions
  embedded?: boolean
  sourceTag?: string
}) {
  const t = useMobileTranslation()
  const s = useThemedStyles(runningDeviceStyles)
  const c = useMobileColors()
  const [choice, setChoice] = useState<'open' | 'closing' | null>(null)
  const [folded, setFolded] = useState(false)
  const [showIdle, setShowIdle] = useState(true)
  const { parent } = tree
  const dismissible = getDismissibleRunningTreeItems(tree)
  const ordered = [parent, ...tree.children]
  const active = ordered.filter((item) => item.status !== 'idle')
  const waiting = active.filter((item) => item.status === 'attention')
  const other = ordered.filter((item) => item.status === 'idle')
  const priority = [...waiting, ...active.filter((item) => item.status === 'working')]
  const successes = other.filter(isCompleted)
  const open = !folded
  const visible = [...priority, ...other.filter((i) => i.pinned || isCompleted(i) || showIdle)]
  const hidden = other.filter((i) => !i.pinned && !isCompleted(i)).length
  const Icon = parent.kind === 'bot' ? Bot : parent.kind === 'team' ? Users : Folder
  const Arrow = open ? ChevronDown : ChevronRight
  const IdleArrow = showIdle ? ChevronDown : ChevronRight
  const name = runningGroupName(parent)
  const toggle = () => setFolded(open)
  const onParent = () => {
    const direct = directRunningTarget(ordered)
    if (direct) {
      actions.handleOpenItem(direct)
    } else if (!active.length || !open) {
      toggle()
    } else {
      setChoice('open')
    }
  }
  const foldLabel = open
    ? t('runningPanel.collapse', 'Collapse')
    : t('runningPanel.expand', 'Expand')
  return (
    <View style={embedded ? undefined : s.group}>
      <MobileRunningSwipeClearRow
        enabled={dismissible.length > 0}
        borderRadius={embedded ? 0 : radii.surface}
        accessibilityLabel={t('runningPanel.clearGroup', 'Clear group') + ' ' + name}
        onClear={() => actions.handleDismissItems(dismissible)}
      >
        {(guard) => (
          <View style={s.groupHead}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={foldLabel + ' ' + name}
              accessibilityState={{ expanded: open }}
              onPress={guard(toggle)}
              style={s.fold}
            >
              <Arrow size={17} color={c.textMuted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={name}
              onPress={guard(onParent)}
              onLongPress={() => actions.handleLongPressItems(parent, dismissible)}
              style={({ pressed }) => [s.parent, pressed && pressedStyle]}
            >
              <Icon size={21} color={parent.kind === 'bot' ? c.skillToken : c.textPrimary} />
              <Text style={s.heading} numberOfLines={1}>
                {name}
              </Text>
              {sourceTag ? (
                <Text style={s.sourceTag} numberOfLines={1}>
                  {sourceTag}
                </Text>
              ) : null}
            </Pressable>
            {!open && successes.length > 0 && (
              <View style={s.row} accessibilityLabel={t('runningPanel.success', 'Run successful')}>
                <CircleCheck size={17} color={c.statusGreen} />
                <Text style={s.meta}>{successes.length}</Text>
              </View>
            )}
            {open && hidden > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showIdle }}
                onPress={guard(() => setShowIdle((v) => !v))}
                style={s.quiet}
              >
                <Text style={s.meta} numberOfLines={1}>
                  {t('session.smartKeys.history', 'History')} {hidden}
                </Text>
                <IdleArrow size={14} color={c.textMuted} />
              </Pressable>
            ) : !open && (active.length > 0 || !successes.length) ? (
              <Text style={[s.meta, waiting.length > 0 && s.accent]}>
                {waiting.length
                  ? t('runningPanel.replyDue', 'Reply') + ' ' + waiting.length
                  : active.length
                    ? t('runningPanel.executing', 'Working') + ' ' + active.length
                    : t('runningPanel.quiet', 'Idle') + ' ' + other.length}
              </Text>
            ) : null}
          </View>
        )}
      </MobileRunningSwipeClearRow>
      {open && (
        <View style={s.branches}>
          {visible.map((item, index) =>
            item.status === 'attention' &&
            item.botRow?.kind === 'bot' &&
            item.botRow.pendingItemCount ? (
              <RunningPendingItems
                key={item.key}
                row={item.botRow}
                clients={actions.clients}
                now={actions.now}
                onOpen={() => actions.handleOpenItem(item)}
              />
            ) : (
              <RunningSessionRow
                key={item.key}
                item={item}
                actions={actions}
                last={index === visible.length - 1}
              />
            )
          )}
        </View>
      )}
      {choice && (
        <ActionSheetModal
          visible={choice === 'open'}
          title={t('runningPanel.chooseSession', 'Choose a session')}
          message={name}
          actions={priority.map((item) => ({
            id: item.key,
            label: runningTitle(item, t),
            hint: runningQuestion(item) || undefined,
            status:
              item.status === 'attention'
                ? t('runningPanel.replyDue', 'Reply')
                : t('runningPanel.executing', 'Working'),
            closeBeforePress: true,
            onPress: () => actions.handleOpenItem(item)
          }))}
          onClose={() => setChoice('closing')}
          onAfterClose={() => setChoice(null)}
        />
      )}
    </View>
  )
}

export function RunningDevice({
  section,
  actions
}: {
  section: RunningCardSection
  actions: Actions
}) {
  const [closed, setClosed] = useState(false)
  const s = useThemedStyles(runningDeviceStyles)
  const c = useMobileColors()
  if (section.trees.length === 0) {
    return null
  }
  const Icon =
    section.kind === 'win'
      ? Monitor
      : section.kind === 'bot'
        ? Bot
        : section.kind === 'mac'
          ? Laptop
          : Server
  const iconColor = section.kind === 'bot' ? c.skillToken : c.textSecondary
  const Arrow = closed ? ChevronRight : ChevronDown
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: !closed }}
        onPress={() => setClosed((v) => !v)}
        style={s.device}
      >
        <Icon size={17} color={iconColor} />
        <Text style={s.deviceTitle} numberOfLines={1}>
          {section.title}
        </Text>
        <Text style={[s.meta, s.flex]} numberOfLines={1}>
          {section.subtitle}
        </Text>
        <Arrow size={16} color={c.textMuted} />
      </Pressable>
      <View style={[s.groups, closed && { display: 'none' }]}>
        <View style={s.group}>
          {section.trees.map((tree, index) => (
            <View key={tree.groupKey}>
              {index > 0 && <View style={s.branchDivider} />}
              <RunningBranch
                tree={tree}
                actions={actions}
                embedded
                sourceTag={section.showSourceTag ? runningSourceTag(tree.parent) : undefined}
              />
            </View>
          ))}
        </View>
      </View>
    </View>
  )
}
