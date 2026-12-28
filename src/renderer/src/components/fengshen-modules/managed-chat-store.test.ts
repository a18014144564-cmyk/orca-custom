// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as FengshenRpcClientModule from './fengshen-rpc-client'
import type * as ManagedChatStoreModule from './managed-chat-store'

vi.mock('@/store/actions', () => ({
  appStoreActions: { setActiveView: vi.fn() }
}))
vi.mock('@/lib/agent-session/launch/structured-agent-session-launch', () => ({
  startStructuredAgentLaunch: vi.fn(() => ({ sessionId: 'chat-local-1' }))
}))
vi.mock('./fengshen-rpc-client', () => ({
  callFengshenRpc: vi.fn(),
  getActiveManagedRuntimeBinding: vi.fn(() => ({ executionHostId: 'host-1' })),
  logoutManagedWebSession: vi.fn()
}))

const STORAGE_KEY = 'orca.managedChatSessions'

async function loadStore(): Promise<{
  rpc: typeof FengshenRpcClientModule
  store: typeof ManagedChatStoreModule
}> {
  const rpc = await import('./fengshen-rpc-client')
  const store = await import('./managed-chat-store')
  return { rpc, store }
}

function seedSessions(entries: Record<string, unknown>[]): void {
  window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
}

function readPersisted(): Record<string, unknown>[] {
  const raw = window.sessionStorage.getItem(STORAGE_KEY)
  if (!raw) {
    return []
  }
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed)) {
    return []
  }
  return parsed.filter(
    (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object'
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.resetModules()
  window.sessionStorage.clear()
})

describe('refreshManagedChatHistory', () => {
  it('解析并保留 filePath、agent、vaultSessionId，补全本地条目并写入 sessionStorage', async () => {
    seedSessions([{ sessionId: 'chat-1', title: '本地对话', createdAt: 1_800_000_000_000 }])
    const { rpc, store } = await loadStore()
    vi.mocked(rpc.callFengshenRpc).mockResolvedValueOnce({
      sessions: [
        {
          agent: 'opencode2',
          sessionId: 'vault-1',
          structuredSession: { sessionId: 'chat-1' },
          filePath: '/vault/chat-1.json',
          title: '服务端标题',
          updatedAt: 1_700_000_000_000
        },
        {
          agent: 'opencode2',
          sessionId: 'vault-2',
          filePath: '/vault/chat-2.json',
          firstUserMessage: '帮我看看本周毛利',
          updatedAt: 1_700_000_001_000
        }
      ]
    })
    await store.refreshManagedChatHistory()
    expect(rpc.callFengshenRpc).toHaveBeenCalledWith('aiVault.listSessions', {}, 10_000)
    const sessions = store.getManagedChatStoreSnapshot().sessions
    const local = sessions.find((s) => s.sessionId === 'chat-1')
    expect(local?.title).toBe('本地对话')
    expect(local?.filePath).toBe('/vault/chat-1.json')
    expect(local?.agent).toBe('opencode2')
    expect(local?.vaultSessionId).toBe('vault-1')
    const remote = sessions.find((s) => s.sessionId === 'vault-2')
    expect(remote?.title).toBe('帮我看看本周毛利')
    expect(remote?.filePath).toBe('/vault/chat-2.json')
    expect(remote?.agent).toBe('opencode2')
    expect(remote?.vaultSessionId).toBe('vault-2')
    const persisted = readPersisted()
    const persistedLocal = persisted.find((item) => item.sessionId === 'chat-1')
    expect(persistedLocal?.filePath).toBe('/vault/chat-1.json')
    expect(persistedLocal?.agent).toBe('opencode2')
    expect(persistedLocal?.vaultSessionId).toBe('vault-1')
    expect(persisted.some((item) => item.sessionId === 'vault-2')).toBe(true)
  })
})

