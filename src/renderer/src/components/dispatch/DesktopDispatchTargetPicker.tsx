import React, { useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Bot, ChevronDown, ChevronRight, Folder, FolderGit2, FolderOpen } from 'lucide-react'
import { useCodexProjectGroups } from '@/components/sidebar/four-zone/sidebar-codex-project-groups'
import type { HostPlatformBucket } from '@/components/sidebar/four-zone/sidebar-four-zone-model'
import { cn } from '@/lib/class-names'
import { formatCleanBranchName } from '../../../../shared/dispatch/dispatch-model'
import type { DispatchTargetHost, DispatchTargetProject } from './use-dispatch-targets'
import type { TargetKind } from './dispatch-target-selection'

type Props = {
  hosts: DispatchTargetHost[]
  selectedHost: DispatchTargetHost | undefined
  kind: TargetKind
  selectedProjectId: string | undefined
  selectedWorktreeId: string | undefined
  selectedBotId: string | undefined
  onSelectHost: (hostId: string) => void
  onSelectKind: (kind: TargetKind) => void
  onSelectProject: (projectId: string) => void
  onSelectWorktree: (worktreeId: string) => void
  onSelectBot: (botId: string) => void
}

function isHostOnline(host: DispatchTargetHost): boolean {
  return host.kind === 'local' || host.health === 'ready' || host.health === 'connected'
}

