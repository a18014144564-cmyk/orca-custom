import React, { Suspense, useEffect, useMemo } from 'react'
import {
  ArrowUpRight,
  BarChart3,
  Building2,
  CalendarClock,
  FileSpreadsheet,
  Layers,
  MessageSquarePlus
} from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import { appStoreActions } from '@/store/actions'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { NativeChatComposerEditorOwner } from '../native-chat/composer/editor/native-chat-composer-editor-owner'
import { NativeChatHostOutageOwner } from '../native-chat/host-access/native-chat-host-outage-owner'
import { NativeChatPaneLifetime } from '../native-chat/pane/ownership/native-chat-pane-lifetime'
import { NativeChatViewTabContext } from '../native-chat/pane/ownership/native-chat-view-memory'
import { GUANLAN_ENGLISH_SUB, GuanlanSealLogo, resolveGuanlanCoBranding } from './GuanlanBrand'
import { getActiveManagedRuntimeBinding } from './fengshen-rpc-client'
import {
  refreshManagedChatHistory,
  startNewManagedAdvisorChat,
  useManagedChatStore
} from './managed-chat-store'
import { readStoredManagedUserSummary } from './types'

const NativeChatView = lazy(() => import('../native-chat/NativeChatView'))

export default function ManagedAdvisorChatSurface(): React.JSX.Element {
  const user = useMemo(() => readStoredManagedUserSummary(), [])
  const branding = useMemo(() => resolveGuanlanCoBranding(user.tenantName), [user.tenantName])
  const binding = useMemo(() => getActiveManagedRuntimeBinding(), [])
  const chatStore = useManagedChatStore()

  useEffect(() => {
    void refreshManagedChatHistory()
  }, [])

  const activeEntry = useMemo(
    () => chatStore.sessions.find((s) => s.sessionId === chatStore.activeSessionId) ?? null,
    [chatStore.activeSessionId, chatStore.sessions]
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

  if (activeEntry && binding && viewTab) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col bg-background text-foreground">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <GuanlanSealLogo size={26} className="rounded-md shadow-2xs" />
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold tracking-tight">{activeEntry.title}</h1>
              <p className="truncate text-[11px] text-muted-foreground">{branding.documentTitle}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1.5 text-xs"
              onClick={() => appStoreActions.openSkillsPage()}
            >
              <Layers className="size-3.5" />
              <span>模块部</span>
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-7 gap-1.5 bg-[#18181b] text-xs text-[#faf8f5] hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white dark:hover:bg-[#c2410c]"
              disabled={chatStore.creating}
              onClick={() => void startNewManagedAdvisorChat()}
            >
              <MessageSquarePlus className="size-3.5" />
              <span>新建问询</span>
            </Button>
          </div>
        </header>

        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <NativeChatViewTabContext value={viewTab}>
            <NativeChatPaneLifetime
              isVisible={true}
              shown={true}
              conversationKey={viewTab.conversation}
            >
              <NativeChatHostOutageOwner target={binding.target}>
                <NativeChatComposerEditorOwner>
                  <Suspense
                    fallback={
                      <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
                        正在连接经营参谋对话界面…
                      </div>
                    }
                  >
                    <NativeChatView
                      mode="structured"
                      tabId={activeEntry.sessionId}
                      sessionId={activeEntry.sessionId}
                      target={binding.target}
                      agent="opencode"
                      isVisible={true}
                      isFocusedGroup={true}
                    />
                  </Suspense>
                </NativeChatComposerEditorOwner>
              </NativeChatHostOutageOwner>
            </NativeChatPaneLifetime>
          </NativeChatViewTabContext>
        </div>
      </div>
    )
  }

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto bg-background px-6 py-10 text-foreground">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(234,88,12,0.07),transparent_52%)]"
      />
      <div className="relative flex w-full max-w-2xl flex-col items-center gap-7">
        {/* 观澜篆章徽标与组合冠名主标题 */}
        <div className="flex flex-col items-center text-center">
          <GuanlanSealLogo
            size={64}
            className="mb-4 rounded-2xl shadow-lg shadow-black/20 ring-1 ring-black/10 dark:ring-white/10"
          />
          <div className="mb-1.5 inline-flex items-center gap-2 rounded-full border border-[#ea580c]/25 bg-[#ea580c]/8 px-3 py-0.5 text-[11px] font-semibold tracking-wider text-[#c2410c] dark:border-[#ea580c]/30 dark:bg-[#ea580c]/15 dark:text-[#fb923c]">
            <span>{GUANLAN_ENGLISH_SUB}</span>
            {user.username ? <span>· {user.username}</span> : null}
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-[26px]">
            {branding.heroHeadline}
          </h1>
          <p className="mt-2 max-w-lg text-xs leading-6 text-muted-foreground sm:text-[13px]">
            观全局经营波澜，掌站点盈亏脉络。随时发起经营问询，或一键直查常用业务报表。
          </p>
        </div>

        {chatStore.error ? (
          <div className="w-full rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-center text-xs text-destructive">
            {chatStore.error}
          </div>
        ) : null}

        {/* 高管高频参谋快捷卡片 */}
        <div className="grid w-full gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => appStoreActions.openSkillsPage()}
            className="group flex flex-col gap-1.5 rounded-xl border border-border bg-card/85 p-4 text-left transition-all hover:border-[#ea580c]/45 hover:bg-accent/40 hover:shadow-xs"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-foreground">
                <BarChart3 className="size-4 text-[#ea580c] dark:text-[#fb923c]" />
                <span>商圈片与站点日经营速览</span>
              </span>
              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#c2410c] dark:text-[#fb923c]">
                常用报表
                <ArrowUpRight className="size-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              一键查看官方与本公司常用报表，快速汇总完单、出勤与站点明细
            </p>
          </button>

          <button
            type="button"
            disabled={chatStore.creating}
            onClick={() =>
              void startNewManagedAdvisorChat({
                title: '三档分片盈亏穿透诊断',
                prompt:
                  '请从整体经营、商圈片、异常站点三个层级分析最近一周的盈亏，和上一周比较，找出波动最大的站点、主要原因与优先改进建议。缺少数据时请注明。'
              })
            }
            className="group flex flex-col gap-1.5 rounded-xl border border-border bg-card/85 p-4 text-left transition-all hover:border-[#ea580c]/45 hover:bg-accent/40 hover:shadow-xs disabled:opacity-60"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-foreground">
                <Building2 className="size-4 text-[#ea580c] dark:text-[#fb923c]" />
                <span>三档分片盈亏穿透诊断</span>
              </span>
              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#c2410c] dark:text-[#fb923c]">
                参谋问询
                <ArrowUpRight className="size-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              从总盘 → 商圈片 → 异常站点逐层拆解波动原因，定位核心改进抓手
            </p>
          </button>

          <button
            type="button"
            disabled={chatStore.creating}
            onClick={() =>
              void startNewManagedAdvisorChat({
                title: '费用台账与成本偏差核验',
                prompt:
                  '请核对最近一个已结算月份的账单、线下成本和报销记录，按站点和费用类别找出重复、漏记或金额不一致的条目，列出差额、核对依据和建议处理顺序。缺少凭据的条目请单独列出。'
              })
            }
            className="group flex flex-col gap-1.5 rounded-xl border border-border bg-card/85 p-4 text-left transition-all hover:border-[#ea580c]/45 hover:bg-accent/40 hover:shadow-xs disabled:opacity-60"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-foreground">
                <FileSpreadsheet className="size-4 text-[#ea580c] dark:text-[#fb923c]" />
                <span>费用台账与成本偏差核验</span>
              </span>
              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#c2410c] dark:text-[#fb923c]">
                台账复盘
                <ArrowUpRight className="size-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              围绕账单、线下成本与报销条目交叉核对，辅助精细化经营核算
            </p>
          </button>

          <button
            type="button"
            onClick={() => appStoreActions.openAutomationsPage()}
            className="group flex flex-col gap-1.5 rounded-xl border border-border bg-card/85 p-4 text-left transition-all hover:border-[#ea580c]/45 hover:bg-accent/40 hover:shadow-xs"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-foreground">
                <CalendarClock className="size-4 text-[#ea580c] dark:text-[#fb923c]" />
                <span>每日早报与定时巡检推送</span>
              </span>
              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#c2410c] dark:text-[#fb923c]">
                定时任务
                <ArrowUpRight className="size-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </span>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              按需设置每日经营早报与钉钉协同提醒，定时自动汇总关键指标
            </p>
          </button>
        </div>

        {/* 主操作栏 */}
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button
            type="button"
            className="h-9 gap-2 bg-[#18181b] px-5 text-xs font-semibold text-[#faf8f5] shadow-xs hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white dark:hover:bg-[#c2410c]"
            disabled={chatStore.creating}
            onClick={() => void startNewManagedAdvisorChat()}
          >
            <MessageSquarePlus className="size-4 text-[#fb923c] dark:text-white" />
            <span>{chatStore.creating ? '正在打开参谋室…' : '开启专属参谋问询'}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-9 gap-2 px-4 text-xs font-medium"
            onClick={() => appStoreActions.openSkillsPage()}
          >
            <Layers className="size-4" />
            <span>进入模块部</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
