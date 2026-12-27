import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { RefreshCw, Sparkles, X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { RemoteLoginModal } from './RemoteLoginModal'
import { setLiveCollectionStatus, useLiveCollectionStatus } from './collection-live-status-store'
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
  ATTENTION_CARD,
  BADGE_BASE,
  MODE_LABELS,
  PRIMARY_BUTTON,
  RECHECK_TITLES,
  SECONDARY_BUTTON,
  TEXT_BUTTON,
  buildCollectionView,
  distinctCopy,
  formatTime,
  friendlyError,
  plainCopy,
  type ProgressVisual,
  type TaskProgress
} from './collection-status-view-model'

export type FengshenCollectionPageProps = { onOpenRemoteLoginModal?: () => void }
type Toast = { tone: 'error' | 'notice'; message: string }
type Controls = ReturnType<typeof useCollectionStatus>
type View = ReturnType<typeof buildCollectionView>
type Recheck = { result: UiRemoteLoginRecheckResult | null; dismiss: () => void }
type StatusProps = { view: View; controls: Controls; recheck: Recheck; openLogin: () => void }
const CARD = 'rounded-2xl border p-5'

function useCollectionStatus() {
  const data = useLiveCollectionStatus()
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const active = useRef(false)
  const inFlight = useRef(false)
  const dismissToast = () => setToast(null)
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
  const publish = useCallback((nextData: UiCollectionStatus) => {
    if (active.current) {
      setLiveCollectionStatus(nextData)
    }
  }, [])
  const fetchStatus = useCallback(
    async (diagnosis?: UiCollectionDiagnosis) => {
      const status = await fetchFengshenCollectionStatus()
      publish(diagnosis ? { ...status, diagnosis } : status)
    },
    [publish]
  )

  useEffect(() => {
    active.current = true
    void run(fetchStatus)
    return () => {
      active.current = false
    }
  }, [fetchStatus, run])
  useEffect(() => {
    if (!data || !toast) {
      return
    }
    const timer = window.setTimeout(() => setToast(null), 4500)
    return () => window.clearTimeout(timer)
  }, [data, toast])

  const diagnose = () =>
    void run(async () => {
      const diagnosis = await diagnoseFengshenCollection()
      if (data) {
        publish({ ...data, diagnosis })
      }
      await fetchStatus(diagnosis)
      setToast({ tone: 'notice', message: '诊断已完成，请查看下方处理建议。' })
    })
  const perform = (input: UiCollectionActionInput) => {
    if (data?.canManage !== true) {
      return
    }
    void run(async () => {
      const result = await performFengshenCollectionAction(input)
      if (!result.ok) {
        throw new Error(result.message || '操作未完成，请稍后重试。')
      }
      await fetchStatus()
      const message = plainCopy(result.message) || '操作已提交，请留意采集状态。'
      setToast({ tone: 'notice', message })
    })
  }
  return { data, busy, toast, dismissToast, reload: () => void run(fetchStatus), diagnose, perform }
}

function ProgressBar({ label, visual }: { label: string; visual: ProgressVisual }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={visual.value}
      className={cn('h-1.5 w-full overflow-hidden rounded-full', visual.track)}
    >
      {visual.fill ? (
        <div
          className={cn('h-full rounded-full transition-[width]', visual.fill)}
          style={{ width: `${visual.value}%` }}
        />
      ) : null}
    </div>
  )
}

function InlineRecheck({ recheck, main }: { recheck: Recheck; main: View['main'] }) {
  const { result, dismiss } = recheck
  if (!result) {
    return null
  }
  const message = distinctCopy(plainCopy(result.message), main.mainReason, main.mainSuggestion)
  return (
    <div
      role="status"
      data-testid="collection-recheck-inline"
      className={cn(
        'mt-3 flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs leading-relaxed',
        result.outcome === 'recovered'
          ? 'border-[#BBE5CE] bg-[#F3FBF6] text-[#1F5137]'
          : 'border-[#F5C5A6]/60 bg-white/70 text-[#7C5B46]'
      )}
    >
      <div>
        <p className="flex items-center gap-1.5 font-medium">
          {result.outcome === 'rechecking' ? (
            <span
              aria-hidden
              className="size-1.5 shrink-0 animate-pulse rounded-full bg-[#EA580C]"
            />
          ) : null}
          {RECHECK_TITLES[result.outcome]}
        </p>
        {message ? <p>{message}</p> : null}
      </div>
      <button type="button" className={TEXT_BUTTON} aria-label="收起复检提示" onClick={dismiss}>
        <X aria-hidden className="size-3.5" />
      </button>
    </div>
  )
}

