import React, { useEffect, useMemo, useState } from 'react'
import { CalendarClock, Plus, ShieldAlert, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { callFengshenRpc } from './fengshen-rpc-client'
import { GuanlanSealLogo, resolveGuanlanCoBranding } from './GuanlanBrand'
import { readStoredManagedUserSummary, sanitizeUiErrorMessage } from './types'

type ManagedCronJob = {
  id: string
  name: string
  cronExpr: string
  mode: 'zero_token' | 'dws_poll'
  intervalMinutes: number
  jitterNote: string
}

type DingtalkQuotaStatus = {
  month?: string
  used?: number
  monthlyLimit?: number
  limit?: number
  remaining?: number
  bossReserved?: number
  employeePollingPaused?: boolean
  status?: string
}

const MIN_EMPLOYEE_DWS_MINUTES = 30

/**
 * Minimalist Chinese 「定时任务」 view for VITE_ORCA_MANAGED=1.
 * Wired to live `fengshen.dingtalk.quota` & `fengshen.cron.validateInterval` RPCs.
 */
export default function FengshenCronPage(): React.JSX.Element {
  const user = useMemo(() => readStoredManagedUserSummary(), [])
  const branding = useMemo(() => resolveGuanlanCoBranding(user.tenantName), [user.tenantName])
  const isBoss = Boolean(user.is_boss) || user.role === 'owner'

  const [quota, setQuota] = useState<DingtalkQuotaStatus | null>(null)
  const [jobs, setJobs] = useState<ManagedCronJob[]>([
    {
      id: 'cron_morning_0tok',
      name: '早 8 点经营日盘 0-Token 秒刷',
      cronExpr: '0 8 * * *',
      mode: 'zero_token',
      intervalMinutes: 1440,
      jitterNote: '整点自动错峰 0–180 秒'
    }
  ])
  const [name, setName] = useState('')
  const [cronExpr, setCronExpr] = useState('0 9 * * *')
  const [mode, setMode] = useState<'zero_token' | 'dws_poll'>('zero_token')
  const [intervalMinutes, setIntervalMinutes] = useState(60)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void callFengshenRpc<DingtalkQuotaStatus>('fengshen.dingtalk.quota', {}, 10_000)
      .then((res) => {
        if (!cancelled && res && typeof res === 'object') {
          setQuota(res)
        }
      })
      .catch(() => {
        // Non-blocking: UI remains usable even if quota fetch is delayed.
      })
    return () => {
      cancelled = true
    }
  }, [])

  const handleAdd = async (): Promise<void> => {
    const cleanName = name.trim()
    if (!cleanName) {
      setError('请输入定时任务名称。')
      return
    }
    if (mode === 'dws_poll' && !isBoss && intervalMinutes < MIN_EMPLOYEE_DWS_MINUTES) {
      setError('为保护本公司钉钉月度 10,000 次免费配额，员工钉钉轮询任务最小间隔不得低于 30 分钟。')
      return
    }
    setError(null)
    setSubmitting(true)
    const jobId = `cron_${Date.now()}`
    try {
      let jitterNote = /^(?:0|00)\s+/.test(cronExpr.trim()) ? '整点自动错峰 0–180 秒' : '按计划触发'
      if (mode === 'dws_poll') {
        const res = await callFengshenRpc<{ valid: boolean; jitterMs?: number }>(
          'fengshen.cron.validateInterval',
          {
            jobId,
            cronExpr: cronExpr.trim(),
            intervalSeconds: intervalMinutes * 60
          },
          10_000
        )
        if (typeof res?.jitterMs === 'number' && res.jitterMs > 0) {
          jitterNote = `服务端自动错峰 ${Math.round(res.jitterMs / 1000)} 秒`
        }
      }
      setJobs((prev) => [
        {
          id: jobId,
          name: cleanName,
          cronExpr: cronExpr.trim(),
          mode,
          intervalMinutes,
          jitterNote
        },
        ...prev
      ])
      setName('')
    } catch (err) {
      setError(sanitizeUiErrorMessage(err, '定时任务参数校验未通过，请检查执行间隔与时段。'))
    } finally {
      setSubmitting(false)
    }
  }

  const quotaLimit = quota?.monthlyLimit ?? quota?.limit ?? 10000
  const quotaUsed = quota?.used ?? 0
  const quotaRemaining = quota?.remaining ?? Math.max(0, quotaLimit - quotaUsed)

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background px-4 py-5 text-foreground sm:px-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
        <header className="flex items-start gap-3 border-b border-border pb-4">
          <GuanlanSealLogo size={36} className="mt-0.5 rounded-lg shadow-2xs" />
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight">定时任务</h1>
              <span className="rounded bg-[#ea580c]/12 px-2 py-0.5 text-[11px] font-semibold text-[#c2410c] dark:bg-[#ea580c]/20 dark:text-[#fb923c]">
                {branding.documentTitle}
              </span>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              优先绑定 0-Token 直跑模块实现全天定时出表（0 算力消耗）；整点任务自动注入 0–180 秒错峰，员工钉钉轮询间隔不低于 30 分钟以保护公司月度 10,000 次配额。
            </p>
          </div>
        </header>

        {quota ? (
          <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 text-xs">
            <div className="space-y-0.5">
              <p className="font-medium text-foreground">
                本公司本月钉钉开放平台免费配额水位（{quota.month || '当月'}）
              </p>
              <p className="text-muted-foreground">
                已用 {quotaUsed.toLocaleString('zh-CN')} / {quotaLimit.toLocaleString('zh-CN')} 次 ·
                剩余 {quotaRemaining.toLocaleString('zh-CN')} 次
              </p>
            </div>
            <span className="rounded-md bg-muted px-2 py-1 text-[11px] font-medium text-foreground">
              {quota.employeePollingPaused ? '90% 保护中（仅保底老板热窗口）' : '配额充裕'}
            </span>
          </section>
        ) : null}

        <section className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="cron-name" className="text-xs">
                任务名称
              </Label>
              <Input
                id="cron-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：每日 09:00 商圈片出勤巡检"
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cron-expr" className="text-xs">
                执行时间（Cron）
              </Label>
              <Input
                id="cron-expr"
                value={cronExpr}
                onChange={(e) => setCronExpr(e.target.value)}
                placeholder="0 9 * * *"
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={mode === 'zero_token' ? 'default' : 'outline'}
                className="h-7 gap-1 text-xs"
                onClick={() => setMode('zero_token')}
              >
                <Zap className="size-3" />
                <span>0-Token 模块直跑</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant={mode === 'dws_poll' ? 'default' : 'outline'}
                className="h-7 gap-1 text-xs"
                onClick={() => setMode('dws_poll')}
              >
                <CalendarClock className="size-3" />
                <span>钉钉协同轮询</span>
              </Button>
              {mode === 'dws_poll' ? (
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">间隔(分)</span>
                  <Input
                    type="number"
                    min={isBoss ? 5 : MIN_EMPLOYEE_DWS_MINUTES}
                    value={intervalMinutes}
                    onChange={(e) => setIntervalMinutes(Number(e.target.value) || 30)}
                    className="h-7 w-20 text-xs"
                  />
                </div>
              ) : null}
            </div>

            <Button
              type="button"
              size="sm"
              className="h-7 gap-1 text-xs"
              disabled={submitting}
              onClick={() => void handleAdd()}
            >
              <Plus className="size-3.5" />
              <span>{submitting ? '校验中…' : '新增定时任务'}</span>
            </Button>
          </div>

          {error ? (
            <div className="flex items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
              <ShieldAlert className="size-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}
        </section>

        <section className="divide-y divide-border rounded-xl border border-border bg-card">
          {jobs.map((job) => (
            <div
              key={job.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
            >
              <div className="space-y-0.5">
                <p className="font-medium text-foreground">{job.name}</p>
                <p className="text-muted-foreground">
                  计划：{job.cronExpr} · {job.jitterNote}
                </p>
              </div>
              <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                {job.mode === 'zero_token' ? '0 Token' : `每 ${job.intervalMinutes} 分钟`}
              </span>
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}
