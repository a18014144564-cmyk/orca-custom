import React, { useEffect, useId, useRef, useState } from 'react'
import { Maximize2, Minimize2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  issueFengshenRemoteLoginTicket,
  recheckFengshenRemoteLogin,
  type UiRemoteLoginRecheckResult
} from './fengshen-rpc-client'
import {
  createRemoteDisplayClient,
  translateRemoteDisconnectCode,
  type RemoteDisplayClient
} from './remote-display-client'

const ORANGE_BUTTON = 'bg-[#ea580c] font-semibold text-white hover:bg-[#c2410c]'
const OPENING_MESSAGE = '正在打开风神登录画面，请稍候…'
const READY_MESSAGE = '请直接在下方完成扫码或账号登录，完成后点击“我已完成登录”'

type Connection = { phase: 'connecting' | 'ready' } | { phase: 'disconnected'; message: string }
type RemoteLoginModalProps = {
  onRecheckFinished: (result: UiRemoteLoginRecheckResult) => void
  onClose: () => void
}

function friendlyError(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message.trim() : ''
  return /^[\p{Script=Han}0-9 ，。！？；、：“”‘’（）《》「」…—,.!?:;()-]{1,180}$/u.test(message) &&
    /\p{Script=Han}/u.test(message) &&
    !/4403|4409|数据库|堆栈|密钥|鉴权|令牌|连接器|容器|脚本|接口/.test(message)
    ? message
    : fallback
}

