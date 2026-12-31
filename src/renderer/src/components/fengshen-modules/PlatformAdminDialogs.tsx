import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import {
  adminButtonClass,
  adminInputClass,
  adminPrimaryClass,
  formatAdminComputePoints,
  type QuotaEdit,
  type StatusChange
} from './PlatformAdminSections'
import {
  DEFAULT_PLATFORM_PLAN_PRESETS,
  type PlatformAdminPlanPreset,
  type PlatformAdminPlanTierKey
} from './standalonePlatformAdminClient'

export function ConfirmTenantStatus({
  change,
  returnFocusRef,
  onCancel,
  onConfirm
}: {
  change: StatusChange
  returnFocusRef?: React.RefObject<HTMLButtonElement | null>
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const headingId = useId()
  const descriptionId = useId()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const action = change.tenant.enabled ? '停用' : '启用'

  useEffect(() => {
    const previousFocus = document.activeElement
    const fallbackFocus = returnFocusRef?.current ?? null
    cancelRef.current?.focus()
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus()
      } else if (fallbackFocus?.isConnected) {
        fallbackFocus.focus()
      }
    }
  }, [returnFocusRef])

  return createPortal(
    <div
      className="fixed inset-0 z-[100] grid place-items-center bg-black/30 p-4 backdrop-blur-[1px] [color-scheme:light]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onCancel()
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={descriptionId}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          } else if (event.key === 'Tab') {
            event.preventDefault()
            const next = document.activeElement === cancelRef.current ? confirmRef : cancelRef
            next.current?.focus()
          }
        }}
        className="w-full max-w-sm rounded-2xl border border-[#EAE5DC] bg-white p-5 text-[#18181B] shadow-2xl"
      >
        <h2 id={headingId} className="text-base font-semibold">
          确认{action}客户
        </h2>
        <p id={descriptionId} className="mt-2 break-words text-sm text-[#57534E]">
          确定要{action}「{change.label}」的服务吗？
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button ref={cancelRef} type="button" onClick={onCancel} className={adminButtonClass}>
            取消
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            className={`rounded-lg px-4 py-1.5 text-sm font-medium text-white transition ${
              change.tenant.enabled
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            确认{action}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

export function EditTenantQuotaDialog({
  edit,
  planPresets = DEFAULT_PLATFORM_PLAN_PRESETS,
  returnFocusRef,
  onCancel,
  onSave
}: {
  edit: QuotaEdit
  planPresets?: readonly PlatformAdminPlanPreset[]
  returnFocusRef?: React.RefObject<HTMLButtonElement | null>
  onCancel: () => void
  onSave: (monthlyQuotaPoints: number | null, planTier: PlatformAdminPlanTierKey | 'custom' | null) => void
}): React.JSX.Element {
  const headingId = useId()
  const descriptionId = useId()
  const quotaId = useId()
  const errorId = useId()
  const dialogRef = useRef<HTMLFormElement>(null)
  const firstRef = useRef<HTMLInputElement>(null)
  const [unlimited, setUnlimited] = useState(edit.monthlyQuotaPoints === null)
  const [value, setValue] = useState(
    edit.monthlyQuotaPoints === null ? '' : String(edit.monthlyQuotaPoints)
  )
  const [planTier, setPlanTier] = useState<PlatformAdminPlanTierKey | 'custom' | null>(
    edit.planTier ?? null
  )
  const [invalid, setInvalid] = useState(false)

  useEffect(() => {
    const previousFocus = document.activeElement
    const fallbackFocus = returnFocusRef?.current ?? null
    firstRef.current?.focus()
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus()
      } else if (fallbackFocus?.isConnected) {
        fallbackFocus.focus()
      }
    }
  }, [returnFocusRef])

  return createPortal(
    <div
      className="fixed inset-0 z-[100] grid place-items-center bg-black/30 p-4 backdrop-blur-[1px] [color-scheme:light]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onCancel()
        }
      }}
    >
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={descriptionId}
        className="w-full max-w-sm rounded-2xl border border-[#EAE5DC] bg-white p-5 text-[#18181B] shadow-2xl"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          } else if (event.key === 'Tab') {
            const controls = Array.from(
              dialogRef.current?.querySelectorAll<HTMLElement>(
                'input:not([disabled]), button:not([disabled])'
              ) ?? []
            )
            const first = controls.at(0)
            const last = controls.at(-1)
            const active = document.activeElement
            if (!first || active === (event.shiftKey ? first : last)) {
              event.preventDefault()
              const target = event.shiftKey ? last : first
              target?.focus()
            }
          }
        }}
        onSubmit={(event) => {
          event.preventDefault()
          const trimmed = value.trim()
          const amount = Number(trimmed)
          const validAmount =
            /^\d+(?:\.\d{1,2})?$/.test(trimmed) &&
            Number.isFinite(amount) &&
            amount >= 1 &&
            amount <= 100_000_000
          if (!unlimited && !validAmount) {
            setInvalid(true)
            return
          }
          onSave(unlimited ? null : Math.round(amount * 100) / 100, unlimited ? null : planTier)
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={headingId} className="text-base font-semibold">
            调整月度观澜算力
          </h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={onCancel}
            className="rounded-lg p-1 text-[#8C857B] transition hover:bg-[#F5F2EB] hover:text-[#18181B]"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>
        <p id={descriptionId} className="mt-1 break-words text-xs text-[#8C857B]">
          客户：{edit.label} · 本月已用 {formatAdminComputePoints(edit.usedMonthPoints)} 点
        </p>
        <label className="mt-4 flex cursor-pointer items-center gap-2 text-sm text-[#27272A]">
          <input
            ref={firstRef}
            type="checkbox"
            checked={unlimited}
            className="accent-[#A6472C]"
            onChange={(event) => {
              setUnlimited(event.target.checked)
              if (event.target.checked) {
                setPlanTier(null)
              }
              setInvalid(false)
            }}
          />
          不限量
        </label>
        <div className="mt-3">
          <span className="block text-xs text-[#57534E]">快速选用套餐</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {planPresets.map((preset) => {
              const selected =
                !unlimited &&
                planTier === preset.key &&
                value.trim() === String(preset.monthlyQuotaPoints)
              return (
                <button
                  key={preset.key}
                  type="button"
                  aria-pressed={selected}
                  className={`rounded-lg border px-2.5 py-1 text-xs transition ${
                    selected
                      ? 'border-[#A6472C] bg-[#FFF4ED] font-medium text-[#A6472C]'
                      : 'border-[#E2DDD4] bg-white text-[#44403C] hover:bg-[#FAF8F4]'
                  }`}
                  onClick={() => {
                    setUnlimited(false)
                    setPlanTier(preset.key)
                    setValue(String(preset.monthlyQuotaPoints))
                    setInvalid(false)
                  }}
                >
                  {preset.label} · {formatAdminComputePoints(preset.monthlyQuotaPoints)}
                </button>
              )
            })}
          </div>
        </div>
        <label htmlFor={quotaId} className="mt-3 block text-xs text-[#57534E]">
          月度观澜算力（点）
        </label>
        <input
          id={quotaId}
          type="text"
          inputMode="decimal"
          value={value}
          disabled={unlimited}
          placeholder="请输入 1 至 100000000 之间的正数"
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => {
            setValue(event.target.value)
            setPlanTier('custom')
            setInvalid(false)
          }}
          className={adminInputClass}
        />
        {invalid && (
          <p id={errorId} role="alert" className="mt-2 text-xs text-red-700">
            请输入 1 至 100000000 之间的正数，或勾选不限量。
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={adminButtonClass}>
            取消
          </button>
          <button type="submit" className={adminPrimaryClass}>
            保存观澜算力
          </button>
        </div>
      </form>
    </div>,
    document.body
  )
}
