import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'

export function useDispatchRailActive(): boolean {
  return useAppStoreKey('activeView', (activeView) => activeView === 'dispatch')
}

export function resolveAppRailActiveItem<T extends string>(
  dispatchActive: boolean,
  workspacesActive: boolean,
  zoneMode: string,
  activityActive: boolean,
  currentDestination: T | null,
  shownDestinations: readonly T[],
  railDestinations: readonly T[],
  settingsActive: boolean
): T | 'workspaces' | 'zone-dispatch' | 'activity' | 'more' | 'account' | null {
  if (dispatchActive) {
    return 'zone-dispatch'
  }
  if (workspacesActive) {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: zone-* ids are AppRailItemId members.
    return (zoneMode === 'all' ? 'workspaces' : `zone-${zoneMode}`) as T
  }
  if (activityActive) {
    return 'activity'
  }
  const shown =
    currentDestination && shownDestinations.includes(currentDestination) ? currentDestination : null
  if (shown) {
    return railDestinations.includes(shown) ? shown : 'more'
  }
  return settingsActive ? 'account' : null
}

export function toggleDispatchPageFromRail(): void {
  const state = useAppStore.getState()
  if (state.activeView === 'dispatch') {
    state.closeDispatchPage()
  } else {
    state.openDispatchPage()
  }
}
