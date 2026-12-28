import { describe, expect, it } from 'vitest'
import { isChromeShapedSiteHost } from '../browser/identity/browser-site-hosts'
import { buildReturnToGeminiMessage, isDispatchTaskClosed } from './dispatch-model'
import {
  classifyDispatchBotItemsBySession,
  collectDispatchBoundWindowIndex,
  filterDispatchBotNeedsYouItems,
  formatDispatchSubTabTitle,
  isDispatchBoundBotHome,
  isDispatchBoundPaneOrSession,
  resolveDispatchLiveWindowStatus
} from './dispatch-window-sync'
import { toSyncedWindow } from './dispatch-sync-sanitize'
import {
  buildAttachGeminiImagesScript,
  buildDispatchInjectScript,
  buildScrollGeminiToBottomScript,
  isAllowedGoogleUrl
} from './dispatch-gemini-scripts'
import {
  buildApprovalSyncToGeminiMessage,
  buildAskGeminiForDecisionMessage,
  consumeDispatchApprovalDecision,
  recordDispatchApprovalDecision,
  sanitizeForGeminiReturn
} from './dispatch-return-sanitize'
import { splitTaskGoalSegments } from './dispatch-task-goal-highlight'
import {
  buildHydrateGeminiSentScript,
  buildMarkGeminiSentScript,
  dispatchTextFingerprint,
  isMarkedReturnedToGemini,
  isMarkedSentToOrca,
  markReturnedToGemini,
  markSentToOrca,
  mergeDispatchSentMarks,
  summarizeDispatchCollapsedText,
  unmarkReturnedToGemini
} from './dispatch-sent-marks'
import { mergeDispatchSyncPayloads, EMPTY_DISPATCH_SYNC_PAYLOAD } from './dispatch-sync'
import { parseDispatchAgentRead } from './dispatch-chat-read'
import { chatPaneKey } from '../agent-session/view/chat-pane-address'
import {
  decideDispatchGeminiUrlAutoBind,
  findDispatchBindingForChat,
  findDispatchBindingForSession,
  formatDispatchWindowShortTitle,
  hasDuplicateDispatchGeminiUrl,
  isGeminiChatConversationUrl,
  isSameGeminiUrl,
  shouldActivateNotebookOnTaskSwitch,
  upgradeDispatchWindowLabel
} from './dispatch-session-binding'
import {
  aggregateProjectWindows,
  GEMINI_HUB_LOCAL_MODE_KEY,
  pickBestGeminiHubHost,
  pickDefaultDispatchHostId
} from './dispatch-gemini-hub'

