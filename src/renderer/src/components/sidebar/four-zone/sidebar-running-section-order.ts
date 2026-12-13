import type { DesktopRunningSectionBucket } from './sidebar-running-filters'

export const DEFAULT_DESKTOP_RUNNING_SECTION_ORDER: readonly DesktopRunningSectionBucket[] = [
  'win',
  'bot',
  'mac',
  'other'
]

export const DESKTOP_RUNNING_SECTION_LABELS: Record<DesktopRunningSectionBucket, string> = {
  win: 'Win',
  bot: 'Bot',
  mac: 'Mac',
  other: '其他'
}

export function normalizeDesktopRunningSectionOrder(value: unknown): DesktopRunningSectionBucket[] {
  const out: DesktopRunningSectionBucket[] = []
  if (Array.isArray(value)) {
    for (const item of value) {
      if (
        (item === 'win' || item === 'bot' || item === 'mac' || item === 'other') &&
        !out.includes(item)
      ) {
        out.push(item)
      }
    }
  }
  for (const bucket of DEFAULT_DESKTOP_RUNNING_SECTION_ORDER) {
    if (!out.includes(bucket)) {
      out.push(bucket)
    }
  }
  return out
}

export function isDefaultDesktopRunningSectionOrder(
  order: readonly DesktopRunningSectionBucket[] | undefined
): boolean {
  const normalized = normalizeDesktopRunningSectionOrder(order)
  return DEFAULT_DESKTOP_RUNNING_SECTION_ORDER.every(
    (bucket, index) => normalized[index] === bucket
  )
}

export function moveDesktopRunningSectionOrder(
  order: readonly DesktopRunningSectionBucket[] | undefined,
  bucket: DesktopRunningSectionBucket,
  delta: -1 | 1,
  visibleBuckets?: readonly DesktopRunningSectionBucket[]
): DesktopRunningSectionBucket[] {
  const next = normalizeDesktopRunningSectionOrder(order)
  const fromIdx = next.indexOf(bucket)
  if (fromIdx === -1) {
    return next
  }
  let targetIdx = fromIdx + delta
  if (visibleBuckets && visibleBuckets.length > 0) {
    const visible = new Set(visibleBuckets)
    let cursor = fromIdx + delta
    while (cursor >= 0 && cursor < next.length && !visible.has(next[cursor]!)) {
      cursor += delta
    }
    targetIdx = cursor
  }
  if (targetIdx < 0 || targetIdx >= next.length) {
    return next
  }
  const [moved] = next.splice(fromIdx, 1)
  next.splice(targetIdx, 0, moved!)
  return next
}

export function moveDesktopRunningSectionToTopOrder(
  order: readonly DesktopRunningSectionBucket[] | undefined,
  bucket: DesktopRunningSectionBucket
): DesktopRunningSectionBucket[] {
  const next = normalizeDesktopRunningSectionOrder(order)
  const idx = next.indexOf(bucket)
  if (idx <= 0) {
    return next
  }
  const [moved] = next.splice(idx, 1)
  next.unshift(moved!)
  return next
}

export function reorderDesktopRunningSectionOrder(
  order: readonly DesktopRunningSectionBucket[] | undefined,
  fromBucket: DesktopRunningSectionBucket,
  toBucket: DesktopRunningSectionBucket
): DesktopRunningSectionBucket[] {
  if (fromBucket === toBucket) {
    return normalizeDesktopRunningSectionOrder(order)
  }
  const next = normalizeDesktopRunningSectionOrder(order)
  const fromIdx = next.indexOf(fromBucket)
  const toIdx = next.indexOf(toBucket)
  if (fromIdx === -1 || toIdx === -1) {
    return next
  }
  const [moved] = next.splice(fromIdx, 1)
  next.splice(toIdx, 0, moved!)
  return next
}

export function formatDesktopIdleHideShortLabelFromPresets(
  ms: number | null,
  presets: readonly { readonly ms: number | null; readonly shortLabel: string }[]
): string {
  const preset = presets.find((p) => p.ms === ms)
  if (preset) {
    return preset.shortLabel
  }
  if (ms === null) {
    return '常驻'
  }
  if (ms === 0) {
    return '跑完即隐'
  }
  const mins = Math.round(ms / 60_000)
  return mins >= 60 ? `${Math.round(mins / 60)}h` : `${mins}m`
}
