import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  EMPTY_HOST_PROJECT_GROUP_CONFIG,
  EMPTY_PROJECT_GROUPS_STATE,
  clearHostGroupsInState,
  type CodexHostProjectGroupConfig,
  type CodexProjectGroup,
  type CodexProjectGroupsState
} from '../../../../../shared/sidebar/codex-project-groups'
import {
  higherCodexTone,
  type CodexActivityTone,
  type CodexProjectRow,
  type CodexRecentRow
} from './sidebar-codex-types'

export {
  EMPTY_HOST_PROJECT_GROUP_CONFIG,
  EMPTY_PROJECT_GROUPS_STATE,
  clearHostGroupsInState,
  type CodexHostProjectGroupConfig,
  type CodexProjectGroup,
  type CodexProjectGroupsState
}

export const CODEX_PROJECT_DRAG_MIME = 'application/x-orca-codex-project'

export type CodexProjectDragPayload = Readonly<{ projectKey: string; hostId: ExecutionHostId }>
export type CodexProjectGroupSection = Readonly<{
  group: CodexProjectGroup
  hostId: ExecutionHostId
  collapseKey: string
  projects: readonly CodexProjectRow[]
  statusTone: CodexActivityTone
  hasActiveProject: boolean
  hasUnread: boolean
  projectCount: number
  threadCount: number
}>
export type CodexHostGroupedProjects = Readonly<{
  hostId: ExecutionHostId
  groups: readonly CodexProjectGroupSection[]
  ungroupedProjects: readonly CodexProjectRow[]
}>

export function codexProjectGroupCollapseKey(hostId: string, groupId: string): string {
  return `${hostId}::${groupId}`
}

export function isLiveCodexThread(item: CodexRecentRow): boolean {
  return (
    item.statusTone === 'working' ||
    item.statusTone === 'attention' ||
    item.isUnread ||
    item.isActive
  )
}

export function projectMatchesActiveFilter(project: CodexProjectRow): boolean {
  return (
    project.isActive ||
    project.statusTone !== 'idle' ||
    project.threads.some((t) => t.statusTone !== 'idle' || t.isUnread || t.isActive)
  )
}

