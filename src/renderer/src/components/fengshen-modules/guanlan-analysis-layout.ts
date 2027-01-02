import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import { deriveNativeChatRowContent } from '../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import type { NativeChatTranscriptSlot } from '../native-chat/conversation/slots/native-chat-transcript-slots'

export type GuanlanMessageSlot = Extract<NativeChatTranscriptSlot, { kind: 'message' }>
export type GuanlanProgressStatus = NonNullable<GuanlanMessageSlot['status']>

export type GuanlanProgressCardPlacement = {
  turnKey: string | undefined
  position: 'above' | 'below'
  showAvatar: boolean
  status: GuanlanProgressStatus
  fallbackMessages?: readonly NativeChatMessage[]
  leaving?: 'row' | 'bar'
}

export type GuanlanTurnAnalysisState = {
  messagesByTurn: ReadonlyMap<string, NativeChatMessage[]>
  cardPlacements: ReadonlyMap<string, GuanlanProgressCardPlacement>
  suppressedAvatarMessageIds: ReadonlySet<string>
  stopping: boolean
  hasActiveCard: boolean
}

function hasVisibleAssistantProse(message: NativeChatMessage): boolean {
  if (message.role !== 'assistant') {
    return false
  }
  const content = deriveNativeChatRowContent(message.blocks)
  return content.hasText || content.hasImages
}

function slotDrawsAssistantProse(slot: GuanlanMessageSlot): boolean {
  return (
    slot.drawsMessage &&
    !slot.receipt &&
    !slot.updates &&
    !slot.needsYou &&
    !slot.itemNotes &&
    hasVisibleAssistantProse(slot.message)
  )
}

export function buildGuanlanTurnLayout(
  slots: readonly NativeChatTranscriptSlot[],
  messagesByTurn: GuanlanTurnAnalysisState['messagesByTurn']
): {
  cardPlacements: ReadonlyMap<string, GuanlanProgressCardPlacement>
  suppressedAvatarMessageIds: ReadonlySet<string>
} {
  const visibleByTurn = new Map<string, GuanlanMessageSlot[]>()
  const visibleUnkeyed = new Set<GuanlanMessageSlot>()
  for (const slot of slots) {
    if (slot.kind !== 'message' || !slotDrawsAssistantProse(slot)) {
      continue
    }
    if (slot.turnKey == null) {
      visibleUnkeyed.add(slot)
    } else {
      const visible = visibleByTurn.get(slot.turnKey)
      if (visible) {
        visible.push(slot)
      } else {
        visibleByTurn.set(slot.turnKey, [slot])
      }
    }
  }

  const placements = new Map<string, GuanlanProgressCardPlacement>()
  const suppressedAvatarMessageIds = new Set<string>()
  const cardAvatarTurns = new Set<string>()
  for (const slot of slots) {
    if (slot.kind !== 'message' || slot.status == null) {
      continue
    }
    const { turnKey, status, workRun, leaving, message } = slot
    const turnMessages = (turnKey != null ? messagesByTurn.get(turnKey) : undefined) ??
      workRun ?? [message]
    const firstToolIndex = turnMessages.findIndex((msg) =>
      msg.blocks.some((block) => block.type === 'tool-call')
    )
    const visibleAssistantSlots =
      turnKey != null ? (visibleByTurn.get(turnKey) ?? []) : visibleUnkeyed.has(slot) ? [slot] : []
    let openingSlot: GuanlanMessageSlot | undefined
    if (firstToolIndex !== -1) {
      const messageIndices = new Map(turnMessages.map((msg, index) => [msg.id, index]))
      openingSlot = visibleAssistantSlots.findLast((visible) => {
        const index = messageIndices.get(visible.message.id)
        return index !== undefined && index <= firstToolIndex
      })
    } else if (status.workedSeconds == null) {
      openingSlot = visibleAssistantSlots.at(-1)
    }
    const hostSlot = openingSlot ?? slot
    const position: 'above' | 'below' = openingSlot || !slot.statusAbove ? 'below' : 'above'
    const hostDrawsAssistantBeforeCard = position === 'below' && slotDrawsAssistantProse(hostSlot)
    const showAvatar = !hostDrawsAssistantBeforeCard
    if (showAvatar) {
      if (turnKey != null) {
        cardAvatarTurns.add(turnKey)
      }
      if (hostSlot.message.role === 'assistant') {
        suppressedAvatarMessageIds.add(hostSlot.message.id)
      }
    }
    placements.set(hostSlot.message.id, {
      turnKey,
      position,
      showAvatar,
      status,
      fallbackMessages: workRun,
      leaving
    })
  }
  for (const [turnKey, visibleSlots] of visibleByTurn) {
    const suppressed = cardAvatarTurns.has(turnKey) ? visibleSlots : visibleSlots.slice(1)
    for (const visible of suppressed) {
      suppressedAvatarMessageIds.add(visible.message.id)
    }
  }
  return { cardPlacements: placements, suppressedAvatarMessageIds }
}

export function resolveManagedSlotCard(
  slot: GuanlanMessageSlot,
  turn: GuanlanTurnAnalysisState | null
): GuanlanProgressCardPlacement | undefined {
  if (turn != null) {
    return turn.cardPlacements.get(slot.message.id)
  }
  const { status, message } = slot
  if (status == null) {
    return undefined
  }
  const showsOpening =
    status.workedSeconds == null && slot.drawsMessage && hasVisibleAssistantProse(message)
  const position: 'above' | 'below' = showsOpening || !slot.statusAbove ? 'below' : 'above'
  const hostDrawsAssistantBeforeCard = position === 'below' && slotDrawsAssistantProse(slot)
  return {
    turnKey: slot.turnKey,
    position,
    showAvatar: !hostDrawsAssistantBeforeCard,
    status,
    fallbackMessages: slot.workRun,
    leaving: slot.leaving
  }
}
