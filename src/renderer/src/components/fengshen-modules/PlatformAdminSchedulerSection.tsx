import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'
import { customerLabel, isSchedulerDirty, type RowMenuState } from './PlatformAdminSections'
import type {
  PlatformAdminScheduler as Scheduler,
  PlatformAdminTenant as Tenant
} from './standalonePlatformAdminClient'

function ToggleSwitch({
  label,
  checked,
  disabled,
  onChange
}: {
  label: string
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  return (
    <label className="relative mt-0.5 inline-flex shrink-0 cursor-pointer items-center">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={`relative inline-flex h-5 w-9 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[#A6472C]/40 peer-disabled:opacity-50 ${
          checked ? 'bg-[#A6472C]' : 'bg-[#D6D0C4]'
        }`}
      >
        <span
          className={`mt-0.5 inline-block size-4 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-[18px]' : 'translate-x-0.5'
          }`}
        />
      </span>
    </label>
  )
}

export function SchedulerSettings({
  tenants,
  saved,
  draft,
  busy,
  onChange,
  onSave
}: {
  tenants: Tenant[]
  saved: Scheduler
  draft: Scheduler
  busy: boolean
  onChange: (draft: Scheduler) => void
  onSave: () => void
}): React.JSX.Element {
  const dirty = isSchedulerDirty(saved, draft)

  return (
    <section aria-label="采集与运行策略" className="rounded-xl border border-[#EAE5DC] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F0ECE4] px-5 py-3.5">
        <h2 className="text-[15px] font-semibold text-[#18181B]">采集与运行策略</h2>
        <button
          type="button"
          disabled={busy || !dirty}
          onClick={onSave}
          className={
            dirty && !busy
              ? 'rounded-lg bg-[#A6472C] px-3 py-1 text-xs font-medium text-white transition hover:bg-[#8E3B23]'
              : 'rounded-lg border border-[#E2DDD4] bg-white px-3 py-1 text-xs font-medium text-[#18181B] disabled:cursor-not-allowed disabled:opacity-40'
          }
        >
          保存设置
        </button>
      </div>

      <fieldset disabled={busy} className="min-w-0 space-y-4 p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col justify-between gap-4 rounded-xl border border-[#EFECE6] bg-[#FAF8F4]/70 p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-medium text-[#18181B]">闲时休眠省内存</h3>
                <p className="mt-1 text-xs leading-relaxed text-[#78716C]">
                  客户较多时开启：浏览器闲置 15 分钟自动关闭，采集或远程扫码时自动唤醒。
                </p>
              </div>
              <ToggleSwitch
                label="闲时休眠省内存"
                checked={draft.browserPoolEnabled}
                disabled={busy}
                onChange={(checked) => onChange({ ...draft, browserPoolEnabled: checked })}
              />
            </div>

            <div
              className={`flex flex-wrap items-center justify-between gap-2 border-t border-[#ECE7DF] pt-3 transition-opacity ${
                draft.browserPoolEnabled ? 'opacity-100' : 'opacity-45'
              }`}
            >
              <div>
                <span className="text-xs font-medium text-[#44403C]">最多同时运行</span>
                <span className="ml-1.5 text-xs text-[#8C857B]">
                  {draft.browserPoolEnabled ? '超出时自动休眠最久空闲客户' : '开启上方开关后生效'}
                </span>
              </div>
              <div
                role="radiogroup"
                aria-label="最多同时运行"
                className="inline-flex items-center gap-0.5 rounded-lg border border-[#E5DFD5] bg-white p-0.5"
              >
                {[1, 2, 3, 4, 5, 6].map((count) => {
                  const selected = draft.browserPoolMaxActive === count
                  return (
                    <button
                      key={count}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={busy || !draft.browserPoolEnabled}
                      onClick={() => onChange({ ...draft, browserPoolMaxActive: count })}
                      className={`h-6 w-7 rounded-md text-xs font-medium tabular-nums transition disabled:cursor-not-allowed ${
                        selected
                          ? 'bg-[#A6472C] font-semibold text-white'
                          : 'text-[#78716C] hover:text-[#18181B]'
                      }`}
                    >
                      {count}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-xl border border-[#EFECE6] bg-[#FAF8F4]/70 p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-medium text-[#18181B]">异常自动重启</h3>
                <p className="mt-1 text-xs leading-relaxed text-[#78716C]">
                  采集遇到平台限流、页面卡死或解锁重试时，自动重启该客户的云端浏览器恢复。
                </p>
              </div>
              <ToggleSwitch
                label="异常自动重启"
                checked={draft.allowBrowserRefresh}
                disabled={busy}
                onChange={(checked) => onChange({ ...draft, allowBrowserRefresh: checked })}
              />
            </div>

            <div className="flex items-center justify-between border-t border-[#ECE7DF] pt-3 text-xs">
              <span className="text-[#78716C]">当前策略</span>
              <span
                className={`font-medium ${draft.allowBrowserRefresh ? 'text-emerald-700' : 'text-[#8C857B]'}`}
              >
                {draft.allowBrowserRefresh ? '已开启自动恢复' : '仅告警，不自动重启'}
              </span>
            </div>
          </div>
        </div>

        <fieldset className="min-w-0 rounded-xl border border-[#EFECE6] px-4 py-3">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <legend className="shrink-0 text-xs font-medium text-[#44403C]">
              开启自动定时采集的客户
              <span className="ml-1.5 font-normal text-[#8C857B]">
                （取消勾选则暂停该客户自动采集，仅保留手动补采）
              </span>
            </legend>
            <div className="flex flex-wrap gap-1.5 sm:justify-end">
              {tenants.map((tenant, index) => {
                const checked = draft.tenantIds.includes(tenant.tenantId)
                const label = customerLabel(tenant, index)
                return (
                  <label
                    key={tenant.tenantId}
                    className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition ${
                      checked
                        ? 'border-[#A6472C] bg-[#FFF5EE] font-medium text-[#8A4126]'
                        : 'border-[#E5DFD5] bg-white text-[#57534E] hover:bg-[#FAF8F4]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={checked}
                      onChange={(event) =>
                        onChange({
                          ...draft,
                          tenantIds: event.target.checked
                            ? [...draft.tenantIds, tenant.tenantId]
                            : draft.tenantIds.filter((id) => id !== tenant.tenantId)
                        })
                      }
                    />
                    {checked && <Check aria-hidden="true" className="size-3 shrink-0" />}
                    <span className="break-all">{label}</span>
                  </label>
                )
              })}
              {tenants.length === 0 && <span className="text-xs text-[#8C857B]">暂无客户</span>}
            </div>
          </div>
        </fieldset>
      </fieldset>
    </section>
  )
}

export function RowActionsMenu({
  menu,
  triggerRef,
  busy,
  onSyncSeats,
  onToggleStatus,
  onClose
}: {
  menu: RowMenuState
  triggerRef: React.RefObject<HTMLButtonElement | null>
  busy: boolean
  onSyncSeats: () => void
  onToggleStatus: () => void
  onClose: () => void
}): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target)) {
        return
      }
      if (menuRef.current && !menuRef.current.contains(target)) {
        onClose()
      }
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onClose, true)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onClose, true)
    }
  }, [onClose, triggerRef])

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={`${menu.label}更多操作`}
      style={{ top: menu.top, right: menu.right }}
      className="fixed z-[95] min-w-36 rounded-xl border border-[#EAE5DC] bg-white py-1 text-left text-xs shadow-lg [color-scheme:light]"
    >
      <button
        type="button"
        role="menuitem"
        disabled={busy}
        onClick={onSyncSeats}
        className="w-full px-3.5 py-2 text-left text-[#27272A] transition hover:bg-[#FAF8F4] disabled:cursor-not-allowed disabled:opacity-45"
      >
        同步权限视图
      </button>
      <button
        type="button"
        role="menuitem"
        disabled={busy || menu.ownEnabledTenant}
        onClick={onToggleStatus}
        className={`w-full px-3.5 py-2 text-left transition hover:bg-[#FAF8F4] disabled:cursor-not-allowed disabled:opacity-45 ${
          menu.tenant.enabled ? 'text-red-700' : 'text-emerald-700'
        }`}
      >
        {menu.tenant.enabled ? '停用客户' : '启用客户'}
      </button>
      {menu.ownEnabledTenant && (
        <p className="border-t border-[#F0ECE4] px-3.5 py-1.5 text-[11px] text-[#8C857B]">
          当前登录企业不可停用
        </p>
      )}
    </div>,
    document.body
  )
}
