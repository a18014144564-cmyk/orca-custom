import { Suspense, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useTranslate } from '@/i18n/use-translate'
import { RecoverableRenderErrorBoundary } from '../components/error-boundaries/RecoverableRenderErrorBoundary'

const DispatchPage = lazy(() => import('../components/dispatch/DispatchPage'))

/**
 * Keeps DispatchPage (and its Gemini Chromium webview) mounted after first visit so view switches
 * never kill streaming responses. Uses opacity-0/absolute/inert instead of display:none so the
 * compositor keeps updating background streams.
 */
export function DispatchRetainedHost({
  isVisible
}: {
  isVisible: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [hasOpened, setHasOpened] = useState(isVisible)
  if (isVisible && !hasOpened) {
    setHasOpened(true)
  }
  if (!hasOpened) {
    return null
  }

  return (
    <div
      className={
        isVisible
          ? 'flex min-h-0 min-w-0 flex-1 flex-col'
          : 'pointer-events-none absolute inset-0 flex opacity-0'
      }
      inert={!isVisible}
      aria-hidden={!isVisible}
      data-dispatch-retained-host=""
    >
      <Suspense fallback={null}>
        <RecoverableRenderErrorBoundary
          boundaryId="page.dispatch"
          surface="page"
          resetKey="dispatch"
          title={t('auto.App.b7a714db1e', 'This page hit an error.')}
          description={t(
            'auto.App.03a14f6b5b',
            'Retry the page or navigate to another Orca surface.'
          )}
        >
          <DispatchPage isVisible={isVisible} />
        </RecoverableRenderErrorBoundary>
      </Suspense>
    </div>
  )
}
