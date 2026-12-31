import React, { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { UiBroadcastChannelSummary } from './types'

export type RobotBroadcastChannelDrawerValues = {
  id?: string
  name: string
  webhookUrl?: string
  secret?: string
  remark: string
  enabled: boolean
}

export type RobotBroadcastChannelDrawerProps = {
  editing: UiBroadcastChannelSummary | null
  submitting: boolean
  error: string | null
  onClose: () => void
  onSubmit: (values: RobotBroadcastChannelDrawerValues) => Promise<void>
}

export function RobotBroadcastChannelDrawer({
  editing,
  submitting,
  error,
  onClose,
  onSubmit
}: RobotBroadcastChannelDrawerProps): React.JSX.Element {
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose()
        }
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-black/[0.08] bg-white text-[#0D0D0D] shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-black/[0.06] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{editing ? '编辑钉钉播报群' : '新增钉钉播报群'}</h2>
            <p className="mt-0.5 text-[11px] text-[#666666]">
              加签密钥仅加密保存于服务端，不向客户端明文回传
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭弹窗"
            disabled={submitting}
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-[#666666] hover:bg-[#F5F5F5]"
          >
            <X className="size-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="flex min-h-0 flex-1 flex-col justify-between"
        >
          <div className="scrollbar-sleek flex-1 space-y-4 overflow-y-auto p-5">
            <div className="rounded-xl border border-[#F5C5A6]/60 bg-[#FFF8F4] p-3 text-xs leading-relaxed text-[#9A3412]">
              <strong className="font-semibold">获取方式：</strong>
              打开目标钉钉群 → 钉钉群设置 → 智能群助手 → 添加自定义机器人 →
              安全设置勾选「加签」并复制以下两项。
            </div>

            <div className="space-y-1.5">
              <label htmlFor="bc-name" className="block text-xs font-medium text-[#333333]">
                群名称
              </label>
              <input
                id="bc-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：核心管理群 / 华东站长调度群"
                disabled={submitting}
                className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-xs outline-none focus:border-[#EA580C]"
              />
            </div>

            <div className="space-y-1.5">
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

            <div className="space-y-1.5">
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

            <div className="space-y-1.5">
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
              <span>启用该播报群</span>
            </label>

            {displayError ? (
              <p
                role="alert"
                className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {displayError}
              </p>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-black/[0.06] bg-[#FAFAFA] px-5 py-3.5">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-9 rounded-full border border-black/[0.12] bg-white px-4 text-xs font-medium text-[#444444] hover:bg-[#F5F5F5]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-9 rounded-full bg-[#EA580C] px-5 text-xs font-semibold text-white hover:bg-[#C2410C] disabled:opacity-50"
            >
              {submitting ? '保存中…' : '保存配置'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
