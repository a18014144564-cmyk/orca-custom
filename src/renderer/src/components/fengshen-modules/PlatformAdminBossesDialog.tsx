import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent
} from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import type {
  PlatformAdminCreateTenantBossResult,
  PlatformAdminTenantBoss
} from './standalonePlatformAdminClient'

type BossesTransport = {
  listTenantBosses(input: { tenantId: string }): Promise<{ bosses: PlatformAdminTenantBoss[] }>
  createTenantBoss(input: {
    tenantId: string
    username: string
    displayName: string
    password: string
  }): Promise<PlatformAdminCreateTenantBossResult>
}

type BossListState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; bosses: PlatformAdminTenantBoss[] }

const buttonClass =
  'rounded-lg border border-[#E2DDD4] bg-white px-3.5 py-1.5 text-sm text-[#44403C] transition hover:bg-[#FAF8F4] disabled:cursor-not-allowed disabled:opacity-50'
const primaryClass =
  'rounded-lg border border-[#A6472C] bg-[#A6472C] px-4 py-1.5 text-sm font-medium text-white transition hover:bg-[#8E3B23] disabled:cursor-not-allowed disabled:opacity-50'
const inputClass =
  'mt-1 w-full rounded-lg border border-[#E2DDD4] bg-white px-3 py-2 text-sm text-[#18181B] placeholder:text-[#A8A29E] focus:border-[#A6472C] focus:outline-none disabled:bg-[#F7F5F0]'
