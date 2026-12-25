import { describe, expect, it } from 'vitest'
import {
  applyDispatchSyncPayload,
  EMPTY_DISPATCH_SYNC_PAYLOAD,
  extractDispatchSyncPayload,
  mergeDispatchSyncPayloads,
  sanitizeDispatchSyncPayload,
  type DispatchSyncPayload,
  type SyncedDispatchTask,
  type SyncedDispatchWindowRef
} from './dispatch-sync'
import {
  DEFAULT_DISPATCH_STATE,
  DEFAULT_GEMINI_URL,
  DISPATCH_LIMITS,
  formatCleanBranchName,
  isGeminiSpecificUrl,
  notebookIdFromName,
  type DispatchState,
  type DispatchTask
} from './dispatch-model'
import { mergeScannedNotebooks } from './dispatch-notebooks'
import { sanitizeGeminiHubPartition, validateGeminiHubUrl } from './dispatch-gemini-hub'
import {
  migrateLegacyWindowHostRuntimeId,
  resolveDesktopDispatchHost,
  resolveMobileDispatchHost
} from './dispatch-host-route'

function makeWindow(id: string, hostRuntimeId: string, label = 'win'): SyncedDispatchWindowRef {
  return {
    id,
    kind: 'project',
    hostRuntimeId,
    hostLabel: label,
    agent: 'antigravity',
    label
  }
}

function makeTask(
  id: string,
  title: string,
  updatedAt: number,
  windows: SyncedDispatchWindowRef[] = []
): SyncedDispatchTask {
  return {
    id,
    title,
    geminiUrl: 'https://gemini.google.com/app/c_test',
    geminiTitle: 'Test',
    windows,
    activeWindowIndex: 0,
    createdAt: 1000,
    updatedAt
  }
}

describe('mergeDispatchSyncPayloads', () => {
  it('converges concurrent edits by updatedAt and honors newer tombstones', () => {
    const now = 5_000
    const deviceA: DispatchSyncPayload = {
      ...EMPTY_DISPATCH_SYNC_PAYLOAD,
      tasks: [makeTask('t1', 'old-title', 2000), makeTask('t2', 'from-desktop', 3000)],
      deletedTaskIds: { t3: 4000 }
    }
    const deviceB: DispatchSyncPayload = {
      ...EMPTY_DISPATCH_SYNC_PAYLOAD,
      tasks: [makeTask('t1', 'new-title', 3500), makeTask('t3', 'deleted-on-a', 2500)],
      deletedTaskIds: { old: now - 31 * 24 * 60 * 60 * 1000 }
    }

    const merged = mergeDispatchSyncPayloads(deviceA, deviceB, now)
    expect(merged.tasks.map((t) => [t.id, t.title])).toEqual([
      ['t1', 'new-title'],
      ['t2', 'from-desktop']
    ])
    expect(merged.deletedTaskIds).toEqual({ t3: 4000 })
  })

  it('allows a task updated after deletion to survive the older tombstone', () => {
    const base: DispatchSyncPayload = {
      ...EMPTY_DISPATCH_SYNC_PAYLOAD,
      tasks: [],
      deletedTaskIds: { t1: 2000 }
    }
    const incoming: DispatchSyncPayload = {
      ...EMPTY_DISPATCH_SYNC_PAYLOAD,
      tasks: [makeTask('t1', 'recreated', 3000)],
      deletedTaskIds: {}
    }

    const merged = mergeDispatchSyncPayloads(base, incoming, 4000)
    expect(merged.tasks.map((t) => t.id)).toEqual(['t1'])
  })

  it('keeps B window addition when A only updates local window status and unread', () => {
    const localStateA: DispatchState = {
      ...DEFAULT_DISPATCH_STATE,
      tasks: [
        {
          id: 't1',
          title: 'task',
          geminiUrl: 'https://gemini.google.com/app/c_test',
          geminiTitle: 'Test',
          windows: [
            { ...makeWindow('w1', 'inst-win', '本机'), hostId: 'local', status: 'waiting' }
          ],
          activeWindowIndex: 0,
          unread: true,
          createdAt: 1000,
          updatedAt: 2000
        }
      ]
    }
    // Extract A's wire payload: status, unread, and hostId must be stripped.
    const payloadA = extractDispatchSyncPayload(localStateA)
    expect(payloadA.tasks[0]).not.toHaveProperty('unread')
    expect(payloadA.tasks[0].windows[0]).not.toHaveProperty('status')
    expect(payloadA.tasks[0].windows[0]).not.toHaveProperty('hostId')

    // Device B added window w2 after t1 was created.
    const payloadB: DispatchSyncPayload = {
      ...EMPTY_DISPATCH_SYNC_PAYLOAD,
      tasks: [
        makeTask('t1', 'task', 3000, [
          makeWindow('w1', 'inst-win', 'win'),
          makeWindow('w2', 'inst-mac', 'mac')
        ])
      ]
    }

    const merged = mergeDispatchSyncPayloads(payloadA, payloadB, 4000)
    expect(merged.tasks[0].windows.map((w) => w.id)).toEqual(['w1', 'w2'])

    // Applying back onto A preserves A's local status & unread on existing w1/t1.
    const nextA = applyDispatchSyncPayload(localStateA, merged, 4000)
    expect(nextA.tasks[0].windows.map((w) => w.id)).toEqual(['w1', 'w2'])
    expect(nextA.tasks[0].windows[0].status).toBe('waiting')
    expect(nextA.tasks[0].unread).toBe(true)
  })

  it('salvages valid tasks and clamps oversized fields and tombstones individually', () => {
    const fixedNow = 1_760_000_000_000
    const hugeTitle = 'x'.repeat(DISPATCH_LIMITS.title + 100)
    const baseTs = fixedNow - 10_000
    const manyTombstones: Record<string, number> = {}
    for (let i = 0; i < DISPATCH_LIMITS.maxTombstones + 50; i += 1) {
      manyTombstones[`del_${i}`] = baseTs + i
    }
    const sanitized = sanitizeDispatchSyncPayload(
      {
        version: 1,
        tasks: [
          { bad: true },
          {
            id: 't_ok',
            title: hugeTitle,
            geminiUrl: 'https://gemini.google.com/app/c_ok',
            geminiTitle: 'ok',
            windows: [makeWindow('w1', 'inst-win')],
            activeWindowIndex: 99,
            createdAt: 1000,
            updatedAt: 2000
          }
        ],
        notebooks: [],
        deletedTaskIds: manyTombstones,
        deletedNotebookIds: {}
      },
      fixedNow
    )
    expect(sanitized.tasks).toHaveLength(1)
    expect(sanitized.tasks[0].id).toBe('t_ok')
    expect(sanitized.tasks[0].title.length).toBe(DISPATCH_LIMITS.title)
    expect(sanitized.tasks[0].activeWindowIndex).toBe(0)
    expect(Object.keys(sanitized.deletedTaskIds).length).toBe(DISPATCH_LIMITS.maxTombstones)
  })
})

