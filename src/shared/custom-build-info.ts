export type CustomBuildInfo = Readonly<{
  raw: string
  shortTag: string
  stamp: string | null
  commit: string | null
  fullLabel: string
}>

const BUILD_TAG_RE = /(b\d+)(?:-(\d{2})(\d{2})-(\d{2})(\d{2}))?(?:-([0-9a-f]{7,}))?/i

export function parseCustomBuildTag(raw: string | null | undefined): CustomBuildInfo | null {
  const trimmed = raw?.trim()
  if (!trimmed) {
    return null
  }
  const match = BUILD_TAG_RE.exec(trimmed)
  if (!match) {
    return null
  }
  const shortTag = match[1]!.toLowerCase()
  const stamp =
    match[2] && match[3] && match[4] && match[5]
      ? `${match[2]}/${match[3]} ${match[4]}:${match[5]}`
      : null
  const commit = match[6] ?? null
  const details = [stamp, commit].filter(Boolean).join(' · ')
  return {
    raw: trimmed,
    shortTag,
    stamp,
    commit,
    fullLabel: details ? `自用 ${shortTag} (${details})` : `自用 ${shortTag}`
  }
}
