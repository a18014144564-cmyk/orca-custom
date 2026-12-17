import { useTranslate } from '@/i18n/use-translate'
import React, { useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  AudioLines,
  CheckCircle2,
  ChevronDown,
  GripVertical,
  MessageCircleMore,
  RotateCcw
} from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { cn } from '@/lib/class-names'
import { RunningSectionBadge } from './SidebarRunningExpiredList'
import { groupDesktopRunningItemsBySection } from './sidebar-running-filters'
import type {
  DesktopRunningDeviceGroup,
  DesktopRunningSectionBucket,
  DesktopRunningWindowsModel
} from './sidebar-running-windows'

const RUNNING_SECTION_DRAG_MIME = 'application/x-orca-running-section'
let activeDraggingSection: DesktopRunningSectionBucket | null = null

function readDraggedSection(dataTransfer: DataTransfer): DesktopRunningSectionBucket | null {
  const raw = dataTransfer.getData(RUNNING_SECTION_DRAG_MIME) || activeDraggingSection
  return raw === 'win' || raw === 'bot' || raw === 'mac' || raw === 'other' ? raw : null
}

function isRunningSectionDragEvent(event: React.DragEvent): boolean {
  return (
    activeDraggingSection !== null ||
    Array.from(event.dataTransfer.types).includes(RUNNING_SECTION_DRAG_MIME)
  )
}

