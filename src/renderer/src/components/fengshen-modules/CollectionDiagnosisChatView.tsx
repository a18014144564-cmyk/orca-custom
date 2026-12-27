import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowUp } from 'lucide-react'
import { appStoreActions } from '@/store/actions'
import { GuanlanSealLogo } from './GuanlanBrand'
import { RemoteLoginModal } from './RemoteLoginModal'
import {
  diagnoseFengshenCollection,
  fetchFengshenCollectionStatus,
  performFengshenCollectionAction,
  recheckFengshenRemoteLogin,
  type UiCollectionDiagnosis,
  type UiCollectionStatus,
  type UiRemoteLoginRecheckResult
} from './fengshen-rpc-client'
import {
  getCollectionStatusSnapshot,
  setCollectionRecheckSnapshot,
  setCollectionStatusSnapshot,
  useCollectionStatusStore
} from './collection-status-store'
import {
  PRIMARY_BUTTON,
  RECHECK_LABELS,
  SECONDARY_BUTTON,
  buildMainCardCopy,
  friendlyCollectionText,
  needsCollectionLogin,
  resolveCollectionPrimaryAction,
  type CollectionPrimaryAction
} from './collection-status-view-model'

type Reply = { text: string; action?: CollectionPrimaryAction | 'collection' }
type Message = { id: number } & ({ role: 'user'; text: string } | ({ role: 'advisor' } & Reply))
type ChatSnapshot = { messages: Message[]; busy: boolean }
type CheckResult = { reply: Reply; status?: UiCollectionStatus }

const emptyChat: ChatSnapshot = { messages: [], busy: false }
const chats = new Map<string, ChatSnapshot>()
const listeners = new Set<() => void>()
const actionLabels = {
  login: '远程登录风神',
  unlock: '一键修复并重试',
  cloud: '切换为云端托管'
} as const
const prompts = ['我弄好了，帮我复检', '重新检测状态']

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function resetCollectionDiagnosisChatCache(): void {
  chats.clear()
  notify()
}

async function runCheck(
  sessionId: string,
  check: () => Promise<CheckResult>,
  options: { userText?: string; supersede?: boolean } = {}
): Promise<void> {
  const previous = chats.get(sessionId) ?? emptyChat
  if (previous.busy && !options.supersede) {
    return
  }
  const messages = options.userText
    ? [
        ...previous.messages,
        { id: previous.messages.length, role: 'user' as const, text: options.userText }
      ]
    : previous.messages
  const pending = { messages, busy: true }
  chats.set(sessionId, pending)
  notify()
  let result: CheckResult
  try {
    result = await check()
  } catch {
    result = { reply: { text: '这次没能完成检查，请稍后点「重新检测」。' } }
  }
  if (chats.get(sessionId) === pending) {
    if (result.status) {
      setCollectionStatusSnapshot(result.status)
    }
    chats.set(sessionId, {
      messages: [...messages, { id: messages.length, role: 'advisor', ...result.reply }],
      busy: false
    })
    notify()
  }
}

function mergeDiagnosis(
  status: UiCollectionStatus,
  diagnosis: UiCollectionDiagnosis | null
): UiCollectionStatus {
  if (!diagnosis || diagnosis.suggestedAction === 'none') {
    return status
  }
  const latestAction = status.diagnosis.suggestedAction
  if (
    latestAction === 'none' ||
    (needsCollectionLogin('normal', diagnosis.suggestedAction) &&
      !needsCollectionLogin('normal', latestAction))
  ) {
    return { ...status, diagnosis }
  }
  return status
}

