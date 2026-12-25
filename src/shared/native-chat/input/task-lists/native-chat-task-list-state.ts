import {
  nativeChatTaskListTool,
  normalizeNativeChatTaskList,
  type NativeChatTaskList,
  type NativeChatTaskListTool
} from './native-chat-task-list'
import { removedTaskListPlanId } from './native-chat-task-list-frames'
import type { NativeChatMessage, NativeChatToolCallBlock } from '../../native-chat-types'
import { pairToolBlocks } from '../../tools/native-chat-tool-pairs'

// Folding copies messages but keeps their blocks, so each call normalizes once and keeps identity.
const callSnapshots = new WeakMap<NativeChatToolCallBlock, NativeChatTaskList | null>()

export function nativeChatTaskListFromCall(
  call: NativeChatToolCallBlock
): NativeChatTaskList | null {
  if (!callSnapshots.has(call)) {
    callSnapshots.set(call, normalizeNativeChatTaskList(call.name, call.input))
  }
  return callSnapshots.get(call) ?? null
}

type DockEntry = { list: NativeChatTaskList; tool: NativeChatTaskListTool; running: boolean }
const snapshots = new WeakMap<NativeChatMessage, DockEntry[] | null>()

function messageSnapshots(message: NativeChatMessage): DockEntry[] | null {
  const cached = snapshots.get(message)
  if (cached !== undefined) {
    return cached
  }
  let entries: DockEntry[] | null = null
  if (message.role === 'assistant') {
    for (const { call, result } of pairToolBlocks(message.blocks)) {
      if (!call || call.state === 'failed' || result?.isError) {
        continue
      }
      const list = nativeChatTaskListFromCall(call)
      const tool = list ? nativeChatTaskListTool(call.name) : null
      if (list && tool) {
        entries ??= []
        entries.push({ list, tool, running: call.state === 'running' })
      }
    }
  }
  snapshots.set(message, entries)
  return entries
}

const finished = (list: NativeChatTaskList): boolean =>
  list.tasks.every(({ status }) => status !== 'pending' && status !== 'in_progress')

function isCompactionBoundary(message: NativeChatMessage): boolean {
  return message.blocks.some(
    (block) => block.type === 'text' && block.presentation === 'compaction'
  )
}

function hasAssistantReplyText(message: NativeChatMessage): boolean {
  return (
    message.role === 'assistant' &&
    message.blocks.some((block) => block.type === 'text' && block.text.trim().length > 0)
  )
}

/** A recorded send that starts its own turn: not a steer, a queued follow-up, a send that never
 *  went, or an echo the host has yet to place in a turn. */
function opensLaterTurn(
  message: NativeChatMessage,
  index: number,
  turnKeys: readonly (string | undefined)[] | undefined
): boolean {
  if (
    message.role !== 'user' ||
    message.steers ||
    message.queued ||
    message.pendingSend ||
    message.deliveryState ||
    message.unsent ||
    message.stoppedBeforeStart ||
    message.awaitsRetry
  ) {
    return false
  }
  // Turn membership keys an opener to itself and a steer the running turn took in to that turn.
  return turnKeys === undefined || turnKeys[index] === message.id
}

type Snapshot = {
  list: NativeChatTaskList
  tool: NativeChatTaskListTool
  afterLaterTurn: boolean
  laterTurnProgressed: boolean
  afterFinalReply: boolean
}

function newestSnapshot(
  messages: readonly NativeChatMessage[],
  turnKeys: readonly (string | undefined)[] | undefined
): Snapshot | null {
  const keys = turnKeys?.length === messages.length ? turnKeys : undefined
  const removed = new Set<string>()
  let laterTurnCount = 0
  let laterTurnHasReply = false
  let seenAssistantSinceTurnOpen = false
  let seenAssistantReplyAfter = false
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!
    if (isCompactionBoundary(message)) {
      return null
    }
    if (opensLaterTurn(message, index, keys)) {
      laterTurnCount += 1
      if (seenAssistantSinceTurnOpen) {
        laterTurnHasReply = true
      }
      seenAssistantSinceTurnOpen = false
      continue
    }
    const clearedPlanId = removedTaskListPlanId(message)
    if (clearedPlanId) {
      removed.add(clearedPlanId)
      continue
    }
    const entries = messageSnapshots(message)
    if (!entries) {
      if (hasAssistantReplyText(message)) {
        seenAssistantSinceTurnOpen = true
        seenAssistantReplyAfter = true
      }
      continue
    }
    for (let i = entries.length - 1; i >= 0; i--) {
      const { list, tool, running } = entries[i]!
      if (list.planId && removed.has(list.planId)) {
        continue
      }
      // An in-flight empty snapshot (e.g. a call about to fail) must not flicker the dock off.
      if (running && list.tasks.length === 0) {
        continue
      }
      return list.tasks.length > 0
        ? {
            list,
            tool,
            afterLaterTurn: laterTurnCount > 0,
            laterTurnProgressed: laterTurnCount >= 2 || laterTurnHasReply,
            afterFinalReply: seenAssistantReplyAfter
          }
        : null
    }
    if (hasAssistantReplyText(message)) {
      seenAssistantSinceTurnOpen = true
      seenAssistantReplyAfter = true
    }
  }
  return null
}

export type NativeChatDockedTaskListOptions = {
  /** Whether the session currently has an active working turn; when false, an idle forgotten
   *  `todowrite` list superseded by a final assistant reply drops instead of sticking at 0/N. */
  isWorking?: boolean
}

/** The plan docked above the composer: the latest snapshot, gone once emptied, removed, compacted,
 *  superseded by a progressed later turn, or left unfinished on an idle `todowrite` after a reply. */
export function nativeChatDockedTaskList(
  messages: readonly NativeChatMessage[],
  turnKeys?: readonly (string | undefined)[],
  options?: NativeChatDockedTaskListOptions
): NativeChatTaskList | null {
  const snapshot = newestSnapshot(messages, turnKeys)
  if (!snapshot) {
    return null
  }
  if (snapshot.afterLaterTurn && (finished(snapshot.list) || snapshot.laterTurnProgressed)) {
    return null
  }
  if (
    options?.isWorking === false &&
    snapshot.tool === 'todowrite' &&
    !finished(snapshot.list) &&
    snapshot.afterFinalReply
  ) {
    return null
  }
  return snapshot.list
}

/** Finished or later-turn-progressed snapshots depend on which turns later user rows belong to. */
export function nativeChatDockedTaskListNeedsTurns(
  messages: readonly NativeChatMessage[]
): boolean {
  const snapshot = newestSnapshot(messages, undefined)
  return snapshot !== null && (finished(snapshot.list) || snapshot.laterTurnProgressed)
}