describe('resolveDispatchHost by hostRuntimeId', () => {
  it('resolves the same window to local on owner desktop, environment on peer desktop, and peer on mobile', () => {
    const win = makeWindow('w1', 'inst-win', '本机')

    // On Win desktop: resolves to local with label "本机"
    const onWin = resolveDesktopDispatchHost(
      win.hostRuntimeId,
      'inst-win',
      [{ id: 'env-mac', name: 'mac', installationId: 'inst-mac' }],
      win.hostLabel
    )
    expect(onWin).toEqual({ kind: 'local', hostId: 'local', hostLabel: '本机' })

    // On Mac desktop paired with Win: resolves to environment with Mac's name "win"
    const onMac = resolveDesktopDispatchHost(
      win.hostRuntimeId,
      'inst-mac',
      [{ id: 'env-win-on-mac', name: 'win', installationId: 'inst-win' }],
      win.hostLabel
    )
    expect(onMac).toEqual({
      kind: 'environment',
      environmentId: 'env-win-on-mac',
      hostId: 'runtime:env-win-on-mac',
      hostLabel: 'win'
    })

    // On mobile paired with Win: resolves to phone's host profile id
    const onPhone = resolveMobileDispatchHost(
      win.hostRuntimeId,
      [{ id: 'phone-host-1', name: '家里 Win', installationId: 'inst-win' }],
      win.hostLabel
    )
    expect(onPhone).toEqual({ kind: 'peer', hostId: 'phone-host-1', hostLabel: '家里 Win' })

    // Unpaired device: unresolved instead of falsely matching local
    const onUnpaired = resolveDesktopDispatchHost(
      win.hostRuntimeId,
      'inst-other',
      [],
      win.hostLabel
    )
    expect(onUnpaired).toEqual({ kind: 'unresolved', reason: 'disconnected', hostLabel: '本机' })
  })

  it('migrates legacy hostId windows or flags them crossDeviceUnavailable without dropping', () => {
    const legacyLocal: DispatchTask['windows'][number] = {
      id: 'w_old',
      kind: 'project',
      hostRuntimeId: '',
      hostId: 'local',
      hostLabel: '本机',
      agent: 'antigravity',
      label: 'old',
      status: 'idle'
    }
    const migrated = migrateLegacyWindowHostRuntimeId(legacyLocal, 'inst-win', [])
    expect(migrated.changed).toBe(true)
    expect(migrated.window.hostRuntimeId).toBe('inst-win')
    expect(migrated.window.crossDeviceUnavailable).toBeUndefined()

    const legacyUnknown = { ...legacyLocal, hostId: 'runtime:missing-env' }
    const flagged = migrateLegacyWindowHostRuntimeId(legacyUnknown, 'inst-win', [])
    expect(flagged.changed).toBe(true)
    expect(flagged.window.hostRuntimeId).toBe('legacy:runtime:missing-env')
    expect(flagged.window.crossDeviceUnavailable).toBe(true)
  })
})

