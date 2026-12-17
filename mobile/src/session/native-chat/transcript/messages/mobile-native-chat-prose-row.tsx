import { View } from 'react-native'
import * as Chat from '../../../../../../src/shared/native-chat/native-chat-types'
import type { MobileNativeChatVisualRender } from '../../visual/mobile-native-chat-visual-context'
import { MobileNativeChatSubagentGroup } from './MobileNativeChatSubagentGroup'
import { Prose, userProseText } from '../message-content/MobileNativeChatProse'
import { TextAttachmentActions } from '../message-actions/MobileNativeChatTextAttachmentActions'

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
    ) : isSystem ? null : isUser && structuredActivityUi && Chat.isTextBlock(block) ? (
      <View key={textKey}>
        <Prose
          block={block}
          userMessage
          fontScale={fontScale}
          onLongPress={onLongPress}
          {...userProseText(message, text)}
        />
        <TextAttachmentActions text={text} pastedText={pastedText} />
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
