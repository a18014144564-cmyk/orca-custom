import React, { useEffect, useMemo, useState } from 'react'
import { Send, X } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { isManagedWebClient } from './guanlan-analysis-steps'
import {
  refreshDingTalkBroadcastChannels,
  requestRobotBroadcastTab,
  sendManualDingTalkBroadcast
} from './dingtalk-broadcast-store'
import { readStoredManagedUserSummary, type UiBroadcastChannelSummary } from './types'
import { stripManagedNextReplyProtocol } from '../native-chat/managed-next-reply'
import { withoutNativeChatVisualDirectiveLines } from '../../../../shared/native-chat/visuals/native-chat-visual-directive'

function cleanPreviewBody(rawMarkdown: string): string {
  return stripManagedNextReplyProtocol(withoutNativeChatVisualDirectiveLines(rawMarkdown))
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function deriveDefaultTitle(cleanBody: string): string {
  const firstLine =
    cleanBody
      .split(/\r?\n/)
      .map((line) => line.replace(/^#+\s*/, '').replace(/\*\*/g, '').trim())
      .find((line) => line.length >= 2) ?? ''
  if (!firstLine) {
    return '观澜 · 经营参谋播报'
  }
  return firstLine.length > 36 ? `${firstLine.slice(0, 36)}…` : firstLine
}

export type ChatBroadcastDialogProps = {
  open: boolean
  markdown: string
  onClose: () => void
}

function ChatBroadcastEmptyView({
  isBoss,
  onClose
}: {
  isBoss: boolean
  onClose: () => void
}): React.JSX.Element {
  return (
    <div className="space-y-4 py-6 text-center">
      <p className="text-xs text-[#555555]">
        当前尚未配置可用的钉钉播报群。
        {isBoss
          ? '您可以前往「机器人播报 → 播报群管理」添加群机器人。'
          : '请联系企业老板前往「机器人播报 → 播报群管理」添加播报群。'}
      </p>
      <div className="flex items-center justify-center gap-2">
        <button
          type="button"
          onClick={onClose}
          className="h-8 rounded-full border border-black/[0.12] px-4 text-xs font-medium text-[#444444] hover:bg-[#F5F5F5]"
        >
          关闭
        </button>
        {isBoss ? (
          <button
            type="button"
            onClick={() => {
              onClose()
              requestRobotBroadcastTab('channels')
              void import('@/store/actions').then(({ appStoreActions }) => {
                appStoreActions.openAutomationsPage()
              })
            }}
            className="h-8 rounded-full bg-[#EA580C] px-4 text-xs font-semibold text-white hover:bg-[#C2410C]"
          >
            前往播报群管理
          </button>
        ) : null}
      </div>
    </div>
  )
}

function ChatBroadcastFormView({
  channels,
  selectedChannelId,
  title,
  previewBody,
  sending,
  result,
  onChannelChange,
  onTitleChange,
  onClose,
  onConfirmSend
}: {
  channels: UiBroadcastChannelSummary[]
  selectedChannelId: string
  title: string
  previewBody: string
  sending: boolean
  result: { ok: boolean; message: string } | null
  onChannelChange: (id: string) => void
  onTitleChange: (title: string) => void
  onClose: () => void
  onConfirmSend: () => void
}): React.JSX.Element {
  return (
    <div className="mt-4 space-y-3.5">
      <div className="space-y-1">
        <label htmlFor="chat-bc-channel" className="block text-xs font-medium text-[#333333]">
          目标播报群
        </label>
        <select
          id="chat-bc-channel"
          value={selectedChannelId}
          onChange={(e) => onChannelChange(e.target.value)}
          disabled={sending}
          className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-xs outline-none focus:border-[#EA580C]"
        >
          {channels.map((ch) => (
            <option key={ch.id} value={ch.id}>
              {ch.name}
              {ch.remark ? `（${ch.remark}）` : ''}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <label htmlFor="chat-bc-title" className="block text-xs font-medium text-[#333333]">
          播报标题
        </label>
        <input
          id="chat-bc-title"
          type="text"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          disabled={sending}
          maxLength={80}
          className="h-9 w-full rounded-lg border border-black/[0.12] bg-white px-3 text-xs outline-none focus:border-[#EA580C]"
        />
      </div>

      <div className="space-y-1">
        <span className="block text-xs font-medium text-[#333333]">消息正文预览</span>
        <div
          data-testid="chat-broadcast-preview"
          className="max-h-52 overflow-y-auto scrollbar-sleek whitespace-pre-wrap rounded-xl border border-black/[0.08] bg-[#FAFAFA] p-3 text-xs leading-5 text-[#333333]"
        >
          {previewBody}
        </div>
      </div>

      {result ? (
        <p
          role="status"
          className={
            result.ok
              ? 'rounded-lg bg-[#F3FBF6] px-3 py-2 text-xs text-[#047857]'
              : 'rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive'
          }
        >
          {result.message}
        </p>
      ) : null}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          disabled={sending}
          onClick={onClose}
          className="h-9 rounded-full border border-black/[0.12] px-4 text-xs font-medium text-[#444444] hover:bg-[#F5F5F5]"
        >
          {result?.ok ? '完成' : '取消'}
        </button>
        {!result?.ok ? (
          <button
            type="button"
            disabled={sending}
            onClick={onConfirmSend}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#EA580C] px-4 text-xs font-semibold text-white hover:bg-[#C2410C] disabled:opacity-50"
          >
            <Send className="size-3.5" />
            {sending ? '发送中…' : '确认发送'}
          </button>
        ) : null}
      </div>
    </div>
  )
}

export function ChatBroadcastDialog({
  open,
  markdown,
  onClose
}: ChatBroadcastDialogProps): React.JSX.Element | null {
  const previewBody = useMemo(() => cleanPreviewBody(markdown), [markdown])
  const user = useMemo(() => readStoredManagedUserSummary(), [])
  const isBoss = Boolean(user.is_boss) || user.role === 'owner'

  const [channels, setChannels] = useState<UiBroadcastChannelSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedChannelId, setSelectedChannelId] = useState('')
  const [title, setTitle] = useState('')
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    setTitle(deriveDefaultTitle(previewBody))
    setResult(null)
    setLoading(true)
    void refreshDingTalkBroadcastChannels()
      .then((list) => {
        const enabled = list.filter((item) => item.enabled)
        setChannels(enabled)
        setSelectedChannelId(enabled[0]?.id ?? '')
      })
      .catch(() => {
        setChannels([])
        setSelectedChannelId('')
        setResult({ ok: false, message: '暂时无法加载钉钉播报群列表，请稍后重试。' })
      })
      .finally(() => setLoading(false))
  }, [open, previewBody])

  useEffect(() => {
    if (!open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !sending) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose, sending])

  if (!open) {
    return null
  }

  const handleConfirmSend = async (): Promise<void> => {
    const cleanTitle = title.trim()
    if (!selectedChannelId || !cleanTitle || !previewBody) {
      setResult({ ok: false, message: '请先选择播报群并确认标题与正文非空。' })
      return
    }
    setSending(true)
    setResult(null)
    try {
      const outcome = await sendManualDingTalkBroadcast({
        channelId: selectedChannelId,
        title: cleanTitle,
        content: previewBody,
        confirmed: true
      })
      setResult({ ok: outcome.ok, message: outcome.message })
    } catch (err) {
      const msg =
        err instanceof Error && /[\u4e00-\u9fff]/.test(err.message)
          ? err.message
          : '发送至钉钉群失败，请稍后重试。'
      setResult({ ok: false, message: msg })
    } finally {
      setSending(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="确认发送到钉钉群"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !sending) {
          onClose()
        }
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-black/[0.08] bg-white p-5 text-[#0D0D0D] shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-black/[0.06] pb-3">
          <h2 className="text-sm font-semibold">发送到钉钉群</h2>
          <button
            type="button"
            aria-label="关闭发送弹窗"
            disabled={sending}
            onClick={onClose}
            className="rounded-lg p-1 text-[#666666] hover:bg-[#F5F5F5]"
          >
            <X className="size-4" />
          </button>
        </div>

        {loading ? (
          <p className="py-8 text-center text-xs text-[#666666]">正在加载已启用的播报群…</p>
        ) : channels.length === 0 ? (
          <ChatBroadcastEmptyView isBoss={isBoss} onClose={onClose} />
        ) : (
          <ChatBroadcastFormView
            channels={channels}
            selectedChannelId={selectedChannelId}
            title={title}
            previewBody={previewBody}
            sending={sending}
            result={result}
            onChannelChange={setSelectedChannelId}
            onTitleChange={setTitle}
            onClose={onClose}
            onConfirmSend={() => void handleConfirmSend()}
          />
        )}
      </div>
    </div>
  )
}

export function ManagedChatBroadcastAction({
  markdown
}: {
  markdown: string
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  if (!isManagedWebClient() || !markdown.trim()) {
    return null
  }
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild aria-describedby={undefined}>
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="发到钉钉群"
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-chat-hint transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Send className="size-3" />
            <span>发到钉钉群</span>
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          发到钉钉群（需人工确认）
        </TooltipContent>
      </Tooltip>
      <ChatBroadcastDialog open={open} markdown={markdown} onClose={() => setOpen(false)} />
    </>
  )
}