export function DesktopDispatchTargetPicker({
  hosts,
  selectedHost,
  kind,
  selectedProjectId,
  selectedWorktreeId,
  selectedBotId,
  onSelectHost,
  onSelectKind,
  onSelectProject,
  onSelectWorktree,
  onSelectBot
}: Props): React.JSX.Element {
  const t = useTranslate()
  const projectGroupsState = useCodexProjectGroups()
  const [query, setQuery] = useState('')
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set())

  const winHosts = useMemo(() => hosts.filter((h) => h.platform === 'win'), [hosts])
  const macHosts = useMemo(() => hosts.filter((h) => h.platform === 'mac'), [hosts])
  const otherHosts = useMemo(() => hosts.filter((h) => h.platform === 'other'), [hosts])

  const activePlatform: HostPlatformBucket = selectedHost?.platform ?? 'win'
  const bucketHosts =
    activePlatform === 'win' ? winHosts : activePlatform === 'mac' ? macHosts : otherHosts

  const winCount = useMemo(
    () => winHosts.reduce((sum, h) => sum + h.projects.length, 0),
    [winHosts]
  )
  const macCount = useMemo(
    () => macHosts.reduce((sum, h) => sum + h.projects.length, 0),
    [macHosts]
  )
  const otherCount = useMemo(
    () => otherHosts.reduce((sum, h) => sum + h.projects.length, 0),
    [otherHosts]
  )

  const needle = query.trim().toLowerCase()

  const groupedProjects = useMemo(() => {
    if (!selectedHost) {
      return { groups: [], ungrouped: [] as DispatchTargetProject[] }
    }
    const matches = (p: DispatchTargetProject) =>
      !needle ||
      p.name.toLowerCase().includes(needle) ||
      p.worktrees.some(
        (w) =>
          w.name.toLowerCase().includes(needle) ||
          (w.branch ? w.branch.toLowerCase().includes(needle) : false)
      )
    const config = projectGroupsState.byHost[selectedHost.id]
    if (!config || config.groups.length === 0) {
      return { groups: [], ungrouped: selectedHost.projects.filter(matches) }
    }
    const bucket = new Map<string, DispatchTargetProject[]>(config.groups.map((g) => [g.id, []]))
    const ungrouped: DispatchTargetProject[] = []
    for (const p of selectedHost.projects) {
      if (!matches(p)) {
        continue
      }
      const gId = config.projectGroupMap[p.projectKey]
      const list = gId ? bucket.get(gId) : undefined
      if (list) {
        list.push(p)
      } else {
        ungrouped.push(p)
      }
    }
    const groups = config.groups
      .map((g) => ({ id: g.id, name: g.name, projects: bucket.get(g.id) ?? [] }))
      .filter((g) => g.projects.length > 0)
    return { groups, ungrouped }
  }, [needle, projectGroupsState.byHost, selectedHost])

  const filteredBots = useMemo(() => {
    const bots = selectedHost?.bots ?? []
    return needle ? bots.filter((b) => b.name.toLowerCase().includes(needle)) : bots
  }, [needle, selectedHost])

  const selectedProject = selectedHost?.projects.find((p) => p.id === selectedProjectId)

  const toggleGroup = (id: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const renderPlatformBtn = (
    bucket: HostPlatformBucket,
    label: string,
    count: number,
    list: DispatchTargetHost[]
  ) => {
    if (list.length === 0) {
      return null
    }
    const online = list.some(isHostOnline)
    return (
      <button
        key={bucket}
        type="button"
        onClick={() => {
          setQuery('')
          onSelectHost(list[0]!.id)
        }}
        className={cn(
          'flex flex-1 items-center justify-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
          activePlatform === bucket
            ? 'border-primary bg-primary/10 text-foreground'
            : 'border-border bg-background text-muted-foreground hover:bg-accent'
        )}
      >
        <span
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            online ? 'bg-status-success' : 'bg-muted-foreground/50'
          )}
        />
        <span>{label}</span>
        <span className="text-[10px] opacity-70">{count}</span>
      </button>
    )
  }

  const renderProjectRow = (project: DispatchTargetProject, nested: boolean) => {
    const active = project.id === selectedProjectId
    return (
      <button
        key={project.projectKey}
        type="button"
        onClick={() => onSelectProject(project.id)}
        className={cn(
          'flex w-full items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-[11px] transition-colors',
          nested && 'pl-3',
          active
            ? 'border-primary bg-primary/10 font-medium text-foreground'
            : 'border-transparent hover:bg-accent text-foreground/90'
        )}
      >
        <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{project.name}</span>
        {project.worktrees.length > 1 ? (
          <span className="shrink-0 text-[10px] text-muted-foreground">
            {project.worktrees.length}
          </span>
        ) : null}
      </button>
    )
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-1">
        {renderPlatformBtn('win', t('dispatch.platformWin', 'Win'), winCount, winHosts)}
        {renderPlatformBtn('mac', t('dispatch.platformMac', 'Mac'), macCount, macHosts)}
        {renderPlatformBtn('other', t('dispatch.platformOther', 'Other'), otherCount, otherHosts)}
      </div>

      {bucketHosts.length > 1 ? (
        <div className="flex flex-wrap gap-1">
          {bucketHosts.map((host) => (
            <button
              key={host.id}
              type="button"
              onClick={() => {
                setQuery('')
                onSelectHost(host.id)
              }}
              className={cn(
                'flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium',
                selectedHost?.id === host.id
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border text-muted-foreground hover:bg-accent'
              )}
            >
              <span
                className={cn(
                  'size-1.5 rounded-full',
                  isHostOnline(host) ? 'bg-status-success' : 'bg-muted-foreground/50'
                )}
              />
              <span className="truncate">{host.label}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-1">
        <button
          type="button"
          onClick={() => onSelectKind('project')}
          className={cn(
            'rounded-md border py-1 text-[11px] font-medium',
            kind === 'project'
              ? 'border-primary bg-primary/10 text-foreground'
              : 'border-border text-muted-foreground'
          )}
        >
          {t('dispatch.targetProjectDirsCount', 'Projects ({{count}})', {
            count: selectedHost?.projects.length ?? 0
          })}
        </button>
        <button
          type="button"
          onClick={() => onSelectKind('bot')}
          className={cn(
            'rounded-md border py-1 text-[11px] font-medium',
            kind === 'bot'
              ? 'border-primary bg-primary/10 text-foreground'
              : 'border-border text-muted-foreground'
          )}
        >
          {t('dispatch.targetBotsCount', 'Orca Bot ({{count}})', {
            count: selectedHost?.bots.length ?? 0
          })}
        </button>
      </div>

      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('dispatch.searchTargetPlaceholder', 'Search host, project, or bot…')}
        className="h-7 rounded-md border border-input bg-background px-2 text-xs outline-none focus:border-ring"
      />

      <div className="scrollbar-sleek flex max-h-48 flex-col gap-0.5 overflow-y-auto rounded-md border border-border bg-background/60 p-1">
        {kind === 'project' ? (
          groupedProjects.groups.length === 0 && groupedProjects.ungrouped.length === 0 ? (
            <div className="py-3 text-center text-[11px] text-muted-foreground">
              {t('dispatch.noProjects', 'No projects mounted')}
            </div>
          ) : (
            <>
              {groupedProjects.groups.map((group) => {
                const expanded = needle.length > 0 || expandedGroups.has(group.id)
                return (
                  <div key={group.id} className="flex flex-col gap-0.5">
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.id)}
                      className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      {expanded ? (
                        <ChevronDown className="size-3 shrink-0" />
                      ) : (
                        <ChevronRight className="size-3 shrink-0" />
                      )}
                      {expanded ? (
                        <FolderOpen className="size-3.5 shrink-0" />
                      ) : (
                        <Folder className="size-3.5 shrink-0" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{group.name}</span>
                      <span className="shrink-0 text-[10px] opacity-70">
                        {group.projects.length}
                      </span>
                    </button>
                    {expanded ? (
                      <div className="flex flex-col gap-0.5 pl-3">
                        {group.projects.map((p) => renderProjectRow(p, true))}
                      </div>
                    ) : null}
                  </div>
                )
              })}
              {groupedProjects.ungrouped.map((p) => renderProjectRow(p, false))}
            </>
          )
        ) : filteredBots.length === 0 ? (
          <div className="py-3 text-center text-[11px] text-muted-foreground">
            {t('dispatch.noBotsOnHost', 'No bots available on this host yet.')}
          </div>
        ) : (
          filteredBots.map((bot) => (
            <button
              key={bot.id}
              type="button"
              onClick={() => onSelectBot(bot.id)}
              className={cn(
                'flex w-full items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-[11px]',
                selectedBotId === bot.id
                  ? 'border-primary bg-primary/10 font-medium text-foreground'
                  : 'border-transparent hover:bg-accent'
              )}
            >
              <Bot className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{bot.name}</span>
            </button>
          ))
        )}
      </div>

      {kind === 'project' && selectedProject && selectedProject.worktrees.length > 1 ? (
        <select
          value={selectedWorktreeId ?? selectedProject.worktrees[0]?.id ?? ''}
          onChange={(e) => onSelectWorktree(e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2 text-xs outline-none"
        >
          {selectedProject.worktrees.map((w) => {
            const cleanBranch = formatCleanBranchName(w.branch)
            return (
              <option key={w.id} value={w.id}>
                {cleanBranch ? `${w.name} (${cleanBranch})` : w.name}
              </option>
            )
          })}
        </select>
      ) : null}
    </div>
  )
}
