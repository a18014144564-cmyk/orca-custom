import '../assets/renderer.css'

import { Suspense, useCallback, useEffect, useMemo, useState, type ComponentProps } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import ReactDOM from 'react-dom/client'
import ManagedWebLogin from './pairing/ManagedWebLogin'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import {
  clearStoredStandalonePlatformAdmin,
  probeStandalonePlatformAdminSession,
  readStoredStandalonePlatformAdmin,
  STANDALONE_PLATFORM_ADMIN_EXPIRED_NOTICE,
  STANDALONE_PLATFORM_ADMIN_TITLE,
  subscribeStandalonePlatformAdmin,
  writeStoredStandalonePlatformAdmin
} from '../components/fengshen-modules/standalonePlatformAdminClient'
import { installManagedWebPwa, syncManagedWebDocumentTitle } from './pwa/managed-web-pwa'
import { RecoverableRenderErrorBoundary } from '../components/error-boundaries/RecoverableRenderErrorBoundary'
import {
  clearPairingInputFromAddressBar,
  decideWebPairingStartup,
  readPairingInputFromLocation
} from './pairing/web-pairing'
import {
  createStoredWebRuntimeEnvironment,
  readStoredWebRuntimeEnvironment,
  saveStoredWebRuntimeEnvironment
} from './pairing/web-runtime-environment'
import { initWebDeviceKeySupport } from './runtime/security/web-device-key-support'
import { startWebPresenceReporter } from './runtime/client/web-presence-reporter'
import {
  MANAGED_AUTH_NOTICE_STORAGE_KEY,
  pairingRevisionOf,
  readKeylessPairingRevision
} from './runtime/client/web-runtime-session'
import { useTranslate } from '@/i18n/use-translate'
import { installOsFileDropCancellationGuard } from '../lib/files/drop/os-file-drop-cancellation-guard'
import { installBodyOverlayAttributes } from '../lib/overlay-interaction/body-overlay-attributes'
import { installAppKeyboardRouter } from '../lib/keyboard/app-keyboard-router'

const disposeOsFileDropGuard = installOsFileDropCancellationGuard()
import.meta.hot?.dispose(disposeOsFileDropGuard)
const disposeBodyOverlayAttributes = installBodyOverlayAttributes()
import.meta.hot?.dispose(disposeBodyOverlayAttributes)
installAppKeyboardRouter()
const stopWebPresenceReporter = startWebPresenceReporter()
import.meta.hot?.dispose(stopWebPresenceReporter)
// Nginx serves /orca/ directly via index without /web-index.html in pathname.
;(window as { __ORCA_WEB_CLIENT__?: boolean }).__ORCA_WEB_CLIENT__ = true
installManagedWebPwa()
const WebConnect = lazy(async () => {
  const [{ I18nProvider }, { default: Connect }] = await Promise.all([
    import('../i18n/I18nProvider'),
    import('./pairing/WebConnect')
  ])
  return {
    default: function LocalizedWebConnect(props: ComponentProps<typeof Connect>) {
      return (
        <I18nProvider>
          <Connect {...props} />
        </I18nProvider>
      )
    }
  }
})
const StandalonePlatformAdminShell = lazy(
  () => import('../components/fengshen-modules/StandalonePlatformAdminShell')
)
let webPreloadInstalled = false
const ManagedReadyApp = lazy(async () => {
  if (import.meta.env.VITE_ORCA_MANAGED === '1') {
    const [preloadModule, { default: ManagedApp }] = await Promise.all([
      import('./web-preload-api'),
      import('./ManagedApp')
    ])
    if (!webPreloadInstalled) {
      preloadModule.installWebPreloadApi()
      webPreloadInstalled = true
    }
    return { default: ManagedApp }
  }
  const [preloadModule, { I18nProvider }, { default: App }, { WebPairingSecurityNotice }] =
    await Promise.all([
      import('./web-preload-api'),
      import('../i18n/I18nProvider'),
      import('../App'),
      import('./pairing/WebPairingSecurityNotice')
    ])
  if (!webPreloadInstalled) {
    preloadModule.installWebPreloadApi()
    webPreloadInstalled = true
  }
  return {
    default: function LocalizedReadyApp() {
      return (
        <I18nProvider>
          <App />
          <WebPairingSecurityNotice />
        </I18nProvider>
      )
    }
  }
})

type WebRootProps = {
  /** Revision of the saved pairing whose sign-in key was gone at page load; a newer pairing is usable. */
  keylessPairingRevision: number | null
}

