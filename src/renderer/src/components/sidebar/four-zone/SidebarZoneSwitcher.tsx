import { useTranslate } from '@/i18n/use-translate'
import React from 'react'
import { Activity, Bot, Laptop, LayoutGrid, Monitor, Rocket, Users } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useSidebarZoneOrder, type SidebarZoneMode } from './sidebar-four-zone'

type SidebarZoneSwitcherProps = {
  mode: SidebarZoneMode
  onChange: (mode: SidebarZoneMode) => void
  botsEnabled: boolean
  teamCount: number
  botCount: number
  winHostCount: number
  macHostCount: number
}

type ZoneItem = {
  id: Exclude<SidebarZoneMode, 'all'>
  label: string
  tooltip: string
  icon: React.ComponentType<{ className?: string }>
  count?: number
  disabled?: boolean
}

export const SidebarZoneSwitcher = React.memo(function SidebarZoneSwitcher({
  mode,
  onChange,
  botsEnabled,
  teamCount,
  botCount,
  winHostCount,
  macHostCount
}: SidebarZoneSwitcherProps): React.JSX.Element {
  const t = useTranslate()

  const zoneOrder = useSidebarZoneOrder()
  const zoneById: Record<Exclude<SidebarZoneMode, 'all'>, ZoneItem> = {
    teams: {
      id: 'teams',
      label: t('fourZone.teams', 'Teams'),
      tooltip: t('fourZone.botTeamChats', 'Bot team chats'),
      icon: Users,
      count: teamCount,
      disabled: !botsEnabled
    },
    bots: {
      id: 'bots',
      label: t('fourZone.bot', 'Bot'),
      tooltip: t('fourZone.individualBotList', 'Individual bot list'),
      icon: Bot,
      count: botCount,
      disabled: !botsEnabled
    },
    running: {
      id: 'running',
      label: t('fourZone.inProgress', 'In progress'),
      tooltip: t(
        'fourZone.runningProjectsAndBotsAcrossDevices',
        'Running projects and bots across devices'
      ),
      icon: Activity
    },
    dispatch: {
      id: 'dispatch',
      label: t('fourZone.dispatch', '派活'),
      tooltip: t('fourZone.dispatchWorkspace', 'Gemini 笔记本三栏派活工作台'),
      icon: Rocket
    },
    win: {
      id: 'win',
      label: t('fourZone.win', 'Win'),
      tooltip: t(
        'fourZone.windowsWorkspacesValueHosts',
        'Windows workspaces ({{winHostCount}} hosts)',
        { winHostCount }
      ),
      icon: Monitor,
      count: winHostCount
    },
    mac: {
      id: 'mac',
      label: t('fourZone.mac', 'Mac'),
      tooltip: t('fourZone.macWorkspacesValueHosts', 'Mac workspaces ({{macHostCount}} hosts)', {
        macHostCount
      }),
      icon: Laptop,
      count: macHostCount
    }
  }
  const zones: ZoneItem[] = zoneOrder
    .filter((id): id is Exclude<SidebarZoneMode, 'all'> => id !== 'all' && id !== 'dispatch')
    .map((id) => zoneById[id])

  const isClassic = mode === 'all'

  return (
    <div
      data-sidebar-zone-switcher=""
      role="tablist"
      aria-label={t('fourZone.switchSidebarSection', 'Switch sidebar section')}
      className="mx-2 mt-1.5 mb-0.5 flex shrink-0 items-center gap-1 rounded-md bg-foreground/[0.045] p-0.5 dark:bg-foreground/[0.06]"
    >
      <div className="grid min-w-0 flex-1 grid-cols-5 gap-0.5">
        {zones.map((zone) => {
          const Icon = zone.icon
          const active = mode === zone.id
          return (
            <Tooltip key={zone.id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  disabled={zone.disabled}
                  data-sidebar-zone-tab={zone.id}
                  onClick={() => onChange(zone.id)}
                  className={cn(
                    'flex h-7 min-w-0 items-center justify-center gap-1 rounded-[5px] px-1 text-[11px] font-medium transition-colors select-none',
                    active
                      ? 'bg-background text-foreground shadow-2xs ring-1 ring-foreground/[0.08] dark:bg-foreground/12 dark:ring-foreground/12'
                      : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground',
                    zone.disabled && 'cursor-not-allowed opacity-40'
                  )}
                >
                  <Icon className="size-3 shrink-0" />
                  <span className="truncate">{zone.label}</span>
                  {zone.count !== undefined && zone.count > 0 ? (
                    <span
                      className={cn(
                        'shrink-0 text-[10px] tabular-nums',
                        active ? 'text-foreground/70' : 'text-muted-foreground/70'
                      )}
                    >
                      {zone.count}
                    </span>
                  ) : null}
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {zone.tooltip}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            role="tab"
            aria-selected={isClassic}
            aria-label={t('fourZone.classicView', 'Classic view')}
            data-sidebar-zone-tab="all"
            onClick={() => onChange(isClassic ? 'teams' : 'all')}
            className={cn(
              'flex size-7 shrink-0 items-center justify-center rounded-[5px] transition-colors',
              isClassic
                ? 'bg-background text-foreground shadow-2xs ring-1 ring-foreground/[0.08] dark:bg-foreground/12'
                : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground'
            )}
          >
            <LayoutGrid className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {isClassic
            ? t(
                'fourZone.classicViewClickToReturnToTheFour',
                'Classic view. Click to return to the four sections.'
              )
            : t('fourZone.switchToClassicView', 'Switch to classic view')}
        </TooltipContent>
      </Tooltip>
    </div>
  )
})
