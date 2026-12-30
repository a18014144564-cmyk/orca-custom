import { Suspense, useEffect, useState } from 'react'
import { KeyRound, LogOut } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { cn } from '@/lib/class-names'
import { GuanlanCompanyAvatar } from './GuanlanCompanyAvatar'
import { logoutManagedWebSession } from './fengshen-rpc-client'
import type { ManagedUserSummary } from './types'
import {
  getUsageQuotaSnapshot,
  refreshUsageQuota,
  resolveSidebarQuotaView,
  useUsageQuotaStore
} from './usage-quota-store'

const ChangePasswordDialog = lazy(() => import('./ChangePasswordDialog'))
const accountActionClass =
  'flex size-7 shrink-0 items-center justify-center rounded-lg text-[#555555] hover:bg-black/[0.06]'

type SidebarAccountQuotaCardProps = {
  userSummary: ManagedUserSummary
  seat: { label: string; roleTag: string }
  showQuota: boolean
  onOpenQuota: () => void
}

const barColors = {
  healthy: 'bg-emerald-500',
  warning: 'bg-[#EA580C]',
  danger: 'bg-red-500'
}

export function SidebarAccountQuotaCard({
  userSummary,
  seat,
  showQuota,
  onOpenQuota
}: SidebarAccountQuotaCardProps): React.JSX.Element {
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false)
  const { summary, loaded, loading, error } = useUsageQuotaStore()
  useEffect(() => {
    if (showQuota && !loaded && !loading && !getUsageQuotaSnapshot().loading) {
      void refreshUsageQuota('today', { silent: true })
    }
  }, [showQuota, loaded, loading])

  const quota = showQuota && !error && summary ? resolveSidebarQuotaView(summary) : null
  return (
    <div className="mx-2 mb-2 shrink-0 rounded-xl border border-black/[0.07] bg-white p-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <GuanlanCompanyAvatar
            size="sidebar"
            popoverPlacement="top-left"
            user={userSummary}
            editable
          />
          <span className="truncate text-[13px] font-medium">{seat.label}</span>
          <span className="shrink-0 text-[11px] text-[#666666]">{seat.roleTag}</span>
        </div>
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-label="修改密码"
            title="修改密码"
            className={accountActionClass}
            onClick={() => setPasswordDialogOpen(true)}
          >
            <KeyRound aria-hidden className="size-4" />
          </button>
          <button
            type="button"
            aria-label="退出登录"
            title="退出登录"
            className={accountActionClass}
            onClick={() => logoutManagedWebSession()}
          >
            <LogOut aria-hidden className="size-4" />
          </button>
        </div>
      </div>
      {userSummary.mustChangePassword === true ? (
        <button
          type="button"
          className="mt-1 rounded px-1 text-left text-[11px] leading-4 text-[#9A3412] hover:bg-orange-50"
          onClick={() => setPasswordDialogOpen(true)}
        >
          建议修改初始密码
        </button>
      ) : null}
      {passwordDialogOpen ? (
        <Suspense fallback={null}>
          <ChangePasswordDialog onClose={() => setPasswordDialogOpen(false)} />
        </Suspense>
      ) : null}
      {quota ? (
        <div className="mt-2 border-t border-black/[0.06] pt-2">
          <button
            type="button"
            data-testid="sidebar-quota-entry"
            data-workspace-board-dismiss=""
            onClick={onOpenQuota}
            className="w-full rounded text-left text-[#555555] hover:text-[#0D0D0D]"
          >
            <span className="flex items-center justify-between gap-2 text-[11px] leading-4">
              <span>{quota.label}</span>
              {quota.unlimited ? null : <span className="tabular-nums">{quota.percentText}</span>}
            </span>
            {quota.unlimited ? null : (
              <span
                aria-hidden
                className="mt-1.5 block h-[3.5px] w-full overflow-hidden rounded-full bg-black/[0.06]"
              >
                <span
                  className={cn('block h-full rounded-full', barColors[quota.tone])}
                  style={{ width: `${quota.barPercent}%` }}
                />
              </span>
            )}
          </button>
        </div>
      ) : null}
    </div>
  )
}
