import React, { useEffect } from 'react'
import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Database,
  FileText,
  Folder,
  Gauge,
  Layers,
  MessageSquarePlus,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  ShieldCheck,
  Trash2,
  Users
} from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'
import { resolveLiveDataSyncBadgeState, useCollectionStatusStore } from './collection-status-store'
import { DingTalkIcon } from './DingTalkIcon'
import { GuanlanSealLogo } from './GuanlanBrand'
import { SidebarAccountQuotaCard } from './SidebarAccountQuotaCard'
import { refreshDingTalkStatus, useDingTalkStore } from './dingtalk-status-store'
import {
  deleteManagedChatSession,
  groupChatSessionsByRecency,
  resetToNewManagedChat,
  selectManagedChatSession,
  useManagedChatStore
} from './managed-chat-store'
import type { ManagedChatSessionEntry } from './managed-chat-store'
import * as managedChat from './managed-chat-store'
import type { UiProjectRecord } from './fengshen-rpc-client'
import {
  createProjectAction,
  createProjectGroupAction,
  deleteProjectAction,
  deleteProjectGroupAction,
  formatProjectActionError,
  openManagedProjectDrawer,
  refreshManagedProjects,
  renameProjectGroupAction,
  updateProjectAction,
  useManagedProjectsStore
} from './managed-projects-store'
import { readStoredManagedUserSummary, type ManagedUserSummary } from './types'
import { subscribeManagedUserSummary } from './types-helpers'

const CHINESE_CHARACTER = /[\u4e00-\u9fff]/

export type UiPlatformAdminTier = 'superadmin' | 'ops_readonly'

export function resolveUiPlatformAdminTier(user: ManagedUserSummary): UiPlatformAdminTier | null {
  const { role, ops_readonly } = user
  if (
    ops_readonly === true ||
    (typeof role === 'string' && role.trim().toLowerCase() === 'ops_readonly') ||
    readSeatRoleCodes(user).includes('ops_readonly')
  ) {
    return 'ops_readonly'
  }
  return user.is_superadmin === true ? 'superadmin' : null
}

function readSeatRoleCodes(user: ManagedUserSummary): string[] {
  return Array.isArray(user.role_codes)
    ? user.role_codes.flatMap((code) =>
        typeof code === 'string' && code.trim() ? [code.trim().toLowerCase()] : []
      )
    : []
}

export function canManageUiTeamMembers(user: ManagedUserSummary): boolean {
  return (
    resolveUiPlatformAdminTier(user) !== 'ops_readonly' &&
    (user.is_boss === true ||
      user.role === 'owner' ||
      user.can_manage_accounts === true ||
      user.canManageAccounts === true ||
      readSeatRoleCodes(user).includes('boss'))
  )
}

const seatRoleLabels = [
  ['boss', '老板'],
  ['caopan', '操盘'],
  ['finance', '财务'],
  ['op', '运营'],
  ['hr', '人事'],
  ['station', '站长']
] as const

export function resolveFriendlySeatDisplay(user: ManagedUserSummary): {
  label: string
  roleTag: string
  avatarChar: string
} {
  const codes = readSeatRoleCodes(user)
  const roleLabel = seatRoleLabels.find(([code]) => codes.includes(code))?.[1]
  const [fallbackLabel, roleTag] =
    codes.length > 0
      ? [roleLabel ?? '经营成员', roleLabel ?? '成员席位']
      : user.is_boss || user.role === 'owner'
        ? ['老板', '企业主']
        : user.role === 'finance'
          ? ['财务', '财务席位']
          : user.role === 'station_manager'
            ? ['站长', '站点管理']
            : user.role === 'ops'
              ? ['运营', '运营席位']
              : ['经营成员', '成员席位']
  const displayName = typeof user.displayName === 'string' ? user.displayName.trim() : ''
  const label = CHINESE_CHARACTER.test(displayName) ? displayName : fallbackLabel
  const avatarChar = label.match(CHINESE_CHARACTER)?.[0] ?? fallbackLabel.charAt(0)
  return { label, roleTag, avatarChar }
}

