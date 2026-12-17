import { useTranslate } from '@/i18n/use-translate'
import React, { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/class-names'

const ACTIVATE_DX = 10
const COMMIT_DX = 72
const FLICK_MIN_DX = 28
const FLICK_VELOCITY = 0.55
const DISMISS_DURATION_MS = 140
const MAX_OFFSET_PX = 148

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false
  }
  return Boolean(target.closest('button, input, textarea, a, [data-no-swipe]'))
}

/** Supports right-swipe (horizontal drag right) to close finished windows on Desktop without interfering with clicks. */
export function SidebarRunningSwipeRow({
  enabled,
  onDismiss,
  className,
  children
}: {
  enabled: boolean
  onDismiss: () => void
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()

  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const stateRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    lastX: number
    lastTime: number
    active: boolean
    cancelled: boolean
  } | null>(null)
  const suppressClickUntilRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
      }
    },
    []
  )

  if (!enabled) {
    return <>{children}</>
  }

  const resetSwipe = () => {
    stateRef.current = null
    setDragging(false)
    setOffset(0)
  }

  const commitDismiss = () => {
    stateRef.current = null
    setDragging(false)
    setDismissing(true)
    setOffset(260)
    suppressClickUntilRef.current = Date.now() + 350
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      onDismiss()
    }, DISMISS_DURATION_MS)
  }

  return (
    <div
      className={cn('relative overflow-hidden', className)}
      onClickCapture={(event) => {
        if (Date.now() < suppressClickUntilRef.current) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      onPointerDown={(event) => {
        if (dismissing || event.button !== 0 || isInteractiveTarget(event.target)) {
          return
        }
        stateRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          lastX: event.clientX,
          lastTime: event.timeStamp,
          active: false,
          cancelled: false
        }
      }}
      onPointerMove={(event) => {
        const drag = stateRef.current
        if (!drag || drag.pointerId !== event.pointerId || drag.cancelled || dismissing) {
          return
        }
        const dx = event.clientX - drag.startX
        const dy = event.clientY - drag.startY
        if (!drag.active) {
          if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
            drag.cancelled = true
            return
          }
          if (dx > ACTIVATE_DX && dx > Math.abs(dy) * 1.4) {
            drag.active = true
            setDragging(true)
            try {
              event.currentTarget.setPointerCapture(event.pointerId)
            } catch {
              // Ignore synthetic pointer capture failures.
            }
          } else {
            return
          }
        }
        drag.lastX = event.clientX
        drag.lastTime = event.timeStamp
        const clamped = Math.max(0, Math.min(MAX_OFFSET_PX, dx))
        setOffset(clamped)
      }}
      onPointerUp={(event) => {
        const drag = stateRef.current
        if (!drag || drag.pointerId !== event.pointerId) {
          return
        }
        if (drag.active) {
          suppressClickUntilRef.current = Date.now() + 260
          const dx = Math.max(0, event.clientX - drag.startX)
          const dt = Math.max(1, event.timeStamp - drag.lastTime)
          const velocity = (event.clientX - drag.lastX) / dt
          if (dx >= COMMIT_DX || (dx >= FLICK_MIN_DX && velocity >= FLICK_VELOCITY)) {
            commitDismiss()
            return
          }
        }
        resetSwipe()
      }}
      onPointerCancel={() => {
        if (stateRef.current?.active) {
          suppressClickUntilRef.current = Date.now() + 260
        }
        resetSwipe()
      }}
    >
      {offset > 1 ? (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 flex items-center pl-3 text-[11px] font-medium transition-colors',
            offset >= COMMIT_DX
              ? 'bg-red-500/85 text-white'
              : 'bg-red-500/18 text-red-600 dark:text-red-400'
          )}
        >
          <span className="inline-flex items-center gap-1">
            <X className="size-3.5" />
            <span>
              {offset >= COMMIT_DX
                ? t('fourZone.releaseToClose', 'Release to close')
                : t('fourZone.swipeRightToClose', 'Swipe right to close')}
            </span>
          </span>
        </div>
      ) : null}
      <div
        className={cn(
          !dragging && 'transition-transform duration-150 ease-out',
          dismissing && 'opacity-60'
        )}
        style={offset > 0 ? { transform: `translateX(${offset}px)` } : undefined}
      >
        {children}
      </div>
    </div>
  )
}
