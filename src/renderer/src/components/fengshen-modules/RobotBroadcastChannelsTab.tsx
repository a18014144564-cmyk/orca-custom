import React, { useEffect, useState } from 'react'
import { Pencil, Plus, RefreshCw, Send, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { DingTalkIcon } from './DingTalkIcon'
import {
  createDingTalkBroadcastChannel,
  deleteDingTalkBroadcastChannel,
  refreshDingTalkBroadcastData,
  testDingTalkBroadcastChannel,
  updateDingTalkBroadcastChannel
} from './dingtalk-broadcast-store'
import type { UiBroadcastAuditLogEntry, UiBroadcastChannelSummary } from './types'

const SOURCE_LABELS: Record<UiBroadcastAuditLogEntry['source'], string> = {
  cron: '播报任务',
  manual: '对话发送',
  test: '连通测试'
}

function formatTimeLabel(iso: string | null): string {
  if (!iso) {
    return '尚未发送'
  }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) {
    return iso
  }
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function extractFriendlyError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message && /[\u4e00-\u9fff]/.test(err.message)) {
    return err.message.slice(0, 120)
  }
  return fallback
}

type ChannelFormDialogProps = {
  editing: UiBroadcastChannelSummary | null
  submitting: boolean
  error: string | null
  onClose: () => void
  onSubmit: (values: {
    id?: string
    name: string
    webhookUrl?: string
    secret?: string
    remark: string
    enabled: boolean
  }) => Promise<void>
}