export type ManagedSidebarNavProps = {
  onCollapse?: () => void
  onNavigate?: () => void
  onPrefetchView?: (view: string) => void
  onOpenProjectDrawer?: (projectId: string) => void
}

const iconButtonClass =
  'flex size-8 shrink-0 items-center justify-center rounded-lg text-[#555555] transition-colors hover:bg-black/[0.06]'

type ManagedChatHistoryRowProps = {
  item: ManagedChatSessionEntry
  selected: boolean
  confirming: boolean
  deleting: boolean
  onOpen: () => void
  onRequestDelete: () => void
  onConfirmDelete: () => void
  onCancelDelete: () => void
}

function ManagedChatHistoryRow({
  item,
  selected,
  confirming,
  deleting,
  onOpen,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete
}: ManagedChatHistoryRowProps): React.JSX.Element {
  function stopAndRun(action: () => void): React.MouseEventHandler<HTMLButtonElement> {
    return (event) => {
      event.stopPropagation()
      action()
    }
  }

  if (confirming) {
    const buttonProps = { type: 'button', disabled: deleting } as const
    return (
      <div className="group relative flex items-center gap-1 rounded-lg px-2.5 py-1.5">
        <span className="min-w-0 flex-1 truncate text-[13px] text-[#444444]">{item.title}</span>
        <button
          {...buttonProps}
          onClick={stopAndRun(onConfirmDelete)}
          className="shrink-0 rounded bg-[#DC2626] px-2 py-0.5 text-[11px] text-white hover:bg-[#B91C1C] disabled:opacity-60"
        >
          删除
        </button>
        <button
          {...buttonProps}
          onClick={stopAndRun(onCancelDelete)}
          className="shrink-0 rounded border border-black/10 bg-white px-2 py-0.5 text-[11px] text-[#555555] disabled:opacity-60"
        >
          取消
        </button>
      </div>
    )
  }
  return (
    <div
      className={cn(
        'group relative flex items-center gap-1 rounded-lg transition-colors',
        selected ? 'bg-black/[0.06]' : 'hover:bg-black/[0.045]'
      )}
    >
      <button
        type="button"
        aria-current={selected ? 'page' : undefined}
        onClick={onOpen}
        className={cn(
          'min-w-0 flex-1 truncate rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors',
          selected ? 'font-medium text-[#0D0D0D]' : 'text-[#444444]'
        )}
      >
        {item.title}
      </button>
      <button
        type="button"
        aria-label="删除对话"
        title="删除对话"
        onClick={stopAndRun(onRequestDelete)}
        className={cn(
          'flex size-6 shrink-0 items-center justify-center rounded text-[#8E8E8E] transition-opacity hover:text-[#DC2626]',
          selected
            ? 'opacity-100'
            : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'
        )}
      >
        <Trash2 className="size-3.5" />
      </button>
    </div>
  )
}

type ManagedChatHistorySectionProps = {
  sessions: ManagedChatSessionEntry[]
  activeSessionId: string | null
  chatActive: boolean
  onNavigate: (action: () => void) => void
  inProject?: boolean
}

