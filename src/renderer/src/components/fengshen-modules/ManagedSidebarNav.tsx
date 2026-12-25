import React from 'react'
import { CalendarClock, Layers } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { readStoredManagedUserSummary } from './types'

/**
 * Minimalist warm-paper / deep-ink navigation rail for VITE_ORCA_MANAGED=1.
 * Exposes ONLY the two focused Chinese business entries: 「模块部」 and 「定时任务」.
 */
export function ManagedSidebarNav(): React.JSX.Element {
  const activeView = useAppStoreKey('activeView')
  const modulesActive = activeView === 'skills'
  const cronActive = activeView === 'automations'
  const user = React.useMemo(() => readStoredManagedUserSummary(), [])

  return (
    <div className="flex flex-col gap-1 px-2.5 pt-2.5 pb-2">
      <div className="mb-1 flex items-center justify-between px-2 py-1 text-[11px] font-medium text-worktree-sidebar-foreground/55">
        <span className="truncate">{user.tenantName || '风神经营参谋'}</span>
        {user.username ? <span className="shrink-0">{user.username}</span> : null}
      </div>

      <button
        type="button"
        data-workspace-board-dismiss=""
        onClick={() => appStoreActions.openSkillsPage()}
        aria-current={modulesActive ? 'page' : undefined}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] font-medium tracking-tight transition-colors',
          modulesActive
            ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
            : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8'
        )}
      >
        <Layers className="size-4 shrink-0" strokeWidth={modulesActive ? 2.1 : 1.75} />
        <span className="flex-1">模块部</span>
      </button>

      <button
        type="button"
        data-workspace-board-dismiss=""
        onClick={() => appStoreActions.openAutomationsPage()}
        aria-current={cronActive ? 'page' : undefined}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] font-medium tracking-tight transition-colors',
          cronActive
            ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
            : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8'
        )}
      >
        <CalendarClock className="size-4 shrink-0" strokeWidth={cronActive ? 2.1 : 1.75} />
        <span className="flex-1">定时任务</span>
      </button>
    </div>
  )
}
