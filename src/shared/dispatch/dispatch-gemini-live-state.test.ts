import { describe, expect, it } from 'vitest'
import {
  isDispatchWindowDoneSeen,
  markDispatchWindowDoneSeen,
  resetDispatchSeenWindowsForTests
} from './dispatch-seen-windows'
import { resolveDispatchLiveWindowStatus } from './dispatch-window-sync'
import {
  isDispatchTaskCollapsed,
  registerDispatchCollapsedTasksStorage,
  resetDispatchCollapsedTasksForTests,
  setDispatchTaskCollapsed,
  toggleDispatchTaskCollapsed
} from './dispatch-collapsed-tasks'
import {
  filterDispatchTasks,
  resolveDispatchTaskStatus,
  sortDispatchTasksForDisplay,
  sortDispatchWindowsForDisplay
} from './dispatch-model'
import {
  clearDispatchGeminiReplyReady,
  enrichTasksWithGeminiLiveState,
  setDispatchGeminiGenerating
} from './dispatch-gemini-live-state'
import { parseDispatchGeminiStatePayload } from './dispatch-gemini-scripts'

describe('dispatch live Gemini status integration', () => {
  it('treats Gemini thinking as working even when Orca window is done, and flips to ready when Gemini finishes', () => {
    const baseTask = {
      id: 'task-gemini-live',
      title: '采集数据中心',
      geminiUrl: 'https://gemini.google.com/app/test123',
      geminiTitle: '采集数据中心',
      windows: [
        {
          id: 'w-done',
          kind: 'bot' as const,
          hostRuntimeId: 'rt-1',
          hostLabel: 'win',
          agent: 'bot',
          label: '采集数据中心',
          status: 'done' as const
        }
      ],
      activeWindowIndex: 0,
      unread: false,
      createdAt: 1,
      updatedAt: 1
    }
    setDispatchGeminiGenerating(baseTask.id, true)
    const [genTask] = enrichTasksWithGeminiLiveState([baseTask])
    expect(resolveDispatchTaskStatus(genTask!)).toBe('working')
    expect(filterDispatchTasks([genTask!], 'working')).toHaveLength(1)
    expect(filterDispatchTasks([genTask!], 'attention')).toHaveLength(0)

    setDispatchGeminiGenerating(baseTask.id, false)
    const [readyTask] = enrichTasksWithGeminiLiveState([baseTask])
    expect(readyTask!.geminiGenerating).toBeUndefined()
    expect(readyTask!.geminiReplyReady).toBe(true)
    expect(resolveDispatchTaskStatus(readyTask!)).toBe('done')
    expect(filterDispatchTasks([readyTask!], 'attention')).toHaveLength(1)
    clearDispatchGeminiReplyReady(baseTask.id)

    expect(
      parseDispatchGeminiStatePayload(
        JSON.stringify({ token: 'tok-1', action: 'gemini-state', generating: true }),
        'tok-1',
        'https://gemini.google.com/app/abc'
      )
    ).toEqual({ generating: true })

    const doneTask = { ...baseTask, id: 't-done', title: 'UI设计' }
    const geminiBusyTask = {
      ...baseTask,
      id: 't-gem',
      title: '采集数据中心',
      geminiGenerating: true
    }
    const orcaBusyTask = {
      ...baseTask,
      id: 't-orca',
      title: 'bug修复',
      windows: [
        { ...baseTask.windows[0]!, id: 'w-dev', status: 'done' as const },
        { ...baseTask.windows[0]!, id: 'w-opt', status: 'working' as const }
      ]
    }
    const sortedTasks = sortDispatchTasksForDisplay([doneTask, geminiBusyTask, orcaBusyTask])
    expect(sortedTasks.map((t) => t.id)).toEqual(['t-gem', 't-orca', 't-done'])
    const sortedWins = sortDispatchWindowsForDisplay(orcaBusyTask.windows)
    expect(sortedWins.map((w) => [w.win.id, w.index])).toEqual([
      ['w-opt', 1],
      ['w-dev', 0]
    ])
  })

  it('toggles, persists, and hydrates manual collapsed task state without clobbering earlier toggles', async () => {
    resetDispatchCollapsedTasksForTests()
    const store = new Map<string, string>()
    let resolveLoad: ((val: string | null) => void) | null = null
    registerDispatchCollapsedTasksStorage({
      load: () =>
        new Promise<string | null>((resolve) => {
          resolveLoad = resolve
        }),
      save: async (key, value) => {
        store.set(key, value)
      }
    })

    // User manually expands task-a before async hydration completes, and collapses task-b
    setDispatchTaskCollapsed('task-a', false)
    expect(toggleDispatchTaskCollapsed('task-b')).toBe(true)
    expect(isDispatchTaskCollapsed('task-b')).toBe(true)

    // Disk had task-a and task-c collapsed
    resolveLoad?.(JSON.stringify(['task-a', 'task-c']))
    await Promise.resolve()
    await Promise.resolve()

    expect(isDispatchTaskCollapsed('task-a')).toBe(false)
    expect(isDispatchTaskCollapsed('task-b')).toBe(true)
    expect(isDispatchTaskCollapsed('task-c')).toBe(true)
    expect(store.get('orca.dispatch.collapsedTasks.v1')).toContain('task-b')
    resetDispatchCollapsedTasksForTests()
  })

  it('marks completed windows as seen -> idle and resurfaces done when a newer turn finishes', () => {
    resetDispatchSeenWindowsForTests()
    const win = {
      id: 'win-1',
      paneKey: 'chat:sess-1',
      orcaSessionId: 'sess-1'
    }
    expect(isDispatchWindowDoneSeen(win, 1000)).toBe(false)
    expect(resolveDispatchLiveWindowStatus({ rawState: 'done', unread: null })).toBe('done')

    markDispatchWindowDoneSeen(win, 1000)
    expect(isDispatchWindowDoneSeen(win, 1000)).toBe(true)
    expect(
      resolveDispatchLiveWindowStatus({
        rawState: 'done',
        unread: isDispatchWindowDoneSeen(win, 1000) ? false : null
      })
    ).toBe('idle')

    // A newer completed turn with a larger stateStartedAt resurfaces as `done`
    const futureTurnAt = Date.now() + 60_000
    expect(isDispatchWindowDoneSeen(win, futureTurnAt)).toBe(false)
    expect(
      resolveDispatchLiveWindowStatus({
        rawState: 'done',
        unread: isDispatchWindowDoneSeen(win, futureTurnAt) ? false : null
      })
    ).toBe('done')
    resetDispatchSeenWindowsForTests()
  })
})
