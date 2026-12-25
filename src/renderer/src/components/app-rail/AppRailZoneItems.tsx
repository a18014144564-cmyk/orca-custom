import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import React from 'react'
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  Bot,
  Laptop,
  Layers,
  Monitor,
  Rocket,
  RotateCcw,
  Users
} from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  AppRailButton,
  RailItem,
  type AppRailItemId
} from './AppRailButton'
import { WORKSPACE_LIST_REGION_ID } from './app-rail-layout'
import {
  DEFAULT_SIDEBAR_ZONE_ORDER,
  moveSidebarZoneByOffset,
  moveSidebarZoneInOrder,
  moveSidebarZoneToFirst,
  normalizeSidebarZoneOrder,
  type SidebarZoneMode
} from '@/components/sidebar/four-zone/sidebar-four-zone-model'
import {
  resetSidebarZoneOrder,
  setSidebarZoneOrder
} from '@/components/sidebar/four-zone/sidebar-zone-store'
import { useRunningPaneCounts } from '@/components/sidebar/four-zone/sidebar-running-badge'
import { useDesktopRunningWindows } from '@/components/sidebar/four-zone/use-desktop-running-windows'
import { useDispatchAttentionCounts } from '@/components/dispatch/dispatch-model'

export type ZoneRailItemId =
  | 'zone-teams'
  | 'zone-bots'
  | 'zone-running'
  | 'zone-dispatch'
  | 'zone-win'
  | 'zone-mac'
  | 'workspaces'

const DispatchZoneRailBadge = React.memo(
  function DispatchZoneRailBadge(): React.JSX.Element | null {
    useUiLanguageRevision()
    const { waitingCount, unreadCount } = useDispatchAttentionCounts()
    if (unreadCount <= 0) {
      return null
    }
    const badgeText = unreadCount > 9 ? '9+' : String(unreadCount)
    return (
      <span
        aria-hidden
        className={
          waitingCount > 0
            ? 'pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-red-500 px-0.5 text-[9px] font-bold leading-none text-white ring-1 ring-worktree-sidebar'
            : 'pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-amber-500 px-0.5 text-[9px] font-bold leading-none text-white ring-1 ring-worktree-sidebar'
        }
      >
        {badgeText}
      </span>
    )
  }
)

/** Isolated badge leaf so live running-count updates never re-render the rest of the App Rail. */
const RunningZoneRailBadge = React.memo(function RunningZoneRailBadge(): React.JSX.Element | null {
  useUiLanguageRevision()
  const counts = useRunningPaneCounts()
  return counts ? <RunningBadge model={counts} /> : <StandaloneRunningBadge />
})

function StandaloneRunningBadge(): React.JSX.Element {
  const { model } = useDesktopRunningWindows()
  return <RunningBadge model={model} />
}

function RunningBadge({
  model
}: {
  model: { activeCount: number; attentionCount: number }
}): React.JSX.Element | null {
  if (model.activeCount <= 0) {
    return null
  }
  const badgeText = model.activeCount > 9 ? '9+' : String(model.activeCount)
  return (
    <span
      aria-hidden
      className={
        model.attentionCount > 0
          ? 'pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-red-500 px-0.5 text-[9px] font-bold leading-none text-white ring-1 ring-worktree-sidebar'
          : 'pointer-events-none absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-amber-500 px-0.5 text-[9px] font-bold leading-none text-white ring-1 ring-worktree-sidebar'
      }
    >
      {badgeText}
    </span>
  )
}

type ZoneRailItemSpec = {
  itemId: ZoneRailItemId
  zone: SidebarZoneMode
  label: string
  renderIcon: () => React.ReactNode
}

const ZONE_RAIL_SPEC_BY_MODE: Record<SidebarZoneMode, ZoneRailItemSpec> = {
  teams: {
    itemId: 'zone-teams',
    zone: 'teams',
    get label() {
      return translate('fourZone.botTeams', 'Bot teams')
    },
    renderIcon: () => (
      <Users size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
    )
  },
  bots: {
    itemId: 'zone-bots',
    zone: 'bots',
    get label() {
      return translate('fourZone.individualBots', 'Individual bots')
    },
    renderIcon: () => (
      <Bot size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
    )
  },
  running: {
    itemId: 'zone-running',
    zone: 'running',
    get label() {
      return translate('fourZone.running', 'Running')
    },
    renderIcon: () => (
      <>
        <Activity size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
        <RunningZoneRailBadge />
      </>
    )
  },
  dispatch: {
    itemId: 'zone-dispatch',
    zone: 'dispatch',
    get label() {
      return translate('fourZone.dispatch', '派活')
    },
    renderIcon: () => (
      <>
        <Rocket size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
        <DispatchZoneRailBadge />
      </>
    )
  },
  win: {
    itemId: 'zone-win',
    zone: 'win',
    get label() {
      return translate('fourZone.windowsHosts', 'Windows hosts')
    },
    renderIcon: () => (
      <Monitor size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
    )
  },
  mac: {
    itemId: 'zone-mac',
    zone: 'mac',
    get label() {
      return translate('fourZone.macHosts', 'Mac hosts')
    },
    renderIcon: () => (
      <Laptop size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
    )
  },
  all: {
    itemId: 'workspaces',
    zone: 'all',
    get label() {
      return translate('fourZone.all', 'All')
    },
    renderIcon: () => (
      <Layers size={APP_RAIL_ICON_SIZE} strokeWidth={APP_RAIL_ICON_STROKE_WIDTH} aria-hidden />
    )
  }
}

