import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import type { PlatformAdminOnboardResult as OnboardResult } from './standalonePlatformAdminClient'
import {
  OnboardDeliveryView,
  submitOnboardRequest,
  validateOnboardFields,
  type OnboardFormFields
} from './PlatformAdminOnboardDelivery'
import {
  adminButtonClass,
  adminInputClass,
  adminPrimaryClass,
  formatQuotaAmount,
  quotaPresets,
  type PageTransport
} from './PlatformAdminSections'

const onboardFields = [
  { key: 'companyName', label: '客户名称', hint: '必填，2～60 个字符' },
  {
    key: 'bossUsername',
    label: '老板登录账号',
    hint: '支持 11 位手机号（如 13142841002）或字母数字开头的 3～40 位登录账号'
  },
  {
    key: 'bossName',
    label: '老板姓名（选填）',
    hint: '1 至 30 个常规字符，用于首次登录后个性化称呼，留空可稍后填写'
  },
  {
    key: 'monthlyQuota',
    label: '初始月度额度',
    hint: '限量时填写 10000 至 1000000000000 之间的整数'
  },
  {
    key: 'agencyId',
    label: '代理商编号（选填）',
    hint: '风神企业 ID，填了后老板首次扫码即可直接解锁采集'
  }
] as const

export function OnboardTenantDialog({
  onClose,
  onOpened,
  transport,
  standaloneMode
}: {
  onClose: () => void
  onOpened: () => void
  transport: PageTransport
  standaloneMode: boolean
}): React.JSX.Element {
  const dialogId = useId()
  const dialogRef = useRef<HTMLFormElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const firstRef = useRef<HTMLInputElement>(null)
  const mounted = useRef(false)
  const inFlight = useRef(false)
  const [fields, setFields] = useState<OnboardFormFields>({
    companyName: '',
    slug: '',
    bossUsername: '',
    bossName: '',
    monthlyQuota: '',
    agencyId: ''
  })
  const [unlimited, setUnlimited] = useState(true)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<OnboardResult | null>(null)
  const [copyNotice, setCopyNotice] = useState('')
  const quotaAmount = Number(fields.monthlyQuota)
  const quotaHint =
    !unlimited &&
    /^[0-9]+$/.test(fields.monthlyQuota) &&
    Number.isSafeInteger(quotaAmount) &&
    quotaAmount > 0
      ? `当前约 ${formatQuotaAmount(quotaAmount)}`
      : ''
  const loginUrl =
    typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}/orca/`
      : '/orca/'

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useLayoutEffect(() => {
    const target = result ? headingRef.current : submitting ? dialogRef.current : firstRef.current
    target?.focus()
  }, [result, submitting])

  function close(): void {
    if (inFlight.current) {
      return
    }
    setResult(null)
    onClose()
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (inFlight.current || result) {
      return
    }
    const validationError = validateOnboardFields(fields, unlimited)
    if (validationError) {
      setError(validationError)
      return
    }
    inFlight.current = true
    setSubmitting(true)
    setError('')
    const outcome = await submitOnboardRequest(transport, {
      companyName: fields.companyName.trim(),
      slug: fields.slug.trim().toLowerCase(),
      bossUsername: fields.bossUsername,
      bossName: fields.bossName.trim(),
      monthlyQuota: unlimited ? null : Number(fields.monthlyQuota),
      agencyId: fields.agencyId || null
    })
    inFlight.current = false
    if (mounted.current) {
      setSubmitting(false)
      if (outcome.ok) {
        setResult(outcome.opened)
        onOpened()
      } else {
        setError(outcome.message)
      }
    }
  }

  async function copyDelivery(): Promise<void> {
    if (!result) {
      return
    }
    let message = '已复制交付信息'
    try {
      await navigator.clipboard.writeText(
        [
          `客户名称：${result.companyName}`,
          ...(result.slug ? [`专属短码：${result.slug}`] : []),
          `登录网址：${loginUrl}`,
          `老板账号：${result.bossUsername}`,
          ...(result.bossName?.trim() ? [`老板姓名：${result.bossName}`] : []),
          `一次性初始密码：${result.tempPassword}`,
          '首次登录后建议及时修改密码，并按提示完成远程扫码登录解锁自动采集。'
        ].join('\n')
      )
    } catch {
      message = '请手动选中上方内容复制'
    }
    if (mounted.current) {
      setCopyNotice(message)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[100] grid place-items-center bg-black/30 p-4 backdrop-blur-[1px] [color-scheme:light]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          close()
        }
      }}
    >
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={dialogId}
        tabIndex={-1}
        noValidate
        className="max-h-[88vh] w-full max-w-md overflow-y-auto scrollbar-sleek rounded-2xl border border-[#EAE5DC] bg-white p-5 text-[#18181B] shadow-2xl"
        onSubmit={(event) => void submit(event)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            close()
          } else if (event.key === 'Tab') {
            const controls = Array.from(
              dialogRef.current?.querySelectorAll<HTMLElement>(
                'input:not([disabled]), button:not([disabled])'
              ) ?? []
            )
            const first = controls.at(0)
            const last = controls.at(-1)
            const active = document.activeElement
            if (
              !first ||
              active === headingRef.current ||
              active === dialogRef.current ||
              active === (event.shiftKey ? first : last)
            ) {
              event.preventDefault()
              const target = event.shiftKey ? last : first
              target?.focus()
            }
          }
        }}
      >
        <h2 ref={headingRef} id={dialogId} tabIndex={-1} className="text-base font-semibold">
          {result ? '客户空间已开通' : '新增客户'}
        </h2>
        {result ? (
          <OnboardDeliveryView
            result={result}
            loginUrl={loginUrl}
            standaloneMode={standaloneMode}
            copyNotice={copyNotice}
            onCopy={() => void copyDelivery()}
            onClose={close}
          />
        ) : (
          <>
            <div className="mt-4 space-y-3.5 text-sm">
              {onboardFields.map(({ key, label, hint }) => {
                const id = `${dialogId}-${key}`
                return (
                  <div key={key}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor={id} className="text-xs text-[#57534E]">
                        {label}
                      </label>
                      {key === 'monthlyQuota' && (
                        <label
                          htmlFor={`${dialogId}-unlimited`}
                          className="flex cursor-pointer items-center gap-1.5 text-xs text-[#57534E]"
                        >
                          <input
                            id={`${dialogId}-unlimited`}
                            type="checkbox"
                            checked={unlimited}
                            disabled={submitting}
                            className="accent-[#A6472C]"
                            onChange={(event) => {
                              setUnlimited(event.target.checked)
                              setError('')
                            }}
                          />
                          不限量
                        </label>
                      )}
                    </div>
                    <input
                      ref={key === 'companyName' ? firstRef : undefined}
                      id={id}
                      type="text"
                      value={fields[key]}
                      required={
                        key !== 'agencyId' &&
                        key !== 'bossName' &&
                        (key !== 'monthlyQuota' || !unlimited)
                      }
                      placeholder={
                        key === 'bossUsername' ? '支持手机号或字母开头的登录账号' : undefined
                      }
                      inputMode={
                        key === 'monthlyQuota' || key === 'agencyId' ? 'numeric' : undefined
                      }
                      autoComplete="off"
                      aria-describedby={`${id}-hint`}
                      disabled={submitting || (key === 'monthlyQuota' && unlimited)}
                      onChange={(event) => {
                        setFields({ ...fields, [key]: event.target.value })
                        setError('')
                      }}
                      className={adminInputClass}
                    />
                    {key === 'monthlyQuota' && quotaHint && (
                      <p className="mt-1 text-xs text-[#57534E]">{quotaHint}</p>
                    )}
                    {key === 'monthlyQuota' && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {quotaPresets.map((preset) => (
                          <button
                            key={preset.value}
                            type="button"
                            disabled={submitting}
                            className="rounded-lg border border-[#E2DDD4] bg-white px-2.5 py-1 text-xs text-[#44403C] transition hover:bg-[#FAF8F4] disabled:opacity-50"
                            onClick={() => {
                              setUnlimited(false)
                              setFields({ ...fields, monthlyQuota: preset.value })
                              setError('')
                            }}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    )}
                    <p id={`${id}-hint`} className="mt-1 text-xs text-[#8C857B]">
                      {hint}
                    </p>
                  </div>
                )
              })}
            </div>
            <div className="mt-3.5 text-sm">
              <button
                type="button"
                aria-expanded={advancedOpen}
                aria-controls={`${dialogId}-advanced`}
                disabled={submitting}
                onClick={() => setAdvancedOpen(!advancedOpen)}
                className="rounded-lg border border-[#E2DDD4] bg-white px-3 py-1.5 text-xs text-[#44403C] transition hover:bg-[#FAF8F4] disabled:opacity-50"
              >
                高级设置（可选）
              </button>
              {advancedOpen && (
                <div
                  id={`${dialogId}-advanced`}
                  className="mt-2.5 rounded-xl border border-[#EFECE6] bg-[#FAF8F4] p-3"
                >
                  <label htmlFor={`${dialogId}-slug`} className="block text-xs text-[#57534E]">
                    专属短码（选填）
                  </label>
                  <input
                    id={`${dialogId}-slug`}
                    type="text"
                    value={fields.slug}
                    autoComplete="off"
                    aria-describedby={`${dialogId}-slug-hint`}
                    disabled={submitting}
                    onChange={(event) => {
                      setFields({ ...fields, slug: event.target.value.toLowerCase() })
                      setError('')
                    }}
                    className={adminInputClass}
                  />
                  <p id={`${dialogId}-slug-hint`} className="mt-1 text-xs text-[#8C857B]">
                    留空自动生成唯一短码；手动填写支持 3～29 位小写字母、数字或下划线
                  </p>
                </div>
              )}
            </div>
            {error && (
              <p role="alert" className="mt-3 text-xs text-red-700">
                {error}
              </p>
            )}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={close}
                className={adminButtonClass}
              >
                取消
              </button>
              <button type="submit" disabled={submitting} className={adminPrimaryClass}>
                {submitting ? '正在开通独立空间，请稍候…' : '开通客户空间'}
              </button>
            </div>
          </>
        )}
      </form>
    </div>,
    document.body
  )
}
