import React, { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw, Sparkles } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { RemoteLoginModal } from './RemoteLoginModal'
import {
  fetchFengshenCollectionStatus,
  performFengshenCollectionAction,
  type UiCollectionActionInput,
  type UiRemoteLoginRecheckResult
} from './fengshen-rpc-client'
import {
  getCollectionStatusSnapshot,
  refreshGlobalCollectionStatus,
  setCollectionRecheckSnapshot,
  setCollectionStatusSnapshot,
  useCollectionStatusStore
} from './collection-status-store'
import {
  BADGE_BASE,
  COLLECTION_PRIMARY_LABELS,
  COLLECTION_TOAST_CLASSES,
  DAILY_TASKS,
  MODE_LABELS,
  PRIMARY_BUTTON,
  RECHECK_LABELS,
  SECONDARY_BUTTON,
  TASK_BADGE_CLASSES,
  TASK_LABELS,
  TEXT_BUTTON,
  buildMainCardCopy,
  buildTaskSectionSummary,
  formatTime,
  friendlyCollectionText,
  friendlyError,
  isCollectionPaused,
  matchDailyTask,
  resolveCollectionPrimaryAction,
  resolveDistinctCollectionDetail,
  resolveTaskProgress,
  type CollectionToastTone
} from './collection-status-view-model'
import { startCollectionDiagnosisChat } from './managed-chat-store'

export type FengshenCollectionPageProps = { onOpenRemoteLoginModal?: () => void }
type Toast = { tone: CollectionToastTone; message: string }
type ProgressProps = { label: string; percent: number; track: string; fill: string }

function ProgressBar({ label, percent, track, fill }: ProgressProps): React.JSX.Element {
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full', track)}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className={cn('h-full rounded-full', fill)}
        style={{ width: `${percent}%` }}
      />
    </div>
  )
}