function ManagedChatHistorySection({
  sessions,
  activeSessionId,
  chatActive,
  onNavigate,
  inProject = false
}: ManagedChatHistorySectionProps): React.JSX.Element | null {
  const [confirmingSessionId, setConfirmingSessionId] = React.useState<string | null>(null)
  const [deletingSessionId, setDeletingSessionId] = React.useState<string | null>(null)
  const [deleteError, setDeleteError] = React.useState<string | null>(null)
  const groups = inProject
    ? sessions.length ? [{ key: 'project', label: null, items: sessions }] : []
    : groupChatSessionsByRecency(sessions)
  if (groups.length === 0) {
    return null
  }

  async function confirmDelete(sessionId: string): Promise<void> {
    setDeletingSessionId(sessionId)
    const res = await deleteManagedChatSession(sessionId)
    setDeletingSessionId(null)
    setConfirmingSessionId(null)
    setDeleteError(res.ok ? null : res.error || '删除对话失败，请稍后重试。')
  }

  return (
    <section aria-label={inProject ? '项目对话' : '近期参谋记录'} className={inProject ? 'ml-3' : 'mt-4 pb-2'}>
      {!inProject && <h2 className="px-2.5 text-xs font-medium text-[#666666]">近期参谋记录</h2>}
      {deleteError ? (
        <p role="alert" className="px-2.5 pt-1 text-[11px] text-[#DC2626]">
          {deleteError}
        </p>
      ) : null}
      {groups.map((group) => (
        <div key={group.key}>
          {group.label && (
            <h3 className="px-2.5 pt-3 pb-1 text-[11px] font-medium text-[#8E8E8E]">{group.label}</h3>
          )}
          {group.items.map((item) => (
            <ManagedChatHistoryRow
              key={item.sessionId}
              item={item}
              selected={chatActive && activeSessionId === item.sessionId}
              confirming={confirmingSessionId === item.sessionId}
              deleting={deletingSessionId === item.sessionId}
              onOpen={() => onNavigate(() => selectManagedChatSession(item.sessionId))}
              onRequestDelete={() => {
                setDeleteError(null)
                setConfirmingSessionId(item.sessionId)
              }}
              onConfirmDelete={() => void confirmDelete(item.sessionId)}
              onCancelDelete={() => setConfirmingSessionId(null)}
            />
          ))}
        </div>
      ))}
    </section>
  )
}

type ProjectEditor = {
  kind: 'newGroup' | 'newProject' | 'renameGroup' | 'renameProject' | 'deleteGroup' | 'deleteProject' | 'manageProject' | 'moveProject'
  id?: string
  value?: string
}

const projectTextButton = 'rounded px-1.5 py-1 text-xs text-[#444444] hover:bg-black/[0.06] disabled:opacity-50'
const projectField = 'min-w-0 flex-1 rounded border border-black/15 bg-white px-2 py-1 text-xs'

function ProjectIconButton({ label, icon: Icon, onClick, disabled }: {
  label: string
  icon: typeof Folder
  onClick: () => void
  disabled?: boolean
}): React.JSX.Element {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}
      className="grid size-6 shrink-0 place-items-center rounded text-[#666666] hover:bg-black/[0.06] hover:text-[#EA580C] disabled:opacity-50">
      <Icon aria-hidden="true" className="size-3.5" />
    </button>
  )
}