export function RemoteLoginModal({
  onRecheckFinished,
  onClose
}: RemoteLoginModalProps): React.JSX.Element {
  const headingId = useId()
  const guideId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const displayRef = useRef<RemoteDisplayClient | null>(null)
  const closing = useRef(false)
  const checking = useRef(false)
  const [attempt, setAttempt] = useState(0)
  const [connection, setConnection] = useState<Connection>({ phase: 'connecting' })
  const [hasSeenDisplay, setHasSeenDisplay] = useState(false)
  const [rechecking, setRechecking] = useState(false)
  const [recheckError, setRecheckError] = useState('')
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    const dialog = dialogRef.current
    closing.current = false
    dialog?.showModal()
    return () => {
      closing.current = true
      dialog?.close()
    }
  }, [])

  useEffect(() => {
    if (!isFullscreen) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setIsFullscreen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true })
    }
  }, [isFullscreen])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) {
      return
    }
    let cancelled = false
    let display: RemoteDisplayClient | undefined
    const onDisconnect = (message: string) => {
      if (!cancelled && !closing.current) {
        displayRef.current = null
        setConnection({ phase: 'disconnected', message })
      }
    }
    void Promise.resolve().then(async () => {
      if (cancelled || closing.current) {
        return
      }
      try {
        const credential = await issueFengshenRemoteLoginTicket()
        if (cancelled || closing.current) {
          return
        }
        try {
          const created = await createRemoteDisplayClient(stage, credential, {
            onReady: () => {
              if (!cancelled && !closing.current) {
                setHasSeenDisplay(true)
                setConnection({ phase: 'ready' })
              }
            },
            onDisconnect
          })
          if (cancelled || closing.current) {
            created.disconnect()
            return
          }
          display = created
          displayRef.current = created
        } catch {
          onDisconnect(translateRemoteDisconnectCode(1006, false))
        }
      } catch (error) {
        onDisconnect(friendlyError(error, '暂时无法打开登录画面，请稍后重试。'))
      }
    })
    return () => {
      cancelled = true
      display?.disconnect()
      if (displayRef.current === display) {
        displayRef.current = null
      }
    }
  }, [attempt])

  const close = () => {
    if (checking.current || closing.current) {
      return
    }
    closing.current = true
    displayRef.current?.disconnect()
    displayRef.current = null
    dialogRef.current?.close()
    onClose()
  }

  const reconnect = () => {
    if (checking.current || closing.current) {
      return
    }
    setRecheckError('')
    setConnection({ phase: 'connecting' })
    setAttempt((previous) => previous + 1)
  }

  const finish = async () => {
    if (
      checking.current ||
      closing.current ||
      !hasSeenDisplay ||
      connection.phase === 'connecting'
    ) {
      return
    }
    checking.current = true
    displayRef.current?.disconnect()
    displayRef.current = null
    setRecheckError('')
    setRechecking(true)
    let result: UiRemoteLoginRecheckResult
    try {
      result = await recheckFengshenRemoteLogin()
    } catch (error) {
      checking.current = false
      if (!closing.current) {
        setRechecking(false)
        setRecheckError(friendlyError(error, '暂时无法确认采集状态，请点击重试复检。'))
      }
      return
    }
    if (!closing.current) {
      closing.current = true
      dialogRef.current?.close()
      onRecheckFinished(result)
      onClose()
    }
  }

  const showStage = connection.phase === 'ready' && !rechecking && !recheckError
  const overlay = rechecking
    ? '正在确认风神登录和采集状态，请稍候…'
    : recheckError || (connection.phase === 'disconnected' ? connection.message : OPENING_MESSAGE)

  return (
    <dialog
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      aria-describedby={guideId}
      onCancel={(event) => {
        event.preventDefault()
        if (isFullscreen) {
          setIsFullscreen(false)
          return
        }
        close()
      }}
      className={cn(
        'fixed inset-0 m-auto flex flex-col overflow-hidden bg-[#faf8f5] p-3 text-foreground shadow-2xl backdrop:bg-black/55 sm:p-4 dark:bg-card',
        isFullscreen
          ? 'h-[100dvh] w-[100vw] max-h-none max-w-none rounded-none border-0'
          : 'h-[min(92dvh,64rem)] w-[min(96vw,84rem)] max-w-none rounded-2xl border border-[#e7dfd4] dark:border-border'
      )}
    >
      <div className="flex shrink-0 items-start justify-between gap-3">
        <div>
          <h2 id={headingId} className="text-lg font-bold tracking-tight sm:text-xl">
            远程登录风神
          </h2>
          <p id={guideId} className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {READY_MESSAGE}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5"
          aria-pressed={isFullscreen}
          onClick={() => setIsFullscreen((previous) => !previous)}
        >
          {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          {isFullscreen ? '退出全屏' : '全屏放大'}
        </Button>
      </div>
      <div className="relative mt-3 flex min-h-0 flex-1 items-center justify-center overflow-hidden [container-type:size]">
        <div
          className="relative overflow-hidden rounded-xl border border-black/10 bg-[#171412] shadow-sm"
          style={{
            width: 'min(100cqw, calc(100cqh * 1.5))',
            height: 'min(100cqh, calc(100cqw / 1.5))'
          }}
        >
          <div
            ref={stageRef}
            aria-label="风神登录画面"
            className={cn(
              'h-full w-full overflow-hidden [&>div]:h-full [&>div]:w-full [&_canvas]:!cursor-default [&_canvas]:outline-none [&_canvas:focus]:outline-none [&_canvas:focus-visible]:outline-none',
              !showStage && 'invisible'
            )}
          />
          {!showStage ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-4 text-center text-sm text-white">
              <p role="status">{overlay}</p>
              {!rechecking && (connection.phase === 'disconnected' || recheckError) ? (
                <Button type="button" className={ORANGE_BUTTON} onClick={reconnect}>
                  重新连接
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      <div className="mt-3 flex shrink-0 flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={rechecking} onClick={close}>
          关闭
        </Button>
        <Button
          type="button"
          className={ORANGE_BUTTON}
          disabled={!hasSeenDisplay || connection.phase === 'connecting' || rechecking}
          onClick={() => void finish()}
        >
          {recheckError ? '重试复检' : '我已完成登录'}
        </Button>
      </div>
    </dialog>
  )
}