function ChannelFormDialog({
  editing,
  submitting,
  error,
  onClose,
  onSubmit
}: ChannelFormDialogProps): React.JSX.Element {
  const [name, setName] = useState(editing?.name ?? '')
  const [webhookUrl, setWebhookUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [remark, setRemark] = useState(editing?.remark ?? '')
  const [enabled, setEnabled] = useState(editing?.enabled ?? true)
  const [localError, setLocalError] = useState<string | null>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !submitting) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, submitting])

  const handleSubmit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const cleanName = name.trim()
    if (!cleanName) {
      setLocalError('请输入播报群名称。')
      return
    }
    const cleanWebhook = webhookUrl.trim()
    const cleanSecret = secret.trim()
    if (!editing && !cleanWebhook) {
      setLocalError('请输入钉钉机器人 Webhook 地址。')
      return
    }
    if (!editing && !cleanSecret) {
      setLocalError('请输入钉钉机器人加签密钥（SEC...）。')
      return
    }
    setLocalError(null)
    await onSubmit({
      ...(editing ? { id: editing.id } : {}),
      name: cleanName,
      ...(cleanWebhook ? { webhookUrl: cleanWebhook } : {}),
      ...(cleanSecret ? { secret: cleanSecret } : {}),
      remark: remark.trim(),
      enabled
    })
  }

  const displayError = localError || error

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={editing ? '编辑钉钉播报群' : '新增钉钉播报群'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose()
        }
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-black/[0.08] bg-white p-5 text-[#0D0D0D] shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-black/[0.06] pb-3">
          <h2 className="text-sm font-semibold">{editing ? '编辑播报群' : '新增播报群'}</h2>
          <button
            type="button"
            aria-label="关闭弹窗"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg p-1 text-[#666666] hover:bg-[#F5F5F5]"
          >
            <X className="size-4" />
          </button>
        </div>

        <p className="mt-3 rounded-xl bg-[#FFF8F4] px-3 py-2 text-xs text-[#9A3412]">
          钉钉群设置 → 智能群助手 → 添加自定义机器人 → 安全设置勾选“加签”
        </p>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3.5">
          <div className="space-y-1">
            <label htmlFor="bc-name" className="block text-xs font-medium text-[#333333]">
              群名称
            </label>
            <input
              id="bc-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：核心管理群 / 站长调度群"
              disabled={submitting}
              className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-xs outline-none focus:border-[#EA580C]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="bc-webhook" className="block text-xs font-medium text-[#333333]">
              Webhook 地址
            </label>
            <input
              id="bc-webhook"
              type="url"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder={
                editing
                  ? `留空沿用当前地址（${editing.webhookMasked}）`
                  : 'https://oapi.dingtalk.com/robot/send?access_token=...'
              }
              disabled={submitting}
              className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-xs outline-none focus:border-[#EA580C]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="bc-secret" className="block text-xs font-medium text-[#333333]">
              加签密钥（Secret）
            </label>
            <input
              id="bc-secret"
              type="password"
              autoComplete="new-password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={editing ? '留空则沿用原加签密钥' : '请粘贴以 SEC 开头的加签密钥'}
              disabled={submitting}
              className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-xs outline-none focus:border-[#EA580C]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="bc-remark" className="block text-xs font-medium text-[#333333]">
              备注（可选）
            </label>
            <input
              id="bc-remark"
              type="text"
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="例如：每日 8 点同步经营日盘"
              disabled={submitting}
              className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-xs outline-none focus:border-[#EA580C]"
            />
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-[#333333]">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              disabled={submitting}
              className="size-3.5 accent-[#EA580C]"
            />
            启用该播报群
          </label>

          {displayError ? (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {displayError}
            </p>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-9 rounded-full border border-black/[0.12] px-4 text-xs font-medium text-[#444444] hover:bg-[#F5F5F5]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-9 rounded-full bg-[#EA580C] px-4 text-xs font-semibold text-white hover:bg-[#C2410C] disabled:opacity-50"
            >
              {submitting ? '保存中…' : '保存配置'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function BroadcastChannelRow({
  ch,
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
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/[0.08] bg-white px-4 py-3.5"
    >
      <div className="flex min-w-0 flex-[1_1_16rem] items-center gap-3">
        <div
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-[#99F6E4]/80 bg-[#F0FDFA] text-[#0D9488]"
        >
          <DingTalkIcon className="size-4" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-sm font-semibold text-[#0D0D0D]">{ch.name}</span>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-[10px] font-medium',
                ch.enabled ? 'bg-[#E7F8EE] text-[#047857]' : 'bg-[#F5F5F5] text-[#666666]'
              )}
            >
              {ch.enabled ? '已启用' : '已停用'}
            </span>
            {ch.hasSecret ? (
              <span className="rounded-full bg-[#F5F5F5] px-2 py-0.5 text-[10px] text-[#555555]">
                已加签
              </span>
            ) : null}
          </div>
          <p className="truncate text-xs text-[#666666]">
            {ch.remark ? `${ch.remark} · ` : ''}
            最近发送：{formatTimeLabel(ch.lastSentAt)}
            {ch.lastStatus === 'ok'
              ? '（成功）'
              : ch.lastStatus === 'error'
                ? `（失败：${ch.lastError || '发送异常'}）`
                : ''}
          </p>
        </div>
      </div>

      {isBoss ? (
        <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={testing}
            aria-label={`测试发送 ${ch.name}`}
            onClick={onTest}
            className="inline-flex items-center gap-1 rounded-lg border border-black/[0.1] px-2.5 py-1.5 text-xs font-medium text-[#333333] hover:bg-[#F5F5F5] disabled:opacity-50"
          >
            <Send className="size-3" />
            {testing ? '发送中…' : '测试发送'}
          </button>
          <button
            type="button"
            aria-label={`编辑 ${ch.name}`}
            onClick={onEdit}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-[#444444] hover:bg-[#F5F5F5]"
          >
            <Pencil className="size-3" />
            编辑
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={ch.enabled}
            aria-label={`启停 ${ch.name}`}
            onClick={onToggle}
            className={cn(
              'relative h-5 w-9 shrink-0 rounded-full transition-colors',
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
          {confirmingDelete ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onConfirmDelete}
                className="rounded-lg bg-destructive px-2.5 py-1 text-xs font-medium text-white hover:bg-destructive/90"
              >
                确认删除
              </button>
              <button
                type="button"
                onClick={onCancelDelete}
                className="rounded-lg border border-black/[0.1] px-2 py-1 text-xs text-[#555555]"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              aria-label={`删除 ${ch.name}`}
              onClick={onRequestDelete}
              className="rounded-lg p-1.5 text-[#666666] hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
            </button>
          )}
        </div>
      ) : null}
    </article>
  )
}

function BroadcastLogsSection({
  logs
}: {
  logs: UiBroadcastAuditLogEntry[]
}): React.JSX.Element {
  return (
    <section
      aria-label="最近播报记录"
      className="overflow-hidden rounded-2xl border border-black/[0.08] bg-white"
    >
      <div className="flex items-center justify-between border-b border-black/[0.06] bg-[#FAFAFA] px-4 py-2.5">
        <h2 className="text-xs font-semibold text-[#0D0D0D]">最近播报记录</h2>
        <span className="text-[11px] text-[#666666]">最近 {logs.length} 条</span>
      </div>
      {logs.length === 0 ? (
        <p className="px-4 py-8 text-center text-xs text-[#666666]">暂无播报发送记录。</p>
      ) : (
        <div className="divide-y divide-black/[0.06]">
          {logs.map((entry) => (
            <div
              key={entry.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] text-[#666666]">
                  {formatTimeLabel(entry.sentAt)}
                </span>
                <span className="rounded-full bg-[#F5F5F5] px-2 py-0.5 text-[10px] font-medium text-[#444444]">
                  {SOURCE_LABELS[entry.source]}
                </span>
                <span className="font-medium text-[#0D0D0D]">{entry.triggerLabel}</span>
                <span className="text-[#666666]">→ {entry.channelName}</span>
              </div>
              <span className={cn(entry.ok ? 'text-[#047857]' : 'text-destructive')}>
                {entry.ok ? '发送成功' : entry.errorMessage || '发送失败'}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export type RobotBroadcastChannelsTabProps = {
  isBoss: boolean
  channels: UiBroadcastChannelSummary[]
  logs: UiBroadcastAuditLogEntry[]
  loading: boolean
  error: string | null
  onNotify: (message: string) => void
}

export function RobotBroadcastChannelsTab({
  isBoss,
  channels,
  logs,
  loading,
  error,
  onNotify
}: RobotBroadcastChannelsTabProps): React.JSX.Element {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<UiBroadcastChannelSummary | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const visibleChannels = isBoss ? channels : channels.filter((ch) => ch.enabled)

  const handleSave = async (values: {
    id?: string
    name: string
    webhookUrl?: string
    secret?: string
    remark: string
    enabled: boolean
  }): Promise<void> => {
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
      setDialogOpen(false)
      setEditing(null)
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
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-5 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs text-[#666666]">
            {isBoss
              ? '通过钉钉群自定义机器人单向推送经营简报，加签密钥仅保存在服务端。'
              : '以下为企业已启用的钉钉播报群（仅企业老板可新增或修改配置）。'}
          </p>
        </div>
        <div className="flex items-center gap-2">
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
              onClick={() => {
                setEditing(null)
                setDialogError(null)
                setDialogOpen(true)
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#EA580C] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#C2410C]"
            >
              <Plus aria-hidden className="size-3.5" />
              新增播报群
            </button>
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
          <div className="rounded-2xl border border-dashed border-black/[0.12] bg-white px-4 py-10 text-center text-xs text-[#666666]">
            {isBoss
              ? '暂无钉钉播报群，点击右上角「新增播报群」完成配置。'
              : '企业暂未启用钉钉播报群，请联系老板前往配置。'}
          </div>
        ) : (
          visibleChannels.map((ch) => (
            <BroadcastChannelRow
              key={ch.id}
              ch={ch}
              isBoss={isBoss}
              testing={testingId === ch.id}
              confirmingDelete={confirmDeleteId === ch.id}
              onTest={() => void handleTest(ch)}
              onEdit={() => {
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

      <BroadcastLogsSection logs={logs} />

      {dialogOpen ? (
        <ChannelFormDialog
          editing={editing}
          submitting={submitting}
          error={dialogError}
          onClose={() => {
            setDialogOpen(false)
            setEditing(null)
          }}
          onSubmit={handleSave}
        />
      ) : null}
    </div>
  )
}
