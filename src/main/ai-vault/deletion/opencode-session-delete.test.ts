import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import SyncDatabase from '../../sqlite/sync-database'
import { readOrcaJournalDiscoveryRows } from '../scanners/orca-journal/session-scanner-orca-journal-sqlite-dispatch'
import type * as SessionDeleteCommand from './session-delete-command'

const { deleteOpenCodeSessionWithCli } = vi.hoisted(() => ({
  deleteOpenCodeSessionWithCli: vi.fn()
}))

vi.mock('./session-delete-command', async (importOriginal) => {
  const actual = await importOriginal<typeof SessionDeleteCommand>()
  return { ...actual, deleteOpenCodeSessionWithCli }
})

const {
  deleteHostOpenCodeSession,
  resolveOpenCodeSessionRow,
  isOpenCodeSqliteDeleteCandidate,
  deleteHostOrcaJournalSession
} = await import('./opencode-session-delete')
const { deleteHostAiVaultSession } = await import('./host-session-delete')

let tempDir: string | null = null
const originalXdgDataHome = process.env.XDG_DATA_HOME

afterEach(() => {
  deleteOpenCodeSessionWithCli.mockReset()
  if (originalXdgDataHome === undefined) {
    delete process.env.XDG_DATA_HOME
  } else {
    process.env.XDG_DATA_HOME = originalXdgDataHome
  }
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true })
    tempDir = null
  }
})

describe('resolveOpenCodeSessionRow', () => {
  it('accepts the scanned row shape of a database path plus a session id', () => {
    expect(resolveOpenCodeSessionRow('/data/opencode/opencode.db', 'ses_a')).toEqual({
      dbPath: '/data/opencode/opencode.db',
      sessionId: 'ses_a'
    })
  })

  it('accepts the legacy synthetic db#session path', () => {
    expect(resolveOpenCodeSessionRow('/data/opencode/opencode.db#ses_a', undefined)).toEqual({
      dbPath: '/data/opencode/opencode.db',
      sessionId: 'ses_a'
    })
  })

  it('preserves hashes in the database path and accepts other store names', () => {
    expect(
      resolveOpenCodeSessionRow('/home/a#b/.local/share/opencode/opencode.db', 'ses_a')
    ).toEqual({ dbPath: '/home/a#b/.local/share/opencode/opencode.db', sessionId: 'ses_a' })
    expect(resolveOpenCodeSessionRow('/data/history.db', 'ses_a')).toEqual({
      dbPath: '/data/history.db',
      sessionId: 'ses_a'
    })
  })

  it('rejects mismatched synthetic IDs, missing IDs, and flag/shell injection IDs', () => {
    expect(resolveOpenCodeSessionRow('/data/opencode/opencode.db#ses_a', 'ses_b')).toBeNull()
    expect(resolveOpenCodeSessionRow('/data/opencode/opencode.db', undefined)).toBeNull()
    expect(resolveOpenCodeSessionRow('/data/opencode/opencode.db', '--standalone')).toBeNull()
    expect(resolveOpenCodeSessionRow('/data/opencode/opencode.db', '-h')).toBeNull()
    expect(resolveOpenCodeSessionRow('/data/opencode/opencode.db', 'ses_a;rm -rf /')).toBeNull()
    expect(resolveOpenCodeSessionRow('/data/opencode/opencode.db#--version', undefined)).toBeNull()
  })
})

describe('deleteHostOpenCodeSession', () => {
  it('rejects paths outside known OpenCode roots and deletes validated stores via CLI', async () => {
    tempDir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-opencode-del-')))
    process.env.XDG_DATA_HOME = tempDir
    const dataDir = join(tempDir, 'opencode')
    mkdirSync(dataDir, { recursive: true })
    const dbPath = join(dataDir, 'opencode.db')
    writeFileSync(dbPath, '')

    const outsidePath = join(tempDir, 'other.db')
    writeFileSync(outsidePath, '')
    expect(
      await deleteHostOpenCodeSession({
        agent: 'opencode2',
        filePath: outsidePath,
        sessionId: 'ses_123',
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        wslHomeDirs: []
      })
    ).toEqual({ outcome: 'rejected', agent: 'opencode2', reason: 'path-outside-known-roots' })
    expect(deleteOpenCodeSessionWithCli).not.toHaveBeenCalled()

    deleteOpenCodeSessionWithCli.mockResolvedValueOnce({ outcome: 'deleted' })
    expect(
      await deleteHostOpenCodeSession({
        agent: 'opencode2',
        filePath: dbPath,
        sessionId: 'ses_123',
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        wslHomeDirs: []
      })
    ).toEqual({ outcome: 'deleted' })
    expect(deleteOpenCodeSessionWithCli).toHaveBeenCalledWith({
      dbPath,
      sessionId: 'ses_123'
    })
  })
})