function ManagedSidebarProjectsSection({
  sessionsByProject,
  activeSessionId,
  chatActive,
  creating,
  onNavigate,
  onOpenProjectDrawer
}: Omit<ManagedChatHistorySectionProps, 'sessions' | 'inProject'> & {
  sessionsByProject: Map<string, ManagedChatSessionEntry[]>
  creating: boolean
  onOpenProjectDrawer?: (projectId: string) => void
}): React.JSX.Element {
  const { groups, projects, error: loadError, loading } = useManagedProjectsStore()
  const [open, setOpen] = React.useState(true)
  const [collapsedGroups, setCollapsedGroups] = React.useState<string[]>([])
  const [expandedProjects, setExpandedProjects] = React.useState<string[]>([])
  const [editor, setEditor] = React.useState<ProjectEditor | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [launchError, setLaunchError] = React.useState<string | null>(null)

  function edit(next: ProjectEditor | null): void {
    if (!busy) {
      setError(null)
      setEditor(next)
    }
  }

  async function save(action: () => Promise<unknown>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await action()
      setEditor(null)
    } catch (cause) {
      setError(formatProjectActionError(cause, '操作未完成，请稍后重试。'))
    } finally {
      setBusy(false)
    }
  }

  async function launchProjectChat(project: UiProjectRecord): Promise<void> {
    const fallback = '未能打开项目内对话，请稍后重试。'
    try {
      const session = await managedChat.startNewManagedAdvisorChat({
        projectId: project.projectId,
        title: `${project.name} · 新对话`
      })
      if (!session) {
        setLaunchError(fallback)
      }
    } catch (error) {
      setLaunchError(formatProjectActionError(error, fallback))
    }
  }

  function toggleId(ids: string[], id: string): string[] {
    return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]
  }

  function renderEditor(id?: string): React.JSX.Element | null {
    if (!editor || editor.id !== id) {
      return null
    }
    const { kind } = editor
    if (kind === 'manageProject' && id) {
      const project = projects.find((item) => item.projectId === id)
      if (!project) {
        return null
      }
      return (
        <div className="flex flex-wrap gap-0.5 px-1">
          <button type="button" className={projectTextButton} onClick={() => edit({ kind: 'renameProject', id, value: project.name })}>重命名项目</button>
          <button type="button" className={projectTextButton} onClick={() => edit({ kind: 'moveProject', id, value: project.groupId ?? '' })}>移动项目</button>
          <button type="button" className={projectTextButton} onClick={() => edit({ kind: 'deleteProject', id })}>删除项目</button>
        </div>
      )
    }
    const deleting = kind === 'deleteGroup' || kind === 'deleteProject'
    const moving = kind === 'moveProject'
    const label = kind === 'newGroup' || kind === 'renameGroup' ? '分组名称' : '项目名称'
    const value = editor.value ?? ''
    function submit(): void {
      const name = value.trim()
      if (busy || (!deleting && !moving && !name)) {
        return
      }
      void save(async () => {
        switch (kind) {
          case 'newGroup': return createProjectGroupAction(name)
          case 'newProject': return createProjectAction({ name })
          case 'renameGroup': return id && renameProjectGroupAction(id, name)
          case 'renameProject': return id && updateProjectAction({ projectId: id, name })
          case 'moveProject': return id && updateProjectAction({ projectId: id, groupId: value || null })
          case 'deleteGroup': return id && deleteProjectGroupAction(id)
          case 'deleteProject': return id && deleteProjectAction(id)
        }
      })
    }
    return (
      <form className="rounded-lg bg-white p-1.5" onSubmit={(event) => { event.preventDefault(); submit() }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            edit(null)
          }
        }}>
        {deleting && (
          <p className="mb-1 text-xs text-[#444444]">
            {kind === 'deleteGroup' ? '仅移出分组，不删项目与资料。' : '删除项目将同时删除项目资料，原有对话仍保留。'}
          </p>
        )}
        <div className="flex items-center gap-1">
          {moving ? (
            <select autoFocus aria-label="移到分组" className={projectField} value={value} disabled={busy}
              onChange={(event) => setEditor({ ...editor, value: event.target.value })}>
              <option value="">不分组</option>
              {groups.map((group) => <option key={group.groupId} value={group.groupId}>{group.name}</option>)}
            </select>
          ) : !deleting && (
            <input autoFocus aria-label={label} placeholder={label} className={projectField} value={value} disabled={busy}
              onChange={(event) => setEditor({ ...editor, value: event.target.value })} />
          )}
          <button type="submit" className={projectTextButton} disabled={busy || (!deleting && !moving && !value.trim())}>
            {deleting ? '确认删除' : '保存'}
          </button>
          <button type="button" className={projectTextButton} disabled={busy} onClick={() => edit(null)}>取消</button>
        </div>
        {error && <p role="alert" className="mt-1 text-xs text-[#B91C1C]">{error}</p>}
      </form>
    )
  }

  function renderProject(project: UiProjectRecord): React.JSX.Element {
    const { projectId, name } = project
    const expanded = expandedProjects.includes(projectId)
    const sessions = sessionsByProject.get(projectId) ?? []
    const Chevron = expanded ? ChevronDown : ChevronRight
    return (
      <div key={projectId}>
        <div className="flex items-center rounded-lg pr-1 hover:bg-black/[0.045]">
          <button type="button" aria-expanded={expanded} onClick={() => setExpandedProjects((ids) => toggleId(ids, projectId))}
            className="flex min-w-0 flex-1 items-center gap-1 px-1.5 py-1.5 text-left text-[13px] text-[#444444]">
            <Chevron aria-hidden="true" className="size-3 shrink-0" />
            <Folder aria-hidden="true" className="size-4 shrink-0 text-[#EA580C]" />
            <span className="truncate">{name}</span>
          </button>
          <ProjectIconButton label="项目内新对话" icon={MessageSquarePlus} disabled={busy || creating} onClick={() => {
            setLaunchError(null)
            setExpandedProjects((ids) => ids.includes(projectId) ? ids : [...ids, projectId])
            onNavigate(() => void launchProjectChat(project))
          }} />
          <ProjectIconButton label="项目资料与要求" icon={FileText} onClick={() => (onOpenProjectDrawer ?? openManagedProjectDrawer)(projectId)} />
          <ProjectIconButton label="更多项目管理" icon={MoreHorizontal} disabled={busy}
            onClick={() => edit(editor?.id === projectId ? null : { kind: 'manageProject', id: projectId })} />
        </div>
        {renderEditor(projectId)}
        {expanded && (sessions.length ? (
          <ManagedChatHistorySection inProject sessions={sessions} activeSessionId={activeSessionId}
            chatActive={chatActive} onNavigate={onNavigate} />
        ) : <p className="ml-7 py-1 text-xs text-[#666666]">暂无项目对话</p>)}
      </div>
    )
  }

  const Chevron = open ? ChevronDown : ChevronRight
  const groupIds = new Set(groups.map((group) => group.groupId))
  return (
    <section aria-label="我的项目" className="mt-4 px-1">
      <h2>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          className="flex items-center gap-1 rounded px-1.5 py-1 text-xs font-medium text-[#666666]">
          <Chevron aria-hidden="true" className="size-3.5" />我的项目
        </button>
      </h2>
      {open && (
        <>
          <div className="flex gap-1">
            <button type="button" className={projectTextButton} disabled={busy || loading} onClick={() => edit({ kind: 'newProject' })}>新建项目</button>
            <button type="button" className={projectTextButton} disabled={busy || loading} onClick={() => edit({ kind: 'newGroup' })}>新建分组</button>
          </div>
          {renderEditor()}
          {launchError && <p role="alert" className="px-1.5 text-xs text-[#B91C1C]">{launchError}</p>}
          {loading && <p role="status" className="px-1.5 text-xs text-[#666666]">正在打开项目列表…</p>}
          {loadError && (
            <div className="px-1.5 text-xs">
              <p role="alert" className="text-[#B91C1C]">{loadError}</p>
              <button type="button" className={projectTextButton} onClick={() => void refreshManagedProjects(true)}>重新打开列表</button>
            </div>
          )}
          {projects.filter((project) => !project.groupId || !groupIds.has(project.groupId)).map(renderProject)}
          {groups.map((group) => {
            const expanded = !collapsedGroups.includes(group.groupId)
            const GroupChevron = expanded ? ChevronDown : ChevronRight
            const editingGroup = editor?.id === group.groupId
            return (
              <div key={group.groupId}>
                <div className="group flex items-center rounded-lg pr-1 hover:bg-black/[0.045]">
                  <button type="button" aria-expanded={expanded} onClick={() => setCollapsedGroups((ids) => toggleId(ids, group.groupId))}
                    className="flex min-w-0 flex-1 items-center gap-1 px-1.5 py-1.5 text-left text-[13px] font-medium">
                    <GroupChevron aria-hidden="true" className="size-3 shrink-0" />
                    <span className="truncate">{group.name}</span>
                  </button>
                  <div className="flex opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                    <ProjectIconButton label="重命名分组" icon={Pencil} disabled={busy}
                      onClick={() => edit({ kind: 'renameGroup', id: group.groupId, value: group.name })} />
                    <ProjectIconButton label="删除分组" icon={Trash2} disabled={busy}
                      onClick={() => edit({ kind: 'deleteGroup', id: group.groupId })} />
                  </div>
                </div>
                {editingGroup && renderEditor(group.groupId)}
                {expanded && <div className="ml-3 border-l border-black/10 pl-0.5">
                  {projects.filter((project) => project.groupId === group.groupId).map(renderProject)}
                </div>}
              </div>
            )
          })}
        </>
      )}
    </section>
  )
}

