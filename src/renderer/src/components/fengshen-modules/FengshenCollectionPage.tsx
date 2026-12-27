import React, { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw, Sparkles } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { RemoteLoginModal } from './RemoteLoginModal'
import {
  diagnoseFengshenCollection,
  fetchFengshenCollectionStatus,
  performFengshenCollectionAction,
  type UiCollectionActionInput,
  type UiCollectionDiagnosis,
  type UiCollectionStatus,
  type UiRemoteLoginRecheckResult
} from './fengshen-rpc-client'
import {
  BADGE_BASE,
  DAILY_TASKS,
  MODE_LABELS,
  NOTICE,
  PRIMARY_BUTTON,
  RECHECK_LABELS,
  SECONDARY_BUTTON,
  TASK_BADGE_CLASSES,
  TASK_LABELS,
  TEXT_BUTTON,
  buildMainCardCopy,
  buildTaskSectionSummary,
  formatTime,
  friendlyError,
  matchDailyTask,
  resolveTaskDistinctFailure
} from './collection-status-view-model'

export type FengshenCollectionPageProps = { onOpenRemoteLoginModal?: () => void }

const FOOTER_BASE =
  'mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t pt-3 text-xs text-[#555555]'
const TRIGGER_ALL_BUTTON =
  'inline-flex items-center gap-1.5 text-xs font-medium text-[#555555] transition-colors hover:text-[#0D0D0D] disabled:opacity-50'
const TASK_CARD =
  'flex flex-col justify-between rounded-2xl border border-[#ECECEC] bg-white p-4 transition-colors hover:border-black/[0.14]'

