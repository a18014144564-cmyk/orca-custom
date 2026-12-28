import { describe, expect, it } from 'vitest'
import { filterDispatchTasks, resolveDispatchTaskStatus } from './dispatch-model'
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
  })
})