export default function FengshenCollectionPage({
  onOpenRemoteLoginModal
}: FengshenCollectionPageProps): React.JSX.Element {
  const data = useCollectionStatusStore((state) => state.status)
  const recheckResult = useCollectionStatusStore((state) => state.recheckResult)
  const loading = useCollectionStatusStore((state) => state.loading)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const [showRemoteLogin, setShowRemoteLogin] = useState(false)
  const inFlight = useRef(false)

  const run = useCallback(async (operation: () => Promise<void>) => {
    if (inFlight.current) {
      return
    }
    inFlight.current = true
    setBusy(true)
    setToast(null)
    try {
      await operation()
    } catch (error) {
      setToast({ tone: 'error', message: friendlyError(error) })
    } finally {
      setBusy(false)
      inFlight.current = false
    }
  }, [])

  const reload = useCallback(async () => {
    if (!(await refreshGlobalCollectionStatus())) {
      throw new Error('暂时无法刷新采集状态，请稍后重试。')
    }
  }, [])

  useEffect(() => {
    void run(reload)
  }, [reload, run])

  useEffect(() => {
    if (!toast) {
      return
    }
    const timer = window.setTimeout(() => setToast(null), 4000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const perform = (input: UiCollectionActionInput) => {
    const live = getCollectionStatusSnapshot().status
    if (
      !live?.canManage ||
      (input.action === 'unlock_and_retry' && resolveCollectionPrimaryAction(live) !== 'unlock')
    ) {
      return
    }
    void run(async () => {
      const result = await performFengshenCollectionAction(input)
      if (!(await refreshGlobalCollectionStatus())) {
        throw new Error('操作已提交，但暂时无法刷新采集状态。')
      }
      setToast({
        tone: 'success',
        message: friendlyCollectionText(result.message) ?? '操作已提交，请留意采集状态。'
      })
    })
  }

  const openRemoteLogin = () => {
    if (
      resolveCollectionPrimaryAction(getCollectionStatusSnapshot().status) !== 'login' ||
      inFlight.current
    ) {
      return
    }
    setCollectionRecheckSnapshot(null)
    if (onOpenRemoteLoginModal) {
      onOpenRemoteLoginModal()
    } else {
      setShowRemoteLogin(true)
    }
  }

  const handleRecheckFinished = (result: UiRemoteLoginRecheckResult) => {
    setCollectionRecheckSnapshot(result)
    void run(async () => {
      setCollectionStatusSnapshot(await fetchFengshenCollectionStatus())
      setToast({
        tone: result.outcome === 'recovered' ? 'success' : 'info',
        message: `登录复检进度：${RECHECK_LABELS[result.outcome]}`
      })
    })
  }

  const diagnosis = data?.diagnosis
  const suggestedAction = diagnosis?.suggestedAction ?? 'none'
  const overallStatus = data?.overallStatus ?? 'unknown'
  const mainCard = buildMainCardCopy(overallStatus, suggestedAction)
  const mainReason = mainCard.healthy
    ? mainCard.reason
    : (friendlyCollectionText(diagnosis?.reason) ?? mainCard.reason)
  const nextMode = data?.mode === 'cloud' ? 'local_extension' : 'cloud'
  const action = resolveCollectionPrimaryAction(data)
  const triggerPrimaryAction = () => {
    if (action === 'login') {
      openRemoteLogin()
    } else if (action === 'unlock') {
      perform({ action: 'unlock_and_retry' })
    } else if (action === 'cloud') {
      perform({ action: 'switch_mode', mode: 'cloud' })
    }
  }
  const taskEntries = DAILY_TASKS.map((entry) => ({
    name: entry.name,
    task: data ? matchDailyTask(data.tasks, entry) : undefined
  }))
  const progress = buildTaskSectionSummary(taskEntries, overallStatus, mainCard.collecting)
  const recheckDetail = resolveDistinctCollectionDetail(recheckResult?.message, mainReason)
  const controlsBusy = busy || loading

  return (
    <div className="scrollbar-sleek flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-[#FFFFFF] text-[#0D0D0D]">
      {toast ? (
        <p
          role={toast.tone === 'error' ? 'alert' : 'status'}
          className={cn(
            'fixed right-4 top-16 z-40 max-w-sm rounded-xl border px-3.5 py-2.5 text-xs shadow-[0_8px_24px_rgba(0,0,0,0.1)]',
            COLLECTION_TOAST_CLASSES[toast.tone]
          )}
        >
          {toast.message}
        </p>
      ) : null}
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-5 sm:px-6">
        <section
          className={cn('rounded-2xl border p-4 sm:p-5', mainCard.cardClass)}
          aria-labelledby="collection-status"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 id="collection-status" className="text-base font-semibold">
                  {!data && controlsBusy ? '正在查看采集状态…' : mainCard.title}
                </h1>
                {data ? (
                  <span className={cn(BADGE_BASE, mainCard.badgeClass)}>{mainCard.badge}</span>
                ) : null}
              </div>
              {mainCard.collecting ? (
                <div className="mt-2 max-w-md space-y-1.5">
                  <p className="text-xs font-medium text-[#9A3412]">{progress.progressText}</p>
                  <ProgressBar
                    label="整体同步进度"
                    percent={progress.percent}
                    track="bg-[#EA580C]/15"
                    fill="bg-[#EA580C]"
                  />
                </div>
              ) : data || !controlsBusy ? (
                <p className={cn('mt-1.5 text-sm leading-relaxed', mainCard.reasonClass)}>
                  {mainReason}
                </p>
              ) : null}
              {recheckResult ? (
                <p
                  role="status"
                  className="mt-2 flex items-baseline gap-1.5 text-xs leading-relaxed text-[#555555]"
                >
                  <span
                    aria-hidden
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      recheckResult.outcome === 'recovered' ? 'bg-[#10B981]' : 'bg-[#EA580C]'
                    )}
                  />
                  <span>
                    登录复检：{RECHECK_LABELS[recheckResult.outcome]}
                    {recheckDetail ? ` · ${recheckDetail}` : ''}
                  </span>
                </p>
              ) : null}
              {suggestedAction === 'escalate_to_ops' ? (
                <p className="mt-2 text-xs text-[#7C5B46]">
                  已自动通知运维团队排查，您可以稍后回来查看，无需重复扫码。
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {action ? (
                <button
                  type="button"
                  className={PRIMARY_BUTTON}
                  disabled={controlsBusy}
                  onClick={triggerPrimaryAction}
                >
                  {COLLECTION_PRIMARY_LABELS[action]}
                </button>
              ) : null}
              <button
                type="button"
                className={SECONDARY_BUTTON}
                onClick={() => startCollectionDiagnosisChat()}
              >
                <Sparkles aria-hidden className="size-3.5" />
                智能诊断
              </button>
            </div>
          </div>
          <div
            className={cn(
              'mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs text-[#555555]',
              mainCard.footerClass
            )}
          >
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span>
                采集方式：
                <span className="font-semibold text-[#0D0D0D]">
                  {data?.mode ? MODE_LABELS[data.mode] : '暂未设置'}
                </span>
              </span>
              {data?.canManage ? (
                <button
                  type="button"
                  className="font-medium text-[#C2410C] hover:underline disabled:opacity-50"
                  disabled={controlsBusy}
                  aria-label={`切换采集方式为${MODE_LABELS[nextMode]}`}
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
                  {formatTime(data?.lastSuccessAt ?? null)}
                </span>
              </span>
            </div>
            <button
              type="button"
              className={TEXT_BUTTON}
              disabled={controlsBusy}
              onClick={() => void run(reload)}
            >
              <RefreshCw aria-hidden className="size-3.5" />
              刷新状态
            </button>
          </div>
          {data && !data.canManage ? (
            <p className="mt-2 text-xs text-[#666666]">
              当前账号仅可查看，处理或更新请联系企业管理员。
            </p>
          ) : null}
        </section>
        {data ? (
          <section aria-labelledby="collection-tasks">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="collection-tasks" className="text-[15px] font-semibold">
                  日常采集进度
                </h2>
                <span
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-xs font-medium',
                    mainCard.collecting
                      ? 'bg-[#FFF0E5] text-[#9A3412]'
                      : 'bg-[#F4F4F5] text-[#555555]'
                  )}
                >
                  {progress.summary}
                </span>
              </div>
              {data.canManage ? (
                <button
                  type="button"
                  className={cn(TEXT_BUTTON, 'text-xs')}
                  disabled={controlsBusy}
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
                const failure =
                  status === 'failed' &&
                  !isCollectionPaused(overallStatus) &&
                  overallStatus !== 'disabled'
                    ? resolveDistinctCollectionDetail(task?.failureSummary, mainReason)
                    : null
                return (
                  <li
                    key={name}
                    className={cn(
                      'flex flex-col gap-2.5 rounded-2xl border bg-white p-3.5',
                      status === 'running' ? 'border-[#F5C5A6]' : 'border-[#ECECEC]'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">{name}</h3>
                      <span className={cn(BADGE_BASE, TASK_BADGE_CLASSES[status])}>
                        {TASK_LABELS[status]}
                      </span>
                    </div>
                    <ProgressBar label={`${name}采集进度`} {...resolveTaskProgress(status)} />
                    {failure ? (
                      <p className="truncate text-xs text-[#B45309]" title={failure}>
                        {failure}
                      </p>
                    ) : null}
                    <div className="mt-auto flex items-center justify-between gap-2 text-xs text-[#666666]">
                      <span className="truncate tabular-nums">
                        最近成功：{formatTime(task?.lastSuccessAt ?? null)}
                      </span>
                      {data.canManage && task ? (
                        <button
                          type="button"
                          className={cn(TEXT_BUTTON, 'shrink-0')}
                          disabled={controlsBusy}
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
