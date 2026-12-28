import { isQuietBotResult } from '../bot-quiet-result'

const QUIET_FALLBACK_RE = /^[`*_~]*NO_?REPLY[`*_~]*$/i
const SYNTHETIC_POS_ID_RE = /^id:[^_]+_\d+_(?:user|assistant)$/

/** Deterministic FNV-1a 32-bit fingerprint over whitespace-normalized text (matches injected WebView JS). */
export function dispatchTextFingerprint(raw: string): string {
  const normalized = raw.replace(/\s+/g, ' ').trim()
  if (!normalized) {
    return ''
  }
  let hash = 0x811c9dc5
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

/** True for empty or bot quiet-turn sentinel replies (e.g. NO_REPLY) that must never be marked or forwarded. */
export function isIgnoredDispatchMarkText(raw: string): boolean {
  const trimmed = raw.trim()
  return !trimmed || isQuietBotResult(trimmed) || QUIET_FALLBACK_RE.test(trimmed)
}

export const IGNORED_MARK_ENTRIES = new Set(
  ['NO_REPLY', 'NOREPLY', 'no_reply', 'noreply'].flatMap((s) => {
    const fp = dispatchTextFingerprint(s)
    return fp ? [fp, `fp:${fp}`] : []
  })
)

export function isValidMarkEntry(item: unknown): item is string {
  return (
    typeof item === 'string' &&
    item.length > 0 &&
    item.length <= 128 &&
    !IGNORED_MARK_ENTRIES.has(item) &&
    !SYNTHETIC_POS_ID_RE.test(item)
  )
}

/** Extracts a concise single-line preview for collapsed sent/returned message cards. */
export function summarizeDispatchCollapsedText(raw: string, maxLen = 42): string {
  const lines = raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*(?:[#>*+-]+|\d+[.)、])\s*/, '')
        .replace(/[*`~]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean)
  const picked = lines.slice(0, 4).find((line) => /【[^】]+】/.test(line)) ?? lines[0] ?? ''
  if (!picked) {
    return ''
  }
  return picked.length > maxLen ? `${picked.slice(0, maxLen).trimEnd()}…` : picked
}
