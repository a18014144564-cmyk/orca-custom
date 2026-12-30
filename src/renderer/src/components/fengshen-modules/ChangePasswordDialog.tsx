import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { changeFengshenOwnPassword, logoutManagedWebSession } from './fengshen-rpc-client'
import { sanitizeUiErrorMessage } from './types-helpers'

const passwordControlRe = /[\p{Cc}\u2028\u2029]/u
const fallbackError = '修改密码失败，请稍后重试。'
const successNotice = '密码已修改，请使用新密码重新登录。'
const emptyPasswords = { currentPassword: '', newPassword: '', confirmPassword: '' }
const fields = [
  { key: 'currentPassword', label: '当前密码', autoComplete: 'current-password' },
  { key: 'newPassword', label: '新密码', autoComplete: 'new-password' },
  { key: 'confirmPassword', label: '确认新密码', autoComplete: 'new-password' }
] as const
const primaryButtonClass =
  'rounded-lg bg-[#0D0D0D] px-4 py-2 text-sm font-medium text-white hover:bg-[#333333] disabled:opacity-60'

function validatePasswords({ currentPassword, newPassword, confirmPassword }: typeof emptyPasswords) {
  if (!currentPassword) {
    return '请输入当前密码。'
  }
  const length = Array.from(newPassword).length
  if (length < 6 || length > 128 || passwordControlRe.test(newPassword)) {
    return '新密码长度须为 6～128 位，且不能包含换行或控制字符。'
  }
  if (confirmPassword !== newPassword) {
    return '两次输入的新密码不一致。'
  }
  if (newPassword === currentPassword) {
    return '新密码不能与当前密码相同。'
  }
  return null
}

type ChangePasswordDialogProps = {
  onClose: () => void
  onSubmitPassword?: (input: { currentPassword: string; newPassword: string }) => Promise<void>
  onRelogin?: (notice: string) => void
}

export default function ChangePasswordDialog({
  onClose,
  onSubmitPassword,
  onRelogin = logoutManagedWebSession
}: ChangePasswordDialogProps): React.JSX.Element {
  const titleId = useId()
  const hintId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const currentPasswordRef = useRef<HTMLInputElement>(null)
  const reloginRef = useRef<HTMLButtonElement>(null)
  const pending = useRef(false)
  const leaving = useRef(false)
  const [passwords, setPasswords] = useState(emptyPasswords)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [succeeded, setSucceeded] = useState(false)

  const relogin = useCallback(() => {
    if (!leaving.current) {
      leaving.current = true
      onRelogin(successNotice)
    }
  }, [onRelogin])

  const close = useCallback(() => {
    if (pending.current || succeeded) {
      return
    }
    setPasswords(emptyPasswords)
    setError(null)
    onClose()
  }, [onClose, succeeded])

  useEffect(() => {
    const previousFocus = document.activeElement
    currentPasswordRef.current?.focus()
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus()
      }
    }
  }, [])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      } else if (event.key === 'Tab') {
        const controls = dialogRef.current?.querySelectorAll<HTMLElement>('input:enabled, button:enabled')
        const first = controls?.[0]
        const last = controls?.[controls.length - 1]
        if (!first || !last) {
          event.preventDefault()
        } else if (
          !dialogRef.current?.contains(document.activeElement) ||
          document.activeElement === (event.shiftKey ? first : last)
        ) {
          event.preventDefault()
          const nextFocus = event.shiftKey ? last : first
          nextFocus.focus()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [close])

  useEffect(() => {
    if (!succeeded) {
      return
    }
    reloginRef.current?.focus()
    const timer = window.setTimeout(relogin, 1800)
    return () => window.clearTimeout(timer)
  }, [relogin, succeeded])

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (pending.current || succeeded) {
      return
    }
    const validationError = validatePasswords(passwords)
    setError(validationError)
    if (validationError) {
      return
    }
    pending.current = true
    setSubmitting(true)
    const { currentPassword, newPassword } = passwords
    try {
      await (onSubmitPassword ?? changeFengshenOwnPassword)({ currentPassword, newPassword })
      setPasswords(emptyPasswords)
      setSucceeded(true)
    } catch (err) {
      const message = sanitizeUiErrorMessage(err instanceof Error ? err.message : undefined, fallbackError)
      const safe =
        /[\u4e00-\u9fff]/.test(message) &&
        !message.includes(currentPassword) &&
        !message.includes(newPassword)
      setError(safe ? message : fallbackError)
    } finally {
      pending.current = false
      setSubmitting(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-4"
      onClick={(event) => {
        event.stopPropagation()
        if (event.target === event.currentTarget) {
          close()
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-full w-full max-w-sm overflow-y-auto rounded-2xl bg-white p-5 text-[#0D0D0D] shadow-xl"
      >
        <h2 id={titleId} className="text-base font-semibold">修改密码</h2>
        {succeeded ? (
          <div className="mt-4 space-y-4">
            <p role="status" className="text-sm text-[#444444]">{successNotice}</p>
            <div className="flex justify-end">
              <button ref={reloginRef} type="button" className={primaryButtonClass} onClick={relogin}>
                前往重新登录
              </button>
            </div>
          </div>
        ) : (
          <form className="mt-4 space-y-3" onSubmit={(event) => void submit(event)}>
            {fields.map(({ key, label, autoComplete }) => (
              <label key={key} className="block text-sm font-medium">
                {label}
                <input
                  ref={key === 'currentPassword' ? currentPasswordRef : undefined}
                  type="password"
                  autoComplete={autoComplete}
                  aria-label={label}
                  aria-describedby={key === 'newPassword' ? hintId : undefined}
                  disabled={submitting}
                  value={passwords[key]}
                  onChange={(event) => {
                    const { value } = event.currentTarget
                    setPasswords((previous) => ({ ...previous, [key]: value }))
                    setError(null)
                  }}
                  className="mt-1 block w-full rounded-lg border border-black/15 px-3 py-2 text-sm"
                />
                {key === 'newPassword' ? (
                  <span id={hintId} className="mt-1 block text-xs font-normal text-[#666666]">
                    6 位以上，不可包含换行
                  </span>
                ) : null}
              </label>
            ))}
            {error ? <p role="alert" className="text-sm text-[#B91C1C]">{error}</p> : null}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={close}
                className="rounded-lg px-4 py-2 text-sm text-[#555555] hover:bg-black/[0.06] disabled:opacity-60"
              >
                取消
              </button>
              <button type="submit" disabled={submitting} className={primaryButtonClass}>
                {submitting ? '正在修改…' : '确认修改'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body
  )
}
