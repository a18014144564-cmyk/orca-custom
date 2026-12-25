export type CustomBuildInfo = Readonly<{
  raw: string
  baseBuildNumber: number
  otaSeq: number
  shortTag: string
  stamp: string | null
  commit: string | null
  fullLabel: string
}>

const BUILD_TAG_RE =
  /b(\d+)(?:\.(\d+)|-ota(\d+))?(?:-(\d{2})(\d{2})-(\d{2})(\d{2}))?(?:-([0-9a-f]{7,}))?/i

export function parseCustomBuildTag(raw: string | null | undefined): CustomBuildInfo | null {
  const trimmed = raw?.trim()
  if (!trimmed) {
    return null
  }
  const match = BUILD_TAG_RE.exec(trimmed)
  if (!match) {
    return null
  }
  const baseBuildNumber = Number.parseInt(match[1]!, 10)
  if (!Number.isFinite(baseBuildNumber) || baseBuildNumber < 0) {
    return null
  }
  const otaRaw = match[2] ?? match[3]
  const otaSeq = otaRaw ? Number.parseInt(otaRaw, 10) : 0
  const shortTag = otaSeq > 0 ? `b${baseBuildNumber}.${otaSeq}` : `b${baseBuildNumber}`
  const stamp =
    match[4] && match[5] && match[6] && match[7]
      ? `${match[4]}/${match[5]} ${match[6]}:${match[7]}`
      : null
  const commit = match[8] ?? null
  const details = [stamp, commit].filter(Boolean).join(' · ')
  return {
    raw: trimmed,
    baseBuildNumber,
    otaSeq,
    shortTag,
    stamp,
    commit,
    fullLabel: details ? `自用 ${shortTag} (${details})` : `自用 ${shortTag}`
  }
}