function buildReply(status: UiCollectionStatus, result?: UiRemoteLoginRecheckResult): Reply {
  const { overallStatus, diagnosis, canManage } = status
  const { suggestedAction } = diagnosis
  const card = buildMainCardCopy(overallStatus, suggestedAction)
  const primaryAction = resolveCollectionPrimaryAction(status)
  const actions = primaryAction ? { action: primaryAction } : {}
  const reason = friendlyCollectionText(diagnosis.reason) ?? card.reason
  const lead = !result
    ? ''
    : result.outcome === 'recovered' && !card.healthy
      ? '登录复检已完成，但采集还没有恢复。'
      : `登录复检：${RECHECK_LABELS[result.outcome]}。`
  if (needsCollectionLogin(overallStatus, suggestedAction)) {
    const loginReason =
      overallStatus === 'paused_company_mismatch' || suggestedAction === 'company_mismatch'
        ? '风神登录的企业与当前企业不一致。'
        : '风神登录已过期，暂时无法更新数据。'
    return {
      text: `${lead}${loginReason}${canManage ? '请确认企业后重新登录风神，再回来复检。' : '请联系企业管理员重新登录风神。'}`,
      ...actions
    }
  }
  if (suggestedAction === 'escalate_to_ops') {
    return {
      text: `${lead}这属于系统底层异常，已自动通知运维团队跟进排查，您无需重复扫码，稍后可点重新检测查看恢复进度。`
    }
  }
  if (card.healthy) {
    if (result?.outcome === 'rechecking') {
      return { text: `${lead}最新采集状态已正常，可以稍后再检测确认。`, action: 'collection' }
    }
    if (result?.outcome === 'needs_attention') {
      return { text: `${lead}当前采集状态正常，请稍后再检测确认登录情况。`, action: 'collection' }
    }
    return {
      text:
        result?.outcome === 'recovered'
          ? '复检完成，数据采集已恢复。您可以回数据采集查看进度。'
          : card.collecting
            ? '数据采集正常，正在同步最新数据。'
            : '当前数据采集正常，各项数据会按计划自动更新。',
      action: 'collection'
    }
  }
  let guidance = '可以稍后重新检测。'
  if (suggestedAction === 'unlock_and_retry') {
    guidance = canManage ? '可以解除保护后再试一次。' : '请联系企业管理员处理。'
  } else if (suggestedAction === 'switch_to_cloud') {
    guidance = canManage ? '建议切换为云端托管后再试。' : '请联系企业管理员切换为云端托管。'
  }
  return { text: `${lead}${reason} ${guidance}`, ...actions }
}

async function inspectCollection(): Promise<CheckResult> {
  const diagnosis = await diagnoseFengshenCollection().catch(() => null)
  const status = mergeDiagnosis(await fetchFengshenCollectionStatus(), diagnosis)
  return { status, reply: buildReply(status) }
}

async function inspectAfterLogin(result: UiRemoteLoginRecheckResult): Promise<CheckResult> {
  setCollectionRecheckSnapshot(result)
  try {
    const fresh = await fetchFengshenCollectionStatus()
    const status = result.outcome === 'recovered' ? fresh : mergeDiagnosis(fresh, result.diagnosis)
    return { status, reply: buildReply(status, result) }
  } catch {
    return {
      reply: {
        text: `登录复检：${RECHECK_LABELS[result.outcome]}。暂时无法确认采集是否恢复，请稍后重新检测。`
      }
    }
  }
}

