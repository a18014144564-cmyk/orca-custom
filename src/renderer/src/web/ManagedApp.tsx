import { useEffect, type PropsWithChildren } from 'react'
import { createPortal } from 'react-dom'
import { Toaster } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useRadixBodyPointerEventsRecovery } from '../app-shell/useRadixBodyPointerEventsRecovery'
import { RecoverableRenderErrorBoundary } from '../components/error-boundaries/RecoverableRenderErrorBoundary'
import ManagedGuanlanShell from '../components/fengshen-modules/ManagedGuanlanShell'
import {
  getUiLanguageTag,
  i18n,
  loadRendererUiLanguage,
  RendererLanguageLoadError
} from '../i18n/i18n'
import { initializeLanguageDetection, useLanguageReadiness } from '../i18n/language-readiness'
import { TranslationScopeProvider } from '../i18n/translation-scope-provider'

async function activateManagedLanguage(locale: 'zh' | 'en'): Promise<void> {
  try {
    await loadRendererUiLanguage(locale)
  } catch (error) {
    if (!(error instanceof RendererLanguageLoadError)) {
      throw error
    }
    await error.completion
  }
  await i18n.changeLanguage(locale)
  document.documentElement.lang = getUiLanguageTag()
  useLanguageReadiness.setState({ ready: true, error: false, loading: false })
}

function ManagedI18nProvider({ children }: PropsWithChildren): React.JSX.Element {
  useEffect(() => {
    async function initialize(): Promise<void> {
      try {
        await initializeLanguageDetection()
        await activateManagedLanguage('zh')
      } catch {
        await activateManagedLanguage('en')
      }
    }

    void initialize().catch(() => {
      useLanguageReadiness.setState({ ready: false, error: true, loading: false })
    })
  }, [])

  return <TranslationScopeProvider>{children}</TranslationScopeProvider>
}

export default function ManagedApp(): React.JSX.Element {
  useRadixBodyPointerEventsRecovery()

  return (
    <ManagedI18nProvider>
      <TooltipProvider>
        <RecoverableRenderErrorBoundary
          boundaryId="managed.workspace-shell"
          surface="workspace-shell"
          resetKey="guanlan"
          title="暂时无法打开观澜"
          description="请重试，或刷新页面。"
        >
          <ManagedGuanlanShell />
        </RecoverableRenderErrorBoundary>
        {createPortal(
          <Toaster theme="light" closeButton toastOptions={{ className: 'font-sans text-sm' }} />,
          document.body
        )}
      </TooltipProvider>
    </ManagedI18nProvider>
  )
}
