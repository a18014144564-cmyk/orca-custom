import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { appStoreActions } from '@/store/actions'
import {
  fetchFengshenCollectionStatus,
  performFengshenCollectionAction,
  recheckFengshenRemoteLogin,
  updateFengshenPersona,
  type UiCollectionStatus,
  type UiEmployeePersona,
  type UiRemoteLoginRecheckResult
} from './fengshen-rpc-client'
import {
  buildOnboardingStarterPrompts,
  doesCollectionNeedLogin,
  hasAnyCoreFastCompletion,
  isBossOrCollectionManager,
  mapCoreTaskProgress,
  resolveGreetingDisplayName,
  validateClientPersonaName
} from './persona-validation'
import type { ManagedUserSummary } from './types'

const RemoteLoginModal = lazy(() =>
  import('./RemoteLoginModal').then((m) => ({ default: m.RemoteLoginModal }))
)

const primaryButton =
  'rounded-full bg-[#EA580C] px-4 py-2 text-sm font-semibold text-white hover:bg-[#C2410C] disabled:opacity-50'
const secondaryButton =
  'rounded-full border border-[#E8DDD4] bg-white px-4 py-2 text-sm text-[#633B28] hover:bg-[#FAF8F5] disabled:opacity-50'
const fieldClass =
  'min-w-0 rounded-xl border border-[#E8DDD4] bg-white px-3 py-2 text-base focus-visible:outline-2 focus-visible:outline-[#EA580C]'
const nameSaveError = '这次没能保存称呼，请再试一次。'
const loginRetryMessage = '还没检测到登录成功，可以重新扫码试一次。'

export type GuanlanOnboardingFlowProps = {
  persona: UiEmployeePersona
  user: ManagedUserSummary
  creating: boolean
  onPersonaChange: (next: UiEmployeePersona) => void
  onSkip: () => void
  onStartFirstChat: (options: { title: string; prompt: string }) => void
}

type Step = 'name' | 'address' | 'checking' | 'login' | 'progress' | 'ready'

async function markOnboardingCompleted(): Promise<UiEmployeePersona | null> {
  try {
    return await updateFengshenPersona({ onboardingCompleted: true })
  } catch {
    return null
  }
}

function Bubble({ children, reply = false }: { children: ReactNode; reply?: boolean }) {
  return (
    <p
      className={`max-w-[92%] break-words rounded-2xl px-4 py-3 text-sm leading-6 ${
        reply ? 'self-end bg-[#FFF0E6]' : 'self-start bg-[#FAF8F5]'
      }`}
    >
      {children}
    </p>
  )
}

function useCancellationFlag() {
  const cancelled = useRef(false)
  useEffect(() => {
    cancelled.current = false
    return () => {
      cancelled.current = true
    }
  }, [])
  return cancelled
}

