import {
  sanitizeCodexProjectGroupsState,
  type CodexProjectGroupsState
} from './codex-project-groups'

export function importRemoteCodexProjectGroups(
  state: CodexProjectGroupsState,
  hostId: string,
  remoteState: unknown
): CodexProjectGroupsState {
  if (hostId === 'local' || state.byHost[hostId]) {
    return state
  }
  const config = sanitizeCodexProjectGroupsState(remoteState).byHost.local
  if (!config) {
    return state
  }
  const projectGroupMap: Record<string, string> = {}
  for (const [key, groupId] of Object.entries(config.projectGroupMap)) {
    if (key.startsWith('repo:') && key.endsWith(':local')) {
      projectGroupMap[`${key.slice(0, -'local'.length)}${hostId}`] = groupId
    } else if (key.startsWith('folder:')) {
      projectGroupMap[key] = groupId
    }
  }
  return {
    byHost: {
      ...state.byHost,
      [hostId]: { groups: config.groups, projectGroupMap }
    }
  }
}