describe('notebook dedupe, real-URL protection, and branch cleanup', () => {
  it('deduplicates same-name notebooks scanned independently on desktop and mobile', () => {
    const winPayload: DispatchSyncPayload = {
      ...EMPTY_DISPATCH_SYNC_PAYLOAD,
      notebooks: [
        {
          id: 'nb_win_random',
          name: '风神 AI 经营助手',
          url: 'https://gemini.google.com/notebook/abc123',
          updatedAt: 1000
        }
      ]
    }
    const phonePayload: DispatchSyncPayload = {
      ...EMPTY_DISPATCH_SYNC_PAYLOAD,
      notebooks: [
        {
          id: notebookIdFromName('风神 AI 经营助手'),
          name: '  风神 AI 经营助手 ',
          url: '',
          updatedAt: 5000
        }
      ]
    }

    const merged = mergeDispatchSyncPayloads(winPayload, phonePayload, 6000)
    expect(merged.notebooks).toHaveLength(1)
    expect(merged.notebooks[0].id).toBe(notebookIdFromName('风神 AI 经营助手'))
    expect(merged.notebooks[0].url).toBe('https://gemini.google.com/notebook/abc123')
  })

  it('never lets a newer blank or home URL overwrite an older specific notebook URL', () => {
    const base: DispatchSyncPayload = {
      ...EMPTY_DISPATCH_SYNC_PAYLOAD,
      notebooks: [
        {
          id: notebookIdFromName('产品讨论'),
          name: '产品讨论',
          url: 'https://gemini.google.com/gem/my-gem-1',
          updatedAt: 1000
        }
      ]
    }
    const incoming: DispatchSyncPayload = {
      ...EMPTY_DISPATCH_SYNC_PAYLOAD,
      notebooks: [
        {
          id: notebookIdFromName('产品讨论'),
          name: '产品讨论',
          url: DEFAULT_GEMINI_URL,
          updatedAt: 9999
        }
      ]
    }

    const merged = mergeDispatchSyncPayloads(base, incoming, 10000)
    expect(merged.notebooks).toHaveLength(1)
    expect(merged.notebooks[0].url).toBe('https://gemini.google.com/gem/my-gem-1')
  })

  it('upgrades placeholder home URLs once a real notebook URL is scanned', () => {
    const next = mergeScannedNotebooks({
      existing: [{ id: 'nb_old', name: '风神', url: DEFAULT_GEMINI_URL, updatedAt: 100 }],
      scanned: [{ name: '风神', url: 'https://gemini.google.com/notebook/real99' }],
      deletedNotebookIds: {},
      now: 200
    })
    expect(next).not.toBeNull()
    expect(next).toHaveLength(1)
    expect(next![0].url).toBe('https://gemini.google.com/notebook/real99')
  })

  it('strips refs/heads/ and refs/remotes/origin/ and recognizes specific Gemini URLs', () => {
    expect(formatCleanBranchName('refs/heads/feat/dispatch-zone')).toBe('feat/dispatch-zone')
    expect(formatCleanBranchName('refs/remotes/origin/main')).toBe('main')
    expect(formatCleanBranchName('  develop  ')).toBe('develop')
    expect(formatCleanBranchName(null)).toBe('')

    expect(isGeminiSpecificUrl('https://gemini.google.com/app')).toBe(false)
    expect(isGeminiSpecificUrl('https://gemini.google.com/u/0/app/')).toBe(false)
    expect(isGeminiSpecificUrl('https://gemini.google.com/notebook/abc')).toBe(true)
    expect(isGeminiSpecificUrl('https://gemini.google.com/u/1/gem/xyz')).toBe(true)
    expect(isGeminiSpecificUrl('https://gemini.google.com/app/c12345678')).toBe(true)
    expect(isGeminiSpecificUrl('https://example.com/notebook/abc')).toBe(false)
  })

  it('enforces strict HTTPS gemini.google.com SSRF guard and persist partition guard on Hub', () => {
    expect(validateGeminiHubUrl('https://gemini.google.com/notebook/abc')).toBe(
      'https://gemini.google.com/notebook/abc'
    )
    expect(validateGeminiHubUrl('http://gemini.google.com/app')).toBeNull()
    expect(validateGeminiHubUrl('https://evil.com/?https://gemini.google.com')).toBeNull()
    expect(validateGeminiHubUrl('https://gemini.google.com.evil.com/app')).toBeNull()
    expect(validateGeminiHubUrl('javascript:alert(1)')).toBeNull()
    expect(validateGeminiHubUrl('file:///etc/passwd')).toBeNull()

    expect(sanitizeGeminiHubPartition('persist:orca-browser')).toBe('persist:orca-browser')
    expect(sanitizeGeminiHubPartition('orca-browser')).toBeNull()
    expect(sanitizeGeminiHubPartition('persist:bad\nvalue')).toBeNull()
  })
})