export function CollectionDiagnosisChatView({
  sessionId
}: {
  sessionId: string
}): React.JSX.Element {
  const getChat = useCallback(() => chats.get(sessionId) ?? emptyChat, [sessionId])
  const { messages, busy } = useSyncExternalStore(subscribe, getChat, getChat)
  const status = useCollectionStatusStore((state) => state.status)
  const [draft, setDraft] = useState('')
  const [showRemoteLogin, setShowRemoteLogin] = useState(false)
  const receivedRecheck = useRef(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const latest = messages.at(-1)
  const controlsBusy = busy || showRemoteLogin

  useEffect(() => {
    if (!getChat().messages.length) {
      void runCheck(sessionId, inspectCollection)
    }
  }, [getChat, sessionId])

  useEffect(() => {
    const scroll = scrollRef.current
    if (scroll) {
      scroll.scrollTop = scroll.scrollHeight
    }
  }, [messages, busy])

  function submit(text: string): void {
    const value = text.trim()
    if (!value || controlsBusy || getChat().busy) {
      return
    }
    setDraft('')
    const live = getCollectionStatusSnapshot().status
    const confirmsLogin = /弄好了|登好了|已完成|帮我复检|重新查一下/.test(value)
    const check =
      confirmsLogin && resolveCollectionPrimaryAction(live) === 'login'
        ? async () => inspectAfterLogin(await recheckFengshenRemoteLogin())
        : inspectCollection
    void runCheck(sessionId, check, { userText: value })
  }

  function takeAction(action: CollectionPrimaryAction): void {
    if (controlsBusy || getChat().busy) {
      return
    }
    if (resolveCollectionPrimaryAction(getCollectionStatusSnapshot().status) !== action) {
      void runCheck(sessionId, inspectCollection)
      return
    }
    if (action === 'login') {
      receivedRecheck.current = false
      setCollectionRecheckSnapshot(null)
      setShowRemoteLogin(true)
      return
    }
    void runCheck(sessionId, async () => {
      await performFengshenCollectionAction(
        action === 'unlock'
          ? { action: 'unlock_and_retry' }
          : { action: 'switch_mode', mode: 'cloud' }
      )
      const checked = await inspectCollection()
      return { ...checked, reply: { ...checked.reply, text: `处理已提交。${checked.reply.text}` } }
    })
  }

  const currentAction = resolveCollectionPrimaryAction(status)
  const primaryAction =
    latest?.role === 'advisor' && latest.action === currentAction ? currentAction : null
  const pending = busy || !messages.length

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white text-[#0D0D0D]">
      <div
        ref={scrollRef}
        role="log"
        aria-label="数据采集诊断对话"
        className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-5 px-4 py-6 sm:px-6">
          {messages.map((message) =>
            message.role === 'user' ? (
              <p
                key={message.id}
                className="max-w-[85%] self-end whitespace-pre-wrap break-words rounded-[22px] bg-[#F4F4F4] px-4 py-2.5 text-sm"
              >
                {message.text}
              </p>
            ) : (
              <div key={message.id} className="flex items-start gap-3">
                <GuanlanSealLogo size={28} className="shrink-0 rounded-lg" />
                <div className="min-w-0 space-y-2">
                  <p className="text-xs font-semibold text-[#555555]">观澜参谋</p>
                  <p className="break-words text-sm leading-6">{message.text}</p>
                  {message === latest ? (
                    <div className="flex flex-wrap gap-2">
                      {primaryAction ? (
                        <button
                          type="button"
                          className={PRIMARY_BUTTON}
                          disabled={controlsBusy}
                          onClick={() => takeAction(primaryAction)}
                        >
                          {actionLabels[primaryAction]}
                        </button>
                      ) : null}
                      {message.action === 'collection' ? (
                        <button
                          type="button"
                          className={SECONDARY_BUTTON}
                          disabled={controlsBusy}
                          onClick={() => appStoreActions.setActiveView('artifacts')}
                        >
                          前往数据采集
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className={SECONDARY_BUTTON}
                        disabled={controlsBusy}
                        onClick={() => void runCheck(sessionId, inspectCollection)}
                      >
                        重新检测
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            )
          )}
          {pending ? (
            <div role="status" className="flex items-center gap-3 text-sm text-[#666666]">
              <GuanlanSealLogo size={28} className="shrink-0 rounded-lg" />
              {messages.length
                ? '正在重新检查采集状态…'
                : '正在帮您全面核查数据采集状态与登录情况…'}
            </div>
          ) : null}
        </div>
      </div>
      <div className="mx-auto w-full max-w-[760px] shrink-0 px-4 pb-4 sm:px-6">
        <div className="mb-2 flex flex-wrap gap-2">
          {prompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className={SECONDARY_BUTTON}
              disabled={controlsBusy}
              onClick={() => submit(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>
        <div className="flex items-end gap-2 rounded-[26px] border border-black/[0.11] bg-white p-2 pl-4 shadow-[0_2px_12px_rgba(0,0,0,0.06)] focus-within:border-black/[0.24]">
          <textarea
            rows={1}
            aria-label="回复观澜参谋"
            placeholder="告诉我处理进展，我可以帮您复检…"
            value={draft}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229
              ) {
                event.preventDefault()
                submit(draft)
              }
            }}
            className="scrollbar-sleek max-h-28 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent py-1.5 text-sm leading-6 outline-none [field-sizing:content] placeholder:text-[#8E8E8E]"
          />
          <button
            type="button"
            aria-label="发送回复"
            disabled={!draft.trim() || controlsBusy}
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#0D0D0D] text-white hover:bg-[#262626] disabled:bg-[#E5E5E5] disabled:text-[#999999]"
            onClick={() => submit(draft)}
          >
            <ArrowUp aria-hidden className="size-5" />
          </button>
        </div>
      </div>
      {showRemoteLogin ? (
        <RemoteLoginModal
          onRecheckFinished={(result) => {
            if (!receivedRecheck.current) {
              receivedRecheck.current = true
              void runCheck(sessionId, () => inspectAfterLogin(result), { supersede: true })
            }
          }}
          onClose={() => {
            setShowRemoteLogin(false)
            if (!receivedRecheck.current) {
              void runCheck(sessionId, inspectCollection)
            }
          }}
        />
      ) : null}
    </div>
  )
}
