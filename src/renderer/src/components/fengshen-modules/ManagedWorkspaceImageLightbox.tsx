import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Maximize2, Minimize2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { Button } from '@/components/ui/button'

type ManagedWorkspaceImageLightboxProps = {
  open: boolean
  src: string
  caption: string
  onDownload: () => void
  onClose: () => void
}

type ZoomMode = 'fit' | 'actual'

const MIN_SCALE = 0.5
const MAX_SCALE = 3
const SCALE_STEP = 0.25

export default function ManagedWorkspaceImageLightbox({
  open,
  src,
  caption,
  onDownload,
  onClose
}: ManagedWorkspaceImageLightboxProps): React.JSX.Element | null {
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit')
  const [scale, setScale] = useState(1)

  useEffect(() => {
    if (!open) {
      return
    }
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open, onClose])

  if (!open || typeof document === 'undefined') {
    return null
  }

  const zoomPercent = Math.round(scale * 100)

  const handleZoomOut = (): void => {
    setZoomMode('actual')
    setScale((current) => Math.max(MIN_SCALE, Number((current - SCALE_STEP).toFixed(2))))
  }

  const handleZoomIn = (): void => {
    setZoomMode('actual')
    setScale((current) => Math.min(MAX_SCALE, Number((current + SCALE_STEP).toFixed(2))))
  }

  const handleToggleMode = (): void => {
    if (zoomMode === 'fit') {
      setZoomMode('actual')
      setScale(1)
    } else {
      setZoomMode('fit')
      setScale(1)
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`大图预览：${caption}`}
      data-guanlan-workspace-lightbox="true"
      className="fixed inset-0 z-50 flex flex-col bg-foreground/80 backdrop-blur-xs"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-background/95 px-4 py-2.5 text-foreground">
        <span className="min-w-0 truncate text-sm font-medium">{caption}</span>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="缩小图片"
            title="缩小"
            disabled={zoomMode === 'actual' && scale <= MIN_SCALE}
            onClick={handleZoomOut}
          >
            <ZoomOut className="size-4" />
          </Button>
          <span className="min-w-12 text-center text-xs tabular-nums text-muted-foreground">
            {zoomMode === 'fit' ? '适应' : `${zoomPercent}%`}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="放大图片"
            title="放大"
            disabled={zoomMode === 'actual' && scale >= MAX_SCALE}
            onClick={handleZoomIn}
          >
            <ZoomIn className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={zoomMode === 'fit' ? '按原图比例查看' : '适应窗口显示'}
            onClick={handleToggleMode}
          >
            {zoomMode === 'fit' ? (
              <>
                <Maximize2 className="size-3.5" />
                <span>原图大小</span>
              </>
            ) : (
              <>
                <Minimize2 className="size-3.5" />
                <span>适应窗口</span>
              </>
            )}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onDownload}>
            <Download className="size-3.5" />
            <span>下载图片</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="关闭大图预览"
            title="关闭"
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <div
        data-guanlan-workspace-lightbox-backdrop="true"
        className="scrollbar-sleek flex min-h-0 flex-1 items-start justify-center overflow-auto p-4 sm:p-6"
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            onClose()
          }
        }}
      >
        <img
          src={src}
          alt={caption}
          className={
            zoomMode === 'fit'
              ? 'my-auto max-h-full max-w-full cursor-zoom-in rounded-lg bg-background object-contain shadow-lg'
              : 'my-auto max-w-none cursor-zoom-out rounded-lg bg-background shadow-lg'
          }
          style={
            zoomMode === 'actual'
              ? { transform: `scale(${scale})`, transformOrigin: 'top center' }
              : undefined
          }
          onClick={() => {
            if (zoomMode === 'fit') {
              setZoomMode('actual')
              setScale(1.25)
            } else {
              setZoomMode('fit')
              setScale(1)
            }
          }}
        />
      </div>
    </div>,
    document.body
  )
}
