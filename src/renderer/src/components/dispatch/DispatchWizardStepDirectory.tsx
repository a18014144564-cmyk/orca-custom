import React, { useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  GitBranch,
  Search
} from 'lucide-react'
import { useCodexProjectGroups } from '@/components/sidebar/four-zone/sidebar-codex-project-groups'
import { cn } from '@/lib/class-names'
import { isDispatchHostOnline } from './dispatch-target-types'
import type { DispatchTargetHost, DispatchTargetProject } from './use-dispatch-targets'
import type { TargetKind } from './dispatch-target-selection'

type Props = {
  hosts: readonly DispatchTargetHost[]
  selectedHost: DispatchTargetHost | undefined
  kind: TargetKind
  selectedProjectId: string
  selectedBotId: string
  botChatMode: 'new' | 'home'
  onSelectHost: (hostId: string) => void
  onSelectKind: (kind: TargetKind) => void
  onSelectProject: (projectId: string) => void
  onDoubleClickProject: (projectId: string) => void
  onSelectBot: (botId: string) => void
  onBotChatModeChange: (mode: 'new' | 'home') => void
}

export function DispatchWizardStepDirectory({
  hosts,
  selectedHost,
  kind,
  selectedProjectId,
  selectedBotId,
  botChatMode,
  onSelectHost,
  onSelectKind,
  onSelectProject,
  onDoubleClickProject,
  onSelectBot,
  onBotChatModeChange
}: Props): React.JSX.Element {
  const t = useTranslate()
  const projectGroupsState = useCodexProjectGroups()
  const [query, setQuery] = useState('')
  const [toggledGroups, setToggledGroups] = useState<Readonly<Record<string, boolean>>>({})

  const visibleHosts = useMemo(() => {
    const withRealItems = hosts.filter((h) => h.projects.length + h.bots.length > 0)
    const pool = withRealItems.length > 0 ? withRealItems : [...hosts]
    const anyRemoteHasItems = pool.some((h) => h.kind !== 'local' && h.projects.length > 0)
    const filtered = anyRemoteHasItems
      ? pool.filter(
          (h) =>
            h.kind !== 'local' ||
            h.projects.some((p) => p.name !== '~' && p.name !== 'home') ||
            h.bots.length > 0
        )
      : pool
    return (filtered.length > 0 ? filtered : pool).sort(
      (a, b) => b.projects.length + b.bots.length - (a.projects.length + a.bots.length)
    )
  }, [hosts])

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

  const defaultOpenGroupId = useMemo(() => {
    const withSelected = groupedProjects.groups.find((g) =>
      g.projects.some((p) => p.id === selectedProjectId)
    )
    return withSelected?.id ?? groupedProjects.groups[0]?.id ?? null
  }, [groupedProjects.groups, selectedProjectId])

  const filteredBots = useMemo(() => {
    const bots = selectedHost?.bots ?? []
    return needle ? bots.filter((b) => b.name.toLowerCase().includes(needle)) : bots
  }, [needle, selectedHost])

  const renderProjectRow = (project: DispatchTargetProject, nested: boolean) => {
    const openCount = project.worktrees.reduce((sum, w) => sum + w.windows.length, 0)
    const active = project.id === selectedProjectId
    return (
      <button
        key={project.projectKey}
        type="button"
        onClick={() => onSelectProject(project.id)}
        onDoubleClick={() => onDoubleClickProject(project.id)}
        className={cn(
          'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
          nested && 'pl-7',
          active ? 'bg-accent font-medium text-foreground' : 'text-foreground/90 hover:bg-muted/70'
        )}
      >
        <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{project.name}</span>
        {openCount > 0 ? (
          <span className="shrink-0 text-2xs text-muted-foreground">
            {t('dispatch.openWinShortCount', '{{count}} win', { count: openCount })}
          </span>
        ) : project.worktrees.length > 1 ? (
          <span className="shrink-0 text-2xs text-muted-foreground">
            {t('dispatch.branchesCount', '{{count}} branches', { count: project.worktrees.length })}
          </span>
        ) : null}
        {active ? <Check className="size-3.5 shrink-0 text-foreground" /> : null}
      </button>
    )
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="inline-flex rounded-md bg-muted p-0.5">
          {visibleHosts.map((host) => {
            const active = selectedHost?.id === host.id
            return (
              <button
                key={host.id}
                type="button"
                onClick={() => onSelectHost(host.id)}
                className={cn(
                  'flex items-center gap-1.5 rounded px-2 py-1 text-2xs font-medium transition-colors',
                  active
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <span
                  className={cn(
                    'size-1.5 rounded-full',
                    isDispatchHostOnline(host) ? 'bg-status-success' : 'bg-muted-foreground/40'
                  )}
                />
                <span>{host.label}</span>
                <span className="opacity-65">{host.projects.length}</span>
              </button>
            )
          })}
        </div>

        <div className="inline-flex rounded-md bg-muted p-0.5">
          <button
            type="button"
            onClick={() => onSelectKind('project')}
            className={cn(
              'rounded px-2 py-1 text-2xs font-medium transition-colors',
              kind === 'project'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('dispatch.targetProjectShort', 'Project')}
          </button>
          <button
            type="button"
            onClick={() => onSelectKind('bot')}
            className={cn(
              'rounded px-2 py-1 text-2xs font-medium transition-colors',
              kind === 'bot'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('dispatch.targetBotCountShort', 'Bot ({{count}})', {
              count: selectedHost?.bots.length ?? 0
            })}
          </button>
        </div>

        <div className="flex h-7 min-w-[128px] flex-1 items-center gap-1.5 rounded-md border border-input bg-background px-2">
          <Search className="size-3 shrink-0 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('dispatch.searchDirectoryPlaceholder', 'Filter directory…')}
            className="min-w-0 flex-1 bg-transparent text-2xs outline-none placeholder:text-muted-foreground"
          />
        </div>
      </div>

      <div className="scrollbar-sleek flex max-h-[240px] flex-col gap-0.5 overflow-y-auto border-y border-border py-1">
        {kind === 'project' ? (
          groupedProjects.groups.length === 0 && groupedProjects.ungrouped.length === 0 ? (
            <div className="py-8 text-center text-2xs text-muted-foreground">
              {t('dispatch.noProjects', 'No projects mounted')}
            </div>
          ) : (
            <>
              {groupedProjects.groups.map((group) => {
                const expanded =
                  needle.length > 0 || (toggledGroups[group.id] ?? group.id === defaultOpenGroupId)
                return (
                  <div key={group.id} className="flex flex-col gap-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        setToggledGroups((prev) => ({ ...prev, [group.id]: !expanded }))
                      }
                      className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-2xs font-medium text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    >
                      {expanded ? (
                        <ChevronDown className="size-3.5 shrink-0" />
                      ) : (
                        <ChevronRight className="size-3.5 shrink-0" />
                      )}
                      {expanded ? (
                        <FolderOpen className="size-3.5 shrink-0" />
                      ) : (
                        <Folder className="size-3.5 shrink-0" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{group.name}</span>
                      <span className="shrink-0 opacity-70">{group.projects.length}</span>
                    </button>
                    {expanded ? group.projects.map((p) => renderProjectRow(p, true)) : null}
                  </div>
                )
              })}
              {groupedProjects.ungrouped.map((p) => renderProjectRow(p, false))}
            </>
          )
        ) : filteredBots.length === 0 ? (
          <div className="py-8 text-center text-2xs text-muted-foreground">
            {t('dispatch.noBotsOnHost', 'No bots available on this host yet.')}
          </div>
        ) : (
          filteredBots.map((bot) => {
            const active = bot.id === selectedBotId
            return (
              <button
                key={bot.id}
                type="button"
                onClick={() => onSelectBot(bot.id)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors',
                  active
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-foreground/90 hover:bg-muted/70'
                )}
              >
                <Bot className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{bot.name}</span>
                {active ? <Check className="size-3.5 shrink-0 text-foreground" /> : null}
              </button>
            )
          })
        )}
      </div>
      {kind === 'bot' ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-2xs text-muted-foreground">对话方式</span>
          <div className="inline-flex rounded-md bg-muted p-0.5">
            <button
              type="button"
              onClick={() => onBotChatModeChange('new')}
              className={cn(
                'rounded px-2 py-1 text-2xs font-medium transition-colors',
                botChatMode === 'new'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              新开独立子对话
            </button>
            <button
              type="button"
              onClick={() => onBotChatModeChange('home')}
              className={cn(
                'rounded px-2 py-1 text-2xs font-medium transition-colors',
                botChatMode === 'home'
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              绑定主窗口
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