function FloatingToast({ toast, dismiss }: { toast: Toast; dismiss: () => void }) {
  return (
    <div
      role={toast.tone === 'error' ? 'alert' : 'status'}
      data-testid="collection-floating-toast"
      className={cn(
        'fixed top-16 right-4 z-40 flex max-w-[calc(100vw-2rem)] items-start gap-3 rounded-xl border bg-white px-3.5 py-2.5 text-sm shadow-md',
        toast.tone === 'error'
          ? 'border-[#F5C5A6] text-[#7C5B46]'
          : 'border-[#ECECEC] text-[#555555]'
      )}
    >
      <p>{toast.message}</p>
      <button type="button" aria-label="关闭提示" className={TEXT_BUTTON} onClick={dismiss}>
        <X aria-hidden className="size-4" />
      </button>
    </div>
  )
}

function StatusFooter({ data, controls }: { data: UiCollectionStatus; controls: Controls }) {
  const { busy, perform, reload } = controls
  const nextMode = data.mode === 'cloud' ? 'local_extension' : 'cloud'
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-current/10 pt-3 text-xs text-[#555555]">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span>采集方式：{data.mode ? MODE_LABELS[data.mode] : '暂未设置'}</span>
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
        <span className="tabular-nums">最近同步成功：{formatTime(data.lastSuccessAt)}</span>
      </div>
      <button type="button" className={TEXT_BUTTON} disabled={busy} onClick={reload}>
        <RefreshCw aria-hidden className="size-3.5" />
        刷新状态
      </button>
      {!data.canManage ? (
        <p className="w-full">
          当前账号仅可查看采集状态与智能诊断，如需处理异常或手动刷新请联系企业管理员。
        </p>
      ) : null}
    </div>
  )
}

