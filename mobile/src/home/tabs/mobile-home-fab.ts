import { newWorkspaceOverlayHref } from '../../new-workspace/new-workspace-overlay-route'
import type { HomeTabId } from './home-tabs'
import type { MobileProjectsPlatform } from './mobile-four-zone'

export type MobileHomeFabAction = {
  label: string
  disabled: boolean
  hint: string | undefined
  onPress: () => void
}

export function resolveMobileHomeFab(args: {
  tab: HomeTabId
  paired: boolean
  connectedHostIds: readonly string[]
  hostsConnecting: boolean
  projectsPlatform: MobileProjectsPlatform
  targetCatalogCount: number
  targetConnectedHostIds: readonly string[]
  pushRoute: (href: ReturnType<typeof newWorkspaceOverlayHref>) => void
  automationsHostId: string | null
  automationsHostConnected: boolean
  newWorkspaceLabel: string
  connectFirstHint: string
  newAutomationLabel: string
  onOpenAutomations: (hostId: string) => void
}): MobileHomeFabAction | null {
  if (args.tab === 'feed' && args.paired) {
    return {
      label: args.newWorkspaceLabel,
      disabled: args.connectedHostIds.length === 0,
      hint: args.hostsConnecting ? undefined : args.connectFirstHint,
      onPress: () => args.pushRoute(newWorkspaceOverlayHref([...args.connectedHostIds]))
    }
  }
  if (args.tab === 'projects' && args.targetCatalogCount > 0) {
    return {
      label: args.newWorkspaceLabel,
      disabled: args.targetConnectedHostIds.length === 0,
      hint: args.hostsConnecting
        ? undefined
        : args.projectsPlatform === 'win'
          ? '先连接 Windows 主机再新建工作区。'
          : '先连接 Mac 主机再新建工作区。',
      onPress: () => args.pushRoute(newWorkspaceOverlayHref([...args.targetConnectedHostIds]))
    }
  }
  if (args.tab === 'automations' && args.automationsHostId && args.automationsHostConnected) {
    const hostId = args.automationsHostId
    return {
      label: args.newAutomationLabel,
      disabled: false,
      hint: undefined,
      onPress: () => args.onOpenAutomations(hostId)
    }
  }
  return null
}