describe('isOpenCodeSqliteDeleteCandidate', () => {
  it('accepts native opencode.db paths with or without #session suffix and rejects json transcripts', () => {
    expect(isOpenCodeSqliteDeleteCandidate('/data/opencode.db')).toBe(true)
    expect(isOpenCodeSqliteDeleteCandidate('/data/opencode.db#ses_1')).toBe(true)
    expect(isOpenCodeSqliteDeleteCandidate('/data/storage/ses_1.json')).toBe(false)
  })
})

describe('deleteHostOpenCodeSession with native agent opencode', () => {
  it('deletes a validated opencode.db row via CLI for agent opencode', async () => {
    tempDir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-opencode-v1-del-')))
    process.env.XDG_DATA_HOME = tempDir
    const dataDir = join(tempDir, 'opencode')
    mkdirSync(dataDir, { recursive: true })
    const dbPath = join(dataDir, 'opencode.db')
    writeFileSync(dbPath, '')

    deleteOpenCodeSessionWithCli.mockResolvedValueOnce({ outcome: 'deleted' })
    expect(
      await deleteHostOpenCodeSession({
        agent: 'opencode',
        filePath: dbPath,
        sessionId: 'ses_v1_1',
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        wslHomeDirs: []
      })
    ).toEqual({ outcome: 'deleted' })
    expect(deleteOpenCodeSessionWithCli).toHaveBeenCalledWith({
      dbPath,
      sessionId: 'ses_v1_1'
    })
  })

  it('routes agent opencode + opencode.db through deleteHostAiVaultSession into the OpenCode delete chain', async () => {
    tempDir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-aivault-v1-del-')))
    process.env.XDG_DATA_HOME = tempDir
    const dataDir = join(tempDir, 'opencode')
    mkdirSync(dataDir, { recursive: true })
    const dbPath = join(dataDir, 'opencode.db')
    writeFileSync(dbPath, '')

    deleteOpenCodeSessionWithCli.mockResolvedValueOnce({ outcome: 'deleted' })
    expect(
      await deleteHostAiVaultSession(
        {
          agent: 'opencode',
          filePath: dbPath,
          sessionId: 'ses_v1_1',
          executionHostId: LOCAL_EXECUTION_HOST_ID
        },
        {
          removePath: vi.fn(async () => undefined),
          invalidateMultiHostListCache: vi.fn(),
          invalidateBackgroundCache: vi.fn(async () => undefined)
        }
      )
    ).toEqual({ outcome: 'deleted' })
    expect(deleteOpenCodeSessionWithCli).toHaveBeenCalledWith({
      dbPath,
      sessionId: 'ses_v1_1'
    })
  })
})

