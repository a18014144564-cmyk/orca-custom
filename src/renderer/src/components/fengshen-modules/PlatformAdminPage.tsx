import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { callFengshenRpc } from './fengshen-rpc-client'
import PlatformAdminBossesDialog from './PlatformAdminBossesDialog'
import { ConfirmTenantStatus, EditTenantQuotaDialog } from './PlatformAdminDialogs'
import { OnboardTenantDialog } from './PlatformAdminOnboardDialog'
import { PlatformAdminPlanPresetsSection } from './PlatformAdminPlanPresetsSection'
import { RowActionsMenu, SchedulerSettings } from './PlatformAdminSchedulerSection'
import {
  SummaryCards,
  adminButtonClass,
  adminPrimaryClass,
  customerLabel,
  formatCount,
  isOwnTenant,
  type Overview,
  type PageTransport,
  type QuotaEdit,
  type RowMenuState,
  type StatusChange
} from './PlatformAdminSections'
import { PlatformAdminTenantTable } from './PlatformAdminTenantTable'
import { readStoredManagedUserSummary } from './types'
import { resolveUiPlatformAdminTier } from './ManagedSidebarNav'
import {
  DEFAULT_PLATFORM_PLAN_PRESETS,
  type PlatformAdminPlanTierKey,
  type PlatformAdminScheduler as Scheduler,
  type PlatformAdminTenant as Tenant,
  type PlatformAdminTransport,
  type StandalonePlatformRole
} from './standalonePlatformAdminClient'

type Notice = { text: string; error?: boolean }
type Operation = { perform: () => Promise<Notice>; failure: string; refresh?: boolean }

const rpcPrefix = 'fengshen.platformAdmin.'
const rpcTransport: PageTransport = {
  fetchOverview: () => callFengshenRpc(`${rpcPrefix}overview`, {}),
  triggerCollection: (input) => callFengshenRpc(`${rpcPrefix}triggerCollection`, input),
  syncTenantSeats: (input) => callFengshenRpc(`${rpcPrefix}syncTenantSeats`, input),
  setTenantStatus: (input) => callFengshenRpc(`${rpcPrefix}setTenantStatus`, input),
  setTenantQuota: (input) => callFengshenRpc(`${rpcPrefix}setTenantQuota`, input),
  updatePlanPresets: (input) => callFengshenRpc(`${rpcPrefix}updatePlanPresets`, input),
  updateSchedulerConfig: (input) => callFengshenRpc(`${rpcPrefix}updateSchedulerConfig`, input),
  onboardTenant: (input) => callFengshenRpc(`${rpcPrefix}onboardTenant`, input),
  listTenantBosses: (input) => callFengshenRpc(`${rpcPrefix}listTenantBosses`, input),
  createTenantBoss: (input) => callFengshenRpc(`${rpcPrefix}createTenantBoss`, input)
}
const refreshFailure = '未能读取运维状态，请稍后刷新。'

async function executeOperation(
  { perform, failure, refresh }: Operation,
  loadOverview: () => Promise<boolean>,
  allowSafeError: boolean
): Promise<Notice> {
  try {
    const result = await perform()
    const refreshed = !refresh || (await loadOverview())
    return refreshed ? result : { text: `${result.text}${refreshFailure}`, error: true }
  } catch (cause) {
    const message = allowSafeError && cause instanceof Error ? cause.message : ''
    const safe =
      message.length <= 80 &&
      /\p{Script=Han}/u.test(message) &&
      /^[\p{Script=Han}0-9 ，。！？、：；（）「」《》～…]+$/u.test(message)
    return { text: safe ? message : failure, error: true }
  }
}

export type PlatformAdminPageProps = {
  transport?: PlatformAdminTransport
  standaloneMode?: boolean
  actorRole?: StandalonePlatformRole
}