export function ManagedSidebarNav({
  onCollapse,
  onNavigate,
  onPrefetchView,
  onOpenProjectDrawer
}: ManagedSidebarNavProps): React.JSX.Element {
  const activeView = useAppStoreKey('activeView')
  const chatActive = activeView === 'terminal'
  const [userSummary, setUserSummary] = React.useState(readStoredManagedUserSummary)
  useEffect(() => {
    const refresh = (): void => setUserSummary(readStoredManagedUserSummary())
    const unsubscribe = subscribeManagedUserSummary(refresh)
    refresh()
    return unsubscribe
  }, [])
  const seat = resolveFriendlySeatDisplay(userSummary)
  const liveStatus = useCollectionStatusStore((state) => state.status)
  const syncBadge = resolveLiveDataSyncBadgeState(userSummary, liveStatus)
  const syncing = syncBadge.tone === 'normal' && liveStatus?.overallStatus === 'collecting'
  const showOrange = syncBadge.tone === 'warning' || syncing
  const chatStore = useManagedChatStore()
  const dingtalkStore = useDingTalkStore()
  const dtConnected = dingtalkStore.connection.status === 'connected'
  const dingTalkStatusTone = dtConnected ? 'font-medium text-emerald-600' : 'text-[#8E8E8E]'

  useEffect(() => {
    if (!dingtalkStore.loaded && !dingtalkStore.checking) {
      void refreshDingTalkStatus()
    }
  }, [dingtalkStore.checking, dingtalkStore.loaded])

  function navigate(action: () => void): void {
    if (import.meta.env.VITE_ORCA_MANAGED === '1') {
      React.startTransition(action)
    } else {
      action()
    }
    onNavigate?.()
  }

  const navItems = [
    {
      label: '新对话',
      icon: MessageSquarePlus,
      selected: chatActive && !chatStore.activeSessionId,
      action: resetToNewManagedChat
    },
    {
      label: '模板广场',
      icon: Layers,
      prefetchView: 'skills',
      selected: activeView === 'skills',
      action: () => appStoreActions.setActiveView('skills')
    },
    {
      label: '定时早报',
      icon: CalendarClock,
      prefetchView: 'automations',
      selected: activeView === 'automations',
      action: () => appStoreActions.openAutomationsPage()
    },
    {
      label: '数据采集',
      icon: Database,
      prefetchView: 'artifacts',
      selected: activeView === 'artifacts',
      action: () => appStoreActions.setActiveView('artifacts')
    },
    {
      label: '钉钉连接',
      icon: DingTalkIcon,
      prefetchView: 'plugins',
      selected: activeView === 'plugins',
      action: () => appStoreActions.openPluginsPage(),
      status: dtConnected ? '已连接' : '未绑定'
    }
  ]
  const adminTier = resolveUiPlatformAdminTier(userSummary)
  const projects = useManagedProjectsStore((state) => state.projects)
  const sessionProjects = useManagedProjectsStore((state) => state.sessionProjects)
  const validProjectIds = new Set(projects.map(({ projectId }) => projectId))
  const sessionsByProject = new Map<string, ManagedChatSessionEntry[]>()
  const recentSessions = (chatStore.sessions ?? []).filter((session) => {
    const projectId = sessionProjects[session.sessionId]
    if (adminTier === 'ops_readonly' || !projectId || !validProjectIds.has(projectId)) {
      return true
    }
    const items = sessionsByProject.get(projectId) ?? []
    items.push(session)
    sessionsByProject.set(projectId, items)
    return false
  })
  if (adminTier !== 'ops_readonly') {
    navItems.push({
      label: '额度统计',
      icon: Gauge,
      prefetchView: 'activity',
      selected: activeView === 'activity',
      action: () => appStoreActions.setActiveView('activity')
    })
  }
  if (canManageUiTeamMembers(userSummary)) {
    navItems.push({
      label: '团队账号',
      icon: Users,
      prefetchView: 'space',
      selected: activeView === 'space',
      action: () => appStoreActions.setActiveView('space')
    })
  }
  if (adminTier !== null) {
    navItems.push({
      label: '平台运维',
      icon: ShieldCheck,
      prefetchView: 'settings',
      selected: activeView === 'settings',
      action: () => appStoreActions.setActiveView('settings')
    })
  }

  return (
    <div className="flex h-full min-h-0 w-[260px] flex-col bg-[#F9F9F9] text-[#0D0D0D]">
      <div className="flex min-h-14 shrink-0 items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <GuanlanSealLogo size={30} className="shrink-0 rounded-[8px]" />
          <div className="flex min-w-0 flex-col">
            <button
              type="button"
              data-workspace-board-dismiss=""
              onClick={() => navigate(resetToNewManagedChat)}
              className="flex items-baseline gap-1.5 text-left"
            >
              <span className="text-[14px] font-semibold leading-tight tracking-tight text-[#0D0D0D]">
                观澜
              </span>
              <span className="text-[12px] font-normal leading-tight text-[#666666]">经营参谋</span>
            </button>
            <button
              type="button"
              data-testid="sidebar-collection-status"
              data-workspace-board-dismiss=""
              title={syncBadge.detail}
              onMouseEnter={() => onPrefetchView?.('artifacts')}
              onFocus={() => onPrefetchView?.('artifacts')}
              onClick={() => navigate(() => appStoreActions.setActiveView('artifacts'))}
              className="flex min-w-0 items-center gap-1.5 text-left"
            >
              <span
                aria-hidden
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  showOrange ? 'bg-[#EA580C]' : 'bg-[#059669]',
                  syncing && 'animate-pulse motion-reduce:animate-none'
                )}
              />
              <span
                className={cn(
                  'truncate text-[11px] leading-4',
                  showOrange ? 'font-medium text-[#C2410C]' : 'text-[#059669]'
                )}
              >
                {syncing ? '数据同步中' : syncBadge.label}
              </span>
            </button>
          </div>
        </div>
        {onCollapse ? (
          <button
            type="button"
            aria-label="收起侧边栏"
            title="收起侧边栏"
            onClick={onCollapse}
            className={iconButtonClass}
          >
            <PanelLeftClose className="size-[18px]" />
          </button>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        <nav aria-label="主导航" className="flex flex-col gap-0.5">
          {navItems.map(({ label, icon: Icon, selected, action, status, prefetchView }) => (
            <button
              key={label}
              type="button"
              data-workspace-board-dismiss=""
              onMouseEnter={prefetchView ? () => onPrefetchView?.(prefetchView) : undefined}
              onFocus={prefetchView ? () => onPrefetchView?.(prefetchView) : undefined}
              onClick={() => navigate(action)}
              aria-current={selected ? 'page' : undefined}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors',
                selected
                  ? 'bg-black/[0.06] font-medium text-[#0D0D0D]'
                  : 'text-[#444444] hover:bg-black/[0.045]'
              )}
            >
              <Icon className="size-4 shrink-0" strokeWidth={1.75} />
              <span className="flex-1">{label}</span>
              {status ? (
                <span className={cn('shrink-0 text-[11px]', dingTalkStatusTone)}>{status}</span>
              ) : null}
            </button>
          ))}
        </nav>

        {adminTier !== 'ops_readonly' && (
          <ManagedSidebarProjectsSection
            sessionsByProject={sessionsByProject}
            activeSessionId={chatStore.activeSessionId}
            chatActive={chatActive}
            creating={chatStore.creating}
            onNavigate={navigate}
            onOpenProjectDrawer={onOpenProjectDrawer}
          />
        )}
        <ManagedChatHistorySection
          sessions={recentSessions}
          activeSessionId={chatStore.activeSessionId}
          chatActive={chatActive}
          onNavigate={navigate}
        />
      </div>

      <SidebarAccountQuotaCard
        userSummary={userSummary}
        seat={seat}
        showQuota={adminTier !== 'ops_readonly'}
        onOpenQuota={() => navigate(() => appStoreActions.setActiveView('activity'))}
      />
    </div>
  )
}
