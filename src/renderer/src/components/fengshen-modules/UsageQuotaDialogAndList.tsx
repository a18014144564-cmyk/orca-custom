import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { cn } from '@/lib/class-names'
import { callFengshenRpc } from './fengshen-rpc-client'
import {
  clampUsagePercent,
  formatComputePoints,
  formatPercent,
  safeMemberName
} from './usage-quota-store'
import type { UsageMember, UsageSummary } from './usage-quota-store'

const cardClass = 'min-w-0 rounded-xl border border-black/10 bg-white p-4'
const buttonBase = 'rounded-lg border px-3 py-1.5 text-sm disabled:opacity-50'
const whiteButton = 'border-black/10 bg-white hover:bg-black/[0.04]'
const buttonClass = `${buttonBase} ${whiteButton}`
const apricotClass = 'border-[#FED7AA] bg-[#FFF4ED] text-[#C2410C]'
const wholeNumber = new Intl.NumberFormat('zh-CN')

export function UsageTierBreakdownCard({
  breakdown
}: {
  breakdown: UsageSummary['tierBreakdown']
}): React.JSX.Element {
  const tiers = [
    { label: '观澜 · 简单', used: breakdown?.simple ?? 0, color: 'bg-emerald-500' },
    { label: '观澜 · 高级', used: breakdown?.pro ?? 0, color: 'bg-[#EA580C]' },
    { label: '观澜 · 旗舰', used: breakdown?.ultra ?? 0, color: 'bg-[#18181B]' }
  ]
  if (breakdown && breakdown.other > 0) {
    tiers.push({ label: '其他', used: breakdown.other, color: 'bg-slate-400' })
  }
  const total = tiers.reduce((sum, tier) => sum + tier.used, 0)
  const shares = tiers.map((tier) => ({
    ...tier,
    percent: total > 0 ? (tier.used / total) * 100 : 0
  }))

  return (
    <section className={cardClass}>
      <h2 className="text-sm font-semibold">各模式观澜算力消耗</h2>
      {total > 0 ? (
        <>
          <div aria-hidden className="my-3 flex h-3 overflow-hidden rounded-full bg-black/[0.05]">
            {shares.map(({ label, percent, color }) => (
              <div key={label} className={color} style={{ width: `${percent}%` }} />
            ))}
          </div>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {shares.map(({ label, used, percent, color }) => (
              <div key={label} className="min-w-0 rounded-lg border border-black/[0.06] p-2.5">
                <dt className="flex items-center gap-1.5 text-xs font-medium">
                  <span aria-hidden className={cn('size-2 shrink-0 rounded-full', color)} />
                  {label}
                </dt>
                <dd className="mt-1 break-words text-sm font-semibold tabular-nums">
                  {formatPercent(percent)}
                </dd>
                <dd className="break-words text-xs text-[#666666]">{formatComputePoints(used)} 点</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="mt-2 text-sm text-[#666666]">本周期暂无消耗记录</p>
      )}
    </section>
  )
}

export function UsageLeaderboardCard({
  members,
  usePoints = true,
  onEdit
}: {
  members: UsageMember[] | null
  usePoints?: boolean
  onEdit: (member: UsageMember) => void
}): React.JSX.Element {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className={cardClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="text-sm font-semibold">
          团队观澜算力排行
        </h2>
        <span className="text-xs text-[#666666]">消耗算力 · 占比 · 对话次数 · 每日上限（点）</span>
      </div>
      {members?.length ? (
        <ul className="mt-2 divide-y divide-black/[0.06]">
          {members.map((member) => {
            const usedVal = usePoints ? (member.usedPoints ?? member.used) : member.used
            const capVal = usePoints
              ? (member.dailyCapPoints !== undefined ? member.dailyCapPoints : member.dailyCap)
              : member.dailyCap
            return (
              <li
                key={member.userId}
                className="grid min-w-0 grid-cols-2 items-center gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={cn(
                      'flex min-w-7 shrink-0 items-center justify-center rounded-md px-1 py-1 text-xs font-semibold tabular-nums',
                      member.rank === 1
                        ? `border ${apricotClass}`
                        : member.rank <= 3
                          ? 'bg-black/[0.06] text-[#333333]'
                          : 'bg-black/[0.03] text-[#666666]'
                    )}
                  >
                    {wholeNumber.format(member.rank)}
                  </span>
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium">
                      {safeMemberName(member.displayName, member.rank)}
                    </p>
                    <p className="text-xs text-[#666666]">
                      {wholeNumber.format(member.requests)} 次对话
                    </p>
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 break-words text-xs tabular-nums">
                    <span className="min-w-0 font-medium">
                      消耗算力 {formatComputePoints(usedVal)} 点
                    </span>
                    <span className="text-[#666666]">{formatPercent(member.sharePercent)}</span>
                  </div>
                  <div
                    aria-hidden
                    className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/[0.06]"
                  >
                    <div
                      className={cn(
                        'h-full rounded-full',
                        member.rank === 1 ? 'bg-[#EA580C]' : 'bg-[#18181B]'
                      )}
                      style={{ width: `${clampUsagePercent(member.sharePercent)}%` }}
                    />
                  </div>
                </div>
                <div className="col-span-2 flex min-w-0 flex-wrap items-center justify-between gap-2 sm:col-span-1 sm:justify-end">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-[#666666] sm:justify-end">
                    <span className="min-w-0 break-words">
                      {capVal === null ? '每日不限量' : `每日上限 ${formatComputePoints(capVal)} 点`}
                    </span>
                    {member.isCapExceeded ? (
                      <span
                        className={cn(
                          'rounded-full border px-2 py-0.5 text-xs font-medium',
                          apricotClass
                        )}
                      >
                        今日已达上限
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className={cn(buttonClass, 'shrink-0')}
                    onClick={() => onEdit(member)}
                  >
                    调整上限
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-[#666666]">本周期暂无成员使用记录</p>
      )}
    </section>
  )
}

const capPresets = [
  [null, '不限量'],
  ['50', '50 点'],
  ['100', '100 点'],
  ['200', '200 点'],
  ['500', '500 点']
] as const

export function DailyCapDialog({
  member,
  onClose,
  onSaved
}: {
  member: UsageMember
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const inputId = useId()
  const initialCap =
    member.dailyCapPoints !== undefined ? member.dailyCapPoints : member.dailyCap
  const [draft, setDraft] = useState(initialCap === null ? null : String(initialCap))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  function changeDraft(value: string | null): void {
    setDraft(value)
    setError(null)
  }

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (busy) {
      return
    }
    const dailyCapPoints = draft === null ? null : Number(draft)
    if (
      draft !== null &&
      (!/^\d+(?:\.\d{1,2})?$/.test(draft) ||
        !Number.isFinite(dailyCapPoints) ||
        dailyCapPoints === null ||
        dailyCapPoints < 1 ||
        dailyCapPoints > 10_000_000)
    ) {
      setError('请输入有效的每日观澜算力上限（1 以上正数），或选择不限量。')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await callFengshenRpc<{ ok: true }>('fengshen.usage.setEmployeeDailyCap', {
        targetUserId: member.userId,
        dailyCapPoints
      })
    } catch {
      setError('每日上限暂时未能保存，请重试。')
      setBusy(false)
      return
    }
    onSaved()
  }

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) {
          onClose()
        }
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-11/12 max-w-md overflow-y-auto rounded-2xl border border-black/10 bg-white p-5 text-[#0D0D0D] shadow-xl backdrop:bg-black/30 [color-scheme:light]"
    >
      <form onSubmit={(event) => void save(event)}>
        <h2 id={titleId} className="text-lg font-semibold">
          调整每日观澜算力上限
        </h2>
        <p className="mt-1 text-sm text-[#666666]">
          成员：{safeMemberName(member.displayName, member.rank)}
        </p>
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="快捷上限">
          {capPresets.map(([value, label]) => (
            <button
              key={label}
              type="button"
              disabled={busy}
              aria-pressed={draft === value}
              className={cn(
                buttonBase,
                draft === value ? `${apricotClass} font-medium hover:bg-[#FFF4ED]` : whiteButton
              )}
              onClick={() => changeDraft(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <label htmlFor={inputId} className="mt-4 block text-sm">
          自定义每日上限（点）
        </label>
        <input
          id={inputId}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          disabled={busy}
          value={draft ?? ''}
          placeholder={draft === null ? '不限量，可输入算力点数修改' : '请输入每日算力点数'}
          onChange={(event) => {
            const value = event.target.value
            if (/^\d*(?:\.\d{0,2})?$/.test(value)) {
              changeDraft(value)
            } else {
              setDraft('')
              setError('请输入有效的每日观澜算力上限（正数），或选择不限量。')
            }
          }}
          className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm"
        />
        {error ? (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={buttonClass} onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="submit"
            className="rounded-lg bg-[#EA580C] px-4 py-1.5 text-sm text-white hover:bg-[#C2410C] disabled:opacity-50"
            disabled={busy}
          >
            {busy ? '正在保存…' : '保存'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
