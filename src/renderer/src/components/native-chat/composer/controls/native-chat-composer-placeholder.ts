import type { NativeChatAfterStopSend } from '../submit/native-chat-composer-target'
import { translate } from '../../../../i18n/i18n'
import type { Translate } from '../../../../i18n/use-translate'
import {
  NATIVE_CHAT_TURN_STATUS_COPY,
  NATIVE_CHAT_COMPOSER_PLACEHOLDER
} from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import { isManagedWebClient } from '../../../fengshen-modules/guanlan-analysis-steps'
import {
  MANAGED_COMPOSER_PLACEHOLDER,
  MANAGED_CONNECTING_STATUS_COPY
} from '../../managed-web-whitelabel'

export function nativeChatComposerPlaceholder(
  hasPty: boolean,
  canSend: boolean,
  afterStop?: NativeChatAfterStopSend,
  t: Translate = translate
): string {
  if (isManagedWebClient()) {
    if (!hasPty) {
      return MANAGED_CONNECTING_STATUS_COPY
    }
    return canSend ? MANAGED_COMPOSER_PLACEHOLDER : '当前会话正在其他设备输入中…'
  }
  if (!hasPty) {
    return t(
      'components.native-chat.composer.noPty',
      'No live terminal — toggle back to reconnect.'
    )
  }
  if (!canSend) {
    return t('components.native-chat.composer.locked', 'Input is held by another device.')
  }
  if (afterStop === 'queue') {
    return t(
      'components.native-chat.status.queueAfterStop',
      NATIVE_CHAT_TURN_STATUS_COPY.queueAfterStop
    )
  }
  if (afterStop === 'send') {
    return t(
      'components.native-chat.status.sendAfterStop',
      NATIVE_CHAT_TURN_STATUS_COPY.sendAfterStop
    )
  }
  return t('components.native-chat.composer.placeholder', NATIVE_CHAT_COMPOSER_PLACEHOLDER)
}