export function getOrderedZoneRailItems(
  botsEnabled: boolean,
  zoneOrder: readonly SidebarZoneMode[] = DEFAULT_SIDEBAR_ZONE_ORDER
): ZoneRailItemSpec[] {
  const normalized = normalizeSidebarZoneOrder(zoneOrder)
  const visibleModes = botsEnabled
    ? normalized
    : normalized.filter((mode) => mode !== 'teams' && mode !== 'bots')
  return visibleModes.map((mode) => ZONE_RAIL_SPEC_BY_MODE[mode])
}

export function getZoneRailItemIds(
  botsEnabled: boolean,
  zoneOrder: readonly SidebarZoneMode[] = DEFAULT_SIDEBAR_ZONE_ORDER
): readonly ZoneRailItemId[] {
  return getOrderedZoneRailItems(botsEnabled, zoneOrder).map((item) => item.itemId)
}

export function AppRailZoneButtons({
  botsEnabled,
  zoneOrder,
  workspacesActive,
  dispatchActive = false,
  workspacesLabel,
  zoneMode,
  listShowsWorkspaces,
  listVisible,
  listRegionPresent,
  tabStopItem,
  onSelectZone
}: {
  botsEnabled: boolean
  zoneOrder: readonly SidebarZoneMode[]
  workspacesActive: boolean
  dispatchActive?: boolean
  workspacesLabel: string
  zoneMode: SidebarZoneMode
  listShowsWorkspaces: boolean
  listVisible: boolean
  listRegionPresent: boolean
  tabStopItem: AppRailItemId
  onSelectZone: (zone: SidebarZoneMode) => void
}): React.JSX.Element {
  const t = useTranslate()

  const items = getOrderedZoneRailItems(botsEnabled, zoneOrder)
  const isDefaultOrder = DEFAULT_SIDEBAR_ZONE_ORDER.every(
    (mode, index) => zoneOrder[index] === mode
  )

  return (
    <>
      {items.map((item, visibleIndex) => {
        const active =
          item.zone === 'dispatch' ? dispatchActive : workspacesActive && zoneMode === item.zone
        const label = item.zone === 'all' ? `${workspacesLabel}（全部）` : item.label
        const isFirstVisible = visibleIndex === 0
        const isLastVisible = visibleIndex === items.length - 1

        return (
          <ContextMenu key={item.itemId}>
            <ContextMenuTrigger asChild>
              <span className="inline-flex">
                <RailItem
                  tooltip={t(
                    'fourZone.valueRightClickToReorder',
                    '{{label}} (right-click to reorder)',
                    { label }
                  )}
                >
                  <AppRailButton
                    itemId={item.itemId}
                    className={
                      item.zone === 'running' || item.zone === 'dispatch' ? 'relative' : undefined
                    }
                    icon={item.renderIcon()}
                    label={item.zone === 'all' ? workspacesLabel : item.label}
                    active={active}
                    aria-expanded={active && listShowsWorkspaces ? listVisible : undefined}
                    aria-controls={
                      listShowsWorkspaces && listRegionPresent
                        ? WORKSPACE_LIST_REGION_ID
                        : undefined
                    }
                    tabStop={tabStopItem === item.itemId}
                    onClick={() => onSelectZone(item.zone)}
                  />
                </RailItem>
              </span>
            </ContextMenuTrigger>
            <ContextMenuContent className="w-40">
              <ContextMenuItem
                disabled={isFirstVisible}
                onSelect={() => setSidebarZoneOrder(moveSidebarZoneToFirst(zoneOrder, item.zone))}
              >
                <ArrowUpToLine className="size-3.5" />
                {t('fourZone.moveToFirst', 'Move to first')}
              </ContextMenuItem>
              <ContextMenuItem
                disabled={isFirstVisible}
                onSelect={() => {
                  const prev = items[visibleIndex - 1]
                  if (prev) {
                    setSidebarZoneOrder(moveSidebarZoneInOrder(zoneOrder, item.zone, prev.zone))
                  } else {
                    setSidebarZoneOrder(moveSidebarZoneByOffset(zoneOrder, item.zone, -1))
                  }
                }}
              >
                <ArrowUp className="size-3.5" />
                {t('fourZone.moveUpOnePosition', 'Move up one position')}
              </ContextMenuItem>
              <ContextMenuItem
                disabled={isLastVisible}
                onSelect={() => {
                  const next = items[visibleIndex + 1]
                  if (next) {
                    setSidebarZoneOrder(moveSidebarZoneInOrder(zoneOrder, item.zone, next.zone))
                  } else {
                    setSidebarZoneOrder(moveSidebarZoneByOffset(zoneOrder, item.zone, 1))
                  }
                }}
              >
                <ArrowDown className="size-3.5" />
                {t('fourZone.moveDownOnePosition', 'Move down one position')}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem disabled={isDefaultOrder} onSelect={() => resetSidebarZoneOrder()}>
                <RotateCcw className="size-3.5" />
                {t('fourZone.restoreDefaultOrder', 'Restore default order')}
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        )
      })}
    </>
  )
}
