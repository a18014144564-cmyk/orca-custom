import React, { useMemo, useState } from 'react'
import { Pencil, Plus, RefreshCw, Send, ShieldCheck, Trash2 } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { DingTalkIcon } from './DingTalkIcon'
import {
  createDingTalkBroadcastChannel,
  deleteDingTalkBroadcastChannel,
  refreshDingTalkBroadcastData,
  testDingTalkBroadcastChannel,
  updateDingTalkBroadcastChannel
} from './dingtalk-broadcast-store'
import {
  RobotBroadcastChannelDrawer,
  type RobotBroadcastChannelDrawerValues
} from './RobotBroadcastChannelDrawer'
import { formatBroadcastTimeLabel, RobotBroadcastLogsCard } from './RobotBroadcastLogsCard'
import type { ManagedCronJob, UiBroadcastAuditLogEntry, UiBroadcastChannelSummary } from './types'

const EMPTY_JOBS: ManagedCronJob[] = []

const ONBOARDING_STEPS = [
  ['1', '钉钉群添加机器人', '群设置 → 智能群助手 → 添加自定义机器人'],
  ['2', '勾选「加签」安全设置', '复制推送地址与 SEC 开头的加签密钥'],
  ['3', '粘贴并测试连通', '保存后一键测试，即可绑定定时播报任务']
] as const

function extractFriendlyError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message && /[\u4e00-\u9fff]/.test(err.message)) {
    return err.message.slice(0, 120)
  }
  return fallback
}

