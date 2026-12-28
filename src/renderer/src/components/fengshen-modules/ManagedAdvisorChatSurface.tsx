import React, { Suspense, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowUp, Check, ChevronDown, Plus } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { cn } from '@/lib/class-names'
import { appStoreActions } from '@/store/actions'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { NativeChatComposerEditorOwner } from '../native-chat/composer/editor/native-chat-composer-editor-owner'
import { NativeChatHostOutageOwner } from '../native-chat/host-access/native-chat-host-outage-owner'
import { NativeChatPaneLifetime } from '../native-chat/pane/ownership/native-chat-pane-lifetime'
import { NativeChatViewTabContext } from '../native-chat/pane/ownership/native-chat-view-memory'
import { getActiveManagedRuntimeBinding } from './fengshen-rpc-client'
import { CollectionDiagnosisChatView } from './CollectionDiagnosisChatView'
import {
  DEFAULT_GUANLAN_MODEL_TIER,
  GUANLAN_MODEL_TIERS,
  startNewManagedAdvisorChat,
  useManagedChatStore,
  type GuanlanModelTierValue
} from './managed-chat-store'
import { readStoredManagedUserSummary } from './types'
import './guanlan-chat.css'

const loadNativeChatView = () => import('../native-chat/NativeChatView')
const NativeChatView = lazy(loadNativeChatView)
type PrefetchLoader = () => Promise<unknown>
let loadNativeChatViewImpl: PrefetchLoader = loadNativeChatView
let nativeChatViewPrefetched = false

export function resetManagedAdvisorChatPrefetchForTest(loader?: PrefetchLoader): void {
  nativeChatViewPrefetched = false
  loadNativeChatViewImpl = loader ?? loadNativeChatView
}

const pnlQuery = '请帮我汇总昨天各商圈片的完单、收入和预估盈亏，挑出波动最大的 3 个站点并说明原因。'
const quickPrompts = Object.entries({
  昨日商圈片盈亏: pnlQuery,
  本月成本偏差: '请帮我核对本月至今的线上账单与已录入的线下成本，看看哪些费用项偏差偏大。',
  昨日完单与出勤: '请帮我看看昨天各商圈片和重点站点的完单量、出勤率及排班缺口。',
  '早会重点 3 件事': '请结合最新经营与考核情况，帮我整理今天早会最需要盯紧的 3 件事。'
})

const scenePages = [
  { label: '查看模板广场常用报表', open: () => appStoreActions.setActiveView('skills') },
  { label: '配置定时经营早报', open: () => appStoreActions.openAutomationsPage() },
  { label: '查看钉钉连接', open: () => appStoreActions.openPluginsPage() }
]
const sceneItemProps = {
  type: 'button',
  className:
    'block w-full rounded-lg px-2.5 py-2 text-left text-[13px] text-[#0D0D0D] transition-colors hover:bg-black/[0.045]'
} as const
const chatSurfaceProps = {
  'data-guanlan-chat-surface': 'true',
  className: 'flex h-full min-h-0 flex-1 flex-col bg-[#FFFFFF] text-[#0D0D0D]'
}
const loadingClass = 'flex flex-1 items-center justify-center text-xs text-[#666666]'
const chatLoading = <div className={loadingClass}>正在打开参谋对话…</div>

function useDismissibleMenu(open: boolean, onClose: () => void) {
  const id = useId()
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) {
      return
    }
    function handleOutsidePress(event: PointerEvent): void {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        onClose()
      }
    }
    function handleEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !event.isComposing) {
        onClose()
        if (containerRef.current?.contains(document.activeElement)) {
          triggerRef.current?.focus()
        }
      }
    }
    document.addEventListener('pointerdown', handleOutsidePress)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePress)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [open, onClose])
  return { id, containerRef, triggerRef }
}

type ModelTierPickerProps = {
  value: GuanlanModelTierValue
  open: boolean
  disabled: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (value: GuanlanModelTierValue) => void
}

const tierCheck = <Check className="size-3.5 shrink-0 text-[#0D0D0D]" aria-hidden="true" />

