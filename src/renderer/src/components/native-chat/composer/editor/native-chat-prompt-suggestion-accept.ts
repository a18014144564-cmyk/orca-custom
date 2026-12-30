import type { KeyboardEvent } from 'react'
import type { NativeChatComposerInput } from './native-chat-composer-input'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'

/** Puts the shown suggestion in the empty draft, as typing it would; nothing is sent. */
export function insertNativeChatPromptSuggestion(
  suggestion: string | undefined,
  input: NativeChatComposerInput | null,
  isComposing?: () => boolean
): boolean {
  if (
    !suggestion ||
    !input?.insertText ||
    input.disabled ||
    input.value !== '' ||
    isComposing?.()
  ) {
    return false
  }
  input.focus()
  input.insertText(suggestion)
  input.setSelectionRange?.(suggestion.length, suggestion.length)
  return true
}

/** Tab or Right Arrow accepts the shown suggestion. */
export function acceptNativeChatPromptSuggestion(
  event: KeyboardEvent<HTMLElement>,
  suggestion: string | undefined,
  input: NativeChatComposerInput | null,
  isComposing: () => boolean,
  options?: { acceptEnter?: boolean; onDismiss?: () => void }
): boolean {
  if (
    isComposing() ||
    event.nativeEvent.isComposing ||
    event.keyCode === 229 ||
    isImeOwnedKeyboardEvent(event)
  ) {
    return false
  }
  const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey
  if (!plain) {
    return false
  }
  if (
    event.key === 'Escape' &&
    options?.onDismiss &&
    suggestion &&
    input &&
    !input.disabled &&
    input.value === ''
  ) {
    event.preventDefault()
    event.stopPropagation()
    options.onDismiss()
    return true
  }
  if (
    (event.key === 'Tab' ||
      event.key === 'ArrowRight' ||
      (options?.acceptEnter === true && event.key === 'Enter' && !event.repeat)) &&
    insertNativeChatPromptSuggestion(suggestion, input, isComposing)
  ) {
    event.preventDefault()
    return true
  }
  return false
}