export default function PlatformAdminPage({
  transport,
  standaloneMode = false,
  actorRole
}: PlatformAdminPageProps = {}): React.JSX.Element {
  const activeTransport = transport ?? rpcTransport
  const [user] = useState(() => (standaloneMode ? null : readStoredManagedUserSummary()))
  const [overview, setOverview] = useState<Overview | null>(null)
  const [draft, setDraft] = useState<Scheduler | null>(null)
  const [notice, setNotice] = useState<Notice>({ text: '正在读取运维状态…' })
  const [busy, setBusy] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null)
  const [statusChange, setStatusChange] = useState<StatusChange | null>(null)
  const [quotaEdit, setQuotaEdit] = useState<QuotaEdit | null>(null)
  const [onboardOpen, setOnboardOpen] = useState(false)
  const [bossManage, setBossManage] = useState<{ tenantId: string; label: string } | null>(null)
  const onboardTrigger = useRef<HTMLButtonElement | null>(null)
  const bossTrigger = useRef<HTMLButtonElement | null>(null)
  const quotaTriggerRef = useRef<HTMLButtonElement | null>(null)
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null)
  const refreshRef = useRef<HTMLButtonElement>(null)
  const inFlight = useRef(false)
  const overviewRequest = useRef(0)
  const isSuperadmin = standaloneMode
    ? (overview?.actorTier ?? actorRole) === 'superadmin' && actorRole !== 'ops_readonly'
    : overview?.actorTier === 'superadmin' &&
      user !== null &&
      resolveUiPlatformAdminTier(user) !== 'ops_readonly'
  const canTriggerCollection = !standaloneMode || isSuperadmin

  useEffect(() => {
    if (standaloneMode && !isSuperadmin) {
      setStatusChange(null)
      setQuotaEdit(null)
      setOnboardOpen(false)
      setRowMenu(null)
    }
  }, [standaloneMode, isSuperadmin])

  useEffect(() => {
    const trigger = quotaTriggerRef.current
    if (quotaEdit === null && !busy && trigger) {
      const target = trigger.isConnected ? trigger : refreshRef.current
      target?.focus()
      quotaTriggerRef.current = null
    }
  }, [quotaEdit, busy])

  useLayoutEffect(() => {
    const trigger = onboardTrigger.current
    if (!onboardOpen && trigger) {
      ;(trigger.isConnected ? trigger : refreshRef.current)?.focus()
      onboardTrigger.current = null
    }
  }, [onboardOpen])

  useLayoutEffect(() => {
    const trigger = bossTrigger.current
    if (bossManage === null && trigger) {
      ;(trigger.isConnected ? trigger : refreshRef.current)?.focus()
      bossTrigger.current = null
    }
  }, [bossManage])

  const loadOverview = useCallback(
    async (keepCurrentOnError = false) => {
      const request = ++overviewRequest.current
      try {
        const next = await activeTransport.fetchOverview()
        if (request !== overviewRequest.current) {
          return true
        }
        setOverview(next)
        if (next.actorTier !== 'superadmin') {
          setOnboardOpen(false)
          setBossManage(null)
          setRowMenu(null)
        }
        setDraft({
          ...next.scheduler,
          browserPoolMaxActive: Math.min(6, Math.max(1, next.scheduler.browserPoolMaxActive))
        })
        return true
      } catch {
        if (request !== overviewRequest.current) {
          return true
        }
        if (!keepCurrentOnError) {
          setOverview(null)
          setDraft(null)
          setOnboardOpen(false)
          setBossManage(null)
          setRowMenu(null)
        }
        return false
      }
    },
    [activeTransport]
  )

  const refreshOverview = useCallback(async () => {
    if (inFlight.current) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setNotice({ text: '正在读取运维状态…' })
    const refreshed = await loadOverview()
    setNotice(refreshed ? { text: '状态已更新。' } : { text: refreshFailure, error: true })
    inFlight.current = false
    setBusy(false)
  }, [loadOverview])

  useEffect(() => {
    void refreshOverview()
  }, [refreshOverview])

  async function runOperation(operation: Operation): Promise<void> {
    if (inFlight.current) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setNotice({ text: '正在处理，请稍候…' })
    const nextNotice = await executeOperation(operation, loadOverview, Boolean(transport))
    setNotice(nextNotice)
    inFlight.current = false
    setBusy(false)
  }

  function triggerCollection(tenantId: string): void {
    if (!canTriggerCollection) {
      return
    }
    void runOperation({
      perform: async () => {
        const result = await activeTransport.triggerCollection({ tenantId })
        return { text: result.queued ? '补采已排队。' : '补采请求已提交。' }
      },
      failure: '未能提交补采，请稍后重试。'
    })
  }

  function syncTenantSeats(tenantId: string): void {
    if (standaloneMode && !isSuperadmin) {
      return
    }
    void runOperation({
      perform: async () => {
        const { syncedCount, failedCount } = await activeTransport.syncTenantSeats({ tenantId })
        return {
          text: `权限视图同步结束：成功 ${formatCount(syncedCount)} 项，失败 ${formatCount(failedCount)} 项。`,
          error: failedCount > 0
        }
      },
      failure: '未能同步权限视图，请稍后重试。'
    })
  }

  function confirmTenantStatus(): void {
    if (
      !isSuperadmin ||
      !statusChange ||
      (!standaloneMode &&
        user &&
        statusChange.tenant.enabled &&
        isOwnTenant(user, statusChange.tenant))
    ) {
      return
    }
    const { tenantId, enabled } = statusChange.tenant
    setStatusChange(null)
    void runOperation({
      perform: async () => {
        await activeTransport.setTenantStatus({ tenantId, enabled: !enabled })
        return { text: enabled ? '客户已停用。' : '客户已启用。' }
      },
      failure: enabled ? '未能停用客户，请稍后重试。' : '未能启用客户，请稍后重试。',
      refresh: true
    })
  }

  function saveTenantQuota(
    monthlyQuotaPoints: number | null,
    planTier: PlatformAdminPlanTierKey | 'custom' | null
  ): void {
    if (!isSuperadmin || !quotaEdit || inFlight.current) {
      return
    }
    const { tenantId } = quotaEdit
    setQuotaEdit(null)
    void runOperation({
      perform: async () => {
        await activeTransport.setTenantQuota({ tenantId, monthlyQuotaPoints, planTier })
        return { text: '月度观澜算力已更新。' }
      },
      failure: '未能保存月度观澜算力，请稍后重试。',
      refresh: true
    })
  }

  function savePlanPresets(
    presets: Array<{
      key: PlatformAdminPlanTierKey
      monthlyQuotaPoints: number
      recommendedSeats: number
    }>
  ): void {
    if (!isSuperadmin || !activeTransport.updatePlanPresets) {
      return
    }
    void runOperation({
      perform: async () => {
        await activeTransport.updatePlanPresets!({ presets })
        return { text: '三档套餐算力配置已保存。' }
      },
      failure: '未能保存套餐算力配置，请稍后重试。',
      refresh: true
    })
  }

  function saveScheduler(): void {
    if (!isSuperadmin || !draft) {
      return
    }
    void runOperation({
      perform: async () => {
        await activeTransport.updateSchedulerConfig({
          config: {
            ORCA_SCHEDULER_TENANT_IDS: draft.tenantIds,
            ORCA_BROWSER_POOL_ENABLED: draft.browserPoolEnabled,
            ORCA_BROWSER_POOL_MAX_ACTIVE: draft.browserPoolMaxActive,
            ORCA_SCHEDULER_ALLOW_BROWSER_REFRESH: draft.allowBrowserRefresh
          }
        })
        return { text: '调度配置已保存。' }
      },
      failure: '未能保存调度配置，请稍后重试。',
      refresh: true
    })
  }

  function openRowMenu(
    trigger: HTMLButtonElement,
    tenant: Tenant,
    label: string,
    ownEnabledTenant: boolean
  ): void {
    if (rowMenu?.tenant.tenantId === tenant.tenantId) {
      setRowMenu(null)
      return
    }
    menuTriggerRef.current = trigger
    const rect = trigger.getBoundingClientRect()
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1200
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 800
    const estimatedHeight = ownEnabledTenant ? 116 : 84
    const flipUp =
      viewportHeight - rect.bottom < estimatedHeight + 12 && rect.top > estimatedHeight + 12
    setRowMenu({
      tenant,
      label,
      ownEnabledTenant,
      top: flipUp
        ? Math.max(8, Math.round(rect.top - estimatedHeight - 6))
        : Math.round(rect.bottom + 6),
      right: Math.max(12, Math.round(viewportWidth - rect.right))
    })
  }

  const activeBossManage = isSuperadmin ? bossManage : null
  const normalizedQuery = searchQuery.trim().toLowerCase()
  const filteredTenants = (overview?.tenants ?? [])
    .map((tenant, index) => ({
      tenant,
      label: customerLabel(tenant, index),
      ownEnabledTenant:
        !standaloneMode && user !== null && tenant.enabled && isOwnTenant(user, tenant)
    }))
    .filter(({ label }) => !normalizedQuery || label.toLowerCase().includes(normalizedQuery))

  return (
    <div
      inert={
        statusChange !== null || quotaEdit !== null || onboardOpen || activeBossManage !== null
      }
      className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek bg-[#F7F5F0]"
    >
      <div className="mx-auto flex w-full max-w-[1160px] flex-col gap-5 px-4 py-6 sm:px-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-[#18181B]">平台运维</h1>
            {overview && !standaloneMode && (
              <span className="rounded-full bg-[#F5EAE0] px-2.5 py-0.5 text-xs font-medium text-[#8A4126]">
                {isSuperadmin ? '最高总管' : '运维协管·只读'}
              </span>
            )}
            {!notice.error && (
              <span role="status" className="text-xs text-[#8C857B]">
                {notice.text}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {overview && isSuperadmin && (
              <button
                type="button"
                disabled={busy}
                className={adminPrimaryClass}
                onClick={(event) => {
                  onboardTrigger.current = event.currentTarget
                  setOnboardOpen(true)
                }}
              >
                新增客户
              </button>
            )}
            <button
              ref={refreshRef}
              type="button"
              disabled={busy}
              onClick={() => void refreshOverview()}
              className={`${adminButtonClass} inline-flex items-center gap-1.5`}
            >
              <RefreshCw
                aria-hidden="true"
                className={`size-3.5 text-[#78716C] ${busy ? 'animate-spin' : ''}`}
              />
              刷新状态
            </button>
          </div>
        </header>

        {notice.error && (
          <p
            role="alert"
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-950"
          >
            {notice.text}
          </p>
        )}

        {overview && (
          <>
            <SummaryCards overview={overview} />
            {isSuperadmin && (
              <PlatformAdminPlanPresetsSection
                saved={overview.planPresets ?? DEFAULT_PLATFORM_PLAN_PRESETS}
                busy={busy}
                onSave={savePlanPresets}
              />
            )}
            {isSuperadmin && draft && (
              <SchedulerSettings
                tenants={overview.tenants}
                saved={overview.scheduler}
                draft={draft}
                busy={busy}
                onChange={setDraft}
                onSave={saveScheduler}
              />
            )}
            <PlatformAdminTenantTable
              items={filteredTenants}
              totalCount={overview.tenants.length}
              searchQuery={searchQuery}
              busy={busy}
              isSuperadmin={isSuperadmin}
              canTriggerCollection={canTriggerCollection}
              openMenuTenantId={rowMenu?.tenant.tenantId ?? null}
              onSearchChange={setSearchQuery}
              onTriggerCollection={triggerCollection}
              onManageBosses={(tenantId, label, trigger) => {
                bossTrigger.current = trigger
                setBossManage({ tenantId, label })
              }}
              onEditQuota={(
                tenantId,
                label,
                monthlyQuota,
                usedMonth,
                trigger,
                monthlyQuotaPoints,
                usedMonthPoints,
                planTier
              ) => {
                quotaTriggerRef.current = trigger
                setQuotaEdit({
                  tenantId,
                  label,
                  monthlyQuota,
                  monthlyQuotaPoints: monthlyQuotaPoints ?? null,
                  planTier: planTier ?? null,
                  usedMonth,
                  usedMonthPoints: usedMonthPoints ?? 0
                })
              }}
              onOpenMenu={openRowMenu}
            />
          </>
        )}
      </div>
      {rowMenu && isSuperadmin && (
        <RowActionsMenu
          menu={rowMenu}
          triggerRef={menuTriggerRef}
          busy={busy}
          onClose={() => {
            setRowMenu(null)
            menuTriggerRef.current?.focus()
          }}
          onSyncSeats={() => {
            const tenantId = rowMenu.tenant.tenantId
            setRowMenu(null)
            syncTenantSeats(tenantId)
          }}
          onToggleStatus={() => {
            const nextChange = { tenant: rowMenu.tenant, label: rowMenu.label }
            setRowMenu(null)
            setStatusChange(nextChange)
          }}
        />
      )}
      {statusChange && (!standaloneMode || isSuperadmin) && (
        <ConfirmTenantStatus
          change={statusChange}
          returnFocusRef={menuTriggerRef}
          onCancel={() => setStatusChange(null)}
          onConfirm={confirmTenantStatus}
        />
      )}
      {isSuperadmin && quotaEdit && (
        <EditTenantQuotaDialog
          edit={quotaEdit}
          planPresets={overview?.planPresets ?? DEFAULT_PLATFORM_PLAN_PRESETS}
          returnFocusRef={quotaTriggerRef}
          onCancel={() => setQuotaEdit(null)}
          onSave={saveTenantQuota}
        />
      )}
      {overview && isSuperadmin && onboardOpen && (
        <OnboardTenantDialog
          transport={activeTransport}
          standaloneMode={standaloneMode}
          planPresets={overview.planPresets ?? DEFAULT_PLATFORM_PLAN_PRESETS}
          onClose={() => setOnboardOpen(false)}
          onOpened={() => {
            void loadOverview(true).then((refreshed) => {
              if (!refreshed) {
                setNotice({ text: refreshFailure, error: true })
              }
            })
          }}
        />
      )}
      {overview && activeBossManage && (
        <PlatformAdminBossesDialog
          tenantId={activeBossManage.tenantId}
          tenantLabel={activeBossManage.label}
          transport={activeTransport}
          onClose={() => setBossManage(null)}
        />
      )}
    </div>
  )
}
