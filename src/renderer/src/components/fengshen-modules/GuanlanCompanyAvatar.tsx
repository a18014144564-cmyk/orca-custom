import { useEffect, useRef, useState } from 'react'
import type { FormEvent, JSX } from 'react'
import { cn } from '@/lib/class-names'
import { normalizeCustomCompanyShortName, useGuanlanCompanyAvatar } from './guanlan-company-avatar'
import type { ManagedUserSummary } from './types'

type GuanlanCompanyAvatarProps = {
  size?: 'sidebar' | 'chat'
  editable?: boolean
  popoverPlacement?: 'top-left' | 'bottom-right'
  user?: ManagedUserSummary
  className?: string
}

const avatarSizes = {
  sidebar: ['size-7', 'text-[12px]', 'text-[11px] tracking-[-0.04em]'],
  chat: [
    'size-[26px] sm:size-7',
    'text-[12px] sm:text-[13px]',
    'text-[10px] sm:text-[11px] tracking-[-0.04em]'
  ]
} as const

export function GuanlanCompanyAvatar({
  size = 'chat',
  editable = true,
  popoverPlacement = 'bottom-right',
  user,
  className
}: GuanlanCompanyAvatarProps): JSX.Element {
  const { label, autoLabel, companyName, saveCustom, restoreAuto } = useGuanlanCompanyAvatar(user)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [dimensions, single, double] = avatarSizes[size]
  const avatarClass = cn(
    'rounded-lg border border-[#FED7AA] bg-[#FFF4ED] font-semibold leading-none text-[#C2410C] whitespace-nowrap select-none flex items-center justify-center shrink-0',
    dimensions,
    Array.from(label).length > 1 ? double : single
  )
  const visible = editable && open

  useEffect(() => {
    if (!visible) {
      return
    }
    input.current?.focus()
    function onPointerDown(event: PointerEvent): void {
      if (event.target instanceof Node && !root.current?.contains(event.target)) {
        setOpen(false)
      }
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [visible])

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (normalizeCustomCompanyShortName(draft)) {
      saveCustom(draft)
      setOpen(false)
      trigger.current?.focus()
    }
  }

  if (!editable) {
    return (
      <span
        data-guanlan-company-avatar="true"
        data-avatar-size={size}
        className={cn(avatarClass, className)}
      >
        {label}
      </span>
    )
  }

  return (
    <div ref={root} className={cn('relative shrink-0', className)}>
      <button
        ref={trigger}
        type="button"
        data-guanlan-company-avatar="true"
        data-avatar-size={size}
        className={avatarClass}
        aria-label="修改公司头像简称"
        title="点击修改头像简称"
        aria-expanded={visible}
        onClick={() => {
          if (!open) {
            setDraft(label)
          }
          setOpen(!open)
        }}
      >
        {label}
      </button>
      {visible ? (
        <form
          onSubmit={submit}
          className={cn(
            'absolute z-50 w-[224px] rounded-xl border border-black/[0.09] bg-white p-3 text-left shadow-[0_6px_24px_rgba(0,0,0,0.10)]',
            popoverPlacement === 'top-left' ? 'bottom-full left-0 mb-2' : 'top-full right-0 mt-1.5'
          )}
        >
          <p className="text-sm font-medium text-[#0D0D0D]">头像简称</p>
          {companyName ? (
            <p className="mt-1 break-words text-xs text-[#666666]">{companyName}</p>
          ) : null}
          <input
            ref={input}
            type="text"
            maxLength={2}
            aria-label="头像简称"
            placeholder="输入 1-2 个字，如 沙漏"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="mt-2 w-full rounded-md border border-black/10 px-2 py-1.5 text-sm text-[#0D0D0D]"
          />
          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                restoreAuto()
                setDraft(autoLabel)
              }}
              className="rounded-md px-2 py-1 text-xs text-[#666666] hover:bg-black/5"
            >
              恢复自动识别
            </button>
            <button
              type="submit"
              disabled={!normalizeCustomCompanyShortName(draft)}
              className="rounded-md bg-[#0D0D0D] px-3 py-1 text-xs text-white disabled:opacity-50"
            >
              保存
            </button>
          </div>
        </form>
      ) : null}
    </div>
  )
}
