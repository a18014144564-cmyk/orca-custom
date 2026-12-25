import { clampDispatchNotebook } from './dispatch-clamp'
import {
  DISPATCH_LIMITS,
  isGeminiSpecificUrl,
  notebookIdFromName,
  normalizeNotebookKey,
  type DispatchNotebook
} from './dispatch-model'

export type ScannedGeminiNotebook = {
  name: string
  url: string
}

/** Merges two records for the same notebook while never letting a blank/home URL overwrite a real URL. */
export function mergeNotebookRecord(
  prev: DispatchNotebook,
  next: DispatchNotebook
): DispatchNotebook {
  const prevUrl = prev.url.trim()
  const nextUrl = next.url.trim()
  const prevReal = isGeminiSpecificUrl(prevUrl)
  const nextReal = isGeminiSpecificUrl(nextUrl)
  const prevTs = prev.updatedAt ?? 0
  const nextTs = next.updatedAt ?? 0

  let url: string
  if (prevReal && !nextReal) {
    url = prevUrl
  } else if (nextReal && !prevReal) {
    url = nextUrl
  } else if (nextTs >= prevTs) {
    url = nextUrl || prevUrl
  } else {
    url = prevUrl || nextUrl
  }

  const pickNextMeta = nextTs >= prevTs
  const id = prev.id.startsWith('nb_auto_')
    ? prev.id
    : next.id.startsWith('nb_auto_')
      ? next.id
      : pickNextMeta
        ? next.id
        : prev.id
  const name = (pickNextMeta ? next.name : prev.name).trim() || prev.name || next.name
  const updatedAt = Math.max(prevTs, nextTs)
  return clampDispatchNotebook({
    id,
    name,
    url,
    ...(updatedAt > 0 ? { updatedAt } : {})
  })
}

/** Deduplicates notebooks by id, normalized name, and concrete URL while enforcing real-URL protection. */
export function mergeDispatchNotebooks(
  candidates: readonly DispatchNotebook[],
  deletedNotebookIds: Readonly<Record<string, number>>
): DispatchNotebook[] {
  const merged: DispatchNotebook[] = []

  for (const raw of candidates) {
    const nb = clampDispatchNotebook({
      ...raw,
      name: raw.name.trim(),
      url: raw.url.trim()
    })
    if (!nb.name) {
      continue
    }
    const nameKey = normalizeNotebookKey(nb.name)
    const realUrl = isGeminiSpecificUrl(nb.url) ? nb.url : ''
    const matchIndex = merged.findIndex(
      (existing) =>
        existing.id === nb.id ||
        normalizeNotebookKey(existing.name) === nameKey ||
        (realUrl !== '' && existing.url === realUrl)
    )
    if (matchIndex !== -1) {
      merged[matchIndex] = mergeNotebookRecord(merged[matchIndex]!, nb)
    } else {
      merged.push(nb)
    }
  }

  return merged
    .filter((nb) => {
      const deletedAt = deletedNotebookIds[nb.id]
      return deletedAt === undefined || (nb.updatedAt ?? 0) > deletedAt
    })
    .slice(0, DISPATCH_LIMITS.maxNotebooks)
}

/** Upserts scanned Gemini notebooks into existing state, returning null if nothing changed. */
export function mergeScannedNotebooks(args: {
  existing: readonly DispatchNotebook[]
  scanned: readonly ScannedGeminiNotebook[]
  activeNotebook?: ScannedGeminiNotebook
  deletedNotebookIds: Readonly<Record<string, number>>
  now?: number
}): DispatchNotebook[] | null {
  const now = args.now ?? Date.now()
  const incoming: DispatchNotebook[] = []

  for (const item of args.scanned) {
    const name = item.name.trim()
    if (!name) {
      continue
    }
    const id = notebookIdFromName(name)
    const url = item.url.trim()
    const cleanUrl = isGeminiSpecificUrl(url) ? url : ''
    const deletedAt = args.deletedNotebookIds[id]
    if (deletedAt !== undefined && deletedAt >= now) {
      continue
    }
    incoming.push({ id, name, url: cleanUrl, updatedAt: now })
  }

  if (args.activeNotebook && args.activeNotebook.name.trim()) {
    const name = args.activeNotebook.name.trim()
    const url = args.activeNotebook.url.trim()
    if (isGeminiSpecificUrl(url)) {
      incoming.push({ id: notebookIdFromName(name), name, url, updatedAt: now })
    }
  }

  if (incoming.length === 0) {
    return null
  }

  const next = [...args.existing]
  let changed = false

  for (const inc of incoming) {
    const key = normalizeNotebookKey(inc.name)
    const idx = next.findIndex(
      (item) =>
        item.id === inc.id ||
        normalizeNotebookKey(item.name) === key ||
        (inc.url !== '' && isGeminiSpecificUrl(inc.url) && item.url === inc.url)
    )
    if (idx !== -1) {
      const prev = next[idx]!
      const prevReal = isGeminiSpecificUrl(prev.url)
      const incReal = isGeminiSpecificUrl(inc.url)
      const upgradedUrl = incReal && (!prevReal || prev.url !== inc.url)
      const renamedCase = prev.name !== inc.name && prev.id.startsWith('nb_auto_')
      if (upgradedUrl || renamedCase) {
        next[idx] = mergeNotebookRecord(prev, inc)
        changed = true
      }
    } else {
      const deletedAt = args.deletedNotebookIds[inc.id]
      if (deletedAt === undefined) {
        next.push(clampDispatchNotebook(inc))
        changed = true
      }
    }
  }

  if (!changed) {
    return null
  }
  return next.slice(0, DISPATCH_LIMITS.maxNotebooks)
}