function WebRoot({ keylessPairingRevision }: WebRootProps): React.JSX.Element {
  const initialPairingInput = useMemo(() => readPairingInputFromLocation(window.location), [])
  // Why: current runtime links carry scope metadata. Runtime-scope offers keep
  // the instant save path; mobile/legacy-unknown offers must be shown/probed.
  const startupDecision = useMemo(() => {
    const decision = decideWebPairingStartup({
      initialPairingInput,
      storedEnvironment: readStoredWebRuntimeEnvironment()
    })
    if (
      decision.kind === 'auto-save-runtime-offer' ||
      decision.kind === 'confirm-replace-saved-server' ||
      (decision.kind === 'show-connect' && decision.initialPairingInput !== null)
    ) {
      clearPairingInputFromAddressBar()
    }
    return decision
  }, [initialPairingInput])
  const [hasEnvironment, setHasEnvironment] = useState(() => {
    if (startupDecision.kind === 'auto-save-runtime-offer') {
      saveStoredWebRuntimeEnvironment(
        createStoredWebRuntimeEnvironment({
          name: isManagedWebClient() ? '观澜 · 经营参谋' : 'Orca Server',
          offer: startupDecision.offer,
          previousEnvironment: readStoredWebRuntimeEnvironment()
        })
      )
      return true
    }
    // Why keep it stored: re-pairing reuses its id, which this browser's saved sessions are keyed by.
    const stored = readStoredWebRuntimeEnvironment()
    return (
      startupDecision.kind === 'use-stored-environment' &&
      stored !== null &&
      pairingRevisionOf(stored) !== keylessPairingRevision
    )
  })

  const standaloneEnabled = isManagedWebClient() && !hasEnvironment
  const [standaloneUser, setStandaloneUser] = useState(() =>
    standaloneEnabled ? readStoredStandalonePlatformAdmin() : null
  )
  const onStandaloneLoggedOut = useCallback((notice?: string) => {
    if (notice) {
      try {
        window.sessionStorage.setItem(MANAGED_AUTH_NOTICE_STORAGE_KEY, notice)
      } catch {
        /* ignore */
      }
    }
    clearStoredStandalonePlatformAdmin()
    setStandaloneUser(null)
  }, [])

  useEffect(() => {
    if (!standaloneEnabled) return
    let probeCurrent = true
    const hadStandaloneUser = readStoredStandalonePlatformAdmin() !== null
    if (hadStandaloneUser) syncManagedWebDocumentTitle(STANDALONE_PLATFORM_ADMIN_TITLE)
    const unsubscribe = subscribeStandalonePlatformAdmin((user) => {
      probeCurrent = false
      if (user) syncManagedWebDocumentTitle(STANDALONE_PLATFORM_ADMIN_TITLE)
      else if (document.title.includes(STANDALONE_PLATFORM_ADMIN_TITLE)) {
        syncManagedWebDocumentTitle('观澜 · 经营参谋')
      }
      setStandaloneUser(user)
    })
    void probeStandalonePlatformAdminSession().then((result) => {
      if (!probeCurrent) return
      if (result.status === 'active') {
        writeStoredStandalonePlatformAdmin(result.user)
      } else if (result.status === 'unauthorized') {
        onStandaloneLoggedOut(hadStandaloneUser ? STANDALONE_PLATFORM_ADMIN_EXPIRED_NOTICE : undefined)
      }
    })
    return () => {
      probeCurrent = false
      unsubscribe()
    }
  }, [standaloneEnabled, onStandaloneLoggedOut])

  if (!hasEnvironment) {
    if (standaloneEnabled && standaloneUser) {
      return (
        <Suspense fallback={<div className="min-h-dvh bg-background" />}>
          <StandalonePlatformAdminShell user={standaloneUser} onLoggedOut={onStandaloneLoggedOut} />
        </Suspense>
      )
    }
    if (standaloneEnabled && startupDecision.kind !== 'confirm-replace-saved-server') {
      return (
        <ManagedWebLogin
          onConnected={() => setHasEnvironment(true)}
          onStandaloneAdminConnected={setStandaloneUser}
        />
      )
    }
    return (
      <Suspense fallback={<div className="min-h-dvh bg-background" />}>
        <WebConnect
          initialPairingInput={
            startupDecision.kind === 'show-connect' ||
            startupDecision.kind === 'confirm-replace-saved-server'
              ? startupDecision.initialPairingInput
              : null
          }
          confirmReplacingSavedServer={startupDecision.kind === 'confirm-replace-saved-server'}
          onConnected={() => setHasEnvironment(true)}
        />
      </Suspense>
    )
  }

  return (
    <Suspense fallback={<div className="min-h-dvh bg-background" />}>
      <ManagedReadyApp />
    </Suspense>
  )
}

function WebRootBoundary(props: WebRootProps): React.JSX.Element {
  const t = useTranslate()
  const managed = isManagedWebClient()
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="web.root"
      surface="web-root"
      title={
        managed
          ? '观澜 · 经营参谋界面遇到临时异常'
          : t('app.recoverableError.webTitle', 'Orca web hit a renderer error.')
      }
      description={
        managed
          ? '请点击重试恢复当前参谋会话，或刷新页面重新进入。'
          : t(
              'app.recoverableError.webDescription',
              'Retry the web client or reconnect to the paired runtime.'
            )
      }
    >
      <WebRoot {...props} />
    </RecoverableRenderErrorBoundary>
  )
}

// Why await: where a new pairing may be stored depends on what this browser can keep secret.
void initWebDeviceKeySupport()
  .then(readKeylessPairingRevision)
  .catch((error: unknown) => {
    console.warn('[web] Device key probe failed', error)
    return null
  })
  .then((keylessPairingRevision) => {
    ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
      <WebRootBoundary keylessPairingRevision={keylessPairingRevision} />
    )
  })
