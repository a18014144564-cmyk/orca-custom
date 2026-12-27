import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { PanelLeftOpen } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { cn } from '@/lib/class-names'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { RecoverableRenderErrorBoundary } from '../error-boundaries/RecoverableRenderErrorBoundary'
import { GuanlanSealLogo } from './GuanlanBrand'
import { ManagedSidebarNav } from './ManagedSidebarNav'
import { refreshManagedChatHistory } from './managed-chat-store'
import {
  refreshGlobalCollectionStatus,
  resolveLiveDataSyncBadgeState,
  useCollectionStatusStore,
  type LiveDataSyncBadgeState
} from './collection-status-store'
import { readStoredManagedUserSummary } from './types'

const FengshenModulesPage = lazy(() => import('./FengshenModulesPage'))
const FengshenCronPage = lazy(() => import('./FengshenCronPage'))
const FengshenDingTalkPage = lazy(() => import('./FengshenDingTalkPage'))
const FengshenCollectionPage = lazy(() => import('./FengshenCollectionPage'))
const ManagedAdvisorChatSurface = lazy(() => import('./ManagedAdvisorChatSurface'))

const DESKTOP_QUERY = '(min-width: 768px)'

function subscribeToDesktopViewport(onChange: () => void): () => void {
  const viewport = window.matchMedia(DESKTOP_QUERY)
  viewport.addEventListener('change', onChange)
  return () => viewport.removeEventListener('change', onChange)
}

function isDesktopViewport(): boolean {
  return window.matchMedia(DESKTOP_QUERY).matches
}

function ManagedDataSyncBadge({ state }: { state: LiveDataSyncBadgeState }): React.JSX.Element {
  const detailsRef = useRef<HTMLDetailsElement>(null)
  const tone = state.tone

  useEffect(() => {
    if (tone !== 'normal') {
      return
    }
    function handleOutsidePress(event: PointerEvent): void {
      const details = detailsRef.current
      if (details?.open && event.target instanceof Node && !details.contains(event.target)) {
        details.open = false
      }
    }
    document.addEventListener('pointerdown', handleOutsidePress, true)
    return () => document.removeEventListener('pointerdown', handleOutsidePress, true)
  }, [tone])

  function openCollection(): void {
    if (detailsRef.current) {
      detailsRef.current.open = false
    }
    appStoreActions.setActiveView('artifacts')
  }

  if (tone === 'warning') {
    const badgeClass =
      'flex min-w-0 items-center gap-1.5 rounded-full bg-[#E85D1F]/10 px-3 py-1 text-xs leading-4 font-medium text-[#E85D1F] transition-colors hover:bg-[#E85D1F]/15'
    const contents = (
      <>
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
        <span className="min-w-0">{state.label}</span>
      </>
    )
    return state.openCollectionInApp ? (
      <button type="button" title={state.detail} className={badgeClass} onClick={openCollection}>
        {contents}
      </button>
    ) : (
      <a
        href={state.actionHref}
        target="_blank"
        rel="noopener noreferrer"
        title={state.detail}
        className={badgeClass}
      >
        {contents}
      </a>
    )
  }

  const actionClass =
    'mt-2 inline-block rounded-md py-0.5 font-medium text-[#0D0D0D] underline underline-offset-2 hover:text-[#666666]'

  return (
    <details
      ref={detailsRef}
      className="relative min-w-0"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && event.currentTarget.open) {
          event.currentTarget.open = false
          event.currentTarget.querySelector('summary')?.focus()
        }
      }}
    >
      <summary className="flex min-w-0 cursor-pointer list-none items-center gap-1.5 rounded-full px-2.5 py-1 text-xs text-[#666666] transition-colors hover:bg-black/[0.04] [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
        <span className="truncate">{state.label}</span>
      </summary>
      <div className="absolute right-0 top-full mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-black/[0.08] bg-white p-3 text-xs leading-5 shadow-[0_4px_20px_rgba(0,0,0,0.08)]">
        <p className="text-[#666666]">{state.detail}</p>
        {state.openCollectionInApp ? (
          <button type="button" className={actionClass} onClick={openCollection}>
            {state.actionLabel}
          </button>
        ) : (
          <a
            href={state.actionHref}
            target="_blank"
            rel="noopener noreferrer"
            className={actionClass}
          >
            {state.actionLabel}
          </a>
        )}
      </div>
    </details>
  )
}

export default function ManagedGuanlanShell(): React.JSX.Element {
  const activeView = useAppStoreKey('activeView')
  const userSummary = useMemo(() => readStoredManagedUserSummary(), [])
  const liveStatus = useCollectionStatusStore((state) => state.status)
  const syncBadge = resolveLiveDataSyncBadgeState(userSummary, liveStatus)
  const isDesktop = useSyncExternalStore(subscribeToDesktopViewport, isDesktopViewport, () => false)
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true)
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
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

  let page = <ManagedAdvisorChatSurface />
  switch (activeView) {
    case 'skills':
      page = <FengshenModulesPage />
      break
    case 'automations':
      page = <FengshenCronPage />
      break
    case 'plugins':
      page = <FengshenDingTalkPage />
      break
    case 'artifacts':
      page = <FengshenCollectionPage />
      break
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
        <ManagedSidebarNav onCollapse={collapseSidebar} onNavigate={closeMobileDrawer} />
      </div>

      <div inert={drawerOpen} className="flex min-w-0 flex-1 flex-col bg-[#FFFFFF]">
        <header className="relative z-10 flex h-14 shrink-0 items-center justify-between gap-2 bg-[#FFFFFF] px-3 sm:px-4">
          <div className="flex shrink-0 items-center gap-2">
            {!sidebarOpen ? (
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
            ) : null}
            <GuanlanSealLogo size={22} className="shrink-0 rounded-[6px]" />
            <div className="flex items-baseline gap-1.5">
              <span className="text-[14px] font-semibold tracking-tight text-[#0D0D0D]">观澜</span>
              <span className="text-[13px] font-normal text-[#666666]">经营参谋</span>
            </div>
          </div>
          <ManagedDataSyncBadge state={syncBadge} />
        </header>

        <main className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden bg-[#FFFFFF]">
          <RecoverableRenderErrorBoundary
            boundaryId={`managed.page.${activeView}`}
            surface="page"
            resetKey={activeView}
            title="页面暂时无法打开"
            description="请重试，或从侧边栏切换到其他页面。"
          >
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
              {page}
            </Suspense>
          </RecoverableRenderErrorBoundary>
        </main>
      </div>
    </div>
  )
}
