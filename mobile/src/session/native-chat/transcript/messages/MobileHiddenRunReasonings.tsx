import { View, type StyleProp, type ViewStyle } from 'react-native'
import type * as Chat from '../../../../../../src/shared/native-chat/native-chat-types'
import { deriveNativeChatRowContent } from '../../../../../../src/shared/native-chat/transcript/row-content/native-chat-row-content'
import { MobileNativeChatReasoningRow } from '../message-content/MobileNativeChatReasoningRow'
import { mobileNativeChatRowId } from '../viewport/mobile-native-chat-reading-place'
import { MobileNativeChatBackgroundTaskRun } from './MobileNativeChatBackgroundTaskRun'
import { Prose } from '../message-content/MobileNativeChatProse'

export function renderToolViewedImages(
  viewedImages: readonly Chat.NativeChatImageRefBlock[],
  fontScale: number,
  onLongPress?: () => void
): React.JSX.Element[] | undefined {
  if (viewedImages.length === 0) {
    return undefined
  }
  return viewedImages.map((image) => (
    <Prose key={image.path} block={image} text="" fontScale={fontScale} onLongPress={onLongPress} />
  ))
}
import { MobileNativeChatPullRequestEventLine } from './MobileNativeChatPullRequestEventLine'
import { MobileNativeChatBrowserCompletionRow } from './MobileNativeChatBrowserCompletionRow'
import { MobileNativeChatNoticeRow } from '../notices/MobileNativeChatNoticeRow'
import { MobileNativeChatResolutionReceipt } from './MobileNativeChatResolutionReceipt'

export function MobileResolutionReceiptRow(props: {
  rowId: string
  rowStyle: StyleProp<ViewStyle>
  body: Parameters<typeof MobileNativeChatResolutionReceipt>[0]['body']
  awaiting?: boolean
  itemId: string
  fontScale: number
}): React.JSX.Element {
  return (
    <View style={props.rowStyle} testID={mobileNativeChatRowId(props.rowId)}>
      <MobileNativeChatResolutionReceipt
        body={props.body}
        awaiting={props.awaiting}
        itemId={props.itemId}
        disclosureKey={`receipt:${props.rowId}`}
        fontScale={props.fontScale}
      />
    </View>
  )
}

export function MobileMessageLeadingNotice(props: {
  pullRequestEvent?: Chat.NativeChatTextBlock
  browserCompletion?: Chat.NativeChatTextBlock
  isSystem: boolean
  blocks: Chat.NativeChatBlock[]
  messageId: string
  timestamp: number | null
  fontScale: number
  onLongPress?: () => void
}): React.JSX.Element | null {
  if (props.pullRequestEvent) {
    return (
      <MobileNativeChatPullRequestEventLine
        block={props.pullRequestEvent}
        messageId={props.messageId}
        timestamp={props.timestamp}
        fontScale={props.fontScale}
        onLongPress={props.onLongPress}
      />
    )
  }
  if (props.browserCompletion) {
    return (
      <MobileNativeChatBrowserCompletionRow
        title={props.browserCompletion.text}
        timestamp={props.timestamp}
        fontScale={props.fontScale}
      />
    )
  }
  if (props.isSystem) {
    return (
      <MobileNativeChatNoticeRow
        blocks={props.blocks}
        fontScale={props.fontScale}
        onLongPress={props.onLongPress}
        cardId={props.messageId}
        timestamp={props.timestamp}
      />
    )
  }
  return null
}

export function extractVisibleRunReasonings(
  workRun: readonly Chat.NativeChatMessage[] | undefined,
  showToolDetails: boolean,
  showReasoning: boolean
): readonly { message: Chat.NativeChatMessage; markdown: string }[] {
  if (showToolDetails || !showReasoning || !workRun) {
    return []
  }
  const out: { message: Chat.NativeChatMessage; markdown: string }[] = []
  for (const member of workRun) {
    if (member.role !== 'reasoning') {
      continue
    }
    const markdown = deriveNativeChatRowContent(member.blocks).markdown
    if (markdown.trim().length > 0) {
      out.push({ message: member, markdown })
    }
  }
  return out
}

export function isHiddenEmptyMessage(
  hasStandardContent: boolean,
  drawnProseCount: number,
  askRow: unknown,
  showToolRun: boolean,
  runReasoningsCount: number,
  visibleTasksCount: number
): boolean {
  return (
    !hasStandardContent &&
    drawnProseCount === 0 &&
    !askRow &&
    !showToolRun &&
    runReasoningsCount === 0 &&
    visibleTasksCount === 0
  )
}

export function MobileStandaloneReasoningRow(props: {
  message: Chat.NativeChatMessage
  rowId: string
  rowStyle: StyleProp<ViewStyle>
  showReasoning: boolean
  reasoningIsLive?: boolean
  fontScale: number
  live: boolean
  expanded?: boolean
  onToggle?: (key: string) => void
  onLongPress?: () => void
  showFull: React.ReactNode
}): React.JSX.Element | null {
  const markdown = deriveNativeChatRowContent(props.message.blocks).markdown
  if (!props.showReasoning || markdown.trim().length === 0 || props.reasoningIsLive) {
    return null
  }
  return (
    <View style={props.rowStyle} testID={mobileNativeChatRowId(props.rowId)}>
      <MobileNativeChatReasoningRow
        message={props.message}
        markdown={markdown}
        fontScale={props.fontScale}
        live={props.live}
        expanded={props.expanded}
        onToggle={props.onToggle}
        onLongPress={props.onLongPress}
      />
      {props.showFull}
    </View>
  )
}

export function MobileHiddenRunReasonings(props: {
  items: readonly { message: Chat.NativeChatMessage; markdown: string }[]
  fontScale: number
  live: boolean
  onToggle?: (key: string) => void
  onLongPress?: () => void
}): React.JSX.Element | null {
  if (props.items.length === 0) {
    return null
  }
  return (
    <>
      {props.items.map(({ message, markdown }) => (
        <MobileNativeChatReasoningRow
          key={message.id}
          message={message}
          markdown={markdown}
          fontScale={props.fontScale}
          live={props.live}
          onToggle={props.onToggle}
          onLongPress={props.onLongPress}
        />
      ))}
    </>
  )
}

export function MobileTasksAndHiddenReasonings(props: {
  tasks: readonly Chat.NativeChatBackgroundTaskBlock[]
  items: readonly { message: Chat.NativeChatMessage; markdown: string }[]
  fontScale: number
  live: boolean
  onToggle?: (key: string) => void
  onLongPress?: () => void
}): React.JSX.Element {
  return (
    <>
      {props.tasks.map((task) => (
        <MobileNativeChatBackgroundTaskRun
          key={task.taskId}
          block={task}
          fontScale={props.fontScale}
        />
      ))}
      <MobileHiddenRunReasonings
        items={props.items}
        fontScale={props.fontScale}
        live={props.live}
        onToggle={props.onToggle}
        onLongPress={props.onLongPress}
      />
    </>
  )
}
