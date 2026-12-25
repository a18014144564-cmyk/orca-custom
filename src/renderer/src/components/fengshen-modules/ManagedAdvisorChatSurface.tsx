import React, { Suspense, useEffect, useMemo } from 'react'
import { Layers, MessageSquarePlus, Sparkles } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import { appStoreActions } from '@/store/actions'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { NativeChatComposerEditorOwner } from '../native-chat/composer/editor/native-chat-composer-editor-owner'
import { NativeChatHostOutageOwner } from '../native-chat/host-access/native-chat-host-outage-owner'
import { NativeChatPaneLifetime } from '../native-chat/pane/ownership/native-chat-pane-lifetime'
import { NativeChatViewTabContext } from '../native-chat/pane/ownership/native-chat-view-memory'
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
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-tight">{activeEntry.title}</h1>
            <p className="truncate text-[11px] text-muted-foreground">
              {user.tenantName || '风神经营参谋'} · 数据自动按当前岗位只读视图缩圈
            </p>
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
              className="h-7 gap-1.5 text-xs"
              disabled={chatStore.creating}
              onClick={() => void startNewManagedAdvisorChat()}
            >
              <MessageSquarePlus className="size-3.5" />
              <span>新建对话</span>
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
    <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto bg-background px-6 py-10 text-foreground">
      <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-7 shadow-xs">
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-border bg-muted/50 px-3 py-1 text-xs font-medium text-muted-foreground">
          <Sparkles className="size-3.5 text-foreground" />
          <span>{user.tenantName || '风神经营参谋'}</span>
          {user.username ? <span>· {user.username}</span> : null}
        </div>

        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          欢迎使用风神经营参谋
        </h1>
        <p className="mt-2 text-xs leading-6 text-muted-foreground">
          您可以直接开启专属私密对话，让经营参谋实时分析您权限范围内的站点完单、出勤率与经营明细；也可以进入「模块部」一键 0-Token 秒刷常用经营报表。
        </p>

        {chatStore.error ? (
          <div className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {chatStore.error}
          </div>
        ) : null}

        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            className="gap-2 text-xs font-medium"
            disabled={chatStore.creating}
            onClick={() => void startNewManagedAdvisorChat()}
          >
            <MessageSquarePlus className="size-4" />
            <span>{chatStore.creating ? '正在打开对话…' : '开始新对话'}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            className="gap-2 text-xs font-medium"
            onClick={() => appStoreActions.openSkillsPage()}
          >
            <Layers className="size-4" />
            <span>进入模块部（0-Token 秒刷）</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
