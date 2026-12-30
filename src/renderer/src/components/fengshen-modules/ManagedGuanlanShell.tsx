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
import { PanelLeftOpen } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { cn } from '@/lib/class-names'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { RecoverableRenderErrorBoundary } from '../error-boundaries/RecoverableRenderErrorBoundary'
import {
  ManagedSidebarNav,
  canManageUiTeamMembers,
  resolveUiPlatformAdminTier
} from './ManagedSidebarNav'
import { refreshManagedChatHistory } from './managed-chat-store'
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
    void refreshManagedChatHistory()
  }, [])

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
    if (typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(run, { timeout: 600 })
      return () => window.cancelIdleCallback?.(idleId)
    }
    const timerId = window.setTimeout(run, 200)
    return () => window.clearTimeout(timerId)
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
    </div>
  )
}