export default function GuanlanOnboardingFlow({
  persona,
  user,
  creating,
  onPersonaChange,
  onSkip,
  onStartFirstChat
}: GuanlanOnboardingFlowProps) {
  const [step, setStep] = useState<Step>('name')
  const [aiName, setAiName] = useState(persona.aiName || '')
  const [userCallName, setUserCallName] = useState('')
  const [draft, setDraft] = useState(persona.aiName || '')
  const [status, setStatus] = useState<UiCollectionStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showLogin, setShowLogin] = useState(false)
  const [pollingRun, setPollingRun] = useState<number | null>(null)
  const collectionRun = useRef(0)
  const [timedOut, setTimedOut] = useState(false)
  const [triggerFailed, setTriggerFailed] = useState(false)
  const [finishedFast, setFinishedFast] = useState(false)
  const cancelled = useCancellationFlag()
  const requestPending = useRef(false)
  const finishing = useRef(false)
  const endRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const greetingName = resolveGreetingDisplayName(persona.displayName, user)
  const showScheduleShortcut = isBossOrCollectionManager(user, status)
  const isStationSeat = user.scope_mode === 'station' && !showScheduleShortcut
  const progress = mapCoreTaskProgress(status)
  const askingForName = step === 'name'
  const showComposer = askingForName || step === 'address'

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'nearest' })
    if (step === 'address') {
      inputRef.current?.focus({ preventScroll: true })
    }
  }, [step, timedOut])

  const finish = useCallback(
    async (fastDone: boolean): Promise<void> => {
      if (cancelled.current || finishing.current) {
        return
      }
      finishing.current = true
      setPollingRun(null)
      setError('')
      setFinishedFast(fastDone)
      setStep('ready')
      const next = await markOnboardingCompleted()
      if (next && !cancelled.current) {
        onPersonaChange(next)
      }
    },
    [cancelled, onPersonaChange]
  )

  useEffect(() => {
    if (step !== 'progress' || pollingRun === null) {
      return
    }
    let stopped = false
    let inFlight = false
    let ticks = 0
    const isCurrent = () => !stopped && !cancelled.current && collectionRun.current === pollingRun
    function expire(): void {
      window.clearInterval(timer)
      setPollingRun(null)
      setTimedOut(true)
    }
    async function poll(): Promise<void> {
      if (!isCurrent()) {
        return
      }
      ticks += 1
      if (inFlight) {
        if (ticks >= 75) {
          stopped = true
          expire()
        }
        return
      }
      if (ticks >= 75) {
        window.clearInterval(timer)
      }
      inFlight = true
      try {
        const next = await fetchFengshenCollectionStatus()
        if (!isCurrent()) {
          return
        }
        setStatus(next)
        if (!doesCollectionNeedLogin(next) && mapCoreTaskProgress(next).every(({ state }) => state === 'done')) {
          stopped = true
          window.clearInterval(timer)
          void finish(true)
        }
      } catch {
        return
      } finally {
        inFlight = false
        if (ticks >= 75 && isCurrent()) {
          expire()
        }
      }
    }
    const timer = window.setInterval(() => void poll(), 4000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [step, pollingRun, cancelled, finish])

  async function triggerCollection(): Promise<void> {
    if (cancelled.current) {
      return
    }
    const run = ++collectionRun.current
    setStep('progress')
    setPollingRun(null)
    setTimedOut(false)
    setTriggerFailed(false)
    setError('')
    try {
      await performFengshenCollectionAction({ action: 'trigger', taskKey: 'core_fast' })
      if (!cancelled.current) {
        setPollingRun(run)
      }
    } catch {
      if (!cancelled.current) {
        setTriggerFailed(true)
        setError('这次没能启动采集，可以再试一次。')
      }
    }
  }

  async function runRequest(run: () => Promise<void>): Promise<void> {
    if (requestPending.current || cancelled.current) {
      return
    }
    requestPending.current = true
    setBusy(true)
    try {
      await run()
    } finally {
      requestPending.current = false
      if (!cancelled.current) {
        setBusy(false)
      }
    }
  }

  async function saveNames(callName: string): Promise<void> {
    let updated: UiEmployeePersona
    try {
      updated = await updateFengshenPersona({ aiName, userCallName: callName })
    } catch {
      if (!cancelled.current) {
        setError(nameSaveError)
      }
      return
    }
    if (cancelled.current) {
      return
    }
    setUserCallName(callName)
    setStep('checking')
    onPersonaChange(updated)

    let next: UiCollectionStatus
    try {
      next = await fetchFengshenCollectionStatus()
    } catch {
      void finish(false)
      return
    }
    if (cancelled.current) {
      return
    }
    setStatus(next)
    if (!isBossOrCollectionManager(user, next)) {
      void finish(false)
    } else if (doesCollectionNeedLogin(next)) {
      setStep('login')
    } else if (hasAnyCoreFastCompletion(next)) {
      void finish(false)
    } else {
      await triggerCollection()
    }
  }

  function submitName(event: FormEvent): void {
    event.preventDefault()
    if (requestPending.current) {
      return
    }
    const result = validateClientPersonaName(draft)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError('')
    if (askingForName) {
      setAiName(result.value)
      setDraft(persona.userCallName || '')
      setStep('address')
    } else {
      void runRequest(() => saveNames(result.value))
    }
  }

  function closeLogin(result?: UiRemoteLoginRecheckResult): void {
    setShowLogin(false)
    if (result?.outcome === 'needs_attention') {
      setError(loginRetryMessage)
      return
    }
    setError('')
    void runRequest(async () => {
      const recheck = result ?? (await recheckFengshenRemoteLogin().catch(() => undefined))
      if (cancelled.current) {
        return
      }
      try {
        const next = await fetchFengshenCollectionStatus()
        if (cancelled.current) {
          return
        }
        setStatus(next)
        if (recheck?.outcome === 'recovered' || result?.outcome === 'rechecking' || !doesCollectionNeedLogin(next)) {
          await triggerCollection()
        } else {
          setError(loginRetryMessage)
        }
      } catch {
        if (!cancelled.current) {
          setError('暂时没能确认登录状态，请再试一次。')
        }
      }
    })
  }

  function skip(): void {
    cancelled.current = true
    void markOnboardingCompleted()
    onSkip()
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-white px-4 text-[#2C211C] sm:px-6">
      <div className="mx-auto flex w-full max-w-[740px] flex-col gap-4 py-4 sm:py-6">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8DDD4] pb-3">
          <h1 className="text-sm font-semibold">初次见面 · 专属参谋</h1>
          <button type="button" className={secondaryButton} onClick={skip}>
            跳过引导
          </button>
        </header>
        <Bubble>
          {greetingName ? `你好，${greetingName}！` : '你好！'}
          我是你的观澜经营参谋，接下来的日子里，我陪你一起盯数据、抓异常、算利润、理团队。先给我起个顺口的名字吧？
        </Bubble>
        {!askingForName ? (
          <>
            <Bubble reply>{aiName}</Bubble>
            <Bubble>
              太好了，我以后就叫「{aiName}」啦！那你希望我以后怎么称呼你呢？（比如「大哥」「老板」或直接叫名字）
            </Bubble>
          </>
        ) : null}
        {userCallName ? (
          <>
            <Bubble reply>{userCallName}</Bubble>
            <Bubble>
              记住了，{userCallName}！以后我就是你的专属参谋「{aiName}」，每次新对话我都会这样称呼你。
            </Bubble>
          </>
        ) : null}
        {showComposer ? (
          <form className="flex flex-wrap gap-2" onSubmit={submitName}>
            <input
              ref={inputRef}
              aria-label={askingForName ? '给参谋起个名字' : '希望参谋怎么称呼你'}
              placeholder={askingForName ? '比如：二蛋、小澜、军师…' : '比如：大哥、老板或直接填名字…'}
              className={`${fieldClass} grow`}
              value={draft}
              readOnly={busy}
              onChange={(event) => {
                setDraft(event.currentTarget.value)
                setError('')
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  const { isComposing, keyCode } = event.nativeEvent
                  if (isComposing || keyCode === 229) {
                    event.preventDefault()
                  } else {
                    submitName(event)
                  }
                }
              }}
            />
            <button type="submit" className={primaryButton} disabled={busy}>
              {busy ? '正在保存…' : '发送'}
            </button>
          </form>
        ) : null}
        {step === 'checking' ? <p role="status" className="text-sm">正在查看数据是否准备好了…</p> : null}
        {step === 'login' ? (
          <>
            <Bubble>
              {userCallName}，我查了一下，咱们公司还没连通饿了么风神后台。点下面按钮完成登录后，我就马上帮你把核心经营数据拉进来。
            </Bubble>
            <div>
              <button type="button" className={primaryButton} disabled={busy} onClick={() => setShowLogin(true)}>
                {busy ? '正在确认登录状态…' : '打开风神远程登录'}
              </button>
            </div>
            {showLogin ? (
              <Suspense fallback={<p role="status">正在打开风神远程登录…</p>}>
                <RemoteLoginModal onClose={() => closeLogin()} onRecheckFinished={closeLogin} />
              </Suspense>
            ) : null}
          </>
        ) : null}
        {step === 'progress' || finishedFast ? (
          <section className="rounded-2xl border border-[#E8DDD4] bg-[#FAF8F5] p-4">
            <h2 className="font-semibold">首次核心数据拉取进度</h2>
            <ul aria-live="polite" className="my-3 grid gap-2 sm:grid-cols-2">
              {progress.map(({ taskKey, label, state, stateLabel, detail }) => (
                <li key={taskKey} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3 text-sm">
                  <span>{label}</span>
                  <span
                    title={detail ?? undefined}
                    className={`rounded-full px-2 py-1 text-xs ${state === 'done' ? 'bg-[#EDF5E9] text-[#31572C]' : 'bg-[#FFF0E6] text-[#80421D]'}`}
                  >
                    {stateLabel}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-sm">其余低频大表留给后台定时慢慢跑，不耽误你马上开始查数。</p>
            {timedOut ? <p role="status" className="mt-2 text-sm">后台仍在继续拉取，你可以先直接开始提问</p> : null}
            <div className="mt-3 flex flex-wrap gap-2">
              {triggerFailed || progress.some(({ state }) => state === 'retry') ? (
                <button type="button" className={secondaryButton} disabled={busy} onClick={() => void runRequest(triggerCollection)}>
                  {triggerFailed ? '开始首次核心采集' : '重新拉取未完成项'}
                </button>
              ) : null}
              {timedOut ? (
                <button type="button" className={primaryButton} onClick={() => void finish(false)}>
                  先直接开始提问
                </button>
              ) : null}
            </div>
          </section>
        ) : null}
        {step === 'ready' ? (
          <>
            <Bubble>
              {finishedFast
                ? `${userCallName}，4 项核心数据已经同步到位啦！你可以先顺手确认一下后台定时采集的时间安排，或者直接点下面任意问题，开启咱们第一次对话：`
                : `${userCallName}，咱们准备就绪啦！我是你的专属参谋「${aiName}」，点下面任意问题就能马上开始第一次对话：`}
            </Bubble>
            {showScheduleShortcut ? (
              <div>
                <button type="button" className={secondaryButton} onClick={() => appStoreActions.setActiveView('artifacts')}>
                  打开数据采集检查定时时间
                </button>
              </div>
            ) : null}
            <div role="group" aria-label="第一次提问" className="flex flex-wrap gap-2">
              {buildOnboardingStarterPrompts({ aiName, isStationSeat }).map((option) => (
                <button
                  type="button"
                  className={secondaryButton}
                  key={option.title}
                  disabled={creating}
                  onClick={() => onStartFirstChat(option)}
                >
                  {option.title}
                </button>
              ))}
            </div>
          </>
        ) : null}
        {error ? <p role="alert" className="rounded-xl bg-[#FAF8F5] px-3 py-2 text-sm text-[#92400E]">{error}</p> : null}
        <div ref={endRef} />
      </div>
    </div>
  )
}

export function GuanlanPersonaEditDialog({
  persona,
  onClose,
  onSaved
}: {
  persona: UiEmployeePersona
  onClose: () => void
  onSaved: (next: UiEmployeePersona) => void
}) {
  const [aiName, setAiName] = useState(persona.aiName || '')
  const [userCallName, setUserCallName] = useState(persona.userCallName || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const cancelled = useCancellationFlag()
  const inputRef = useRef<HTMLInputElement>(null)
  const saveRef = useRef<HTMLButtonElement>(null)
  const headingId = useId()

  useEffect(() => {
    const previousFocus = document.activeElement
    inputRef.current?.focus()
    return () => {
      if (previousFocus instanceof HTMLElement) {
        previousFocus.focus()
      }
    }
  }, [])

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (saving) {
      return
    }
    const ai = validateClientPersonaName(aiName, { allowEmpty: true })
    const user = validateClientPersonaName(userCallName, { allowEmpty: true })
    if (!ai.ok || !user.ok) {
      setError(!ai.ok ? ai.error : !user.ok ? user.error : '')
      return
    }
    setError('')
    setSaving(true)
    try {
      const next = await updateFengshenPersona({ aiName: ai.value, userCallName: user.value })
      if (!cancelled.current) {
        onSaved(next)
        onClose()
      }
    } catch {
      if (!cancelled.current) {
        setError(nameSaveError)
        setSaving(false)
      }
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-label="关闭称呼编辑"
        className="absolute inset-0 bg-black/30"
        onClick={onClose}
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="relative max-h-full w-full max-w-md space-y-4 overflow-y-auto rounded-2xl bg-white p-5 text-[#2C211C] shadow-xl sm:p-6"
        onSubmit={(event) => void save(event)}
        onKeyDown={(event) => {
          const { isComposing, keyCode } = event.nativeEvent
          if (isComposing || keyCode === 229) {
            if (event.key === 'Enter') {
              event.preventDefault()
            }
            return
          }
          if (event.key === 'Escape') {
            event.stopPropagation()
            onClose()
          } else if (event.key === 'Tab') {
            const first = inputRef.current
            const last = saveRef.current
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault()
              last?.focus()
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault()
              first?.focus()
            }
          }
        }}
      >
        <h2 id={headingId} className="text-lg font-semibold">修改专属称呼</h2>
        <p className="text-sm text-[#66574F]">不想自定义了？清空后保存，就能恢复默认称呼。</p>
        <label className="flex flex-col gap-1 text-sm">
          给参谋起个名字
          <input ref={inputRef} className={fieldClass} value={aiName} readOnly={saving} onChange={(event) => setAiName(event.currentTarget.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          希望参谋怎么称呼我
          <input className={fieldClass} value={userCallName} readOnly={saving} onChange={(event) => setUserCallName(event.currentTarget.value)} />
        </label>
        {error ? <p role="alert" className="text-sm text-[#92400E]">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButton} onClick={onClose}>取消</button>
          <button ref={saveRef} type="submit" className={primaryButton} aria-disabled={saving}>
            {saving ? '正在保存…' : '保存'}
          </button>
        </div>
      </form>
    </div>,
    document.body
  )
}
