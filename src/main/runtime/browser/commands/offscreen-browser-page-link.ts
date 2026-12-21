import type { OffscreenBrowserTabOpenRequest } from '../../../browser/guest-lifecycle/manager/browser-manager-state'
import type { RuntimeBrowserTabCreation } from '../tabs/browser-tab-creation'
import type { ServeBrowserTabs } from '../headless/serve-browser-tabs'
import { BrowserError } from '../../../browser/browser-error'

export function offscreenPageLinkAnchor(
  tabs: Partial<Pick<ServeBrowserTabs, 'popupAnchor'>> | undefined,
  workspaceId: string | undefined,
  sourcePageId?: string
) {
  if (!sourcePageId) {
    return null
  }
  const anchor = workspaceId ? tabs?.popupAnchor?.(workspaceId, sourcePageId) : null
  if (!anchor) {
    throw new BrowserError(
      'browser_tab_not_found',
      'The browser popup opener is no longer in its layout.'
    )
  }
  return anchor
}

/** Opens a windowless host's page link as a tab; only the client whose click opened it in front moves to it. */
export function openOffscreenBrowserPageLink(
  browserTabCreate: RuntimeBrowserTabCreation['browserTabCreate'],
  {
    sourcePageId,
    worktreeId,
    profileId,
    url,
    activate,
    pairedDeviceId,
    httpReferrer
  }: OffscreenBrowserTabOpenRequest
): void {
  const follower = activate ? pairedDeviceId : null
  void browserTabCreate(
    {
      url,
      worktree: `id:${worktreeId}`,
      ...(profileId ? { profileId } : {}),
      ...(follower ? { activate: true, navigation: 'caller' as const } : { activate: false })
    },
    // Only the client that brought it forward moves to it; a background open moves no view, not even the agent's.
    {
      opensPageLink: true,
      sourcePageId,
      ...(follower ? { pairedDeviceId: follower } : {}),
      ...(httpReferrer ? { httpReferrer } : {})
    }
  ).catch((error: unknown) => {
    console.warn('[browser] could not open a page link as a tab:', error)
  })
}
