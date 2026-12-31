import {
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { Folder, PanelLeftOpen } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { cn } from '@/lib/class-names'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { RecoverableRenderErrorBoundary } from '../error-boundaries/RecoverableRenderErrorBoundary'
import {
  ManagedSidebarNav,
  canManageUiTeamMembers,
  resolveUiPlatformAdminTier
} from './ManagedSidebarNav'
import * as managedChat from './managed-chat-store'
import {
  openManagedProjectDrawer,
  refreshManagedProjects,
  useManagedProjectsStore
} from './managed-projects-store'
import { refreshGlobalCollectionStatus } from './collection-status-store'
import * as fengshenRpc from './fengshen-rpc-client'
import { readStoredManagedUserSummary, type ManagedUserSummary } from './types'
import { subscribeManagedUserSummary, writeStoredManagedUserSummary } from './types-helpers'

const loadFengshenModulesPage = () => import('./FengshenModulesPage')
const loadFengshenCronPage = () => import('./FengshenCronPage')
const loadFengshenDingTalkPage = () => import('./FengshenDingTalkPage')
const loadFengshenCollectionPage = () => import('./FengshenCollectionPage')
const loadUsageQuotaPage = () => import('./UsageQuotaPage')
const loadPlatformAdminPage = () => import('./PlatformAdminPage')
const loadTeamMembersPage = () => import('./TeamMembersPage')

const FengshenModulesPage = lazy(loadFengshenModulesPage)
const FengshenCronPage = lazy(loadFengshenCronPage)
const FengshenDingTalkPage = lazy(loadFengshenDingTalkPage)
const FengshenCollectionPage = lazy(loadFengshenCollectionPage)
const ManagedAdvisorChatSurface = lazy(() => import('./ManagedAdvisorChatSurface'))
const PlatformAdminPage = lazy(loadPlatformAdminPage)
const UsageQuotaPage = lazy(loadUsageQuotaPage)
const TeamMembersPage = lazy(loadTeamMembersPage)
const ManagedProjectDrawer = lazy(() => import('./ManagedProjectDrawer'))

function subscribeToChat(onChange: () => void): () => void {
  try {
    return managedChat.subscribeManagedChatStore(onChange)
  } catch {
    return () => {}
  }
}

function readActiveSessionId(): string | null {
  try {
    return managedChat.getManagedChatStoreSnapshot().activeSessionId
  } catch {
    return null
  }
}

const sidebarViewLoaders = new Map<string, () => Promise<unknown>>([
  ['skills', loadFengshenModulesPage],
  ['automations', loadFengshenCronPage],
  ['plugins', loadFengshenDingTalkPage],
  ['artifacts', loadFengshenCollectionPage],
  ['activity', loadUsageQuotaPage],
  ['space', loadTeamMembersPage],
  ['settings', loadPlatformAdminPage]
])
const prefetchedViews = new Set<string>()

export function prefetchManagedSidebarView(view: string): void {
  if (
    import.meta.env.VITE_ORCA_MANAGED !== '1' ||
    prefetchedViews.has(view) ||
    (view === 'space' && !canOpenTeamMembers()) ||
    (view === 'settings' && readManagedAdminTier() !== 'superadmin')
  ) {
    return
  }
  const load = sidebarViewLoaders.get(view)
  if (load) {
    prefetchedViews.add(view)
    void load().catch(() => {})
  }
}

export function resetManagedShellPrefetchForTest(): void {
  prefetchedViews.clear()
}

const DESKTOP_QUERY = '(min-width: 768px)'

function subscribeToDesktopViewport(onChange: () => void): () => void {
  const viewport = window.matchMedia(DESKTOP_QUERY)
  viewport.addEventListener('change', onChange)
  return () => viewport.removeEventListener('change', onChange)
}

function isDesktopViewport(): boolean {
  return window.matchMedia(DESKTOP_QUERY).matches
}

function readManagedAdminTier(user = readStoredManagedUserSummary()) {
  let resolveTier: typeof resolveUiPlatformAdminTier
  try {
    resolveTier = resolveUiPlatformAdminTier
  } catch {
    return null
  }
  return typeof resolveTier === 'function' ? resolveTier(user) : null
}

function canOpenTeamMembers(user: ManagedUserSummary = readStoredManagedUserSummary()): boolean {
  try {
    return canManageUiTeamMembers(user)
  } catch {
    return false
  }
}

export default function ManagedGuanlanShell(): React.JSX.Element {
  const activeView = useAppStoreKey('activeView')
  const deferredView = useDeferredValue(
    import.meta.env.VITE_ORCA_MANAGED === '1' ? activeView : null
  )
  const pageView = deferredView ?? activeView
  const isDesktop = useSyncExternalStore(subscribeToDesktopViewport, isDesktopViewport, () => false)
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [userSummary, setUserSummary] = useState(readStoredManagedUserSummary)
  const adminTier = readManagedAdminTier(userSummary)
  const canManageTeam = canOpenTeamMembers(userSummary)
  const activeSessionId = useSyncExternalStore(subscribeToChat, readActiveSessionId, () => null)
  const activeProject = useManagedProjectsStore(({ projects, sessionProjects }) =>
    pageView === 'terminal' && adminTier !== 'ops_readonly' && activeSessionId
      ? projects.find((project) => project.projectId === sessionProjects[activeSessionId])
      : undefined
  )
  const drawerProject = useManagedProjectsStore(({ projects, activeDrawerProjectId }) =>
    adminTier !== 'ops_readonly' && activeDrawerProjectId
      ? projects.find((project) => project.projectId === activeDrawerProjectId)
      : undefined
  )
  const [projectLaunchErrorId, setProjectLaunchErrorId] = useState<string | null>(null)
  const closeProjectDrawer = useCallback(() => openManagedProjectDrawer(null), [])
  const launchingProject = useRef(false)
  const [projectLaunching, setProjectLaunching] = useState(false)
  const sidebarOpen = isDesktop && desktopSidebarOpen
  const drawerOpen = !isDesktop && mobileDrawerOpen
  const sidebarVisible = sidebarOpen || drawerOpen
  const sidebarId = useId()
  const sidebarRef = useRef<HTMLDivElement>(null)
  const expandButtonRef = useRef<HTMLButtonElement>(null)
  const focusAfterToggle = useRef(false)

  if (isDesktop && mobileDrawerOpen) {
    setMobileDrawerOpen(false)
  }

  const closeMobileDrawer = useCallback(() => {
    if (drawerOpen) {
      focusAfterToggle.current = true
      setMobileDrawerOpen(false)
    }
  }, [drawerOpen])

  function collapseSidebar(): void {
    if (isDesktop) {
      focusAfterToggle.current = true
      setDesktopSidebarOpen(false)
    } else {
      closeMobileDrawer()
    }
  }

  function expandSidebar(): void {
    focusAfterToggle.current = true
    if (isDesktop) {
      setDesktopSidebarOpen(true)
    } else {
      setMobileDrawerOpen(true)
    }
  }

  useEffect(() => {
    let ignoreRefresh = false
    const unsubscribe = subscribeManagedUserSummary(() => {
      ignoreRefresh = true
      setUserSummary(readStoredManagedUserSummary())
    })
    setUserSummary(readStoredManagedUserSummary())
    void Promise.resolve()
      .then(() => (ignoreRefresh ? undefined : fengshenRpc.fetchFengshenAuthMe()))
      .then((fresh) => {
        if (!ignoreRefresh && fresh && typeof fresh === 'object' && (fresh.user_id || fresh.username)) {
          writeStoredManagedUserSummary(fresh)
        }
      })
      .catch(() => {})
    return () => {
      ignoreRefresh = true
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    try {
      void managedChat.refreshManagedChatHistory()?.catch(() => {})
    } catch {
      return
    }
  }, [])

  useEffect(() => {
    if (adminTier !== 'ops_readonly') {
      void refreshManagedProjects()
    }
  }, [adminTier])

  async function launchProjectChat(projectId: string, name: string): Promise<void> {
    if (launchingProject.current) {
      return
    }
    launchingProject.current = true
    setProjectLaunching(true)
    setProjectLaunchErrorId(null)
    try {
      const session = await managedChat.startNewManagedAdvisorChat({
        projectId,
        title: `${name} · 新对话`
      })
      if (!session) {
        setProjectLaunchErrorId(projectId)
      }
    } catch {
      setProjectLaunchErrorId(projectId)
    } finally {
      launchingProject.current = false
      setProjectLaunching(false)
    }
  }

  useEffect(() => {
    void refreshGlobalCollectionStatus()
  }, [])

  useEffect(() => {
    if (focusAfterToggle.current) {
      focusAfterToggle.current = false
      if (sidebarVisible) {
        sidebarRef.current?.focus()
      } else {
        expandButtonRef.current?.focus()
      }
    }
  }, [sidebarVisible])

  useEffect(() => {
    if (!drawerOpen) {
      return
    }
    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        closeMobileDrawer()
      }
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [closeMobileDrawer, drawerOpen])

  useEffect(() => {
    if (import.meta.env.VITE_ORCA_MANAGED !== '1') {
      return
    }
    const connection =
      typeof navigator !== 'undefined' && 'connection' in navigator ? navigator.connection : null
    if (
      connection &&
      typeof connection === 'object' &&
      'saveData' in connection &&
      connection.saveData === true
    ) {
      return
    }
    const run = (): void => {
      prefetchManagedSidebarView('skills')
      prefetchManagedSidebarView('automations')
      prefetchManagedSidebarView('plugins')
      prefetchManagedSidebarView('artifacts')
      if (adminTier !== 'ops_readonly') {
        prefetchManagedSidebarView('activity')
      }
      if (canManageTeam) {
        prefetchManagedSidebarView('space')
      }
      if (adminTier === 'superadmin') {
        prefetchManagedSidebarView('settings')
      }
    }
    let idleId: number | undefined
    const timerId = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(run, { timeout: 4000 })
      } else {
        run()
      }
    }, 8000)
    return () => {
      window.clearTimeout(timerId)
      if (idleId !== undefined) {
        window.cancelIdleCallback?.(idleId)
      }
    }
  }, [adminTier, canManageTeam])

  let page = <ManagedAdvisorChatSurface />
  if (pageView === 'settings' && adminTier !== null) {
    page = <PlatformAdminPage />
  } else if (pageView === 'skills') {
    page = <FengshenModulesPage />
  } else if (pageView === 'automations') {
    page = <FengshenCronPage />
  } else if (pageView === 'plugins') {
    page = <FengshenDingTalkPage />
  } else if (pageView === 'artifacts') {
    page = <FengshenCollectionPage />
  } else if (pageView === 'activity' && adminTier !== 'ops_readonly') {
    page = <UsageQuotaPage />
  } else if (pageView === 'space' && canManageTeam) {
    page = <TeamMembersPage />
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#FFFFFF] text-[#0D0D0D] [color-scheme:light]">
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭侧边栏"
        inert={!drawerOpen}
        onClick={closeMobileDrawer}
        className={cn(
          'fixed inset-0 z-40 bg-black/25 transition-opacity duration-200 motion-reduce:transition-none md:hidden',
          drawerOpen ? 'opacity-100' : 'pointer-events-none opacity-0'
        )}
      />
      <div
        ref={sidebarRef}
        id={sidebarId}
        role={drawerOpen ? 'dialog' : 'complementary'}
        aria-modal={drawerOpen || undefined}
        aria-label="观澜侧边栏"
        tabIndex={-1}
        inert={!sidebarVisible}
        className={cn(
          'fixed inset-y-0 left-0 z-50 w-[260px] shrink-0 overflow-hidden bg-[#F9F9F9] outline-none transition-transform duration-200 ease-out md:static md:z-auto md:translate-x-0 md:transition-[width] motion-reduce:transition-none',
          drawerOpen ? 'translate-x-0' : '-translate-x-full',
          sidebarOpen ? 'md:w-[260px] md:border-r md:border-black/[0.06]' : 'md:w-0'
        )}
      >
        <ManagedSidebarNav
          onCollapse={collapseSidebar}
          onNavigate={closeMobileDrawer}
          onPrefetchView={prefetchManagedSidebarView}
        />
      </div>

      <div inert={drawerOpen} className="flex min-w-0 flex-1 flex-col bg-[#FFFFFF]">
        {!sidebarOpen ? (
          <header className="relative z-10 flex h-12 shrink-0 items-center bg-[#FFFFFF] px-3 sm:px-4">
            <button
              ref={expandButtonRef}
              type="button"
              aria-label="展开侧边栏"
              title="展开侧边栏"
              aria-controls={sidebarId}
              aria-expanded={drawerOpen}
              onClick={expandSidebar}
              className="flex size-8 items-center justify-center rounded-lg text-[#555555] transition-colors hover:bg-black/[0.06]"
            >
              <PanelLeftOpen className="size-[18px]" />
            </button>
          </header>
        ) : null}

        {activeProject && (
          <section aria-label="当前项目" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-black/[0.06] bg-white px-3 py-2 sm:px-4">
            <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
              <Folder aria-hidden="true" className="size-4 shrink-0 text-[#EA580C]" />
              <strong className="truncate font-medium">{activeProject.name}</strong>
              <span className="shrink-0 rounded-full bg-[#F9F9F9] px-2 py-0.5 text-xs text-[#666666]">
                {activeProject.fileCount ?? 0} 份资料
              </span>
            </div>
            <div className="flex gap-1 text-xs text-[#444444]">
              <button type="button" className="rounded-lg px-2 py-1.5 hover:bg-black/[0.06]"
                onClick={() => openManagedProjectDrawer(activeProject.projectId)}>项目资料与要求</button>
              <button type="button" className="rounded-lg px-2 py-1.5 hover:bg-black/[0.06] disabled:opacity-50" disabled={projectLaunching}
                onClick={() => void launchProjectChat(activeProject.projectId, activeProject.name)}>项目内新对话</button>
            </div>
            {projectLaunchErrorId === activeProject.projectId && (
              <p role="alert" className="w-full text-xs text-[#B91C1C]">未能打开项目内对话，请稍后重试。</p>
            )}
          </section>
        )}

        <main className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FFFFFF]">
          <Suspense
            fallback={
              <div
                role="status"
                className="flex flex-1 items-center justify-center text-xs text-[#666666]"
              >
                正在打开页面…
              </div>
            }
          >
            <RecoverableRenderErrorBoundary
              boundaryId={`managed.page.${pageView}`}
              surface="page"
              resetKey={pageView}
              title="页面暂时无法打开"
              description="请重试，或从侧边栏切换到其他页面。"
            >
              {page}
            </RecoverableRenderErrorBoundary>
          </Suspense>
        </main>
      </div>
      {drawerProject && (
        <Suspense fallback={null}>
          <RecoverableRenderErrorBoundary
            boundaryId="managed.project-drawer"
            surface="page"
            resetKey={drawerProject.projectId}
            title="暂时无法打开项目资料与要求"
            description="请关闭后再试。"
          >
            <ManagedProjectDrawer
              key={drawerProject.projectId}
              project={drawerProject}
              onClose={closeProjectDrawer}
            />
          </RecoverableRenderErrorBoundary>
        </Suspense>
      )}
    </div>
  )
}
