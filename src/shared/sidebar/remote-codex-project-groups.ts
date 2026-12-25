import {
  areCodexProjectGroupsStatesEqual,
  sanitizeCodexProjectGroupsState,
  type CodexProjectGroupsState
} from './codex-project-groups'

export function importRemoteCodexProjectGroups(
  state: CodexProjectGroupsState,
  hostId: string,
  remoteState: unknown
): CodexProjectGroupsState {
  if (hostId === 'local') {
    return state
  }
  const config = sanitizeCodexProjectGroupsState(remoteState).byHost.local
  if (!config || config.groups.length === 0) {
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
  const next: CodexProjectGroupsState = {
    byHost: {
      ...state.byHost,
      [hostId]: { groups: config.groups, projectGroupMap }
    }
  }
  return areCodexProjectGroupsStatesEqual(state, next) ? state : next
}