export default function FengshenCollectionPage({
  onOpenRemoteLoginModal
}: FengshenCollectionPageProps): React.JSX.Element {
  const [data, setData] = useState<UiCollectionStatus | null>(null)
  const [diagnosis, setDiagnosis] = useState<UiCollectionDiagnosis | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [showRemoteLogin, setShowRemoteLogin] = useState(false)
  const [recheckResult, setRecheckResult] = useState<UiRemoteLoginRecheckResult | null>(null)
  const inFlight = useRef(false)

  const run = useCallback(async (operation: () => Promise<void>) => {
    if (inFlight.current) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await operation()
    } catch (error) {
      setError(friendlyError(error))
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }, [])

  const reload = useCallback(async () => {
    setData(await fetchFengshenCollectionStatus())
    setDiagnosis(null)
  }, [])

  useEffect(() => {
    void run(reload)
  }, [reload, run])

  const runDiagnosis = () =>
    run(async () => {
      setDiagnosis(await diagnoseFengshenCollection())
      setData(await fetchFengshenCollectionStatus())
      setNotice('诊断已完成，请查看下方处理建议。')
    })

  const perform = (input: UiCollectionActionInput) => {
    if (data?.canManage !== true) {
      return
    }
    void run(async () => {
      const result = await performFengshenCollectionAction(input)
      setNotice(result.message ?? '操作已提交，请留意采集状态。')
      await reload()
    })
  }

  const currentDiagnosis = diagnosis ?? data?.diagnosis
  const suggestedAction = currentDiagnosis?.suggestedAction ?? 'none'
  const overallStatus = data?.overallStatus ?? 'unknown'
  const mainCard = buildMainCardCopy(overallStatus, suggestedAction)
  const mainReason =
    overallStatus === 'collecting' && !mainCard.attention
      ? mainCard.defaultReason
      : (currentDiagnosis?.reason ?? mainCard.defaultReason)
  const mainSuggestion = currentDiagnosis?.suggestion ?? null
  const nextMode = data?.mode === 'cloud' ? 'local_extension' : 'cloud'
  const loginBlocked =
    overallStatus === 'paused_login_expired' || overallStatus === 'paused_company_mismatch'
  const needsLogin =
    suggestedAction === 'relogin_required' ||
    suggestedAction === 'company_mismatch' ||
    (suggestedAction === 'none' && loginBlocked)
  const openRemoteLogin = () => {
    if (!data?.canManage || inFlight.current) {
      return
    }
    if (onOpenRemoteLoginModal) {
      onOpenRemoteLoginModal()
    } else {
      setShowRemoteLogin(true)
    }
  }
  const handleRecheckFinished = (result: UiRemoteLoginRecheckResult) => {
    setRecheckResult(result)
    void run(reload)
  }
  const unlockAndRetry = () => perform({ action: 'unlock_and_retry' })
  const switchToCloud = () => perform({ action: 'switch_mode', mode: 'cloud' })
  const primaryAction =
    !data?.canManage || !mainCard.attention
      ? null
      : needsLogin
        ? { label: '远程登录风神', onClick: openRemoteLogin }
        : suggestedAction === 'unlock_and_retry' && !loginBlocked
          ? { label: '一键解除保护并重试', onClick: unlockAndRetry }
          : suggestedAction === 'switch_to_cloud'
            ? { label: '切换为云端托管', onClick: switchToCloud }
            : null
  const taskEntries = DAILY_TASKS.map((entry) => ({
    ...entry,
    task: data ? matchDailyTask(data.tasks, entry) : undefined
  }))
  const taskSummary = buildTaskSectionSummary(
    taskEntries.map((entry) => entry.task?.status ?? 'unknown'),
    overallStatus
  )

  return (
    <div className="scrollbar-sleek flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-[#FFFFFF] text-[#0D0D0D]">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-5 sm:px-6">
        {recheckResult ? (
          <div
            role="status"
            className={cn(
              NOTICE,
              recheckResult.outcome === 'recovered' &&
                'border-[#BBE5CE] bg-[#F3FBF6] text-[#1F5137]'
            )}
          >
            <p className="font-semibold">登录复检：{RECHECK_LABELS[recheckResult.outcome]}</p>
            <p className="mt-1">{recheckResult.message}</p>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className={NOTICE}>
            {error}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className={NOTICE}>
            {notice}
          </p>
        ) : null}
        {!data && !error ? (
          <p role="status" className="text-sm text-[#666666]">
            正在查看采集状态…
          </p>
        ) : null}
        {data ? (
          <>
            <section
              className={cn('rounded-2xl border p-5', mainCard.cardClass)}
              aria-labelledby="collection-status"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 id="collection-status" className="text-base font-semibold text-[#0D0D0D]">
                      {mainCard.title}
                    </h1>
                    <span className={cn(BADGE_BASE, mainCard.badgeClass)}>{mainCard.badge}</span>
                  </div>
                  <p className={cn('mt-1.5 text-sm leading-relaxed', mainCard.reasonClass)}>
                    {mainReason}
                  </p>
                  {mainCard.attention && mainSuggestion && mainSuggestion !== mainReason ? (
                    <p className="mt-1 text-xs text-[#7C5B46]">{mainSuggestion}</p>
                  ) : null}
                  {suggestedAction === 'escalate_to_ops' ? (
                    <p className="mt-2 rounded-xl bg-white/70 px-3 py-2 text-xs leading-relaxed text-[#7C5B46]">
                      已自动通知运维团队排查，您可以稍后回来查看，无需重复扫码。
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {primaryAction ? (
                    <button
                      type="button"
                      className={PRIMARY_BUTTON}
                      disabled={busy}
                      onClick={primaryAction.onClick}
                    >
                      {primaryAction.label}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={SECONDARY_BUTTON}
                    disabled={busy}
                    onClick={() => void runDiagnosis()}
                  >
                    <Sparkles aria-hidden className="size-3.5" />
                    智能诊断
                  </button>
                </div>
              </div>
              <div className={cn(FOOTER_BASE, mainCard.footerClass)}>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span>
                    采集方式：
                    <span className="font-semibold text-[#0D0D0D]">
                      {data.mode ? MODE_LABELS[data.mode] : '暂未设置'}
                    </span>
                  </span>
                  {data.canManage ? (
                    <button
                      type="button"
                      className="font-medium text-[#C2410C] hover:underline disabled:opacity-50"
                      disabled={busy}
                      aria-label={`切换为${MODE_LABELS[nextMode]}`}
                      onClick={() => perform({ action: 'switch_mode', mode: nextMode })}
                    >
                      切换
                    </button>
                  ) : null}
                  <span aria-hidden className="hidden text-black/20 sm:inline">
                    |
                  </span>
                  <span>
                    最近同步成功：
                    <span className="font-medium text-[#0D0D0D] tabular-nums">
                      {formatTime(data.lastSuccessAt)}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  className={TEXT_BUTTON}
                  disabled={busy}
                  onClick={() => void run(reload)}
                >
                  <RefreshCw aria-hidden className="size-3.5" />
                  刷新状态
                </button>
              </div>
              {!data.canManage ? (
                <p className="mt-2.5 text-xs text-[#666666]">
                  当前账号仅可查看采集状态与智能诊断，如需处理异常或手动刷新请联系企业管理员。
                </p>
              ) : null}
            </section>
            <section aria-labelledby="collection-tasks">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 id="collection-tasks" className="text-[15px] font-semibold text-[#0D0D0D]">
                    日常采集任务
                  </h2>
                  <span className="text-xs text-[#666666]">{taskSummary}</span>
                </div>
                {data.canManage ? (
                  <button
                    type="button"
                    className={TRIGGER_ALL_BUTTON}
                    disabled={busy}
                    onClick={() => perform({ action: 'trigger' })}
                  >
                    <RefreshCw aria-hidden className="size-3.5" />
                    全部立即更新
                  </button>
                ) : null}
              </div>
              <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {taskEntries.map(({ name, task }) => {
                  const status = task?.status ?? 'unknown'
                  const distinctFailure = resolveTaskDistinctFailure({
                    overallStatus,
                    taskStatus: status,
                    failureSummary: task?.failureSummary ?? null,
                    mainReason,
                    defaultReason: mainCard.defaultReason,
                    mainSuggestion
                  })
                  return (
                    <li key={name} className={TASK_CARD}>
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-[#0D0D0D]">{name}</h3>
                          <span className={cn(BADGE_BASE, TASK_BADGE_CLASSES[status])}>
                            {TASK_LABELS[status]}
                          </span>
                        </div>
                        {distinctFailure ? (
                          <p className="mt-2 break-words text-xs leading-relaxed text-[#B45309]">
                            {distinctFailure}
                          </p>
                        ) : null}
                      </div>
                      <div className="mt-4 flex items-center justify-between gap-2 text-xs text-[#666666]">
                        <span className="truncate tabular-nums">
                          最近成功：{formatTime(task?.lastSuccessAt ?? null)}
                        </span>
                        {data.canManage && task ? (
                          <button
                            type="button"
                            className="shrink-0 font-medium text-[#555555] transition-colors hover:text-[#0D0D0D] disabled:opacity-50"
                            disabled={busy}
                            aria-label={`立即刷新${name}`}
                            onClick={() => perform({ action: 'trigger', taskKey: task.taskKey })}
                          >
                            刷新
                          </button>
                        ) : null}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          </>
        ) : null}
      </div>
      {showRemoteLogin ? (
        <RemoteLoginModal
          onRecheckFinished={handleRecheckFinished}
          onClose={() => setShowRemoteLogin(false)}
        />
      ) : null}
    </div>
  )
}