describe('deleteHostOrcaJournalSession', () => {
  function createJournalDb(journalDb: string): void {
    const db = new SyncDatabase(journalDb)
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_session_records (
        session_id TEXT PRIMARY KEY,
        adopted_native_id TEXT,
        record_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS journal_chat_state (
        session_id TEXT PRIMARY KEY,
        epoch TEXT,
        last_sequence INTEGER NOT NULL,
        last_activity_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS journal_items (
        session_id TEXT NOT NULL,
        epoch TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        hidden INTEGER NOT NULL DEFAULT 0,
        root INTEGER NOT NULL DEFAULT 1,
        kind TEXT NOT NULL,
        message_role TEXT,
        context_clear INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS agent_session_store_meta (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `)
    db.prepare(
      'INSERT INTO agent_session_records (session_id, adopted_native_id, record_json) VALUES (?, ?, ?)'
    ).run(
      'orca-uuid-1',
      'ses_j_1',
      JSON.stringify({
        provider: 'opencode',
        location: { executionHostId: 'local', workspaceId: 'ws-1', workspaceKind: 'worktree' },
        launchDirectory: '/tmp/ws',
        createdAt: 1000,
        updatedAt: 2000
      })
    )
    db.prepare(
      'INSERT INTO journal_chat_state (session_id, epoch, last_sequence, last_activity_at) VALUES (?, ?, ?, ?)'
    ).run('orca-uuid-1', 'epoch-1', 1, 2000)
    db.prepare(
      'INSERT INTO journal_items (session_id, epoch, sequence, hidden, root, kind, message_role, context_clear) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run('orca-uuid-1', 'epoch-1', 1, 0, 1, 'message', 'user', 0)
    db.close()
  }

  it('deletes the #orca-journal projection row, tombstones it, and refresh discovery no longer lists it', async () => {
    tempDir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-journal-del-')))
    process.env.XDG_DATA_HOME = tempDir
    const opencodeDir = join(tempDir, 'opencode')
    mkdirSync(opencodeDir, { recursive: true })
    writeFileSync(join(opencodeDir, 'opencode.db'), '')
    const orcaDataDir = join(tempDir, '.orca-data')
    mkdirSync(orcaDataDir, { recursive: true })
    const journalDb = join(orcaDataDir, 'agent-session-domain.db')
    createJournalDb(journalDb)
    deleteOpenCodeSessionWithCli.mockResolvedValue({ outcome: 'deleted' })

    expect(
      (await readOrcaJournalDiscoveryRows({ dbPath: journalDb })).rows.map((r) => r.sessionId)
    ).toEqual(['orca-uuid-1'])

    const outcome = await deleteHostOrcaJournalSession({
      agent: 'opencode',
      filePath: `${journalDb}#orca-journal:orca-uuid-1`,
      sessionId: 'ses_j_1',
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      wslHomeDirs: [],
      journalDbPath: journalDb
    })
    expect(outcome.result).toEqual({ outcome: 'deleted' })
    expect(Array.isArray(outcome.extraCachePaths)).toBe(true)
    expect(deleteOpenCodeSessionWithCli).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'ses_j_1' })
    )

    const verifyDb = new SyncDatabase(journalDb)
    expect(
      verifyDb
        .prepare('SELECT session_id FROM agent_session_records WHERE session_id = ?')
        .all('orca-uuid-1')
    ).toHaveLength(0)
    expect(
      verifyDb
        .prepare('SELECT session_id FROM journal_chat_state WHERE session_id = ?')
        .all('orca-uuid-1')
    ).toHaveLength(0)
    expect(
      verifyDb
        .prepare('SELECT session_id FROM journal_items WHERE session_id = ?')
        .all('orca-uuid-1')
    ).toHaveLength(0)
    expect(
      verifyDb
        .prepare('SELECT key FROM agent_session_store_meta WHERE key = ?')
        .all('journal.forgotten-chat:orca-uuid-1')
    ).toHaveLength(1)
    verifyDb.close()

    const discovery = await readOrcaJournalDiscoveryRows({ dbPath: journalDb })
    expect(discovery.rows).toEqual([])
  })

  it('rejects forged non-agent-session-domain.db paths and traversal outside known roots', async () => {
    tempDir = realpathSync(mkdtempSync(join(tmpdir(), 'orca-journal-reject-')))
    process.env.XDG_DATA_HOME = tempDir
    mkdirSync(join(tempDir, '.orca-data'), { recursive: true })
    const allowedJournalDb = join(tempDir, '.orca-data', 'agent-session-domain.db')
    writeFileSync(allowedJournalDb, '')

    const fakeDb = join(tempDir, 'fake.db')
    writeFileSync(fakeDb, '')
    expect(
      (
        await deleteHostOrcaJournalSession({
          agent: 'opencode',
          filePath: `${fakeDb}#orca-journal:orca-uuid-1`,
          sessionId: 'ses_j_1',
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          wslHomeDirs: [],
          journalDbPath: allowedJournalDb
        })
      ).result
    ).toEqual({ outcome: 'rejected', agent: 'opencode', reason: 'path-outside-known-roots' })

    const traversalDb = join(tempDir, '..', 'other', 'agent-session-domain.db')
    expect(
      (
        await deleteHostOrcaJournalSession({
          agent: 'opencode',
          filePath: `${traversalDb}#orca-journal:orca-uuid-1`,
          sessionId: 'ses_j_1',
          executionHostId: LOCAL_EXECUTION_HOST_ID,
          wslHomeDirs: [],
          journalDbPath: allowedJournalDb
        })
      ).result
    ).toEqual({ outcome: 'rejected', agent: 'opencode', reason: 'path-outside-known-roots' })
    expect(deleteOpenCodeSessionWithCli).not.toHaveBeenCalled()
  })
})
