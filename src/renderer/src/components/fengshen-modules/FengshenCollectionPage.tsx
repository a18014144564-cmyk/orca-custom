import React, { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { GuanlanSealLogo } from './GuanlanBrand'
import { RemoteLoginModal } from './RemoteLoginModal'
import {
  diagnoseFengshenCollection,
  fetchFengshenCollectionStatus,
  performFengshenCollectionAction,
  type UiCollectionActionInput,
  type UiCollectionDiagnosis,
  type UiCollectionMode,
  type UiCollectionStatus,
  type UiCollectionTaskItem,
  type UiRemoteLoginRecheckResult
} from './fengshen-rpc-client'

export type FengshenCollectionPageProps = { onOpenRemoteLoginModal?: () => void }

const DAILY_TASKS = [
  {
    name: '实时运营',
    keys: ['realtime_operations', 'realtime_operation', 'realtime_ops', 'operations']
  },
  { name: '实时考勤', keys: ['realtime_attendance', 'attendance'] },
  { name: '排班计划', keys: ['shift_plan', 'schedule_plan', 'schedule'] },
  { name: 'KA门店达标', keys: ['ka_store_compliance', 'ka_compliance', 'ka_store'] },
  { name: '骑手花名册', keys: ['rider_roster', 'riders'] },
  { name: '每日经营汇总', keys: ['daily_business_summary', 'daily_summary', 'daily_report'] }
]

const OVERALL_LABELS: Record<UiCollectionStatus['overallStatus'], string> = {
  normal: '正常',
  collecting: '采集中',
  paused_login_expired: '登录过期暂停',
  paused_company_mismatch: '企业不匹配暂停',
  locked: '异常锁死',
  disabled: '未启用',
  unknown: '暂未确认'
}

const MODE_LABELS: Record<UiCollectionMode, string> = {
  cloud: '云端托管',
  local_extension: '本地扩展'
}

const TASK_LABELS: Record<UiCollectionTaskItem['status'], string> = {
  success: '已更新',
  running: '采集中',
  pending: '等待更新',
  failed: '更新失败',
  paused: '已暂停',
  disabled: '未启用',
  unknown: '暂无记录'
}

const STATUS_HELP: Record<UiCollectionStatus['overallStatus'], [string, string]> = {
  normal: ['采集正常。', '暂时不需要处理。'],
  collecting: ['正在更新数据。', '请稍等片刻，再点击「刷新状态」查看进度。'],
  paused_login_expired: ['风神登录已过期，暂时无法更新数据。', '请企业管理员重新登录风神。'],
  paused_company_mismatch: [
    '风神登录的企业与当前企业不一致。',
    '请企业管理员确认企业后重新登录风神。'
  ],
  locked: ['连续更新失败，采集已暂停以避免反复失败。', '请企业管理员解除保护后重试。'],
  disabled: ['本企业还没有开启数据采集。', '如需更新数据，请联系企业管理员。'],
  unknown: ['目前还不能确认采集情况。', '请稍后刷新状态，或联系企业管理员。']
}

const ACTION_HELP: Record<
  Exclude<UiCollectionDiagnosis['suggestedAction'], 'none'>,
  [string, string]
> = {
  relogin_required: ['登录已失效，数据暂时无法更新。', '请企业管理员重新登录风神。'],
  company_mismatch: ['风神登录的企业与当前企业不一致。', '请企业管理员选择正确的企业重新登录。'],
  unlock_and_retry: ['采集已暂停并开启保护。', '请企业管理员解除保护后重试。'],
  switch_to_cloud: ['当前采集方式未能正常更新数据。', '请企业管理员尝试切换为云端托管。'],
  escalate_to_ops: ['这次异常需要进一步排查。', '暂时不需要重新登录。']
}

const CARD =
  'rounded-2xl border border-[#e7dfd4] bg-white/85 p-4 shadow-xs sm:p-5 dark:border-border dark:bg-card'
const ORANGE_BUTTON =
  'bg-[#ea580c] font-semibold text-white hover:bg-[#c2410c] dark:hover:bg-[#c2410c]'
const NOTICE =
  'rounded-xl border border-[#ea580c]/25 bg-[#ea580c]/8 px-4 py-3 text-sm leading-relaxed'
const RECHECK_LABELS: Record<UiRemoteLoginRecheckResult['outcome'], string> = {
  recovered: '已恢复',
  rechecking: '正在复检',
  needs_attention: '仍需处理'
}

function formatTime(value: string | null): string {
  if (!value || !Number.isFinite(Date.parse(value))) {
    return '暂无记录'
  }
  return new Date(value).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
}

function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message.trim() : ''
  return /^[\p{Script=Han}0-9 ，。！？；、：“”‘’（）《》「」…—,.!?:;()-]{1,180}$/u.test(message) &&
    /\p{Script=Han}/u.test(message) &&
    !/4403|4409/.test(message)
    ? message
    : '暂时无法完成操作，请稍后重试。'
}