function StatusCard({ view, controls, recheck, openLogin }: StatusProps) {
  const { main, action } = view
  const { mainReason, mainSuggestion } = main
  const { data, busy, diagnose, perform } = controls
  if (!data) {
    return null
  }
  const input = action?.input
  const handleAction = input ? () => perform(input) : openLogin
  return (
    <section
      aria-labelledby="collection-status"
      data-testid="collection-main-status-card"
      className={cn(CARD, main.cardClass)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 id="collection-status" className="text-base font-semibold">
              {main.title}
            </h1>
            <span className={cn(BADGE_BASE, main.badgeClass)}>{main.badge}</span>
          </div>
          {mainReason && <p className="mt-1.5 text-sm text-[#555555]">{mainReason}</p>}
          {mainSuggestion && <p className="mt-1 text-xs text-[#7C5B46]">{mainSuggestion}</p>}
          {data.diagnosis.suggestedAction === 'escalate_to_ops' ? (
            <p className="mt-1 text-xs text-[#7C5B46]">已通知工作人员排查，请稍后查看。</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {action ? (
            <button type="button" className={PRIMARY_BUTTON} disabled={busy} onClick={handleAction}>
              {action.label}
            </button>
          ) : null}
          <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={diagnose}>
            <Sparkles aria-hidden className="size-3.5" />
            智能诊断
          </button>
        </div>
      </div>
      {main.collecting ? (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-[#7C5B46]">{view.progressLabel}</p>
          <ProgressBar label="整体采集进度" visual={view.progress} />
        </div>
      ) : null}
      <InlineRecheck recheck={recheck} main={main} />
      <StatusFooter data={data} controls={controls} />
    </section>
  )
}

function TaskCard({ item, controls }: { item: TaskProgress; controls: Controls }) {
  const { name, task, visual, failure: reason } = item
  return (
    <li className="flex flex-col gap-3 rounded-2xl border border-[#ECECEC] bg-white p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{name}</h3>
        <span className={cn(BADGE_BASE, visual.badge)}>{visual.label}</span>
      </div>
      <ProgressBar label={`${name}进度`} visual={visual} />
      {reason ? (
        <p className="truncate text-xs text-[#B45309]" title={reason}>
          {reason}
        </p>
      ) : null}
      <div className="mt-auto flex items-center justify-between gap-2 text-xs text-[#666666]">
        <span className="truncate tabular-nums">
          最近成功：{formatTime(task?.lastSuccessAt ?? null)}
        </span>
        {controls.data?.canManage && task ? (
          <button
            type="button"
            className={TEXT_BUTTON}
            disabled={controls.busy}
            aria-label={`立即刷新${name}`}
            onClick={() => controls.perform({ action: 'trigger', taskKey: task.taskKey })}
          >
            刷新
          </button>
        ) : null}
      </div>
    </li>
  )
}

function TaskSection({ view, controls }: { view: View; controls: Controls }) {
  return (
    <section aria-labelledby="collection-tasks">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="collection-tasks" className="text-[15px] font-semibold">
            日常采集进度
          </h2>
          <span className={cn(BADGE_BASE, view.summary.badge)}>{view.summary.label}</span>
        </div>
        {controls.data?.canManage ? (
          <button
            type="button"
            className={cn(TEXT_BUTTON, 'text-xs')}
            disabled={controls.busy}
            onClick={() => controls.perform({ action: 'trigger' })}
          >
            <RefreshCw aria-hidden className="size-3.5" />
            全部立即更新
          </button>
        ) : null}
      </div>
      <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {view.tasks.map((item) => (
          <TaskCard key={item.name} item={item} controls={controls} />
        ))}
      </ul>
    </section>
  )
}

function InitialStatus({ busy, toast, reload }: Pick<Controls, 'busy' | 'toast' | 'reload'>) {
  const title = toast ? '暂时无法查看采集状态' : '正在查看采集状态…'
  return (
    <section
      aria-labelledby="collection-status"
      data-testid="collection-main-status-card"
      className={cn(CARD, toast ? ATTENTION_CARD : 'border-[#ECECEC]')}
    >
      <h1 id="collection-status" className="text-base font-semibold">
        {title}
      </h1>
      {toast ? (
        <div className="mt-2 space-y-2">
          <p role="alert" className="text-sm text-[#7C5B46]">
            {toast.message}
          </p>
          <button type="button" className={SECONDARY_BUTTON} disabled={busy} onClick={reload}>
            重新加载
          </button>
        </div>
      ) : null}
    </section>
  )
}

export default function FengshenCollectionPage(props: FengshenCollectionPageProps): JSX.Element {
  const { onOpenRemoteLoginModal } = props
  const controls = useCollectionStatus()
  const { data, toast, reload } = controls
  const [showRemoteLogin, setShowRemoteLogin] = useState(false)
  const [result, setRecheckResult] = useState<UiRemoteLoginRecheckResult | null>(null)
  const recheck = { result, dismiss: () => setRecheckResult(null) }
  const view = data ? buildCollectionView(data) : null
  const openLogin = onOpenRemoteLoginModal ?? (() => setShowRemoteLogin(true))
  return (
    <div className="scrollbar-sleek flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-[#FFFFFF] text-[#0D0D0D]">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-5 sm:px-6">
        {view ? (
          <StatusCard view={view} controls={controls} recheck={recheck} openLogin={openLogin} />
        ) : (
          <InitialStatus busy={controls.busy} toast={toast} reload={reload} />
        )}
        {view ? <TaskSection view={view} controls={controls} /> : null}
      </div>
      {data && toast ? <FloatingToast toast={toast} dismiss={controls.dismissToast} /> : null}
      {showRemoteLogin ? (
        <RemoteLoginModal
          onRecheckFinished={(outcome) => {
            setRecheckResult(outcome)
            reload()
          }}
          onClose={() => setShowRemoteLogin(false)}
        />
      ) : null}
    </div>
  )
}
