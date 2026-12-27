import { Text, View } from 'react-native'
import * as Chat from '../../../../../../src/shared/native-chat/native-chat-types'
import { splitTaskGoalSegments } from '../../../../../../src/shared/dispatch/dispatch-task-goal-highlight'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import type { MobileNativeChatVisualRender } from '../../visual/mobile-native-chat-visual-context'
import { MobileNativeChatSubagentGroup } from './MobileNativeChatSubagentGroup'
import { MobileNativeChatTurnStatus } from './MobileNativeChatTurnStatus'
import type { MobileNativeChatMessageProps } from './mobile-native-chat-message-props'
import { MobileNativeChatAwaitingInputRow } from './MobileNativeChatAwaitingInputRow'
import { nativeChatAskRunSubject } from '../../../../../../src/shared/native-chat/input/questions/native-chat-ask-row'
import { Prose, userProseText } from '../message-content/MobileNativeChatProse'
import { TextAttachmentActions } from '../message-actions/MobileNativeChatTextAttachmentActions'

const ASK_PROMPT_TARGET = { kind: 'ask' } as const

function MobileTaskGoalLine(props: { text: string; fontScale: number }) {
  const colors = useMobileColors()
  return (
    <Text
      selectable
      style={{
        color: colors.statusAmberText,
        fontWeight: '700',
        fontSize: Math.round(14 * props.fontScale),
        lineHeight: Math.round(21 * props.fontScale),
        marginBottom: 4
      }}
    >
      {props.text}
    </Text>
  )
}

export function renderMobileNativeChatAskRow(
  asks: Parameters<typeof nativeChatAskRunSubject>[0],
  pending: boolean,
  fontScale: number,
  keyId: string
) {
  return asks.length > 0 ? (
    <MobileNativeChatAwaitingInputRow
      subject={nativeChatAskRunSubject(asks)}
      pending={pending}
      promptTarget={ASK_PROMPT_TARGET}
      fontScale={fontScale}
      listsQuestions={false}
      disclosureKey={`ask:${keyId}`}
    />
  ) : null
}

export function renderMobileNativeChatStatusRow({
  turnStatus,
  turnStatusAbove,
  turnStatusGap,
  turnExpanded,
  fontScale,
  turnKey,
  onToggleTurn,
  turnStatusLive,
  turnSummary,
  turnFoldedStepCount
}: {
  turnStatus?: MobileNativeChatMessageProps['turnStatus']
  turnStatusAbove: boolean
  turnStatusGap: number
  turnExpanded?: boolean
  fontScale: number
  turnKey?: string
  onToggleTurn?: (turnKey: string) => void
  turnStatusLive: boolean
  turnSummary?: MobileNativeChatMessageProps['turnSummary']
  turnFoldedStepCount?: number
}) {
  if (!turnStatus) {
    return null
  }
  return (
    <View
      style={turnStatusAbove ? { paddingBottom: turnStatusGap } : { paddingTop: turnStatusGap }}
    >
      <MobileNativeChatTurnStatus
        startedAt={turnStatus.startedAt}
        workedSeconds={turnStatus.workedSeconds}
        verdict={turnStatus.verdict}
        expanded={turnExpanded ?? false}
        fontScale={fontScale}
        onToggleExpanded={turnKey && onToggleTurn ? () => onToggleTurn(turnKey) : undefined}
        live={turnStatusLive}
        summary={turnSummary}
        foldedStepCount={turnFoldedStepCount}
      />
    </View>
  )
}

export function createMobileNativeChatProseRow({
  message,
  isSystem,
  isUser,
  structuredActivityUi,
  fontScale,
  onLongPress,
  renderVisual,
  growingBlock,
  pastedText
}: {
  message: Chat.NativeChatMessage
  isSystem: boolean
  isUser: boolean
  structuredActivityUi?: boolean
  fontScale: number
  onLongPress?: () => void
  renderVisual?: MobileNativeChatVisualRender
  growingBlock?: Chat.NativeChatBlock
  pastedText: string
}) {
  // Paced prose calls this from its own renders too, so the key must not depend on earlier calls.
  const proseRow = (block: Chat.NativeChatBlock, key: number, text: string, revealing = false) => {
    const textKey = `${message.id}:text:${key}`
    return Chat.isSubagentGroupBlock(block) ? (
      <MobileNativeChatSubagentGroup
        key={`subagent-group:${block.groupId}`}
        block={block}
        fontScale={fontScale}
      />
    ) : isSystem ? null : isUser && Chat.isTextBlock(block) ? (
      <View key={textKey}>
        {splitTaskGoalSegments(structuredActivityUi ? userProseText(message, text).text : text).map(
          (seg, idx) =>
            seg.kind === 'goal' ? (
              <MobileTaskGoalLine
                key={`${textKey}:g:${idx}`}
                text={seg.text}
                fontScale={fontScale}
              />
            ) : (
              <Prose
                key={`${textKey}:t:${idx}`}
                rowKey={`${textKey}:t:${idx}`}
                block={block}
                userMessage
                fontScale={fontScale}
                onLongPress={onLongPress}
                {...(structuredActivityUi ? userProseText(message, text) : {})}
                text={seg.text}
              />
            )
        )}
        {structuredActivityUi ? (
          <TextAttachmentActions text={text} pastedText={pastedText} />
        ) : null}
      </View>
    ) : (
      <View key={key}>
        <Prose
          rowKey={textKey}
          block={block}
          userMessage={isUser}
          fontScale={fontScale}
          onLongPress={onLongPress}
          renderVisual={message.role === 'assistant' ? renderVisual : undefined}
          text={text}
          growing={block === growingBlock}
          revealing={revealing}
        />
      </View>
    )
  }
  return proseRow
}
