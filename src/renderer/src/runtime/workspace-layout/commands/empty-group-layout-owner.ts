// Layout-owner builds: an empty split group the window drew is main's too, so main's frames keep it.

import type { AppState } from '@/store/types'
import { newGroupSplitOf } from './layout-owner-new-group-split'
import { sendLayoutApply } from './layout-apply-send'

/** After the window drew `groupId` empty; the workspace's only group needs no main copy. */
export function sendEmptyGroupCreated(
  state: AppState,
  worktreeId: string,
  groupId: string
): Promise<string | null> {
  const placed = newGroupSplitOf(state, worktreeId, groupId, '')
  if (!placed) {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    const skip = () => resolve(null)
    const sent = sendLayoutApply(
      state,
      worktreeId,
      { type: 'createEmptyGroup', groupId, split: placed.split },
      {
        drawn: true,
        apply: (_result, origin) => resolve(origin.routed ? origin.framesKey : null),
        refused: skip,
        asToday: skip
      }
    )
    if (!sent) {
      skip()
    }
  })
}

export function sendEmptyGroupClosed(state: AppState, worktreeId: string, groupId: string): void {
  sendLayoutApply(
    state,
    worktreeId,
    { type: 'closeEmptyGroup', groupId },
    { apply: () => {}, asToday: () => {}, drawn: true }
  )
}
