import { useId, useState } from 'react'
import { adminInputClass, adminPrimaryClass } from './PlatformAdminSections'
import type {
  PlatformAdminPlanPreset,
  PlatformAdminPlanTierKey
} from './standalonePlatformAdminClient'

type PlanDraftItem = {
  key: PlatformAdminPlanTierKey
  label: string
  monthlyQuotaPoints: string
  recommendedSeats: string
}

function toDraft(presets: readonly PlatformAdminPlanPreset[]): PlanDraftItem[] {
  return presets.map((item) => ({
    key: item.key,
    label: item.label,
    monthlyQuotaPoints: String(item.monthlyQuotaPoints),
    recommendedSeats: String(item.recommendedSeats)
  }))
}

function isPlanDraftDirty(
  saved: readonly PlatformAdminPlanPreset[],
  draft: readonly PlanDraftItem[]
): boolean {
  if (saved.length !== draft.length) {
    return true
  }
  return saved.some((item, idx) => {
    const cur = draft[idx]
    return (
      !cur ||
      String(item.monthlyQuotaPoints) !== cur.monthlyQuotaPoints.trim() ||
      String(item.recommendedSeats) !== cur.recommendedSeats.trim()
    )
  })
}

export function PlatformAdminPlanPresetsSection({
  saved,
  busy,
  onSave
}: {
  saved: readonly PlatformAdminPlanPreset[]
  busy: boolean
  onSave: (
    presets: Array<{
      key: PlatformAdminPlanTierKey
      monthlyQuotaPoints: number
      recommendedSeats: number
    }>
  ) => void
}): React.JSX.Element {
  const baseId = useId()
  const [draft, setDraft] = useState<PlanDraftItem[]>(() => toDraft(saved))
  const [savedSignature, setSavedSignature] = useState(() => JSON.stringify(saved))
  const [error, setError] = useState('')

  const nextSignature = JSON.stringify(saved)
  if (nextSignature !== savedSignature) {
    setSavedSignature(nextSignature)
    setDraft(toDraft(saved))
    setError('')
  }

  const dirty = isPlanDraftDirty(saved, draft)

  function updateItem(
    key: PlatformAdminPlanTierKey,
    field: 'monthlyQuotaPoints' | 'recommendedSeats',
    value: string
  ): void {
    setDraft((prev) =>
      prev.map((item) => (item.key === key ? { ...item, [field]: value } : item))
    )
    setError('')
  }

  function handleSave(): void {
    const parsed: Array<{
      key: PlatformAdminPlanTierKey
      monthlyQuotaPoints: number
      recommendedSeats: number
    }> = []
    for (const item of draft) {
      const ptsRaw = item.monthlyQuotaPoints.trim()
      const seatsRaw = item.recommendedSeats.trim()
      const pts = Number(ptsRaw)
      const seats = Number(seatsRaw)
      if (
        !/^\d+(?:\.\d{1,2})?$/.test(ptsRaw) ||
        !Number.isFinite(pts) ||
        pts < 1 ||
        pts > 100_000_000
      ) {
        setError(`「${item.label}」的观澜算力额度须为 1 至 100000000 之间的正数。`)
        return
      }
      if (!/^\d+$/.test(seatsRaw) || !Number.isSafeInteger(seats) || seats < 1 || seats > 10_000) {
        setError(`「${item.label}」的建议席位数须为 1 至 10000 之间的整数。`)
        return
      }
      parsed.push({
        key: item.key,
        monthlyQuotaPoints: Math.round(pts * 100) / 100,
        recommendedSeats: seats
      })
    }
    setError('')
    onSave(parsed)
  }

  return (
    <section
      aria-label="三档套餐算力配置"
      className="rounded-xl border border-[#EAE5DC] bg-white p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold text-[#18181B]">三档套餐算力配置</h2>
          <p className="mt-0.5 text-xs text-[#8C857B]">
            自由配置各档套餐默认的月度观澜算力额度与建议席位，新增客户与调整算力时可一键套用。
          </p>
        </div>
        <button
          type="button"
          disabled={busy || !dirty}
          onClick={handleSave}
          className={adminPrimaryClass}
        >
          保存套餐配置
        </button>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {draft.map((item) => {
          const ptsId = `${baseId}-${item.key}-points`
          const seatsId = `${baseId}-${item.key}-seats`
          return (
            <div
              key={item.key}
              className="rounded-xl border border-[#EFECE6] bg-[#FCFBF8] p-3.5"
            >
              <h3 className="text-sm font-semibold text-[#18181B]">{item.label}</h3>
              <label htmlFor={ptsId} className="mt-2.5 block text-xs text-[#57534E]">
                观澜算力额度（点/月）
              </label>
              <input
                id={ptsId}
                type="text"
                inputMode="decimal"
                disabled={busy}
                value={item.monthlyQuotaPoints}
                onChange={(event) =>
                  updateItem(item.key, 'monthlyQuotaPoints', event.target.value)
                }
                className={adminInputClass}
              />
              <label htmlFor={seatsId} className="mt-2.5 block text-xs text-[#57534E]">
                建议席位数（人）
              </label>
              <input
                id={seatsId}
                type="text"
                inputMode="numeric"
                disabled={busy}
                value={item.recommendedSeats}
                onChange={(event) => updateItem(item.key, 'recommendedSeats', event.target.value)}
                className={adminInputClass}
              />
            </div>
          )
        })}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-xs text-red-700">
          {error}
        </p>
      )}
    </section>
  )
}