export function SidebarRunningSection({
  group,
  collapsed,
  canMoveUp,
  canMoveDown,
  canReorder,
  isDefaultOrder,
  onToggleCollapsed,
  onMoveUp,
  onMoveDown,
  onMoveToTop,
  onReorder,
  onResetOrder,
  children
}: {
  group: DesktopRunningDeviceGroup
  collapsed: boolean
  canMoveUp: boolean
  canMoveDown: boolean
  canReorder: boolean
  isDefaultOrder: boolean
  onToggleCollapsed: () => void
  onMoveUp: () => void
  onMoveDown: () => void
  onMoveToTop: () => void
  onReorder: (from: DesktopRunningSectionBucket, to: DesktopRunningSectionBucket) => void
  onResetOrder: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()

  const [dropActive, setDropActive] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  const header = (
    <div
      draggable={canReorder}
      onDragStart={(event) => {
        if (!canReorder) {
          return
        }
        activeDraggingSection = group.bucket
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData(RUNNING_SECTION_DRAG_MIME, group.bucket)
      }}
      onDragEnd={() => {
        activeDraggingSection = null
        setDropActive(false)
      }}
      className="group/section flex w-full items-center justify-between gap-1 rounded-md px-1 py-0.5 transition-colors hover:bg-foreground/[0.06]"
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={onToggleCollapsed}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left"
      >
        {canReorder ? (
          <GripVertical
            aria-hidden="true"
            className="size-3 shrink-0 cursor-grab text-muted-foreground/50 transition-colors group-hover/section:text-muted-foreground"
          />
        ) : null}
        <ChevronDown
          className={cn(
            'size-3 shrink-0 text-muted-foreground transition-transform',
            collapsed && '-rotate-90'
          )}
        />
        <RunningSectionBadge bucket={group.bucket} label={group.label} />
      </button>
      <div className="flex shrink-0 items-center gap-0.5">
        {canReorder ? (
          <div className="hidden items-center gap-0.5 group-hover/section:flex">
            <button
              type="button"
              disabled={!canMoveUp}
              title={t('fourZone.moveValueCardUp', 'Move {{label}} card up', {
                label: group.label
              })}
              aria-label={t('fourZone.moveValueCardUp', 'Move {{label}} card up', {
                label: group.label
              })}
              onClick={(e) => {
                e.stopPropagation()
                onMoveUp()
              }}
              className="inline-flex size-4 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground disabled:pointer-events-none disabled:opacity-25"
            >
              <ArrowUp className="size-3" />
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              title={t('fourZone.moveValueCardDown', 'Move {{label}} card down', {
                label: group.label
              })}
              aria-label={t('fourZone.moveValueCardDown', 'Move {{label}} card down', {
                label: group.label
              })}
              onClick={(e) => {
                e.stopPropagation()
                onMoveDown()
              }}
              className="inline-flex size-4 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground disabled:pointer-events-none disabled:opacity-25"
            >
              <ArrowDown className="size-3" />
            </button>
          </div>
        ) : null}
        <span
          className={cn(
            'pl-0.5 text-[11px] tabular-nums',
            group.activeCount > 0
              ? 'font-medium text-amber-600 dark:text-amber-400'
              : 'text-muted-foreground'
          )}
        >
          {group.activeCount > 0
            ? `${group.activeCount}/${group.items.length}`
            : group.items.length}
        </span>
      </div>
    </div>
  )

  return (
    <div
      className={cn(
        'flex flex-col gap-1.5 rounded-lg transition-shadow',
        dropActive && 'bg-primary/[0.04] ring-1 ring-primary/50'
      )}
      onDragOver={(event) => {
        if (!canReorder || !isRunningSectionDragEvent(event)) {
          return
        }
        const dragged = readDraggedSection(event.dataTransfer)
        if (!dragged || dragged === group.bucket) {
          return
        }
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'move'
        if (!dropActive) {
          setDropActive(true)
        }
      }}
      onDragLeave={(event) => {
        if (dropActive && !event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDropActive(false)
        }
      }}
      onDrop={(event) => {
        if (!canReorder || !isRunningSectionDragEvent(event)) {
          return
        }
        const dragged = readDraggedSection(event.dataTransfer)
        activeDraggingSection = null
        setDropActive(false)
        if (dragged && dragged !== group.bucket) {
          event.preventDefault()
          event.stopPropagation()
          onReorder(dragged, group.bucket)
        }
      }}
    >
      <ContextMenu onOpenChange={setMenuOpen}>
        <ContextMenuTrigger asChild>{header}</ContextMenuTrigger>
        {menuOpen && (canReorder || !isDefaultOrder) ? (
          <ContextMenuContent className="w-44">
            {canMoveUp ? (
              <>
                <ContextMenuItem onSelect={onMoveToTop}>
                  <ArrowUpToLine className="mr-2 size-3.5" />
                  {t('fourZone.moveToTop', 'Move to top')}
                </ContextMenuItem>
                <ContextMenuItem onSelect={onMoveUp}>
                  <ArrowUp className="mr-2 size-3.5" />
                  {t('fourZone.moveUpOnePosition', 'Move up one position')}
                </ContextMenuItem>
              </>
            ) : null}
            {canMoveDown ? (
              <ContextMenuItem onSelect={onMoveDown}>
                <ArrowDown className="mr-2 size-3.5" />
                {t('fourZone.moveDownOnePosition', 'Move down one position')}
              </ContextMenuItem>
            ) : null}
            {!isDefaultOrder ? (
              <>
                {canMoveUp || canMoveDown ? <ContextMenuSeparator /> : null}
                <ContextMenuItem onSelect={onResetOrder}>
                  <RotateCcw className="mr-2 size-3.5" />
                  {t('fourZone.restoreDefaultOrder', 'Restore default order')}
                </ContextMenuItem>
              </>
            ) : null}
          </ContextMenuContent>
        ) : null}
      </ContextMenu>
      {!collapsed ? children : null}
    </div>
  )
}

export type DesktopRunningStatusFilter = 'working' | 'attention' | 'completed' | null

export function computeDesktopRunningFilterState(
  model: DesktopRunningWindowsModel,
  filter: DesktopRunningStatusFilter,
  sectionOrder: readonly DesktopRunningSectionBucket[] | undefined
) {
  let working = 0
  let attention = 0
  let completed = 0
  for (const item of model.items) {
    if (item.status === 'working') {
      working += 1
    } else if (item.status === 'attention') {
      attention += 1
    } else if (item.completedUnseen === true) {
      completed += 1
    }
  }
  if (!filter) {
    return {
      working,
      attention,
      completed,
      trees: model.trees,
      groupedByDevice: model.groupedByDevice,
      count: model.items.length
    }
  }
  const rows = model.items.filter((item) =>
    filter === 'completed'
      ? item.status === 'idle' && item.completedUnseen === true
      : item.status === filter
  )
  const grouped = groupDesktopRunningItemsBySection(rows, sectionOrder)
  return {
    working,
    attention,
    completed,
    trees: grouped.trees,
    groupedByDevice: grouped.groupedByDevice,
    count: rows.length
  }
}

export function SidebarRunningFilterPills({
  filter,
  workingCount,
  attentionCount,
  completedCount,
  onChange
}: {
  filter: DesktopRunningStatusFilter
  workingCount: number
  attentionCount: number
  completedCount: number
  onChange: (next: DesktopRunningStatusFilter) => void
}): React.JSX.Element {
  const t = useTranslate()

  const pills = [
    {
      id: 'working' as const,
      label: t('fourZone.working', 'Working'),
      count: workingCount,
      icon: AudioLines,
      tone: 'text-emerald-600 dark:text-emerald-400'
    },
    {
      id: 'attention' as const,
      label: t('fourZone.awaitingReply', 'Awaiting reply'),
      count: attentionCount,
      icon: MessageCircleMore,
      tone: 'text-amber-600 dark:text-amber-400'
    },
    {
      id: 'completed' as const,
      label: t('fourZone.recentlyCompleted', 'Recently completed'),
      count: completedCount,
      icon: CheckCircle2,
      tone: 'text-emerald-600 dark:text-emerald-400'
    }
  ]
  return (
    <div className="grid shrink-0 grid-cols-3 gap-1 px-2 pb-2">
      {pills.map(({ id, label, count, icon: Icon, tone }) => {
        const selected = filter === id
        return (
          <button
            key={id}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(selected ? null : id)}
            className={cn(
              'flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md border px-1.5 py-1.5 transition-colors',
              selected
                ? 'border-ring/50 bg-worktree-sidebar-accent text-foreground'
                : 'border-foreground/[0.07] bg-foreground/[0.025] text-muted-foreground hover:bg-foreground/[0.055] hover:text-foreground'
            )}
          >
            <span className="inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-foreground">
              <Icon className={cn('size-3 shrink-0', tone)} />
              <span>{count}</span>
            </span>
            <span className="text-[10.5px] leading-none">{label}</span>
          </button>
        )
      })}
    </div>
  )
}