describe('dispatch b73 helpers', () => {
  it('allows Gemini/auth/static hosts and blocks other Google apps', () => {
    expect(isAllowedGoogleUrl('https://gemini.google.com/app')).toBe(true)
    expect(
      isAllowedGoogleUrl(
        'https://www.google.com/sorry/index?continue=https://gemini.google.com/app/55253ef81dd73565'
      )
    ).toBe(true)
    expect(
      isAllowedGoogleUrl(
        'https://www.google.com.hk/sorry/index?continue=https://gemini.google.com/app/123'
      )
    ).toBe(true)
    expect(isAllowedGoogleUrl('https://www.google.com/search?q=test')).toBe(false)
    expect(isAllowedGoogleUrl('https://accounts.google.com/ServiceLogin')).toBe(true)
    expect(isAllowedGoogleUrl('https://accounts.youtube.com/accounts/SetSID')).toBe(true)
    expect(isAllowedGoogleUrl('https://myaccount.google.com/')).toBe(true)
    expect(isAllowedGoogleUrl('https://gds.google.com/web/recoveryoptions')).toBe(true)
    expect(isAllowedGoogleUrl('https://consent.google.com/')).toBe(true)
    expect(isAllowedGoogleUrl('https://ogs.google.com/u/0/widget')).toBe(true)
    expect(isAllowedGoogleUrl('https://ssl.gstatic.com/ui/v1/x.js')).toBe(true)
    expect(isAllowedGoogleUrl('https://lh3.googleusercontent.com/a/avatar')).toBe(true)

    expect(isAllowedGoogleUrl('https://one.google.com/home')).toBe(false)
    expect(isAllowedGoogleUrl('https://drive.google.com/')).toBe(false)
    expect(isAllowedGoogleUrl('https://mail.google.com/')).toBe(false)
    expect(isAllowedGoogleUrl('https://www.google.com/')).toBe(false)
    expect(isAllowedGoogleUrl('https://example.com/')).toBe(false)
  })

  it('prefers logged-in remote win over unlogged-in local Win desktop', () => {
    const decision = pickBestGeminiHubHost({
      isWinDesktop: true,
      candidates: [
        {
          id: 'local',
          platform: 'win',
          isLocal: true,
          connected: true,
          loggedIn: false,
          itemCount: 1
        },
        {
          id: 'runtime:win-home',
          platform: 'win',
          isLocal: false,
          connected: true,
          loggedIn: true,
          itemCount: 14
        },
        {
          id: 'runtime:mac',
          platform: 'mac',
          isLocal: false,
          connected: true,
          loggedIn: true,
          itemCount: 24
        }
      ]
    })
    expect(decision).toEqual({ mode: 'remote', hostId: 'runtime:win-home' })
  })

  it('prefers remote win with real projects over empty local host', () => {
    const hostId = pickDefaultDispatchHostId([
      { id: 'local', itemCount: 0, connected: true, isLocal: true },
      { id: 'runtime:win', itemCount: 14, connected: true, isLocal: false },
      { id: 'runtime:mac', itemCount: 24, connected: false, isLocal: false }
    ])
    expect(hostId).toBe('runtime:win')
  })

  it('aggregates open windows across all worktrees and strips refs/heads/', () => {
    const aggregated = aggregateProjectWindows([
      {
        id: 'wt-1',
        name: 'main-wt',
        branch: 'refs/heads/main',
        windows: [{ id: 'w1', paneKey: 'p1' }]
      },
      {
        id: 'wt-2',
        name: 'feat-wt',
        branch: 'refs/remotes/origin/feat/dispatch',
        windows: [
          { id: 'w2', paneKey: 'p2' },
          { id: 'w3', paneKey: 'p3' }
        ]
      }
    ])
    expect(aggregated).toEqual([
      { window: { id: 'w1', paneKey: 'p1' }, worktreeId: 'wt-1', worktreeLabel: 'main' },
      { window: { id: 'w2', paneKey: 'p2' }, worktreeId: 'wt-2', worktreeLabel: 'feat/dispatch' },
      { window: { id: 'w3', paneKey: 'p3' }, worktreeId: 'wt-2', worktreeLabel: 'feat/dispatch' }
    ])
  })

  it('bumps hub preference storage key to v3 so all devices default to local native Gemini web', () => {
    expect(GEMINI_HUB_LOCAL_MODE_KEY).toBe('orca.custom.dispatch.geminiHubPref.v3')
  })

  it('injects Trusted-Types-safe monochrome icon actions on responses and code blocks without innerHTML', () => {
    const script = buildDispatchInjectScript('tok-test-1', 'console')
    expect(script).toContain('createElementNS(SVG_NS')
    expect(script).toContain('data-orca-tip')
    expect(script).toContain('发给绑定窗口')
    expect(script).toContain('新开聊天窗口派发')
    expect(script).toContain('attachCodeBlockBars')
    expect(script).toContain('extractCodeBlockText')
    expect(script).toContain('发送代码块到绑定窗口')
    expect(script).not.toContain('#1a73e8')
    expect(script).not.toContain('.innerHTML')
  })

  it('tracks closed windows locally without syncing them across peers', () => {
    const closedWin = {
      id: 'w-closed',
      kind: 'project' as const,
      hostRuntimeId: 'rt-1',
      hostLabel: 'win',
      agent: 'antigravity',
      label: 'win · demo · Tab 1',
      status: 'idle' as const,
      closed: true
    }
    expect(isDispatchTaskClosed({ windows: [closedWin] })).toBe(true)
    expect(
      isDispatchTaskClosed({ windows: [closedWin, { ...closedWin, id: 'w-open', closed: false }] })
    ).toBe(false)
    expect(isDispatchTaskClosed({ windows: [] })).toBe(false)
    expect('closed' in toSyncedWindow(closedWin)).toBe(false)
  })

  it('presents Chrome-shaped identity only on gemini.google.com and skips DOM writes while streaming', () => {
    expect(isChromeShapedSiteHost('gemini.google.com')).toBe(true)
    expect(isChromeShapedSiteHost('accounts.google.com')).toBe(false)
    expect(isChromeShapedSiteHost('accounts.youtube.com')).toBe(false)
    const script = buildDispatchInjectScript('tok-stream', 'console')
    expect(script).toContain('isGenerating')
    expect(script).toContain('idx === nodes.length - 1')
    expect(script).toContain('orca-dispatch-overlay-root')
    expect(script).not.toContain('MutationObserver')
    expect(script).not.toContain('infinite-scroller{background:')
  })

  it('matches dispatch bindings by orcaSessionId, botSessionId, and chatPaneKey', () => {
    const state = {
      tasks: [
        {
          id: 't1',
          title: 'Task 1',
          geminiUrl: 'https://gemini.google.com/app',
          geminiTitle: 'Gemini',
          windows: [
            {
              id: 'w1',
              kind: 'project' as const,
              hostRuntimeId: 'rt-1',
              hostLabel: 'win',
              orcaSessionId: 'sess-proj',
              agent: 'antigravity',
              label: 'w1',
              status: 'idle' as const
            },
            {
              id: 'w2',
              kind: 'bot' as const,
              hostRuntimeId: 'rt-1',
              hostLabel: 'win',
              botSessionId: 'sess-bot',
              agent: 'antigravity',
              label: 'w2',
              status: 'idle' as const
            },
            {
              id: 'w3',
              kind: 'project' as const,
              hostRuntimeId: 'rt-1',
              hostLabel: 'win',
              paneKey: chatPaneKey('sess-pane'),
              agent: 'antigravity',
              label: 'w3',
              status: 'idle' as const
            }
          ],
          activeWindowIndex: 0,
          unread: false,
          createdAt: 1,
          updatedAt: 1
        }
      ]
    }
    expect(findDispatchBindingForSession(state, 'sess-proj')?.window.id).toBe('w1')
    expect(findDispatchBindingForSession(state, 'sess-bot')?.window.id).toBe('w2')
    expect(findDispatchBindingForSession(state, 'sess-pane')?.window.id).toBe('w3')
    expect(findDispatchBindingForSession(state, 'missing')).toBeNull()
    expect(findDispatchBindingForSession(state, null)).toBeNull()
    const botState = {
      activeTaskId: 't1',
      tasks: [
        {
          ...state.tasks[0]!,
          windows: [{ ...state.tasks[0]!.windows[1]!, botId: 'bot-1', worktreeId: 'wt-bot-1' }]
        }
      ]
    }
    expect(
      findDispatchBindingForChat(botState, { sessionId: 'other', botId: 'bot-1' })?.task.id
    ).toBe('t1')
    expect(
      findDispatchBindingForChat(botState, { sessionId: 'other', worktreeId: 'wt-bot-1' })?.task.id
    ).toBe('t1')
    expect(
      findDispatchBindingForChat(botState, { sessionId: null, allowActiveFallback: true })?.task.id
    ).toBe('t1')
    expect(
      formatDispatchWindowShortTitle({
        kind: 'project',
        hostLabel: 'win',
        repoName: 'orca代理商版',
        worktreeName: 'orca代理商版',
        agent: 'antigravity',
        label: 'win · orca代理商版 · 主窗口'
      })
    ).toBe('orca代理商版')
    expect(
      formatDispatchWindowShortTitle({
        kind: 'project',
        hostLabel: 'win',
        repoName: 'orca代理商版',
        worktreeName: 'orca代理商版',
        agent: 'antigravity',
        label: upgradeDispatchWindowLabel(
          {
            id: 'w1',
            kind: 'project',
            hostRuntimeId: 'rt-1',
            hostLabel: 'win',
            repoName: 'orca代理商版',
            worktreeName: 'orca代理商版',
            agent: 'antigravity',
            label: 'win · orca代理商版 · 主窗口',
            status: 'idle'
          },
          '观澜线上冒烟'
        )
      })
    ).toBe('orca代理商版 · 观澜线上冒烟')
    expect(isGeminiChatConversationUrl('https://gemini.google.com/app/02f24421c78c7eb9')).toBe(true)
    expect(
      isGeminiChatConversationUrl('https://gemini.google.com/notebook/47fd87f7-4670-49df-a70a')
    ).toBe(false)
    const tasks = [
      { id: 'code', title: '代码执行', geminiUrl: 'https://gemini.google.com/app/aaa111' },
      { id: 'ui', title: 'ui设计', geminiUrl: 'https://gemini.google.com/notebook/nb1' }
    ]
    expect(
      decideDispatchGeminiUrlAutoBind({
        tasks,
        task: tasks[1]!,
        url: 'https://gemini.google.com/app/aaa111'
      })
    ).toEqual({ kind: 'owned-by-other', ownerTask: tasks[0] })
    expect(
      decideDispatchGeminiUrlAutoBind({
        tasks,
        task: tasks[1]!,
        url: 'https://gemini.google.com/app/bbb222'
      })
    ).toEqual({ kind: 'auto-bind' })
    expect(
      decideDispatchGeminiUrlAutoBind({
        tasks,
        task: tasks[0]!,
        url: 'https://gemini.google.com/app/bbb222'
      })
    ).toEqual({ kind: 'diverged' })
  })

  it('detects duplicate Gemini URLs across tasks bound to different notebooks', () => {
    const sharedUrl = 'https://gemini.google.com/app/abc123'
    const tasks = [
      { id: 't1', geminiUrl: sharedUrl, notebookName: '大明白bot窗口修复' },
      { id: 't2', geminiUrl: sharedUrl, notebookName: '风神·托管版 Orca（参谋室）' },
      { id: 't3', geminiUrl: 'https://gemini.google.com/app', notebookName: '另一个' }
    ]
    expect(hasDuplicateDispatchGeminiUrl(tasks, tasks[0])).toBe(true)
    expect(hasDuplicateDispatchGeminiUrl(tasks, tasks[1])).toBe(true)
    expect(hasDuplicateDispatchGeminiUrl(tasks, tasks[2])).toBe(false)
    expect(shouldActivateNotebookOnTaskSwitch(sharedUrl, '大明白bot窗口修复', true)).toBe(true)
    expect(shouldActivateNotebookOnTaskSwitch(sharedUrl, '大明白bot窗口修复', false)).toBe(false)
    expect(
      shouldActivateNotebookOnTaskSwitch(
        'https://gemini.google.com/app',
        '大明白bot窗口修复',
        false
      )
    ).toBe(true)
  })

  it('immediately picks connected remote win with projects on client win32 PC while probing or unlogged-in', () => {
    for (const localLoggedIn of [null, false] as const) {
      expect(
        pickBestGeminiHubHost({
          isWinDesktop: true,
          candidates: [
            {
              id: 'local',
              platform: 'win',
              isLocal: true,
              connected: true,
              loggedIn: localLoggedIn,
              itemCount: 0
            },
            {
              id: 'runtime:win-home',
              platform: 'win',
              isLocal: false,
              connected: true,
              loggedIn: null,
              itemCount: 16
            },
            {
              id: 'runtime:mac',
              platform: 'mac',
              isLocal: false,
              connected: true,
              loggedIn: null,
              itemCount: 24
            }
          ]
        })
      ).toEqual({ mode: 'remote', hostId: 'runtime:win-home' })
    }
  })

  it('keeps main win32 PC local once local Gemini is confirmed logged in', () => {
    expect(
      pickBestGeminiHubHost({
        isWinDesktop: true,
        candidates: [
          {
            id: 'local',
            platform: 'win',
            isLocal: true,
            connected: true,
            loggedIn: true,
            itemCount: 16
          },
          {
            id: 'runtime:mac',
            platform: 'mac',
            isLocal: false,
            connected: true,
            loggedIn: true,
            itemCount: 24
          }
        ]
      })
    ).toEqual({ mode: 'local', hostId: 'local' })
  })

  it('matches same Gemini conversation URLs across account index and query noise', () => {
    expect(
      isSameGeminiUrl(
        'https://gemini.google.com/app/02f24421c78c7eb9',
        'https://gemini.google.com/u/0/app/02f24421c78c7eb9/?hl=zh-CN'
      )
    ).toBe(true)
    expect(
      isSameGeminiUrl(
        'https://gemini.google.com/app/02f24421c78c7eb9',
        'https://gemini.google.com/app/c7f87ceeb1961e4d'
      )
    ).toBe(false)
    expect(
      decideDispatchGeminiUrlAutoBind({
        tasks: [
          {
            id: 't1',
            title: '代码执行',
            geminiUrl: 'https://gemini.google.com/app/02f24421c78c7eb9'
          }
        ],
        task: {
          id: 't1',
          title: '代码执行',
          geminiUrl: 'https://gemini.google.com/app/02f24421c78c7eb9'
        },
        url: 'https://gemini.google.com/u/0/app/02f24421c78c7eb9'
      })
    ).toEqual({ kind: 'update-title' })
  })

  it('sanitizes return-to-Gemini messages to avoid false safety refusals', () => {
    const cleaned = sanitizeForGeminiReturn(
      'Vitest 红蓝测试 r2-hardening，黑话扫描零 OAuth Device Flow 命中，见 [a.ts](file:///C:/repo/a.ts#L10)，收到 @FengshenCode 终审。'
    )
    expect(cleaned).not.toContain('红蓝测试')
    expect(cleaned).not.toContain('黑话')
    expect(cleaned).not.toContain('OAuth')
    expect(cleaned).not.toContain('Device Flow')
    expect(cleaned).not.toContain('file:///')
    expect(cleaned).not.toContain('@FengshenCode')
    expect(cleaned).toContain('回归校验')
    expect(cleaned).toContain('文案术语检查')
    expect(cleaned).toContain('FengshenCode')
    const msg = buildReturnToGeminiMessage(
      {
        id: 'w1',
        kind: 'project',
        hostRuntimeId: 'rt-1',
        hostLabel: 'win',
        agent: 'antigravity',
        label: 'win · Add GitHub token',
        status: 'done'
      },
      '全部检查通过。'
    )
    expect(msg).not.toContain('【执行反馈')
    expect(msg).toContain('仅做方案评审')
    expect(msg).toContain('GitHub 凭证')
    expect(
      formatDispatchWindowShortTitle({
        kind: 'bot',
        hostLabel: 'win',
        botName: '大明白-观澜',
        agent: 'bot',
        label: 'win · 大明白-观澜 · UI 导航重构'
      })
    ).toBe('大明白-观澜 · UI 导航重构')
    expect(
      formatDispatchWindowShortTitle({
        kind: 'bot',
        hostLabel: 'win',
        botName: '大明白-观澜',
        agent: 'bot',
        label: 'win · Bot 大明白-观澜'
      })
    ).toBe('大明白-观澜')
    expect(
      formatDispatchSubTabTitle({
        kind: 'bot',
        hostLabel: 'win',
        botName: '大明白-观澜',
        agent: 'bot',
        label: upgradeDispatchWindowLabel(
          {
            id: 'w-bot',
            kind: 'bot',
            hostRuntimeId: 'rt-1',
            hostLabel: 'win',
            botName: '大明白-观澜',
            agent: 'bot',
            label: 'win · 大明白-观澜 · 子对话',
            status: 'idle'
          },
          'Gemini代码窗口'
        )
      })
    ).toBe('Gemini代码窗口')
    const bound = collectDispatchBoundWindowIndex([
      {
        id: 't1',
        title: '代码执行',
        geminiUrl: 'https://gemini.google.com/app/abc',
        geminiTitle: '代码执行',
        windows: [
          {
            id: 'w1',
            kind: 'bot',
            hostRuntimeId: 'rt-1',
            hostLabel: 'win',
            botId: 'bot-1',
            botName: '大明白-观澜',
            botSessionId: 'sess-side',
            orcaSessionId: 'sess-side',
            paneKey: chatPaneKey('sess-side'),
            agent: 'bot',
            label: 'win · 大明白-观澜 · Gemini代码窗口',
            status: 'working'
          }
        ],
        activeWindowIndex: 0,
        unread: false,
        createdAt: 1,
        updatedAt: 1
      }
    ])
    expect(isDispatchBoundPaneOrSession(bound, chatPaneKey('sess-side'), 'sess-side')).toBe(true)
    expect(isDispatchBoundPaneOrSession(bound, chatPaneKey('sess-other'), 'sess-other')).toBe(false)
    expect(isDispatchBoundBotHome(bound, 'bot-1', 'sess-home')).toBe(false)
    expect(isDispatchBoundBotHome(bound, 'bot-1', 'sess-home', true)).toBe(true)
    expect(isDispatchBoundBotHome(bound, 'bot-1', 'sess-side')).toBe(true)
    expect(bound.boundBotIds.has('bot-1')).toBe(true)
    const decisionPrompt = buildAskGeminiForDecisionMessage({
      botName: '大明白-观澜',
      title: '确认 PR #13 合并',
      decisions: [
        {
          question: '是否合并红蓝测试 PR？',
          replies: [
            { label: '立刻合并', detail: '合入主分支', recommended: true },
            { label: '先暂缓', recommended: false }
          ]
        }
      ]
    })
    expect(decisionPrompt).toContain('大明白-观澜')
    expect(decisionPrompt).toContain('A. 立刻合并（Bot 推荐）')
    expect(decisionPrompt).toContain('B. 先暂缓')
    expect(decisionPrompt).not.toContain('红蓝测试')
    const attachScript = buildAttachGeminiImagesScript([
      { name: 'shot-1.png', mimeType: 'image/png', base64: 'AAAA' }
    ])
    expect(attachScript).toContain('ClipboardEvent')
    expect(attachScript).toContain('shot-1.png')
    const scrollScript = buildScrollGeminiToBottomScript({ waitForContent: true })
    expect(scrollScript).toContain('infinite-scroller.chat-history')
    expect(scrollScript).toContain('__orcaDispatchScrollSeq')
    expect(scrollScript).toContain('wheel')
    const botItems = [
      { uid: 'i-code', status: 'needs_you', chat: { id: 'sess-code', kind: 'chat' } },
      { uid: 'i-ui', status: 'needs_you', chat: { id: 'sess-ui', kind: 'chat' } },
      { uid: 'i-home', status: 'needs_you', chat: { id: 'sess-home', kind: 'home' } },
      { uid: 'i-done', status: 'done', chat: { id: 'sess-code', kind: 'chat' } }
    ]
    expect(
      filterDispatchBotNeedsYouItems(botItems, {
        sessionId: 'sess-code',
        botHomeSessionId: 'sess-home'
      }).map((item) => item.uid)
    ).toEqual(['i-code'])
    expect(
      filterDispatchBotNeedsYouItems(botItems, {
        sessionId: 'sess-other',
        botHomeSessionId: 'sess-home'
      }).map((item) => item.uid)
    ).toEqual([])
    expect(
      filterDispatchBotNeedsYouItems(botItems, {
        sessionId: 'sess-home',
        botHomeSessionId: 'sess-home'
      }).map((item) => item.uid)
    ).toEqual(['i-home'])
    expect(
      filterDispatchBotNeedsYouItems(botItems, {
        sessionId: null,
        botHomeSessionId: 'sess-home'
      }).map((item) => item.uid)
    ).toEqual(['i-home'])
    const goalSegs = splitTaskGoalSegments(
      '【任务目标】解决 PR #28 合并冲突\n\n【处理要求】\n1. **转正并合并 2 个 PR**：\n```\n【任务目标】代码块内不拆\n```'
    )
    expect(goalSegs[0]).toEqual({ kind: 'goal', text: '【任务目标】解决 PR #28 合并冲突' })
    expect(goalSegs.some((s) => s.kind === 'goal' && s.text.includes('转正并合并'))).toBe(true)
    expect(goalSegs.at(-1)?.kind).toBe('text')
    expect(goalSegs.at(-1)?.text).toContain('【任务目标】代码块内不拆')
    expect(buildDispatchInjectScript('tok')).toContain('orca-goal-hl')
    expect(buildDispatchInjectScript('tok')).toContain('orca-sent-pill')
    expect(dispatchTextFingerprint('  Hello   World\n')).toBe(
      dispatchTextFingerprint('Hello World')
    )
    expect(buildMarkGeminiSentScript('Hello World')).toContain('__orcaDispatchMarkSent')
    markReturnedToGemini('测试回执内容', 'msg-99')
    expect(isMarkedReturnedToGemini('测试回执内容')).toBe(true)
    expect(isMarkedReturnedToGemini('其他内容', 'msg-99')).toBe(true)
    expect(isMarkedReturnedToGemini('未发送内容')).toBe(false)
    recordDispatchApprovalDecision({
      taskId: 't-merge',
      sessionId: 'sess-merge',
      botName: '大明白-观澜',
      title: 'PR #28 合并并发布',
      decision: '确认合并并发布'
    })
    const consumed = consumeDispatchApprovalDecision({ taskId: 't-merge', sessionId: 'sess-merge' })
    expect(consumed?.decision).toBe('确认合并并发布')
    expect(
      consumeDispatchApprovalDecision({ taskId: 't-merge', sessionId: 'sess-merge' })
    ).toBeNull()
    const mergedReturn = buildReturnToGeminiMessage(
      {
        id: 'w-merge',
        kind: 'bot',
        hostRuntimeId: 'rt-1',
        hostLabel: 'win',
        agent: 'bot',
        label: 'win · 大明白-观澜 · ui设计2',
        status: 'done'
      },
      'PR #28 已合并并发布 b78。',
      consumed
    )
    expect(mergedReturn).toContain(
      '已按你刚才的建议确认了「PR #28 合并并发布」（选择：确认合并并发布）'
    )
    expect(mergedReturn).toContain('下一步怎么推进')
    const syncPrompt = buildApprovalSyncToGeminiMessage({
      botName: '大明白-观澜',
      title: 'PR #28 合并并发布',
      decision: '确认合并并发布'
    })
    expect(syncPrompt).toContain('确认了「PR #28 合并并发布」')
    expect(
      resolveDispatchLiveWindowStatus({ rawState: 'done', hasRunningWorkers: true, unread: true })
    ).toBe('working')
    expect(
      resolveDispatchLiveWindowStatus({ rawState: 'done', hasWaitingWorkers: true, unread: false })
    ).toBe('waiting')
    expect(resolveDispatchLiveWindowStatus({ rawState: 'done', unread: false })).toBe('idle')
    expect(resolveDispatchLiveWindowStatus({ rawState: 'done', unread: true })).toBe('done')
    expect(
      resolveDispatchLiveWindowStatus({ rawState: 'done', unread: true, uncleanEnd: true })
    ).toBe('waiting')
    expect(
      resolveDispatchLiveWindowStatus({ rawState: 'done', unread: true, botItemState: 'working' })
    ).toBe('working')
    expect(
      resolveDispatchLiveWindowStatus({
        rawState: 'done',
        unread: true,
        botItemState: 'waiting-open'
      })
    ).toBe('waiting')
    expect(
      resolveDispatchLiveWindowStatus({ rawState: 'done', unread: true, sessionBoundary: true })
    ).toBe('idle')
    const itemStates = classifyDispatchBotItemsBySession([
      { status: 'working', chat: { id: 's-1', kind: 'chat', title: null }, links: [] },
      { status: 'waiting', chat: { id: 's-2', kind: 'chat', title: null }, links: [] },
      { status: 'needs_you', chat: { id: 's-3', kind: 'chat', title: null }, links: [] }
    ])
    expect(itemStates.get('s-1')).toBe('working')
    expect(itemStates.get('s-2')).toBe('waiting-open')
    expect(itemStates.get('s-3')).toBe('needs_you')
  })

  it('parses agent.read live state, background activity, alerts, and tail digest accurately', () => {
    const workingBg = parseDispatchAgentRead(
      'sess-bg',
      {
        orcaSessionId: 'sess-bg',
        kind: 'chat',
        agent: 'antigravity',
        source: 'chat',
        state: 'working',
        limited: true,
        entries: [
          { kind: 'tool', name: 'read_file', state: 'completed' },
          { kind: 'message', role: 'system', text: 'Started background command orca-worker.ps1' },
          { kind: 'message', role: 'assistant', text: '任务 1 已恢复，任务 2 后台开工中' }
        ]
      },
      'working'
    )
    expect(workingBg.liveStatus).toBe('working')
    expect(workingBg.activityDetail).toBe('后台任务运行中')
    expect(workingBg.messages).toHaveLength(1)

    const doneAfterReply = parseDispatchAgentRead(
      'sess-done',
      {
        orcaSessionId: 'sess-done',
        kind: 'chat',
        agent: 'antigravity',
        source: 'chat',
        state: 'done',
        limited: false,
        entries: [
          { kind: 'message', role: 'user', text: '开始执行' },
          { kind: 'message', role: 'assistant', text: '已全部完成' }
        ]
      },
      'working'
    )
    expect(doneAfterReply.liveStatus).toBe('done')
    expect(doneAfterReply.activityDetail).toContain('本轮已回复')

    const waitingPrompt = parseDispatchAgentRead(
      'sess-wait',
      {
        orcaSessionId: 'sess-wait',
        kind: 'chat',
        agent: 'antigravity',
        source: 'chat',
        state: 'working',
        limited: false,
        entries: [
          { kind: 'message', role: 'assistant', text: '准备合并' },
          { kind: 'approval', text: '是否允许合并 PR？', pending: true }
        ]
      },
      'working'
    )
    expect(waitingPrompt.liveStatus).toBe('waiting')
    expect(waitingPrompt.alerts).toHaveLength(1)
  })

  it('syncs returnedToGemini and sentToOrca marks across devices and hydrates Gemini script', () => {
    markSentToOrca('请做一次纯只读摸底')
    expect(isMarkedSentToOrca('请做一次纯只读摸底')).toBe(true)
    expect(buildHydrateGeminiSentScript()).toContain(dispatchTextFingerprint('请做一次纯只读摸底'))

    const synced = mergeDispatchSyncPayloads(
      { ...EMPTY_DISPATCH_SYNC_PAYLOAD, returnedToGemini: ['fp:aaa', 'id:msg-1'] },
      { ...EMPTY_DISPATCH_SYNC_PAYLOAD, returnedToGemini: ['fp:bbb'], sentToOrca: ['ccc'] }
    )
    expect(synced.returnedToGemini).toEqual(['fp:aaa', 'id:msg-1', 'fp:bbb'])
    expect(synced.sentToOrca).toEqual(['ccc'])

    mergeDispatchSentMarks({ returnedToGemini: ['id:remote-msg-9'], sentToOrca: ['remoteFp'] })
    expect(isMarkedReturnedToGemini('unrelated', 'remote-msg-9')).toBe(true)
    expect(summarizeDispatchCollapsedText('## 【任务目标】修复转发折叠\n其余内容')).toBe(
      '【任务目标】修复转发折叠'
    )
    const injected = buildDispatchInjectScript('tok-collapse')
    expect(injected).toContain('orca-code-collapsed')
    expect(injected).toContain('orca-reply-collapsed')

    markReturnedToGemini('NO_REPLY')
    expect(isMarkedReturnedToGemini('NO_REPLY')).toBe(false)
    const parsedQuiet = parseDispatchAgentRead(
      'sess-quiet',
      {
        orcaSessionId: 'sess-quiet',
        kind: 'chat',
        agent: 'antigravity',
        source: 'chat',
        state: 'working',
        limited: false,
        entries: [
          { kind: 'message', role: 'assistant', text: '真实进度汇报' },
          { kind: 'message', role: 'assistant', text: 'NO_REPLY' }
        ]
      },
      'working'
    )
    expect(parsedQuiet.messages.map((m) => m.text)).toEqual(['真实进度汇报'])

    markReturnedToGemini('误转发测试', 'real-msg-42')
    expect(isMarkedReturnedToGemini('误转发测试', 'real-msg-42')).toBe(true)
    unmarkReturnedToGemini('误转发测试', 'real-msg-42')
    expect(isMarkedReturnedToGemini('误转发测试', 'real-msg-42')).toBe(false)
  })
})