describe('deleteManagedChatSession', () => {
  it('诊断会话仅本地删除，不调服务端 RPC 并同步清理 sessionStorage', async () => {
    const { rpc, store } = await loadStore()
    const entry = store.startCollectionDiagnosisChat({ title: '采集诊断' })
    expect(entry.sessionId.startsWith('diag-')).toBe(true)
    expect(readPersisted().some((item) => item.sessionId === entry.sessionId)).toBe(true)
    const result = await store.deleteManagedChatSession(entry.sessionId)
    expect(result).toEqual({ ok: true })
    expect(rpc.callFengshenRpc).not.toHaveBeenCalled()
    expect(store.getManagedChatStoreSnapshot().sessions).toHaveLength(0)
    expect(store.getManagedChatStoreSnapshot().activeSessionId).toBeNull()
    expect(readPersisted().some((item) => item.sessionId === entry.sessionId)).toBe(false)
  })

  it('不存在的会话直接返回成功', async () => {
    const { rpc, store } = await loadStore()
    const result = await store.deleteManagedChatSession('missing-id')
    expect(result).toEqual({ ok: true })
    expect(rpc.callFengshenRpc).not.toHaveBeenCalled()
  })

  it('缺 filePath 时先静默查询补齐再真删，成功后重置当前会话并清理存储', async () => {
    seedSessions([{ sessionId: 'chat-local-1', title: '补货建议', createdAt: 1_800_000_000_000 }])
    const { rpc, store } = await loadStore()
    store.selectManagedChatSession('chat-local-1')
    expect(store.getManagedChatStoreSnapshot().activeSessionId).toBe('chat-local-1')
    vi.mocked(rpc.callFengshenRpc)
      .mockResolvedValueOnce({
        sessions: [
          {
            agent: 'opencode2',
            sessionId: 'vault-9',
            structuredSession: { sessionId: 'chat-local-1' },
            filePath: '/vault/chat-local-1.json',
            updatedAt: 1_700_000_000_000
          }
        ]
      })
      .mockResolvedValueOnce({ outcome: 'deleted' })
    const result = await store.deleteManagedChatSession('chat-local-1')
    expect(result).toEqual({ ok: true })
    expect(rpc.callFengshenRpc).toHaveBeenCalledTimes(2)
    expect(rpc.callFengshenRpc).toHaveBeenNthCalledWith(
      1,
      'aiVault.listSessions',
      { force: true },
      10_000
    )
    expect(rpc.callFengshenRpc).toHaveBeenNthCalledWith(
      2,
      'aiVault.deleteSession',
      { agent: 'opencode2', sessionId: 'vault-9', filePath: '/vault/chat-local-1.json' },
      15_000
    )
    expect(store.getManagedChatStoreSnapshot().sessions).toHaveLength(0)
    expect(store.getManagedChatStoreSnapshot().activeSessionId).toBeNull()
    expect(readPersisted()).toHaveLength(0)
  })

  it('服务端尚未落盘时仅本地移除', async () => {
    seedSessions([{ sessionId: 'chat-unpersisted', title: '未落盘对话', createdAt: 1 }])
    const { rpc, store } = await loadStore()
    vi.mocked(rpc.callFengshenRpc).mockResolvedValueOnce({ sessions: [] })
    const result = await store.deleteManagedChatSession('chat-unpersisted')
    expect(result).toEqual({ ok: true })
    expect(rpc.callFengshenRpc).toHaveBeenCalledTimes(1)
    expect(rpc.callFengshenRpc).toHaveBeenCalledWith(
      'aiVault.listSessions',
      { force: true },
      10_000
    )
    expect(store.getManagedChatStoreSnapshot().sessions).toHaveLength(0)
    expect(readPersisted()).toHaveLength(0)
  })

  it('补齐查询连不上时保留记录并返回脱敏中文提示', async () => {
    seedSessions([{ sessionId: 'chat-offline', title: '离线对话', createdAt: 1 }])
    const { rpc, store } = await loadStore()
    vi.mocked(rpc.callFengshenRpc).mockRejectedValueOnce(new Error('offline'))
    const result = await store.deleteManagedChatSession('chat-offline')
    expect(result).toEqual({ ok: false, error: '暂时无法连接参谋服务，请稍后重试。' })
    expect(result.error).not.toMatch(/[A-Za-z]/)
    expect(rpc.callFengshenRpc).toHaveBeenCalledTimes(1)
    expect(store.getManagedChatStoreSnapshot().sessions).toHaveLength(1)
    expect(readPersisted()).toHaveLength(1)
  })

  it('服务端拒绝、失败或抛错时保留记录并返回脱敏中文提示', async () => {
    seedSessions([
      {
        sessionId: 's-rejected',
        title: '拒绝样例',
        createdAt: 3,
        filePath: '/vault/rejected.json',
        agent: 'opencode2',
        vaultSessionId: 'vault-rejected'
      },
      {
        sessionId: 's-failed',
        title: '失败样例',
        createdAt: 2,
        filePath: '/vault/failed.json',
        agent: 'opencode2',
        vaultSessionId: 'vault-failed'
      },
      {
        sessionId: 's-throw',
        title: '异常样例',
        createdAt: 1,
        filePath: '/vault/throw.json',
        agent: 'opencode2',
        vaultSessionId: 'vault-throw'
      }
    ])
    const { rpc, store } = await loadStore()
    vi.mocked(rpc.callFengshenRpc)
      .mockResolvedValueOnce({ outcome: 'rejected', reason: 'locked' })
      .mockResolvedValueOnce({ outcome: 'failed', message: 'disk error' })
      .mockRejectedValueOnce(new Error('network down'))
    for (const id of ['s-rejected', 's-failed', 's-throw']) {
      const result = await store.deleteManagedChatSession(id)
      expect(result.ok).toBe(false)
      expect(result.error).toBe('删除对话失败，请稍后重试。')
      expect(result.error).not.toMatch(/[A-Za-z]/)
    }
    expect(rpc.callFengshenRpc).toHaveBeenCalledTimes(3)
    expect(rpc.callFengshenRpc).toHaveBeenNthCalledWith(
      1,
      'aiVault.deleteSession',
      { agent: 'opencode2', sessionId: 'vault-rejected', filePath: '/vault/rejected.json' },
      15_000
    )
    expect(rpc.callFengshenRpc).toHaveBeenNthCalledWith(
      2,
      'aiVault.deleteSession',
      { agent: 'opencode2', sessionId: 'vault-failed', filePath: '/vault/failed.json' },
      15_000
    )
    expect(rpc.callFengshenRpc).toHaveBeenNthCalledWith(
      3,
      'aiVault.deleteSession',
      { agent: 'opencode2', sessionId: 'vault-throw', filePath: '/vault/throw.json' },
      15_000
    )
    const sessions = store.getManagedChatStoreSnapshot().sessions
    expect(sessions.map((s) => s.sessionId)).toEqual(
      expect.arrayContaining(['s-rejected', 's-failed', 's-throw'])
    )
    expect(readPersisted()).toHaveLength(3)
  })

  it('原生 opencode 会话删除：透传 agent/filePath/sessionId，成功后移除本地记录与 sessionStorage', async () => {
    seedSessions([{ sessionId: 'ses_oc_1', title: '原生对话', createdAt: 1_800_000_000_000 }])
    const { rpc, store } = await loadStore()
    vi.mocked(rpc.callFengshenRpc)
      .mockResolvedValueOnce({
        sessions: [
          {
            agent: 'opencode',
            sessionId: 'ses_oc_1',
            filePath: '/home/agent_poc/.local/share/opencode/opencode.db',
            updatedAt: 1_700_000_000_000
          }
        ]
      })
      .mockResolvedValueOnce({ outcome: 'deleted' })
    const result = await store.deleteManagedChatSession('ses_oc_1')
    expect(result).toEqual({ ok: true })
    expect(rpc.callFengshenRpc).toHaveBeenCalledTimes(2)
    expect(rpc.callFengshenRpc).toHaveBeenNthCalledWith(
      1,
      'aiVault.listSessions',
      { force: true },
      10_000
    )
    expect(rpc.callFengshenRpc).toHaveBeenNthCalledWith(
      2,
      'aiVault.deleteSession',
      {
        agent: 'opencode',
        sessionId: 'ses_oc_1',
        filePath: '/home/agent_poc/.local/share/opencode/opencode.db'
      },
      15_000
    )
    expect(store.getManagedChatStoreSnapshot().sessions).toHaveLength(0)
    expect(readPersisted()).toHaveLength(0)
  })

  it('托管 #orca-journal 投影行删除：透传完整 filePath 与 vault sessionId，成功后重置 activeSessionId', async () => {
    seedSessions([
      { sessionId: 'orca-uuid-1', title: '托管投影对话', createdAt: 1_800_000_000_000 }
    ])
    const { rpc, store } = await loadStore()
    store.selectManagedChatSession('orca-uuid-1')
    expect(store.getManagedChatStoreSnapshot().activeSessionId).toBe('orca-uuid-1')
    vi.mocked(rpc.callFengshenRpc)
      .mockResolvedValueOnce({
        sessions: [
          {
            agent: 'opencode',
            sessionId: 'ses_j_1',
            structuredSession: { sessionId: 'orca-uuid-1' },
            filePath: '/home/agent_poc/.orca-data/agent-session-domain.db#orca-journal:orca-uuid-1',
            updatedAt: 1_700_000_000_000
          }
        ]
      })
      .mockResolvedValueOnce({ outcome: 'deleted' })
    const result = await store.deleteManagedChatSession('orca-uuid-1')
    expect(result).toEqual({ ok: true })
    expect(rpc.callFengshenRpc).toHaveBeenCalledTimes(2)
    expect(rpc.callFengshenRpc).toHaveBeenNthCalledWith(
      1,
      'aiVault.listSessions',
      { force: true },
      10_000
    )
    expect(rpc.callFengshenRpc).toHaveBeenNthCalledWith(
      2,
      'aiVault.deleteSession',
      {
        agent: 'opencode',
        sessionId: 'ses_j_1',
        filePath: '/home/agent_poc/.orca-data/agent-session-domain.db#orca-journal:orca-uuid-1'
      },
      15_000
    )
    expect(store.getManagedChatStoreSnapshot().sessions).toHaveLength(0)
    expect(store.getManagedChatStoreSnapshot().activeSessionId).toBeNull()
    expect(readPersisted()).toHaveLength(0)
  })

  it('列表行缺 agent 字段时删除兜底为 opencode', async () => {
    seedSessions([{ sessionId: 'chat-no-agent', title: '缺省 agent 对话', createdAt: 1 }])
    const { rpc, store } = await loadStore()
    vi.mocked(rpc.callFengshenRpc)
      .mockResolvedValueOnce({
        sessions: [
          {
            sessionId: 'vault-na',
            structuredSession: { sessionId: 'chat-no-agent' },
            filePath: '/vault/chat-no-agent.json',
            updatedAt: 1
          }
        ]
      })
      .mockResolvedValueOnce({ outcome: 'deleted' })
    const result = await store.deleteManagedChatSession('chat-no-agent')
    expect(result).toEqual({ ok: true })
    expect(rpc.callFengshenRpc).toHaveBeenNthCalledWith(
      2,
      'aiVault.deleteSession',
      { agent: 'opencode', sessionId: 'vault-na', filePath: '/vault/chat-no-agent.json' },
      15_000
    )
    expect(store.getManagedChatStoreSnapshot().sessions).toHaveLength(0)
    expect(readPersisted()).toHaveLength(0)
  })
})