function GuanlanModelTierPicker(props: ModelTierPickerProps): React.JSX.Element {
  const { value, open, disabled, onOpenChange, onSelect } = props
  const menu = useDismissibleMenu(open, () => onOpenChange(false))
  const activeLabel =
    GUANLAN_MODEL_TIERS.find((tier) => tier.value === value)?.label ?? GUANLAN_MODEL_TIERS[0].label
  return (
    <div ref={menu.containerRef} className="relative shrink-0">
      <button
        ref={menu.triggerRef}
        type="button"
        disabled={disabled}
        aria-label="选择模型档位"
        title="选择模型档位"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menu.id : undefined}
        className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-black/[0.1] bg-white px-2.5 text-xs font-medium text-[#333333] transition-colors hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
        onClick={() => onOpenChange(!open)}
      >
        {activeLabel}
        <ChevronDown className="size-3.5 text-[#666666]" aria-hidden="true" />
      </button>
      {open && (
        <div
          id={menu.id}
          role="menu"
          aria-label="选择模型档位"
          className="absolute right-0 bottom-full z-20 mb-2 w-28 rounded-xl border border-black/[0.08] bg-white p-1.5 shadow-[0_4px_20px_rgba(0,0,0,0.08)]"
        >
          {GUANLAN_MODEL_TIERS.map((tier) => {
            const selected = tier.value === value
            return (
              <button
                key={tier.value}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={cn(
                  'flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-black/[0.045]',
                  selected ? 'font-medium text-[#0D0D0D]' : 'text-[#333333]'
                )}
                onClick={() => {
                  onSelect(tier.value)
                  onOpenChange(false)
                }}
              >
                {tier.label}
                {selected && tierCheck}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function ManagedAdvisorWelcome(): React.JSX.Element {
  const creating = useManagedChatStore((state) => state.creating)
  const error = useManagedChatStore((state) => state.error)
  const user = useMemo(() => readStoredManagedUserSummary(), [])
  const isStationSeat = user.scope_mode === 'station' && !user.is_boss && user.role !== 'owner'
  const [draft, setDraft] = useState('')
  const [model, setModel] = useState<GuanlanModelTierValue>(DEFAULT_GUANLAN_MODEL_TIER)
  const [openMenu, setOpenMenu] = useState<'scene' | 'model' | null>(null)
  const sceneMenuOpen = openMenu === 'scene'
  const editorRef = useRef<HTMLTextAreaElement>(null)
  const canSend = draft.trim().length > 0 && !creating
  useEffect(() => {
    if (import.meta.env.VITE_ORCA_MANAGED !== '1' || nativeChatViewPrefetched) {
      return
    }
    const prefetch = (): void => {
      if (!nativeChatViewPrefetched) {
        nativeChatViewPrefetched = true
        void loadNativeChatViewImpl().catch(() => {})
      }
    }
    const supportsIdle = typeof window.requestIdleCallback === 'function'
    if (supportsIdle && typeof window.cancelIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(prefetch, { timeout: 1500 })
      return () => window.cancelIdleCallback(idleId)
    }
    const timerId = window.setTimeout(prefetch, 800)
    return () => window.clearTimeout(timerId)
  }, [])
  React.useLayoutEffect(() => {
    const editor = editorRef.current
    if (!editor || CSS.supports('field-sizing', 'content')) {
      return
    }
    editor.style.height = 'auto'
    if (draft) {
      editor.style.height = `${editor.scrollHeight}px`
    }
  }, [draft])
  const scene = useDismissibleMenu(sceneMenuOpen, () => setOpenMenu(null))

  function sendPrompt(options: { prompt: string; title?: string }): void {
    setOpenMenu(null)
    startNewManagedAdvisorChat({ ...options, model })
  }
  function sendDraft(event: React.SyntheticEvent): void {
    event.preventDefault()
    if (canSend) {
      sendPrompt({ prompt: draft })
    }
  }
  const scenes = [
    ...scenePages,
    ...quickPrompts.slice(0, 2).map(([label, prompt]) => ({
      label,
      open: () => {
        setDraft(prompt)
        setOpenMenu(null)
        editorRef.current?.focus()
      }
    }))
  ]

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-x-hidden overflow-y-auto scrollbar-sleek bg-white px-4 pt-8 pb-16 sm:px-6">
      <div className="my-auto flex w-full max-w-[740px] shrink-0 flex-col items-center gap-5">
        <h1 className="text-center text-[26px] font-semibold tracking-tight text-[#0D0D0D] sm:text-[30px]">
          今天想看哪块经营？
        </h1>
        {error ? (
          <p
            role="alert"
            className="rounded-lg bg-[#F4F4F4] px-3 py-1.5 text-center text-xs text-[#555555]"
          >
            {error}
          </p>
        ) : null}
        <form
          className="w-full rounded-[26px] border border-black/[0.11] bg-white px-4 pt-3.5 pb-3 shadow-[0_2px_12px_rgba(0,0,0,0.06)] transition-all focus-within:border-black/[0.24] focus-within:shadow-[0_4px_20px_rgba(0,0,0,0.08)] motion-reduce:transition-none"
          onSubmit={sendDraft}
        >
          <textarea
            ref={editorRef}
            rows={1}
            value={draft}
            aria-label="经营提问"
            placeholder="问经营盈亏、站点异常或成本偏差…"
            className="block max-h-44 min-h-6 w-full resize-none bg-transparent text-base leading-6 text-[#0D0D0D] outline-none [field-sizing:content] placeholder:text-[#8E8E8E]"
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              const { isComposing, keyCode } = event.nativeEvent
              if (event.key === 'Enter' && !event.shiftKey && !isComposing && keyCode !== 229) {
                sendDraft(event)
              }
            }}
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <div ref={scene.containerRef} className="relative shrink-0">
                <button
                  ref={scene.triggerRef}
                  type="button"
                  aria-label="快捷场景"
                  title="快捷场景"
                  aria-expanded={sceneMenuOpen}
                  aria-controls={sceneMenuOpen ? scene.id : undefined}
                  className="flex size-8 items-center justify-center rounded-full text-[#555555] transition-colors hover:bg-black/[0.06]"
                  onClick={() => setOpenMenu((menu) => (menu === 'scene' ? null : 'scene'))}
                >
                  <Plus className="size-[18px]" />
                </button>
                {sceneMenuOpen && (
                  <div
                    id={scene.id}
                    role="group"
                    aria-label="快捷场景"
                    className="absolute bottom-full left-0 z-10 mb-2 max-h-[min(15rem,30dvh)] w-56 max-w-[calc(100vw-4rem)] overflow-y-auto scrollbar-sleek rounded-xl border border-black/[0.08] bg-white p-1.5 shadow-[0_4px_20px_rgba(0,0,0,0.08)]"
                  >
                    {scenes.map(({ label, open }) => (
                      <button key={label} {...sceneItemProps} onClick={open}>
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <span className="min-w-0 truncate rounded-full bg-[#F4F4F4] px-2.5 py-1 text-xs font-medium text-[#555555]">
                {isStationSeat ? '所辖站点数据' : '全公司经营数据'}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <GuanlanModelTierPicker
                value={model}
                open={openMenu === 'model'}
                disabled={creating}
                onOpenChange={(open) => setOpenMenu(open ? 'model' : null)}
                onSelect={setModel}
              />
              <button
                type="submit"
                aria-label="发送提问"
                title="发送提问"
                disabled={!canSend}
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-full transition-colors',
                  canSend
                    ? 'bg-[#0D0D0D] text-white hover:bg-[#262626]'
                    : 'cursor-not-allowed bg-[#E5E5E5] text-[#999999]'
                )}
              >
                <ArrowUp className="size-5" />
              </button>
            </div>
          </div>
        </form>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {quickPrompts.map(([label, prompt]) => (
            <button
              key={label}
              type="button"
              disabled={creating}
              onClick={() => sendPrompt({ title: label, prompt })}
              className="rounded-full border border-black/[0.08] px-3 py-1.5 text-xs text-[#666666] transition-colors hover:bg-black/[0.04] hover:text-[#0D0D0D] disabled:opacity-50"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

export default function ManagedAdvisorChatSurface(): React.JSX.Element {
  const activeEntry = useManagedChatStore((state) =>
    state.sessions.find((session) => session.sessionId === state.activeSessionId)
  )
  const isCollectionDiagnosis = activeEntry?.kind === 'collection_diagnosis'
  const binding = useMemo(
    () => (activeEntry && !isCollectionDiagnosis ? getActiveManagedRuntimeBinding() : null),
    [activeEntry, isCollectionDiagnosis]
  )
  const viewTab = useMemo(() => {
    if (!activeEntry || !binding) {
      return null
    }
    return {
      tabId: activeEntry.sessionId,
      worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
      conversation: `${binding.executionHostId}:${activeEntry.sessionId}`
    }
  }, [activeEntry, binding])
  if (!activeEntry) {
    return <ManagedAdvisorWelcome />
  }
  const { sessionId } = activeEntry
  if (isCollectionDiagnosis) {
    return (
      <div {...chatSurfaceProps}>
        <CollectionDiagnosisChatView key={sessionId} sessionId={sessionId} />
      </div>
    )
  }
  if (!binding || !viewTab) {
    return (
      <p role="status" className="my-auto px-4 text-center text-sm text-[#666666]">
        当前登录会话已断开，请重新登录后再发起对话。
      </p>
    )
  }
  return (
    <div {...chatSurfaceProps}>
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <NativeChatViewTabContext value={viewTab}>
          <NativeChatPaneLifetime isVisible shown conversationKey={viewTab.conversation}>
            <NativeChatHostOutageOwner target={binding.target}>
              <NativeChatComposerEditorOwner>
                <Suspense fallback={chatLoading}>
                  <NativeChatView
                    mode="structured"
                    tabId={sessionId}
                    sessionId={sessionId}
                    target={binding.target}
                    agent="opencode"
                    isVisible
                    isFocusedGroup
                  />
                </Suspense>
              </NativeChatComposerEditorOwner>
            </NativeChatHostOutageOwner>
          </NativeChatPaneLifetime>
        </NativeChatViewTabContext>
      </div>
      <p className="shrink-0 bg-[#FFFFFF] px-3 py-1.5 text-center text-[11px] text-[#8E8E8E]">
        观澜经营参谋基于本公司已同步经营数据生成，重要决策请结合实际核对。
      </p>
    </div>
  )
}
