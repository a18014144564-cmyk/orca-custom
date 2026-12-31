import React, { useMemo, useState } from 'react'
import { ArrowLeft, CalendarClock, Check, ShieldAlert, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/class-names'
import {
  buildCronExpressionFromPreset,
  type CronFrequency,
  type CronTaskMode,
  type ManagedCronJob,
  type SchedulePreset,
  type UiBroadcastChannelSummary,
  type UiModuleItem
} from './types'

export type CronEditorPageProps = {
  initialJob?: ManagedCronJob | null
  availableModules: UiModuleItem[]
  channels?: UiBroadcastChannelSummary[]
  isBoss: boolean
  submitting: boolean
  error: string | null
  onBack: () => void
  onManageChannels?: () => void
  onSubmit: (job: ManagedCronJob) => Promise<void>
}

const REPORT_TIME_OPTIONS = ['07:00', '08:00', '09:00', '10:00', '12:00', '15:00', '18:00', '21:00']
const EMPTY_CHANNELS: UiBroadcastChannelSummary[] = []

function CronBroadcastTargetsSection({
  enabledChannels,
  selectedIds,
  submitting,
  onClear,
  onToggle,
  onManageChannels
}: {
  enabledChannels: UiBroadcastChannelSummary[]
  selectedIds: string[]
  submitting: boolean
  onClear: () => void
  onToggle: (channelId: string) => void
  onManageChannels?: () => void
}): React.JSX.Element {
  return (
    <section className="space-y-2.5" aria-label="推送到钉钉群">
      <p className="text-xs font-bold tracking-wide text-[#c2410c] dark:text-[#fb923c]">
        第四步：推送到钉钉群（可选）
      </p>
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/35 px-3.5 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={selectedIds.length === 0}
            disabled={submitting}
            onClick={onClear}
            className={cn(
              'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
              selectedIds.length === 0
                ? 'border-[#18181b] bg-[#18181b] text-[#faf8f5] dark:border-[#ea580c] dark:bg-[#ea580c] dark:text-white'
                : 'border-border bg-background text-muted-foreground hover:text-foreground'
            )}
          >
            仅在观澜内查看
          </button>
          {enabledChannels.map((ch) => {
            const selected = selectedIds.includes(ch.id)
            return (
              <label
                key={ch.id}
                className={cn(
                  'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  selected
                    ? 'border-[#EA580C] bg-[#FFF8F4] text-[#C2410C]'
                    : 'border-border bg-background text-foreground hover:border-foreground/30'
                )}
              >
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={submitting}
                  onChange={() => onToggle(ch.id)}
                  className="size-3.5 accent-[#EA580C]"
                />
                <span>{ch.name}</span>
              </label>
            )
          })}
        </div>
        {enabledChannels.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>尚未配置已启用的钉钉播报群，当前仅在观澜内留存结果。</span>
            {onManageChannels ? (
              <button
                type="button"
                onClick={onManageChannels}
                className="font-medium text-[#EA580C] hover:underline"
              >
                前往「播报群管理」添加
              </button>
            ) : null}
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            任务执行完毕后将自动把播报卡片推送至所选钉钉群；单群异常不会影响任务记录保存。
          </p>
        )}
      </div>
    </section>
  )
}

/**
 * C2: 3-step visual cron task wizard — zero raw Cron syntax exposed to customers.
 */
