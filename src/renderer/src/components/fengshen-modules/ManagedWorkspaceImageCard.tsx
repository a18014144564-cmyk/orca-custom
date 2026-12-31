import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Download, RefreshCw, ZoomIn } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import {
  describeWorkspaceImageError,
  downloadWorkspaceImageFile,
  getCachedWorkspaceImageAsset,
  loadWorkspaceImageAsset,
  normalizeManagedWorkspaceImagePath,
  releaseWorkspaceImageAsset,
  retainWorkspaceImageAsset,
  sanitizeWorkspaceImageCaption,
  type LoadedWorkspaceImage
} from './workspace-image-client'

const ManagedWorkspaceImageLightbox = lazy(() => import('./ManagedWorkspaceImageLightbox'))

type ManagedWorkspaceImageCardProps = {
  workspacePath: string
  alt?: string
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; asset: LoadedWorkspaceImage }
  | { status: 'error'; message: string }

function useNearViewport(
  placeholderRef: React.RefObject<HTMLSpanElement | null>,
  immediate: boolean
): boolean {
  const [nearViewport, setNearViewport] = useState(
    () => immediate || typeof IntersectionObserver !== 'function'
  )

  useEffect(() => {
    if (nearViewport) {
      return
    }
    const element = placeholderRef.current
    if (!element || typeof IntersectionObserver !== 'function') {
      setNearViewport(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearViewport(true)
          observer.disconnect()
        }
      },
      {
        root: element.closest('[data-native-chat-scroll]') ?? null,
        rootMargin: '300px 0px'
      }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [nearViewport, placeholderRef])

  return nearViewport
}

export function ManagedWorkspaceImageCard({
  workspacePath,
  alt
}: ManagedWorkspaceImageCardProps): React.JSX.Element {
  const normalizedPath = normalizeManagedWorkspaceImagePath(workspacePath)
  const caption = sanitizeWorkspaceImageCaption(alt)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const placeholderRef = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const nearViewport = useNearViewport(
    placeholderRef,
    !normalizedPath || getCachedWorkspaceImageAsset(normalizedPath) !== null
  )
  const [loadState, setLoadState] = useState<LoadState>(() => {
    if (!normalizedPath) {
      return { status: 'error', message: '当前图片格式暂不支持预览。' }
    }
    const cached = getCachedWorkspaceImageAsset(normalizedPath)
    return cached ? { status: 'ready', asset: cached } : { status: 'loading' }
  })

  useEffect(() => {
    if (!normalizedPath) {
      setLoadState({ status: 'error', message: '当前图片格式暂不支持预览。' })
      return
    }
    if (!nearViewport) {
      return
    }
    const controller = new AbortController()
    let cancelled = false
    let retained = false
    const forceRefresh = reloadNonce > 0
    if (!forceRefresh) {
      const cached = getCachedWorkspaceImageAsset(normalizedPath)
      if (cached) {
        retainWorkspaceImageAsset(normalizedPath)
        retained = true
        setLoadState({ status: 'ready', asset: cached })
        return () => {
          releaseWorkspaceImageAsset(normalizedPath)
        }
      }
    }

    setLoadState({ status: 'loading' })
    void loadWorkspaceImageAsset(normalizedPath, { forceRefresh, signal: controller.signal })
      .then((asset) => {
        if (cancelled) {
          return
        }
        retainWorkspaceImageAsset(normalizedPath)
        retained = true
        setLoadState({ status: 'ready', asset })
      })
      .catch((error: unknown) => {
        if (cancelled || (error instanceof Error && error.name === 'AbortError')) {
          return
        }
        setLoadState({ status: 'error', message: describeWorkspaceImageError(error) })
      })

    return () => {
      cancelled = true
      controller.abort()
      if (retained) {
        releaseWorkspaceImageAsset(normalizedPath)
      }
    }
  }, [nearViewport, normalizedPath, reloadNonce])

  const handleCloseLightbox = useCallback(() => {
    setLightboxOpen(false)
    triggerRef.current?.focus()
  }, [])

  const handleDownload = useCallback(() => {
    if (loadState.status !== 'ready') {
      return
    }
    downloadWorkspaceImageFile(loadState.asset.objectUrl, loadState.asset.fileName)
  }, [loadState])

  if (loadState.status === 'loading') {
    return (
      <span
        ref={placeholderRef}
        role="status"
        aria-label="正在加载图片"
        data-guanlan-workspace-image-state="loading"
        className="my-2.5 flex h-44 w-full max-w-xl animate-pulse flex-col items-center justify-center gap-2 rounded-xl border border-border bg-muted/60 px-4 text-xs text-muted-foreground"
      >
        <span>正在加载图片…</span>
      </span>
    )
  }

  if (loadState.status === 'error') {
    return (
      <span
        role="status"
        data-guanlan-workspace-image-state="error"
        className="my-2.5 flex w-full max-w-xl items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-3.5 py-3 text-xs text-muted-foreground"
      >
        <span className="flex min-w-0 items-center gap-2">
          <AlertCircle className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{loadState.message}</span>
        </span>
        {normalizedPath ? (
          <button
            type="button"
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent"
            onClick={() => setReloadNonce((count) => count + 1)}
          >
            <RefreshCw className="size-3.5" />
            <span>重新加载</span>
          </button>
        ) : null}
      </span>
    )
  }

  const { asset } = loadState

  return (
    <span
      data-guanlan-workspace-image-card="true"
      data-guanlan-workspace-image-state="ready"
      className="my-2.5 inline-flex max-w-full flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs"
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={`查看大图：${caption}`}
        className="block max-w-full cursor-zoom-in border-0 bg-background p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => setLightboxOpen(true)}
      >
        <img
          src={asset.objectUrl}
          alt={caption}
          loading="lazy"
          decoding="async"
          className="block max-h-[28rem] max-w-full object-contain"
          onError={() =>
            setLoadState({ status: 'error', message: '图片渲染失败，请点击重新加载。' })
          }
        />
      </button>
      <span className="flex items-center justify-between gap-3 border-t border-border bg-muted/30 px-3 py-2 text-xs">
        <span className="min-w-0 truncate font-medium text-foreground">{caption}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground transition-colors hover:bg-accent"
            onClick={() => setLightboxOpen(true)}
          >
            <ZoomIn className="size-3.5" />
            <span>查看大图</span>
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground transition-colors hover:bg-accent"
            onClick={handleDownload}
          >
            <Download className="size-3.5" />
            <span>下载图片</span>
          </button>
        </span>
      </span>
      {lightboxOpen ? (
        <Suspense fallback={null}>
          <ManagedWorkspaceImageLightbox
            open={lightboxOpen}
            src={asset.objectUrl}
            caption={caption}
            onDownload={handleDownload}
            onClose={handleCloseLightbox}
          />
        </Suspense>
      ) : null}
    </span>
  )
}
