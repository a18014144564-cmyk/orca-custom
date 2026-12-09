import {
  EMPTY_HOST_PROJECT_GROUP_CONFIG,
  type CodexHostProjectGroupConfig,
  type CodexProjectGroup,
  type CodexProjectGroupsState
} from '../../../../src/shared/sidebar/codex-project-groups'
import type { HostCatalogEntry } from '../../host-catalog/host-profile'
import type { MobileCodexProjectRow, MobileCodexTone } from './mobile-codex-projects'

const TONE_PRIORITY: Record<MobileCodexTone, number> = {
  attention: 3,
  working: 2,
  active: 1,
  idle: 0
}

export type MobileCodexProjectGroupSection = Readonly<{
  group: CodexProjectGroup
  collapseKey: string
  projects: readonly MobileCodexProjectRow[]
  statusTone: MobileCodexTone
  unread: boolean
  projectCount: number
  threadCount: number
}>

export type MobileHostGroupedProjects = Readonly<{
  groups: readonly MobileCodexProjectGroupSection[]
  ungroupedProjects: readonly MobileCodexProjectRow[]
}>

export function mobileCodexProjectGroupCollapseKey(hostId: string, groupId: string): string {
  return `${hostId}::${groupId}`
}

function higherMobileTone(a: MobileCodexTone, b: MobileCodexTone): MobileCodexTone {
  return TONE_PRIORITY[a] >= TONE_PRIORITY[b] ? a : b
}

function projectCandidateRepoIds(project: MobileCodexProjectRow): {
  folderKeys: string[]
  repoIds: string[]
  hostIds: string[]
} {
  const folderKeys: string[] = []
  const repoIds: string[] = []
  const hostIds: string[] = []
  for (const item of project.items) {
    const { row } = item
    if (row.worktreeId.startsWith('folder:')) {
      folderKeys.push(row.worktreeId)
    }
    if (row.repoId && !row.repoId.startsWith('folder-workspace:')) {
      repoIds.push(row.repoId)
    }
    if (row.hostId) {
      hostIds.push(row.hostId)
    }
  }
  return { folderKeys, repoIds, hostIds }
}

/**
 * Resolves the groupId for a mobile project inside one host's group config.
 * Supports desktop's `folder:<folderId>` keys and `repo:<repoId>:<hostId>` keys.
 */
export function findMobileProjectGroupId(
  config: CodexHostProjectGroupConfig,
  project: MobileCodexProjectRow
): string | null {
  if (config.groups.length === 0) {
    return null
  }
  const validGroupIds = new Set(config.groups.map((g) => g.id))
  const { folderKeys, repoIds, hostIds } = projectCandidateRepoIds(project)

  for (const folderKey of folderKeys) {
    const groupId = config.projectGroupMap[folderKey]
    if (groupId && validGroupIds.has(groupId)) {
      return groupId
    }
  }

  for (const repoId of repoIds) {
    const localHit = config.projectGroupMap[`repo:${repoId}:local`]
    if (localHit && validGroupIds.has(localHit)) {
      return localHit
    }
    for (const hostId of hostIds) {
      const exactHit = config.projectGroupMap[`repo:${repoId}:${hostId}`]
      if (exactHit && validGroupIds.has(exactHit)) {
        return exactHit
      }
    }
    const repoPrefix = `repo:${repoId}:`
    for (const [key, groupId] of Object.entries(config.projectGroupMap)) {
      if (key.startsWith(repoPrefix) && validGroupIds.has(groupId)) {
        return groupId
      }
    }
  }

  return null
}

/**
 * Resolves the effective project group config for a paired mobile host.
 * Priority 1: this host's own `byHost['local']` config.
 * Priority 2: best-matching remote-host (`byHost[key]` where key !== 'local') config synced from a peer desktop
 * (e.g., Windows desktop carrying Mac's `byHost['runtime:<mac>']` groups when Mac's own JSON is empty).
 */
export function resolveMobileHostProjectGroupConfig(args: {
  hostId: string
  projects: readonly MobileCodexProjectRow[]
  groupsByDesktopHost: Readonly<Record<string, CodexProjectGroupsState | undefined>>
}): CodexHostProjectGroupConfig {
  const ownState = args.groupsByDesktopHost[args.hostId]
  const ownLocal = ownState?.byHost['local']
  if (ownLocal && ownLocal.groups.length > 0) {
    return ownLocal
  }

  let bestConfig: CodexHostProjectGroupConfig | null = null
  let bestMatchCount = 0
  for (const [sourceHostId, state] of Object.entries(args.groupsByDesktopHost)) {
    if (!state || sourceHostId === args.hostId) {
      continue
    }
    for (const [entryHostId, config] of Object.entries(state.byHost)) {
      if (entryHostId === 'local' || config.groups.length === 0) {
        continue
      }
      let matchCount = 0
      for (const project of args.projects) {
        if (findMobileProjectGroupId(config, project) !== null) {
          matchCount += 1
        }
      }
      if (matchCount > bestMatchCount) {
        bestMatchCount = matchCount
        bestConfig = config
      }
    }
  }
  return bestConfig ?? EMPTY_HOST_PROJECT_GROUP_CONFIG
}