function Badge({ label, tone }: { label: string; tone: 'good' | 'attention' | 'neutral' }) {
  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold',
        tone === 'good' && 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-300',
        tone === 'attention' && 'bg-[#ea580c]/12 text-[#9a3412] dark:text-[#fdba74]',
        tone === 'neutral' && 'bg-muted text-muted-foreground'
      )}
    >
      {label}
    </span>
  )
}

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
  const [defaultReason, defaultSuggestion] =
    suggestedAction === 'none' ? STATUS_HELP[overallStatus] : ACTION_HELP[suggestedAction]
  const nextMode = data?.mode === 'cloud' ? 'local_extension' : 'cloud'
  const needsLogin =
    suggestedAction === 'relogin_required' ||
    suggestedAction === 'company_mismatch' ||
    (suggestedAction === 'none' &&
      (overallStatus === 'paused_login_expired' || overallStatus === 'paused_company_mismatch'))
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

  return (
    <div className="min-h-0 flex-1 overflow-auto bg-[#faf8f5] text-foreground dark:bg-background">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-5 sm:px-6 sm:py-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <GuanlanSealLogo size={40} className="shrink-0 rounded-xl shadow-xs" />
            <div>
              <p className="text-xs font-semibold tracking-wide text-[#c2410c] dark:text-[#fb923c]">
                观澜 · 经营参谋
              </p>
              <h1 className="text-xl font-bold tracking-tight sm:text-2xl">数据采集</h1>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void run(reload)}
            >
              <RefreshCw aria-hidden className="size-4" />
              刷新状态
            </Button>
            <Button
              type="button"
              size="sm"
              className={ORANGE_BUTTON}
              disabled={busy}
              onClick={() => void runDiagnosis()}
            >
              <Sparkles aria-hidden className="size-4" />
              智能诊断
            </Button>
          </div>
        </header>

        {recheckResult ? (
          <div
            role="status"
            className={cn(
              NOTICE,
              recheckResult.outcome === 'recovered' && 'border-emerald-600/25 bg-emerald-600/8'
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
          <p role="status" className="text-sm text-muted-foreground">
            正在查看采集状态…
          </p>
        ) : null}

        {data ? (
          <>
            <section className={CARD} aria-labelledby="collection-overview">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="collection-overview" className="text-base font-semibold">
                  采集总览
                </h2>
                {data.canManage ? (
                  <div className="flex flex-wrap gap-2">
                    {suggestedAction !== 'switch_to_cloud' || nextMode !== 'cloud' ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => perform({ action: 'switch_mode', mode: nextMode })}
                      >
                        切换为{MODE_LABELS[nextMode]}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => perform({ action: 'trigger' })}
                    >
                      全部刷新
                    </Button>
                  </div>
                ) : null}
              </div>
              <dl className="mt-4 grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <dt className="text-xs text-muted-foreground">当前状态</dt>
                  <dd>
                    <Badge
                      label={OVERALL_LABELS[overallStatus]}
                      tone={
                        overallStatus === 'normal'
                          ? 'good'
                          : overallStatus === 'collecting'
                            ? 'neutral'
                            : 'attention'
                      }
                    />
                  </dd>
                </div>
                <div className="space-y-1.5">
                  <dt className="text-xs text-muted-foreground">采集方式</dt>
                  <dd className="text-sm font-medium">
                    {data.mode ? MODE_LABELS[data.mode] : '暂未设置'}
                  </dd>
                </div>
                <div className="space-y-1.5">
                  <dt className="text-xs text-muted-foreground">最近一次同步成功</dt>
                  <dd className="text-sm font-medium tabular-nums">
                    {formatTime(data.lastSuccessAt)}
                  </dd>
                </div>
              </dl>
              {!data.canManage ? (
                <p className="mt-4 border-t border-border/70 pt-3 text-sm text-muted-foreground">
                  当前账号仅可查看状态和诊断建议。需要处理时，请联系企业管理员。
                </p>
              ) : null}
            </section>

            {overallStatus !== 'normal' || suggestedAction !== 'none' || diagnosis ? (
              <section
                className={cn(CARD, 'border-[#ea580c]/30 dark:border-[#ea580c]/30')}
                aria-labelledby="collection-help"
              >
                <h2
                  id="collection-help"
                  className="flex items-center gap-2 text-base font-semibold"
                >
                  <Sparkles aria-hidden className="size-4 text-[#ea580c]" />
                  采集排障建议
                </h2>
                <p className="mt-2 text-sm leading-relaxed">
                  {currentDiagnosis?.reason ?? defaultReason}
                </p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {currentDiagnosis?.suggestion ?? defaultSuggestion}
                </p>
                {suggestedAction === 'escalate_to_ops' ? (
                  <p className={cn(NOTICE, 'mt-3')}>
                    已自动通知运维团队排查，您可以稍后回来查看，无需重复扫码。
                  </p>
                ) : null}
                {data.canManage ? (
                  <>
                    {needsLogin ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          className={ORANGE_BUTTON}
                          onClick={openRemoteLogin}
                        >
                          远程登录风神
                        </Button>
                      </div>
                    ) : null}
                    {suggestedAction === 'unlock_and_retry' ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        className={cn(ORANGE_BUTTON, 'mt-3')}
                        onClick={() => perform({ action: 'unlock_and_retry' })}
                      >
                        一键解除保护并重试
                      </Button>
                    ) : null}
                    {suggestedAction === 'switch_to_cloud' ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        className={cn(ORANGE_BUTTON, 'mt-3')}
                        onClick={() => perform({ action: 'switch_mode', mode: 'cloud' })}
                      >
                        切换为云端托管
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </section>
            ) : null}

            <section className={CARD} aria-labelledby="collection-tasks">
              <h2 id="collection-tasks" className="text-base font-semibold">
                日常采集任务
              </h2>
              <ul className="mt-2 divide-y divide-border/70">
                {DAILY_TASKS.map(({ name, keys }) => {
                  const task = data.tasks.find(
                    (item) => item.name === name || keys.includes(item.taskKey)
                  )
                  const status = task?.status ?? 'unknown'
                  const failure =
                    task?.failureSummary ??
                    (status === 'failed' ? '本次更新未完成，请查看处理建议。' : null)
                  return (
                    <li
                      key={name}
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
                    >
                      <div className="min-w-0 flex-1 basis-48">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold">{name}</h3>
                          <Badge
                            label={TASK_LABELS[status]}
                            tone={
                              status === 'success'
                                ? 'good'
                                : status === 'failed' || status === 'paused'
                                  ? 'attention'
                                  : 'neutral'
                            }
                          />
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          最近成功：{formatTime(task?.lastSuccessAt ?? null)}
                        </p>
                        {failure ? (
                          <p className="mt-1 break-words text-xs text-[#9a3412] dark:text-[#fdba74]">
                            {failure}
                          </p>
                        ) : null}
                      </div>
                      {data.canManage && task ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          aria-label={`立即刷新${name}`}
                          onClick={() => perform({ action: 'trigger', taskKey: task.taskKey })}
                        >
                          立即刷新
                        </Button>
                      ) : null}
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
