import type { AppState } from '@/store/types'
import type { TabSplitTarget } from '@/store/slices/tabs/tabs-slice-contract'
import type { CreateWebRuntimeSessionBrowserTabArgs } from './web-runtime-browser-creation-context'
import { isWebRuntimeSessionActive } from '../../web-session-tabs-sync/identity/web-runtime-session-environment'

/** Only frame owners that accepted the split can address it during creation. */
export function resolveWebRuntimeBrowserClientTargetGroup(
  state: Pick<AppState, 'createEmptySplitGroup'>,
  request: { workspaceId: string; targetGroupId?: string; split?: TabSplitTarget },
  environmentId: string
): Pick<
  CreateWebRuntimeSessionBrowserTabArgs,
  'targetGroupId' | 'clientTargetGroupId' | 'clientTargetGroupCreated' | 'splitOwner'
> {
  let splitOwner: Promise<string | null> | undefined
  const splitGroupId =
    request.split && isWebRuntimeSessionActive(environmentId)
      ? state.createEmptySplitGroup(
          request.workspaceId,
          request.split.sourceGroupId,
          request.split.splitDirection,
          {
            activate: false,
            onLayoutPending: (owner) => {
              splitOwner = owner
            }
          }
        )
      : null
  if (splitGroupId) {
    return { clientTargetGroupId: splitGroupId, clientTargetGroupCreated: true, splitOwner }
  }
  return {
    targetGroupId: request.targetGroupId,
    // Client placement survives older hosts publishing a page before the create response.
    ...(request.targetGroupId ? { clientTargetGroupId: request.targetGroupId } : {})
  }
}