const unsafeNameText =
  /[\p{Cc}\p{Cf}'"`‘’“”＇＂「」『』/\\]|密码|密钥|口令|fs_db_|tenant_id|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|(?:^|[^a-z0-9])(?:token|slug|uuid|pg|sql|hmac|orca|opencode|gpt|claude|deepseek|gemini|qwen|glm|kimi|llama|mistral|grok)(?=$|[^a-z0-9])/iu

function safeMessage(cause: unknown, fallback: string): string {
  const message = cause instanceof Error ? cause.message.trim() : ''
  const safe =
    message.length <= 80 &&
    /\p{Script=Han}/u.test(message) &&
    /^[\p{Script=Han}0-9 ，。！？、：；（）「」《》～…]+$/u.test(message)
  return safe ? message : fallback
}

export default function PlatformAdminBossesDialog({
  tenantId,
  tenantLabel,
  transport,
  onClose
}: {
  tenantId: string
  tenantLabel: string
  transport: BossesTransport
  onClose: () => void
}): React.JSX.Element {
  const dialogId = useId()
  const dialogRef = useRef<HTMLFormElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const firstRef = useRef<HTMLInputElement>(null)
  const mounted = useRef(false)
  const inFlight = useRef(false)
  const listRequest = useRef(0)
  const [listState, setListState] = useState<BossListState>({ status: 'loading' })
  const [fields, setFields] = useState({ username: '', displayName: '', password: '' })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<PlatformAdminCreateTenantBossResult | null>(null)
  const [copyNotice, setCopyNotice] = useState('')
  const hasBossName = Boolean(result?.displayName.trim())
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

  const loadBosses = useCallback(async () => {
    const request = ++listRequest.current
    setListState({ status: 'loading' })
    try {
      const { bosses } = await transport.listTenantBosses({ tenantId })
      if (request === listRequest.current && mounted.current) {
        setListState({ status: 'ready', bosses })
      }
    } catch (cause) {
      if (request === listRequest.current && mounted.current) {
        setListState({
          status: 'error',
          message: safeMessage(cause, '未能读取已有老板，请稍后重试。')
        })
      }
    }
  }, [transport, tenantId])

  useEffect(() => {
    void loadBosses()
  }, [loadBosses])

  useLayoutEffect(() => {
    const target = result ? headingRef.current : firstRef.current
    target?.focus()
  }, [result])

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
    const username = fields.username.trim()
    const displayName = fields.displayName.trim()
    const password = fields.password
    if (
      !/^(?:1[3-9][0-9]{9}|[a-zA-Z0-9][a-zA-Z0-9_.-]{2,39})$/.test(username) ||
      username.includes('..')
    ) {
      setError('老板登录账号格式不正确，支持 11 位手机号或 3 至 40 位字母数字开头的账号。')
    } else if (
      displayName &&
      (Array.from(displayName).length > 30 ||
        unsafeNameText.test(fields.displayName) ||
        /[$;]|\bcodex\b/i.test(displayName))
    ) {
      setError('请填写 1 至 30 个常规字符的老板姓名，不要使用引号、特殊控制字符或敏感词。')
    } else if (
      password.trim() !== '' &&
      (password.length < 6 || password.length > 128 || /[\p{Cc}\u2028\u2029]/u.test(password))
    ) {
      setError('初始密码长度须为 6～128 位，且不能包含换行或控制字符。')
    } else {
      inFlight.current = true
      setSubmitting(true)
      setError('')
      try {
        const created = await transport.createTenantBoss({
          tenantId,
          username,
          displayName,
          password
        })
        if (mounted.current) {
          setResult(created)
          setFields({ username: '', displayName: '', password: '' })
          setCopyNotice('')
          void loadBosses()
        }
      } catch (cause) {
        if (mounted.current) {
          setError(safeMessage(cause, '未能新增老板，请检查输入后重试。'))
        }
      } finally {
        inFlight.current = false
        if (mounted.current) {
          setSubmitting(false)
        }
      }
    }
  }

  async function copyDelivery(): Promise<void> {
    if (!result) {
      return
    }
    let message = '已复制登录信息'
    try {
      await navigator.clipboard.writeText(
        [
          `客户名称：${tenantLabel}`,
          `登录网址：${loginUrl}`,
          `老板登录账号：${result.username}`,
          ...(hasBossName ? [`老板姓名：${result.displayName}`] : []),
          `一次性初始密码：${result.tempPassword}`,
          '首次登录后请及时修改密码。'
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
        <div className="flex items-center justify-between gap-3">
          <h2 ref={headingRef} id={dialogId} tabIndex={-1} className="text-base font-semibold">
            管理老板 · {tenantLabel}
          </h2>
          <button
            type="button"
            aria-label="关闭"
            disabled={submitting}
            onClick={close}
            className="rounded-lg p-1 text-[#8C857B] transition hover:bg-[#F5F2EB] hover:text-[#18181B] disabled:opacity-45"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>
        <section aria-label="已有老板" className="mt-4">
          <h3 className="text-xs font-medium text-[#8C857B]">已有老板</h3>
          {listState.status === 'loading' && (
            <p className="mt-2 text-sm text-[#78716C]">正在读取已有老板…</p>
          )}
          {listState.status === 'error' && (
            <div className="mt-2 text-sm">
              <p role="alert" className="text-red-700">
                {listState.message}
              </p>
              <button
                type="button"
                onClick={() => void loadBosses()}
                className={`${buttonClass} mt-2`}
              >
                重新加载
              </button>
            </div>
          )}
          {listState.status === 'ready' &&
            (listState.bosses.length === 0 ? (
              <p className="mt-2 text-sm text-[#78716C]">暂未查询到老板账号</p>
            ) : (
              <ul className="mt-2 space-y-2 text-sm">
                {listState.bosses.map((boss) => (
                  <li
                    key={boss.userId}
                    className="rounded-xl border border-[#EFECE6] bg-[#FAF8F4] px-3.5 py-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[#18181B]">
                        {boss.displayName.trim() || '未填写姓名'}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs ${boss.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}
                      >
                        {boss.isActive ? '启用中' : '已停用'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-[#78716C]">
                      登录账号：<span className="break-all font-mono">{boss.username}</span>
                    </p>
                  </li>
                ))}
              </ul>
            ))}
        </section>
        {result ? (
          <section aria-label="开通结果" className="mt-4 border-t border-[#F0ECE4] pt-4">
            <h3 className="font-semibold">老板账号已开通</h3>
            <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium leading-relaxed text-amber-950">
              初始密码仅显示这一次，关闭后无法再次查看，请立即复制并妥善发给客户老板。
            </p>
            <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 break-all rounded-xl border border-[#EFECE6] bg-[#FAF8F4] p-3.5 text-sm">
              <dt className="text-[#78716C]">客户名称</dt>
              <dd>{tenantLabel}</dd>
              <dt className="text-[#78716C]">登录网址</dt>
              <dd>{loginUrl}</dd>
              <dt className="text-[#78716C]">老板登录账号</dt>
              <dd className="font-mono">{result.username}</dd>
              {hasBossName && (
                <>
                  <dt className="text-[#78716C]">老板姓名</dt>
                  <dd>{result.displayName}</dd>
                </>
              )}
              <dt className="text-[#78716C]">一次性初始密码</dt>
              <dd className="select-all font-mono font-bold text-[#A6472C]">
                {result.tempPassword}
              </dd>
              <dt className="text-[#78716C]">密码来源</dt>
              <dd>
                {result.passwordGenerated ? '初始密码由系统自动生成' : '初始密码为本次手动填写'}
              </dd>
            </dl>
            {copyNotice && (
              <p role="status" className="mt-2.5 text-xs text-emerald-700">
                {copyNotice}
              </p>
            )}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => void copyDelivery()} className={primaryClass}>
                一键复制
              </button>
              <button
                type="button"
                onClick={() => {
                  setResult(null)
                  setCopyNotice('')
                }}
                className={buttonClass}
              >
                继续新增老板
              </button>
            </div>
          </section>
        ) : (
          <section aria-label="新增老板" className="mt-4 border-t border-[#F0ECE4] pt-4">
            <h3 className="text-xs font-medium text-[#8C857B]">新增老板</h3>
            <div className="mt-2.5 space-y-3 text-sm">
              <div>
                <label htmlFor={`${dialogId}-username`} className="block text-xs text-[#57534E]">
                  老板登录账号
                </label>
                <input
                  ref={firstRef}
                  id={`${dialogId}-username`}
                  type="text"
                  required
                  value={fields.username}
                  placeholder="支持 11 位手机号或字母数字开头的登录账号"
                  autoComplete="off"
                  disabled={submitting}
                  onChange={(event) => {
                    setFields({ ...fields, username: event.target.value })
                    setError('')
                  }}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor={`${dialogId}-displayName`} className="block text-xs text-[#57534E]">
                  老板姓名（选填）
                </label>
                <input
                  id={`${dialogId}-displayName`}
                  type="text"
                  value={fields.displayName}
                  placeholder="1 至 30 个常规字符，留空可稍后填写"
                  autoComplete="off"
                  disabled={submitting}
                  onChange={(event) => {
                    setFields({ ...fields, displayName: event.target.value })
                    setError('')
                  }}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor={`${dialogId}-password`} className="block text-xs text-[#57534E]">
                  初始密码（选填）
                </label>
                <input
                  id={`${dialogId}-password`}
                  type="text"
                  value={fields.password}
                  placeholder="留空自动生成安全初始密码"
                  autoComplete="new-password"
                  disabled={submitting}
                  onChange={(event) => {
                    setFields({ ...fields, password: event.target.value })
                    setError('')
                  }}
                  className={inputClass}
                />
              </div>
            </div>
            {error && (
              <p role="alert" className="mt-3 text-xs text-red-700">
                {error}
              </p>
            )}
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="submit" disabled={submitting} className={primaryClass}>
                {submitting ? '正在新增老板，请稍候…' : '新增老板'}
              </button>
            </div>
          </section>
        )}
      </form>
    </div>,
    document.body
  )
}