function nextGroupId(): string {
  return `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

export function getHostProjectGroupConfig(
  state: CodexProjectGroupsState,
  hostId: string
): CodexHostProjectGroupConfig {
  return state.byHost[hostId] ?? EMPTY_HOST_PROJECT_GROUP_CONFIG
}

export function findCodexProjectGroupId(
  state: CodexProjectGroupsState,
  hostId: string,
  projectKey: string
): string | null {
  const config = state.byHost[hostId]
  if (!config) {
    return null
  }
  const groupId = config.projectGroupMap[projectKey]
  return groupId && config.groups.some((group) => group.id === groupId) ? groupId : null
}

export function createGroupInState(
  state: CodexProjectGroupsState,
  hostId: string,
  name: string,
  options?: { id?: string; initialProjectKey?: string | null }
): { state: CodexProjectGroupsState; group: CodexProjectGroup | null } {
  const trimmed = name.trim()
  if (!hostId || !trimmed) {
    return { state, group: null }
  }
  const existing = getHostProjectGroupConfig(state, hostId)
  const id = options?.id?.trim() || nextGroupId()
  if (existing.groups.some((g) => g.id === id)) {
    return { state, group: null }
  }
  const group: CodexProjectGroup = { id, name: trimmed }
  const projectGroupMap =
    options?.initialProjectKey && options.initialProjectKey.length > 0
      ? { ...existing.projectGroupMap, [options.initialProjectKey]: id }
      : existing.projectGroupMap
  return {
    group,
    state: {
      byHost: {
        ...state.byHost,
        [hostId]: { groups: [...existing.groups, group], projectGroupMap }
      }
    }
  }
}

export function renameGroupInState(
  state: CodexProjectGroupsState,
  hostId: string,
  groupId: string,
  nextName: string
): CodexProjectGroupsState {
  const trimmed = nextName.trim()
  const existing = state.byHost[hostId]
  if (!trimmed || !existing) {
    return state
  }
  let changed = false
  const groups = existing.groups.map((group) => {
    if (group.id === groupId && group.name !== trimmed) {
      changed = true
      return { ...group, name: trimmed }
    }
    return group
  })
  return changed ? { byHost: { ...state.byHost, [hostId]: { ...existing, groups } } } : state
}

export function deleteGroupInState(
  state: CodexProjectGroupsState,
  hostId: string,
  groupId: string
): CodexProjectGroupsState {
  const existing = state.byHost[hostId]
  if (!existing || !existing.groups.some((group) => group.id === groupId)) {
    return state
  }
  const groups = existing.groups.filter((group) => group.id !== groupId)
  const nextByHost = { ...state.byHost }
  if (groups.length === 0) {
    delete nextByHost[hostId]
    return { byHost: nextByHost }
  }
  const projectGroupMap: Record<string, string> = {}
  for (const [projectKey, assignedGroupId] of Object.entries(existing.projectGroupMap)) {
    if (assignedGroupId !== groupId) {
      projectGroupMap[projectKey] = assignedGroupId
    }
  }
  nextByHost[hostId] = { groups, projectGroupMap }
  return { byHost: nextByHost }
}

export function moveGroupInState(
  state: CodexProjectGroupsState,
  hostId: string,
  groupId: string,
  offset: -1 | 1
): CodexProjectGroupsState {
  const existing = state.byHost[hostId]
  if (!existing) {
    return state
  }
  const index = existing.groups.findIndex((group) => group.id === groupId)
  const targetIndex = index + offset
  if (index === -1 || targetIndex < 0 || targetIndex >= existing.groups.length) {
    return state
  }
  const groups = [...existing.groups]
  const [moved] = groups.splice(index, 1)
  groups.splice(targetIndex, 0, moved)
  return { byHost: { ...state.byHost, [hostId]: { ...existing, groups } } }
}

export function assignProjectToGroupInState(
  state: CodexProjectGroupsState,
  hostId: string,
  projectKey: string,
  groupId: string
): CodexProjectGroupsState {
  const existing = state.byHost[hostId]
  if (
    !existing ||
    !projectKey ||
    !existing.groups.some((group) => group.id === groupId) ||
    existing.projectGroupMap[projectKey] === groupId
  ) {
    return state
  }
  return {
    byHost: {
      ...state.byHost,
      [hostId]: {
        ...existing,
        projectGroupMap: { ...existing.projectGroupMap, [projectKey]: groupId }
      }
    }
  }
}

export function unassignProjectFromGroupInState(
  state: CodexProjectGroupsState,
  hostId: string,
  projectKey: string
): CodexProjectGroupsState {
  const existing = state.byHost[hostId]
  if (!existing || !(projectKey in existing.projectGroupMap)) {
    return state
  }
  const nextMap = { ...existing.projectGroupMap }
  delete nextMap[projectKey]
  return { byHost: { ...state.byHost, [hostId]: { ...existing, projectGroupMap: nextMap } } }
}

export function aggregateCodexGroupStatus(
  projects: readonly CodexProjectRow[],
  onlyActive: boolean
): Readonly<{
  statusTone: CodexActivityTone
  hasActiveProject: boolean
  hasUnread: boolean
  threadCount: number
}> {
  let statusTone: CodexActivityTone = 'idle'
  let hasActiveProject = false
  let hasUnread = false
  let threadCount = 0

  for (const project of projects) {
    statusTone = higherCodexTone(statusTone, project.statusTone)
    if (project.isActive) {
      hasActiveProject = true
      statusTone = higherCodexTone(statusTone, 'active')
    }
    for (const wt of project.worktrees) {
      statusTone = higherCodexTone(statusTone, wt.statusTone)
      if (wt.isActive) {
        hasActiveProject = true
        statusTone = higherCodexTone(statusTone, 'active')
      }
    }
    for (const thread of project.threads) {
      if (!onlyActive || isLiveCodexThread(thread)) {
        threadCount += 1
      }
      statusTone = higherCodexTone(statusTone, thread.statusTone)
      if (thread.isUnread) {
        hasUnread = true
        statusTone = higherCodexTone(statusTone, 'active')
      }
      if (thread.isActive) {
        hasActiveProject = true
        statusTone = higherCodexTone(statusTone, 'active')
      }
    }
  }
  return { statusTone, hasActiveProject, hasUnread, threadCount }
}

export function buildCodexHostGroupedProjects(args: {
  hostId: ExecutionHostId
  projects: readonly CodexProjectRow[]
  config: CodexHostProjectGroupConfig
  onlyActive: boolean
}): CodexHostGroupedProjects {
  const buckets = new Map<string, CodexProjectRow[]>()
  for (const group of args.config.groups) {
    buckets.set(group.id, [])
  }
  const ungroupedProjects: CodexProjectRow[] = []
  for (const project of args.projects) {
    const groupId = args.config.projectGroupMap[project.key]
    const bucket = groupId ? buckets.get(groupId) : undefined
    if (bucket) {
      bucket.push(project)
    } else {
      ungroupedProjects.push(project)
    }
  }
  const groups: CodexProjectGroupSection[] = []
  for (const group of args.config.groups) {
    const groupProjects = buckets.get(group.id) ?? []
    if (args.onlyActive && groupProjects.length === 0) {
      continue
    }
    const summary = aggregateCodexGroupStatus(groupProjects, args.onlyActive)
    groups.push({
      group,
      hostId: args.hostId,
      collapseKey: codexProjectGroupCollapseKey(args.hostId, group.id),
      projects: groupProjects,
      statusTone: summary.statusTone,
      hasActiveProject: summary.hasActiveProject,
      hasUnread: summary.hasUnread,
      projectCount: groupProjects.length,
      threadCount: summary.threadCount
    })
  }
  return { hostId: args.hostId, groups, ungroupedProjects }
}
