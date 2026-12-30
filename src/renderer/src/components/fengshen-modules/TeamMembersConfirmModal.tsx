import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { UiTeamMember } from './types'

export const teamButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm font-medium hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-45'
export const teamPrimaryClass =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-[#EA580C] px-3 py-2 text-sm font-medium text-white hover:bg-[#C2410C] disabled:cursor-not-allowed disabled:opacity-45'
export const teamWarningClass =
  'rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm text-orange-900'

export function TeamModalSurface({
  placement,
  heading,
  busy,
  onClose,
  children
}: {
  placement: 'side' | 'center'
  heading: string
  busy: boolean
  onClose: () => void
  children: ReactNode
}): React.JSX.Element {
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    panel.current?.focus()
  }, [heading])
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      const surface = panel.current
      if (!surface) {
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!busy) {
          onClose()
        }
      }
      if (event.key !== 'Tab') {
        return
      }
      const focusable = Array.from(surface.querySelectorAll<HTMLElement>('button, input')).filter(
        (item) => item.tabIndex >= 0 && !item.matches(':disabled')
      )
      const first = focusable.at(0)
      const last = focusable.at(-1)
      const active = document.activeElement
      if (
        !first ||
        !last ||
        !focusable.some((item) => item === active) ||
        active === (event.shiftKey ? first : last)
      ) {
        event.preventDefault()
        const target = event.shiftKey ? last : first
        if (target) {
          target.focus()
        } else {
          surface.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const side = placement === 'side'
  return createPortal(
    <div
      className={`fixed inset-0 z-[60] flex bg-black/25 ${side ? 'justify-end overflow-hidden' : 'items-center justify-center p-4'}`}
      onClick={(event) => {
        if (!busy && event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-busy={busy}
        aria-labelledby={heading}
        tabIndex={-1}
        className={
          side
            ? 'relative flex h-full w-full max-w-lg flex-col bg-white text-[#0D0D0D] shadow-[-8px_0_32px_rgba(0,0,0,0.12)] outline-none motion-safe:transition-transform motion-safe:duration-200 motion-safe:[@starting-style]:translate-x-full'
            : 'max-h-full w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-[#0D0D0D] shadow-xl outline-none sm:p-6'
        }
      >
        {children}
      </div>
    </div>,
    document.body
  )
}

export type TeamMembersConfirmation = { kind: 'reset' | 'status'; member: UiTeamMember }

export default function TeamMembersConfirmModal({
  confirmation,
  busy,
  error,
  onClose,
  onConfirm
}: {
  confirmation: TeamMembersConfirmation
  busy: boolean
  error: string | null
  onClose: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const heading = useId()
  const { kind, member } = confirmation
  const name = member.displayName || member.username
  const enabling = kind === 'status' && !member.isActive
  const title = kind === 'reset' ? '确认重置密码' : enabling ? '确认启用账号' : '确认停用账号'
  const question =
    kind === 'reset'
      ? `确定要重置「${name}」的登录密码吗？`
      : enabling
        ? `确定要重新启用「${name}」吗？`
        : `确定要停用「${name}」吗？`
  const explanation =
    kind === 'reset'
      ? '重置后旧密码与当前登录会话立即失效，历史数据完整保留。系统将生成新的一次性初始密码供您转发。'
      : enabling
        ? '启用后该员工可使用原账号与密码恢复登录。'
        : '停用后当前登录会话立即失效，该员工将无法登录，历史数据完整保留。'
  return (
    <TeamModalSurface placement="center" heading={heading} busy={busy} onClose={onClose}>
      <h2 id={heading} className="text-lg font-semibold">
        {title}
      </h2>
      <p className="mt-3 break-words text-sm font-medium">{question}</p>
      <p className="mt-2 text-sm leading-relaxed text-stone-600">{explanation}</p>
      {error && (
        <p role="alert" className={`mt-3 ${teamWarningClass}`}>
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className={teamButtonClass} disabled={busy} onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className={
            enabling
              ? 'rounded-lg bg-emerald-700 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-45'
              : teamPrimaryClass
          }
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? '正在处理…' : title}
        </button>
      </div>
    </TeamModalSurface>
  )
}
