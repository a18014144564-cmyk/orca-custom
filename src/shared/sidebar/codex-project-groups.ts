export type CodexProjectGroup = Readonly<{ id: string; name: string }>

export type CodexHostProjectGroupConfig = Readonly<{
  groups: readonly CodexProjectGroup[]
  projectGroupMap: Readonly<Record<string, string>>
}>

export type CodexProjectGroupsState = Readonly<{
  byHost: Readonly<Record<string, CodexHostProjectGroupConfig>>
}>

export type CodexProjectGroupsDiskSnapshot = Readonly<{
  exists: boolean
  state: CodexProjectGroupsState
}>

export const CODEX_PROJECT_GROUPS_FILENAME = 'codex-project-groups.json'

export const CODEX_PROJECT_GROUPS_IPC_CHANNELS = {
  read: 'codexProjectGroups:read',
  write: 'codexProjectGroups:write',
  checkReload: 'codexProjectGroups:checkReload',
  changed: 'codexProjectGroups:changed'
} as const

export type CodexProjectGroupsApi = {
  read: () => Promise<CodexProjectGroupsDiskSnapshot>
  write: (state: CodexProjectGroupsState) => Promise<CodexProjectGroupsState>
  checkReload: () => Promise<CodexProjectGroupsState | null>
  onChanged: (callback: (state: CodexProjectGroupsState) => void) => () => void
}

export const EMPTY_HOST_PROJECT_GROUP_CONFIG: CodexHostProjectGroupConfig = {
  groups: [],
  projectGroupMap: {}
}

export const EMPTY_PROJECT_GROUPS_STATE: CodexProjectGroupsState = { byHost: {} }

export function sanitizeCodexHostProjectGroupConfig(
  value: unknown
): CodexHostProjectGroupConfig | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const raw = value as { groups?: unknown; projectGroupMap?: unknown }
  const groups: CodexProjectGroup[] = []
  const validGroupIds = new Set<string>()
  if (Array.isArray(raw.groups)) {
    for (const entry of raw.groups) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        continue
      }
      const id = (entry as { id?: unknown }).id
      const name = (entry as { name?: unknown }).name
      if (
        typeof id === 'string' &&
        id.length > 0 &&
        typeof name === 'string' &&
        name.trim().length > 0 &&
        !validGroupIds.has(id)
      ) {
        validGroupIds.add(id)
        groups.push({ id, name: name.trim() })
      }
    }
  }
  const projectGroupMap: Record<string, string> = {}
  if (
    raw.projectGroupMap &&
    typeof raw.projectGroupMap === 'object' &&
    !Array.isArray(raw.projectGroupMap)
  ) {
    for (const [projectKey, groupId] of Object.entries(
      raw.projectGroupMap as Record<string, unknown>
    )) {
      if (projectKey.length > 0 && typeof groupId === 'string' && validGroupIds.has(groupId)) {
        projectGroupMap[projectKey] = groupId
      }
    }
  }
  return groups.length === 0 ? null : { groups, projectGroupMap }
}

export function sanitizeCodexProjectGroupsState(value: unknown): CodexProjectGroupsState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return EMPTY_PROJECT_GROUPS_STATE
  }
  const rawByHost = (value as { byHost?: unknown }).byHost
  if (!rawByHost || typeof rawByHost !== 'object' || Array.isArray(rawByHost)) {
    return EMPTY_PROJECT_GROUPS_STATE
  }
  const byHost: Record<string, CodexHostProjectGroupConfig> = {}
  for (const [hostId, hostValue] of Object.entries(rawByHost as Record<string, unknown>)) {
    if (hostId.length === 0) {
      continue
    }
    const clean = sanitizeCodexHostProjectGroupConfig(hostValue)
    if (clean) {
      byHost[hostId] = clean
    }
  }
  return Object.keys(byHost).length === 0 ? EMPTY_PROJECT_GROUPS_STATE : { byHost }
}

export function hasCodexProjectGroups(state: CodexProjectGroupsState): boolean {
  return Object.keys(state.byHost).length > 0
}

export function areCodexProjectGroupsStatesEqual(
  a: CodexProjectGroupsState,
  b: CodexProjectGroupsState
): boolean {
  if (a === b) {
    return true
  }
  const aHosts = Object.keys(a.byHost)
  const bHosts = Object.keys(b.byHost)
  if (aHosts.length !== bHosts.length) {
    return false
  }
  for (const hostId of aHosts) {
    const aHost = a.byHost[hostId]
    const bHost = b.byHost[hostId]
    if (!aHost || !bHost || aHost.groups.length !== bHost.groups.length) {
      return false
    }
    for (let i = 0; i < aHost.groups.length; i += 1) {
      if (
        aHost.groups[i].id !== bHost.groups[i].id ||
        aHost.groups[i].name !== bHost.groups[i].name
      ) {
        return false
      }
    }
    const aKeys = Object.keys(aHost.projectGroupMap)
    const bKeys = Object.keys(bHost.projectGroupMap)
    if (aKeys.length !== bKeys.length) {
      return false
    }
    for (const key of aKeys) {
      if (aHost.projectGroupMap[key] !== bHost.projectGroupMap[key]) {
        return false
      }
    }
  }
  return true
}

export function clearHostGroupsInState(
  state: CodexProjectGroupsState,
  hostId: string
): CodexProjectGroupsState {
  const existing = state.byHost[hostId]
  if (!existing || existing.groups.length === 0) {
    return state
  }
  const nextByHost = { ...state.byHost }
  delete nextByHost[hostId]
  return { byHost: nextByHost }
}

export function serializeCodexProjectGroupsState(state: CodexProjectGroupsState): string {
  return `${JSON.stringify(state, null, 2)}\n`
}