export function CronEditorPage({
  initialJob,
  availableModules,
  channels = EMPTY_CHANNELS,
  isBoss,
  submitting,
  error,
  onBack,
  onManageChannels,
  onSubmit
}: CronEditorPageProps): React.JSX.Element {
  const isEditing = Boolean(initialJob)
  const reportModules = useMemo(
    () => availableModules.filter((m) => m.tier === 'zero_token'),
    [availableModules]
  )
  const enabledChannels = useMemo(() => channels.filter((ch) => ch.enabled), [channels])

  const [mode, setMode] = useState<CronTaskMode>(initialJob?.mode ?? 'zero_token')
  const [name, setName] = useState(initialJob?.name ?? '')
  const [selectedModuleId, setSelectedModuleId] = useState<string>(
    initialJob?.moduleId ?? reportModules[0]?.id ?? ''
  )
  const [syncTarget, setSyncTarget] = useState<string>(
    initialJob?.mode === 'dws_poll' ? initialJob.moduleTitle : '钉钉群动态与未读待办'
  )
  const [frequency, setFrequency] = useState<CronFrequency>(initialJob?.preset.frequency ?? 'daily')
  const [time, setTime] = useState<string>(initialJob?.preset.time ?? '09:00')
  const [intervalMinutes, setIntervalMinutes] = useState<number>(
    initialJob?.preset.intervalMinutes ?? 60
  )
  const [broadcastChannelIds, setBroadcastChannelIds] = useState<string[]>(
    () => initialJob?.broadcastChannelIds ?? []
  )
  const [localError, setLocalError] = useState<string | null>(null)

  const toggleBroadcastChannel = (channelId: string): void => {
    setBroadcastChannelIds((prev) =>
      prev.includes(channelId) ? prev.filter((id) => id !== channelId) : [...prev, channelId]
    )
  }

  const intervalOptions = isBoss
    ? [
        { value: 15, label: '15 分钟（老板席位）' },
        { value: 30, label: '30 分钟' },
        { value: 60, label: '60 分钟' },
        { value: 120, label: '2 小时' }
      ]
    : [
        { value: 30, label: '30 分钟（合规下限）' },
        { value: 60, label: '60 分钟' },
        { value: 120, label: '2 小时' }
      ]

  const handleSave = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const cleanName = name.trim()
    if (!cleanName) {
      setLocalError('请输入播报任务名称。')
      return
    }
    const safeInterval = mode === 'dws_poll' && !isBoss ? Math.max(30, intervalMinutes) : intervalMinutes
    const preset: SchedulePreset = {
      mode,
      frequency: mode === 'dws_poll' ? 'interval' : frequency,
      time,
      intervalMinutes: safeInterval
    }
    const chosenModule =
      mode === 'zero_token' ? reportModules.find((m) => m.id === selectedModuleId) : undefined

    setLocalError(null)
    const job: ManagedCronJob = {
      id: initialJob?.id ?? `cron_${Date.now()}`,
      name: cleanName,
      mode,
      cronExpr: buildCronExpressionFromPreset(preset),
      preset,
      moduleId: chosenModule?.id,
      moduleScope: chosenModule?.scope,
      moduleTitle:
        mode === 'dws_poll'
          ? syncTarget
          : chosenModule?.title || initialJob?.moduleTitle || '站点日运营概览汇总',
      broadcastChannelIds: broadcastChannelIds.filter(Boolean),
      enabled: initialJob?.enabled ?? true,
      lastStatus: initialJob?.lastStatus ?? 'idle',
      runs: initialJob?.runs ?? []
    }
    await onSubmit(job)
  }

  const displayError = localError || error

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background px-4 py-5 text-foreground sm:px-6">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
          <div className="flex items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2.5 text-xs font-medium"
              onClick={onBack}
            >
              <ArrowLeft className="size-3.5" />
              <span>返回播报任务</span>
            </Button>
            <span className="text-muted-foreground/50">|</span>
            <h1 className="text-base font-bold tracking-tight">
              {isEditing ? '编辑播报任务' : '新建播报任务'}
            </h1>
          </div>
          <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            可视化点选 · 免写表达式
          </span>
        </header>

        <form
          onSubmit={(event) => void handleSave(event)}
          className="flex flex-col gap-6 rounded-xl border border-border bg-card p-5"
        >
          <section className="space-y-2.5">
            <p className="text-xs font-bold tracking-wide text-[#c2410c] dark:text-[#fb923c]">
              第一步：选择任务类型
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setMode('zero_token')}
                className={cn(
                  'rounded-xl border p-3.5 text-left transition-all',
                  mode === 'zero_token'
                    ? 'border-[#ea580c] bg-[#ea580c]/[0.06] ring-1 ring-[#ea580c]/25'
                    : 'border-border bg-background hover:border-foreground/30'
                )}
              >
                <div className="flex items-center gap-2 text-sm font-bold">
                  <Zap className="size-4 text-[#ea580c]" />
                  <span>定时经营报表</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  按点自动汇总所辖站点经营数据
                </p>
              </button>

              <button
                type="button"
                onClick={() => setMode('dws_poll')}
                className={cn(
                  'rounded-xl border p-3.5 text-left transition-all',
                  mode === 'dws_poll'
                    ? 'border-[#ea580c] bg-[#ea580c]/[0.06] ring-1 ring-[#ea580c]/25'
                    : 'border-border bg-background hover:border-foreground/30'
                )}
              >
                <div className="flex items-center gap-2 text-sm font-bold">
                  <CalendarClock className="size-4 text-[#ea580c]" />
                  <span>钉钉协同同步</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  定时同步钉钉待办、群动态或提醒
                </p>
              </button>
            </div>
          </section>

          <section className="space-y-3">
            <p className="text-xs font-bold tracking-wide text-[#c2410c] dark:text-[#fb923c]">
              第二步：任务名称与关联内容
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cron-wizard-name" className="text-xs font-semibold">
                  任务名称
                </Label>
                <Input
                  id="cron-wizard-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={
                    mode === 'dws_poll' ? '例如：商圈群待办与审批下午巡检' : '例如：每日 09:00 商圈片出勤巡检'
                  }
                  className="h-9 text-xs"
                  disabled={submitting}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cron-wizard-target" className="text-xs font-semibold">
                  {mode === 'dws_poll' ? '同步内容' : '关联报表'}
                </Label>
                {mode === 'dws_poll' ? (
                  <select
                    id="cron-wizard-target"
                    value={syncTarget}
                    onChange={(e) => setSyncTarget(e.target.value)}
                    disabled={submitting}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-[#ea580c]/30"
                  >
                    <option value="钉钉群动态与未读待办">钉钉群动态与未读待办</option>
                    <option value="OA 待我审批提醒">OA 待我审批提醒</option>
                    <option value="个人待办进度同步">个人待办进度同步</option>
                  </select>
                ) : (
                  <select
                    id="cron-wizard-target"
                    value={selectedModuleId}
                    onChange={(e) => setSelectedModuleId(e.target.value)}
                    disabled={submitting}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-[#ea580c]/30"
                  >
                    {reportModules.length > 0 ? (
                      reportModules.map((mod) => (
                        <option key={mod.id} value={mod.id}>
                          {mod.title}（{mod.authorLabel || (mod.scope === 'official' ? '官方精选' : mod.scope === 'company' ? '本公司共享' : '我的私有')}）
                        </option>
                      ))
                    ) : (
                      <option value="">站点日运营概览汇总（官方精选）</option>
                    )}
                  </select>
                )}
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <p className="text-xs font-bold tracking-wide text-[#c2410c] dark:text-[#fb923c]">
              第三步：执行时间设置（点选即可）
            </p>
            {mode === 'dws_poll' ? (
              <div className="flex flex-wrap items-center gap-2.5 rounded-lg border border-border bg-muted/35 px-3.5 py-3 text-xs">
                <span>工作时段（08:00–21:00）内每</span>
                <select
                  value={String(intervalMinutes)}
                  onChange={(e) => setIntervalMinutes(Number(e.target.value) || 30)}
                  disabled={submitting}
                  className="h-8 rounded-md border border-input bg-background px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-[#ea580c]/30"
                >
                  {intervalOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <span>自动同步一次</span>
                <span className="ml-auto text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  {isBoss ? '✓ 老板席位' : '✓ 已按 30 分钟合规保护'}
                </span>
              </div>
            ) : (
              <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/35 px-3.5 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      ['daily', '每日固定时刻'],
                      ['workday', '工作日固定时刻'],
                      ['interval', '按固定间隔循环']
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setFrequency(val)}
                      className={cn(
                        'rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors',
                        frequency === val
                          ? 'border-[#18181b] bg-[#18181b] text-[#faf8f5] dark:border-[#ea580c] dark:bg-[#ea580c] dark:text-white'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {frequency === 'interval' ? (
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">每隔</span>
                    <select
                      value={String(intervalMinutes)}
                      onChange={(e) => setIntervalMinutes(Number(e.target.value) || 60)}
                      className="h-8 rounded-md border border-input bg-background px-2.5 text-xs outline-none"
                    >
                      <option value="30">30 分钟</option>
                      <option value="60">60 分钟</option>
                      <option value="120">2 小时</option>
                      <option value="240">4 小时</option>
                    </select>
                    <span className="text-muted-foreground">执行一次</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">执行时刻</span>
                    <select
                      value={time}
                      onChange={(e) => setTime(e.target.value)}
                      className="h-8 rounded-md border border-input bg-background px-2.5 text-xs outline-none"
                    >
                      {REPORT_TIME_OPTIONS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
          </section>

          <CronBroadcastTargetsSection
            enabledChannels={enabledChannels}
            selectedIds={broadcastChannelIds}
            submitting={submitting}
            onClear={() => setBroadcastChannelIds([])}
            onToggle={toggleBroadcastChannel}
            onManageChannels={onManageChannels}
          />

          {displayError ? (
            <div className="flex items-center gap-1.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <ShieldAlert className="size-3.5 shrink-0" />
              <span>{displayError}</span>
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-border/70 pt-4">
            <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={onBack}>
              取消返回
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting}
              className="h-8 gap-1.5 bg-[#18181b] text-xs font-semibold text-[#faf8f5] hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white dark:hover:bg-[#c2410c]"
            >
              <Check className="size-3.5" />
              <span>{submitting ? '校验保存中…' : '保存并启用'}</span>
            </Button>
          </div>
        </form>
      </div>
    </div>
  )
}
