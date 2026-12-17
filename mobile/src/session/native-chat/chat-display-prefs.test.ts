import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockState = vi.hoisted(() => ({
  storage: new Map<string, string>(),
  pendingReads: [] as Array<() => void>,
  deferReads: false
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn((key: string) => {
      if (!mockState.deferReads) {
        return Promise.resolve(mockState.storage.get(key) ?? null)
      }
      return new Promise<string | null>((resolve) => {
        mockState.pendingReads.push(() => resolve(mockState.storage.get(key) ?? null))
      })
    }),
    setItem: vi.fn((key: string, value: string) => {
      mockState.storage.set(key, value)
      return Promise.resolve()
    })
  }
}))

import {
  getMobileChatDisplayPrefs,
  resetMobileChatDisplayPrefsForTests,
  toggleMobileChatReasoning
} from './chat-display-prefs'

describe('mobile chat display prefs', () => {
  beforeEach(() => {
    mockState.storage.clear()
    mockState.pendingReads = []
    mockState.deferReads = false
    resetMobileChatDisplayPrefsForTests()
  })

  it('defaults showReasoning to false to match desktop', () => {
    expect(getMobileChatDisplayPrefs()).toEqual({
      showToolDetails: false,
      showReasoning: false
    })
  })

  it('does not let late AsyncStorage hydration overwrite a local toggle', async () => {
    mockState.storage.set(
      'orca.custom.mobileChatDisplayPrefs.v2',
      JSON.stringify({ showToolDetails: false, showReasoning: true })
    )
    mockState.deferReads = true

    // Trigger hydration while reads are still in flight, then user toggles reasoning off/on locally.
    expect(getMobileChatDisplayPrefs().showReasoning).toBe(false)
    toggleMobileChatReasoning()
    expect(getMobileChatDisplayPrefs().showReasoning).toBe(true)
    toggleMobileChatReasoning()
    expect(getMobileChatDisplayPrefs().showReasoning).toBe(false)

    // Late hydration resolves with stale showReasoning: true — must not clobber local false.
    for (const flush of mockState.pendingReads) {
      flush()
    }
    await Promise.resolve()
    await Promise.resolve()

    expect(getMobileChatDisplayPrefs().showReasoning).toBe(false)
    expect(
      JSON.parse(mockState.storage.get('orca.custom.mobileChatDisplayPrefs.v2') ?? '{}')
    ).toEqual({
      showToolDetails: false,
      showReasoning: false
    })
  })
})