export function buildMobileHostGroupedProjects(args: {
  hostId: string
  projects: readonly MobileCodexProjectRow[]
  config: CodexHostProjectGroupConfig
  onlyActive: boolean
}): MobileHostGroupedProjects {
  if (args.config.groups.length === 0) {
    return { groups: [], ungroupedProjects: args.projects }
  }
  const bucketById = new Map<string, MobileCodexProjectRow[]>(
    args.config.groups.map((group) => [group.id, []])
  )
  const ungroupedProjects: MobileCodexProjectRow[] = []

  for (const project of args.projects) {
    const groupId = findMobileProjectGroupId(args.config, project)
    const bucket = groupId ? bucketById.get(groupId) : undefined
    if (bucket) {
      bucket.push(project)
    } else {
      ungroupedProjects.push(project)
    }
  }

  const groups: MobileCodexProjectGroupSection[] = []
  for (const group of args.config.groups) {
    const groupProjects = bucketById.get(group.id) ?? []
    if (args.onlyActive && groupProjects.length === 0) {
      continue
    }
    let statusTone: MobileCodexTone = 'idle'
    let unread = false
    let threadCount = 0
    for (const project of groupProjects) {
      statusTone = higherMobileTone(statusTone, project.statusTone)
      unread = unread || project.unread
      threadCount += project.threads.length
    }
    groups.push({
      group,
      collapseKey: mobileCodexProjectGroupCollapseKey(args.hostId, group.id),
      projects: groupProjects,
      statusTone,
      unread,
      projectCount: groupProjects.length,
      threadCount
    })
  }
  return { groups, ungroupedProjects }
}

export type MobileHostGroupedEntry = Readonly<{
  host: HostCatalogEntry
  projects: readonly MobileCodexProjectRow[]
  grouped: MobileHostGroupedProjects
}>

export type MobileProjectsGroupedView = Readonly<{
  singleHostGrouped: MobileHostGroupedProjects | null
  hostProjectGroups: readonly MobileHostGroupedEntry[] | null
  visibleGroupCollapseKeys: readonly string[]
}>

export function buildMobileProjectsGroupedView(args: {
  hosts: readonly HostCatalogEntry[]
  allProjects: readonly MobileCodexProjectRow[]
  visibleProjects: readonly MobileCodexProjectRow[]
  groupsByDesktopHost: Readonly<Record<string, CodexProjectGroupsState | undefined>>
  onlyActive: boolean
}): MobileProjectsGroupedView {
  const multiHost = args.hosts.length > 1
  if (!multiHost) {
    if (args.hosts.length === 0) {
      return { singleHostGrouped: null, hostProjectGroups: null, visibleGroupCollapseKeys: [] }
    }
    const hostId = args.hosts[0]!.id
    const config = resolveMobileHostProjectGroupConfig({
      hostId,
      projects: args.allProjects,
      groupsByDesktopHost: args.groupsByDesktopHost
    })
    const singleHostGrouped = buildMobileHostGroupedProjects({
      hostId,
      projects: args.visibleProjects,
      config,
      onlyActive: args.onlyActive
    })
    return {
      singleHostGrouped,
      hostProjectGroups: null,
      visibleGroupCollapseKeys: singleHostGrouped.groups.map((section) => section.collapseKey)
    }
  }

  const byHost = new Map<
    string,
    {
      host: HostCatalogEntry
      projects: MobileCodexProjectRow[]
      allProjects: MobileCodexProjectRow[]
    }
  >()
  for (const host of args.hosts) {
    byHost.set(host.id, { host, projects: [], allProjects: [] })
  }
  for (const project of args.allProjects) {
    byHost.get(project.host.id)?.allProjects.push(project)
  }
  for (const project of args.visibleProjects) {
    byHost.get(project.host.id)?.projects.push(project)
  }
  const hostProjectGroups: MobileHostGroupedEntry[] = [...byHost.values()]
    .filter((entry) => entry.projects.length > 0)
    .map((entry) => {
      const config = resolveMobileHostProjectGroupConfig({
        hostId: entry.host.id,
        projects: entry.allProjects,
        groupsByDesktopHost: args.groupsByDesktopHost
      })
      return {
        host: entry.host,
        projects: entry.projects,
        grouped: buildMobileHostGroupedProjects({
          hostId: entry.host.id,
          projects: entry.projects,
          config,
          onlyActive: args.onlyActive
        })
      }
    })
    .sort((a, b) => {
      const aAtt = a.projects.some((p) => p.statusTone === 'attention') ? 1 : 0
      const bAtt = b.projects.some((p) => p.statusTone === 'attention') ? 1 : 0
      return bAtt - aAtt
    })

  return {
    singleHostGrouped: null,
    hostProjectGroups,
    visibleGroupCollapseKeys: hostProjectGroups.flatMap((entry) =>
      entry.grouped.groups.map((section) => section.collapseKey)
    )
  }
}