function BroadcastOnboardingEmptyCard({
  onCreate
}: {
  onCreate: () => void
}): React.JSX.Element {
  return (
    <div className="space-y-4 rounded-2xl border border-dashed border-[#EA580C]/35 bg-gradient-to-b from-[#FFFBF8] to-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-[#0D0D0D]">
            3 步接入钉钉群机器人，自动推送经营简报
          </h3>
          <p className="text-xs text-[#666666]">
            单向推送、无需个人钉钉扫码，不消耗个人钉钉额度，加签密钥仅保存在服务端。
          </p>
        </div>
        <button
          type="button"
          onClick={onCreate}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#EA580C] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#C2410C]"
        >
          <Plus aria-hidden className="size-3.5" />
          立即添加首个播报群
        </button>
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {ONBOARDING_STEPS.map(([num, title, desc]) => (
          <div key={num} className="space-y-1 rounded-xl border border-[#EFECE7] bg-white p-3">
            <div className="flex items-center gap-1.5">
              <span className="flex size-5 items-center justify-center rounded-full bg-[#FFF0E8] text-[11px] font-bold text-[#EA580C]">
                {num}
              </span>
              <span className="text-xs font-semibold text-[#0D0D0D]">{title}</span>
            </div>
            <p className="pl-6 text-[11px] leading-relaxed text-[#666666]">{desc}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

function BroadcastChannelRow({
  ch,
  boundTaskCount,
  isBoss,
  testing,
  confirmingDelete,
  onTest,
  onEdit,
  onToggle,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete
}: {
  ch: UiBroadcastChannelSummary
  boundTaskCount: number
  isBoss: boolean
  testing: boolean
  confirmingDelete: boolean
  onTest: () => void
  onEdit: () => void
  onToggle: () => void
  onRequestDelete: () => void
  onCancelDelete: () => void
  onConfirmDelete: () => void
}): React.JSX.Element {
  return (
    <article
      aria-label={ch.name}
      className="space-y-3 rounded-2xl border border-black/[0.08] bg-white p-4 transition-all hover:border-black/[0.14]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div
            aria-hidden
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-xl border',
              ch.enabled
                ? 'border-[#A7F3D0]/80 bg-[#ECFDF5]/70 text-[#047857]'
                : 'border-black/[0.07] bg-[#F5F5F5] text-[#8E8E8E]'
            )}
          >
            <DingTalkIcon className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="truncate text-sm font-semibold text-[#0D0D0D]">{ch.name}</h3>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[10px] font-medium',
                  ch.enabled ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F5F5F5] text-[#666666]'
                )}
              >
                {ch.enabled ? '已启用' : '已停用'}
              </span>
            </div>
            <p className="mt-0.5 truncate text-xs text-[#666666]">
              {ch.remark || '未填写用途备注'}
            </p>
          </div>
        </div>
        {isBoss ? (
          <button
            type="button"
            role="switch"
            aria-checked={ch.enabled}
            aria-label={`启停 ${ch.name}`}
            onClick={onToggle}
            className={cn(
              'relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors',
              ch.enabled ? 'bg-[#10B981]' : 'bg-[#E4E4E7]'
            )}
          >
            <span
              aria-hidden
              className={cn(
                'block size-3.5 rounded-full bg-white shadow-xs transition-transform',
                ch.enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
              )}
            />
          </button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.05] pt-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-[#666666]">
          {ch.hasSecret ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-[#F7F7F7] px-2 py-0.5 text-[11px] text-[#555555]">
              <ShieldCheck aria-hidden className="size-3" />
              已加签
            </span>
          ) : null}
          <span className="text-[11px]">
            关联 {boundTaskCount} 个任务 · 最近：{formatBroadcastTimeLabel(ch.lastSentAt)}
            {ch.lastStatus === 'ok'
              ? '（成功）'
              : ch.lastStatus === 'error'
                ? `（失败：${ch.lastError || '发送异常'}）`
                : ''}
          </span>
        </div>

        {isBoss ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={testing}
              aria-label={`测试发送 ${ch.name}`}
              onClick={onTest}
              className="inline-flex items-center gap-1 rounded-lg border border-black/[0.09] px-2.5 py-1 text-[11px] font-medium text-[#333333] transition-colors hover:border-[#EA580C]/40 hover:text-[#EA580C] disabled:opacity-50"
            >
              <Send className="size-3" />
              {testing ? '发送中…' : '测试发送'}
            </button>
            <button
              type="button"
              aria-label={`编辑 ${ch.name}`}
              onClick={onEdit}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-[#555555] hover:bg-black/[0.05]"
            >
              <Pencil className="size-3" />
              编辑
            </button>
            {confirmingDelete ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onConfirmDelete}
                  className="rounded-lg bg-destructive px-2 py-1 text-[11px] font-medium text-white hover:bg-destructive/90"
                >
                  确认删除
                </button>
                <button
                  type="button"
                  onClick={onCancelDelete}
                  className="rounded-lg border border-black/[0.1] px-2 py-1 text-[11px] text-[#555555]"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label={`删除 ${ch.name}`}
                onClick={onRequestDelete}
                className="rounded-lg p-1.5 text-[#8E8E8E] hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
              </button>
            )}
          </div>
        ) : null}
      </div>
    </article>
  )
}

export type RobotBroadcastChannelsTabProps = {
  isBoss: boolean
  channels: UiBroadcastChannelSummary[]
  logs: UiBroadcastAuditLogEntry[]
  loading: boolean
  error: string | null
  jobs?: ManagedCronJob[]
  hideHeaderActions?: boolean
  hideLogs?: boolean
  createTrigger?: { open: boolean; onClose: () => void }
  onNotify: (message: string) => void
}

export function RobotBroadcastChannelsTab({
  isBoss,
  channels,
  logs,
  loading,
  error,
  jobs = EMPTY_JOBS,
  hideHeaderActions = false,
  hideLogs = false,
  createTrigger,
  onNotify
}: RobotBroadcastChannelsTabProps): React.JSX.Element {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<UiBroadcastChannelSummary | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const visibleChannels = isBoss ? channels : channels.filter((ch) => ch.enabled)
  const drawerVisible = dialogOpen || Boolean(createTrigger?.open)
  const activeEditing = createTrigger?.open ? null : editing

  const boundCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const job of jobs) {
      for (const id of job.broadcastChannelIds ?? []) {
        counts.set(id, (counts.get(id) ?? 0) + 1)
      }
    }
    return counts
  }, [jobs])

  const closeDrawer = (): void => {
    setDialogOpen(false)
    setEditing(null)
    setDialogError(null)
    createTrigger?.onClose()
  }

  const openCreateDrawer = (): void => {
    setEditing(null)
    setDialogError(null)
    setDialogOpen(true)
  }

  const handleSave = async (values: RobotBroadcastChannelDrawerValues): Promise<void> => {
    setSubmitting(true)
    setDialogError(null)
    try {
      if (values.id) {
        await updateDingTalkBroadcastChannel({
          id: values.id,
          name: values.name,
          webhookUrl: values.webhookUrl,
          secret: values.secret,
          remark: values.remark,
          enabled: values.enabled
        })
        onNotify(`已更新播报群：${values.name}`)
      } else {
        await createDingTalkBroadcastChannel({
          name: values.name,
          webhookUrl: values.webhookUrl ?? '',
          secret: values.secret ?? '',
          remark: values.remark,
          enabled: values.enabled
        })
        onNotify(`已添加播报群：${values.name}`)
      }
      closeDrawer()
    } catch (err) {
      setDialogError(extractFriendlyError(err, '保存播报群失败，请检查地址与加签密钥后重试。'))
    } finally {
      setSubmitting(false)
    }
  }

  const handleTest = async (ch: UiBroadcastChannelSummary): Promise<void> => {
    setTestingId(ch.id)
    try {
      const outcome = await testDingTalkBroadcastChannel(ch.id)
      onNotify(outcome.message)
    } catch (err) {
      onNotify(extractFriendlyError(err, `测试发送至「${ch.name}」失败，请稍后重试。`))
    } finally {
      setTestingId(null)
    }
  }

  const handleToggle = async (ch: UiBroadcastChannelSummary): Promise<void> => {
    try {
      await updateDingTalkBroadcastChannel({ id: ch.id, enabled: !ch.enabled })
      onNotify(ch.enabled ? `已暂停播报群：${ch.name}` : `已启用播报群：${ch.name}`)
    } catch (err) {
      onNotify(extractFriendlyError(err, '更新启停状态失败，请稍后重试。'))
    }
  }

  const handleDelete = async (ch: UiBroadcastChannelSummary): Promise<void> => {
    try {
      await deleteDingTalkBroadcastChannel(ch.id)
      setConfirmDeleteId(null)
      onNotify(`已删除播报群：${ch.name}`)
    } catch (err) {
      onNotify(extractFriendlyError(err, '删除播报群失败，请稍后重试。'))
    }
  }

  return (
    <div className={cn('space-y-3', !hideHeaderActions && 'mx-auto w-full max-w-5xl px-4 py-5 sm:px-6')}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <h2 className="text-xs font-semibold text-[#555555]">已接入的钉钉播报群</h2>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-[#8E8E8E]">
            {isBoss ? '仅企业老板可新增、编辑或停用' : '企业已启用的播报群（只读）'}
          </span>
          {!hideHeaderActions ? (
            <>
              <button
                type="button"
                disabled={loading}
                onClick={() => void refreshDingTalkBroadcastData()}
                className="inline-flex h-8 items-center gap-1 rounded-full border border-black/[0.1] bg-white px-3 text-xs font-medium text-[#444444] hover:bg-[#F5F5F5] disabled:opacity-50"
              >
                <RefreshCw className={cn('size-3', loading && 'animate-spin')} />
                刷新
              </button>
              {isBoss ? (
                <button
                  type="button"
                  onClick={openCreateDrawer}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#EA580C] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#C2410C]"
                >
                  <Plus aria-hidden className="size-3.5" />
                  新增播报群
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}

      <section aria-label="播报群列表" className="flex flex-col gap-3">
        {visibleChannels.length === 0 ? (
          isBoss ? (
            <BroadcastOnboardingEmptyCard onCreate={openCreateDrawer} />
          ) : (
            <div className="space-y-1.5 rounded-2xl border border-dashed border-black/[0.12] bg-[#FAFAFA] px-6 py-12 text-center">
              <p className="text-sm font-medium text-[#0D0D0D]">企业暂未启用钉钉播报群</p>
              <p className="text-xs text-[#666666]">
                请联系企业老板新增并启用播报群后，即可在对话中一键推送简报。
              </p>
            </div>
          )
        ) : (
          visibleChannels.map((ch) => (
            <BroadcastChannelRow
              key={ch.id}
              ch={ch}
              boundTaskCount={boundCounts.get(ch.id) ?? 0}
              isBoss={isBoss}
              testing={testingId === ch.id}
              confirmingDelete={confirmDeleteId === ch.id}
              onTest={() => void handleTest(ch)}
              onEdit={() => {
                createTrigger?.onClose()
                setEditing(ch)
                setDialogError(null)
                setDialogOpen(true)
              }}
              onToggle={() => void handleToggle(ch)}
              onRequestDelete={() => setConfirmDeleteId(ch.id)}
              onCancelDelete={() => setConfirmDeleteId(null)}
              onConfirmDelete={() => void handleDelete(ch)}
            />
          ))
        )}
      </section>

      {!hideLogs ? <RobotBroadcastLogsCard logs={logs} /> : null}

      {drawerVisible ? (
        <RobotBroadcastChannelDrawer
          key={activeEditing?.id ?? 'create'}
          editing={activeEditing}
          submitting={submitting}
          error={dialogError}
          onClose={closeDrawer}
          onSubmit={handleSave}
        />
      ) : null}
    </div>
  )
}
