import { existsSync } from 'node:fs'
import { lstat, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, posix, resolve } from 'node:path'
import type { AiVaultDeleteSessionResult } from '../../../shared/ai-vault/contracts/ai-vault-session-deletion'
import { splitOrcaJournalSessionPath } from '../../../shared/ai-vault/session-display/orca-journal-session-path'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { buildOpenCodeSqliteCandidatePath } from '../../../shared/agent-session/lifecycle/provider-handles/opencode-sqlite-session-path'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { isPathInsideOrEqual } from '../../../shared/file-access/cross-platform-path'
import { parseWslUncPath } from '../../../shared/file-access/wsl-paths'
import { errorMessage } from '../../../shared/errors/error-message'
import { managedOpenCodeAccountDataDirs } from '../../opencode/accounts/opencode-managed-account-data-dirs'
import {
  resolveOpenCodeDataDirectory,
  resolveOpenCodeDatabasePath
} from '../../opencode/accounts/opencode-data-directory'
import { tableExists } from '../../opencode-usage/schema-helpers'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { journalDomainDatabasePath } from '../../native-chat/agent-session-journal/database/journal-host-database'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import SyncDatabase from '../../sqlite/sync-database'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import {
  deleteOpenCodeSessionWithCli,
  OPENCODE_DELETE_SESSION_ID_PATTERN
} from './session-delete-command'

export type OpenCodeDeletableAgent = 'opencode' | 'opencode2'

export type OpenCodeHostSessionDeleteArgs = {
  agent: OpenCodeDeletableAgent
  filePath: string
  sessionId?: string
  executionHostId?: ExecutionHostId
  wslHomeDirs: readonly string[]
}

/** Only OpenCode SQLite stores are deletable; legacy directory/JSON stores stay untouched. */
export function isOpenCodeSqliteDeleteCandidate(filePath: string): boolean {
  const trimmed = filePath.trim()
  const hashIdx = trimmed.indexOf('#')
  const dbPath = hashIdx === -1 ? trimmed : trimmed.slice(0, hashIdx)
  return /\.(db|sqlite|sqlite3)$/i.test(dbPath)
}

/** Delete one OpenCode row through `opencode session delete`, pointing it at this row's store. */
export async function deleteHostOpenCodeSession(
  args: OpenCodeHostSessionDeleteArgs
): Promise<AiVaultDeleteSessionResult> {
  const { agent } = args
  if (normalizeExecutionHostId(args.executionHostId) !== LOCAL_EXECUTION_HOST_ID) {
    return { outcome: 'rejected', agent, reason: 'non-local-host' }
  }
  const filePath = typeof args.filePath === 'string' ? args.filePath.trim() : ''
  const targetRow = resolveOpenCodeSessionRow(filePath, args.sessionId)
  if (!targetRow) {
    return { outcome: 'rejected', agent, reason: 'invalid-path' }
  }

  const target = await resolveOpenCodeDeleteTarget(targetRow.dbPath, args.wslHomeDirs)
  if (!target) {
    return { outcome: 'rejected', agent, reason: 'path-outside-known-roots' }
  }
  if ('error' in target) {
    return { outcome: 'failed', agent, error: target.error }
  }
  // A store removed since the scan is already deleted; the row only needs its caches cleared.
  if (target.missing) {
    return { outcome: 'deleted' }
  }

  const result = await deleteOpenCodeSessionWithCli({
    dbPath: target.dbPath,
    sessionId: targetRow.sessionId,
    ...(target.wslDistro ? { wslDistro: target.wslDistro } : {})
  })
  if (result.outcome === 'deleted' || result.outcome === 'not-found') {
    return { outcome: 'deleted' }
  }
  console.warn('[ai-vault] OpenCode session delete failed:', result.error)
  return { outcome: 'failed', agent, error: result.error }
}

/** Delete an Orca journal chat: evict the live host, forget SQLite rows, then clean opencode.db. */
export async function deleteHostOrcaJournalSession(args: {
  agent: OpenCodeDeletableAgent
  filePath: string
  sessionId?: string
  executionHostId?: ExecutionHostId
  wslHomeDirs: readonly string[]
  journalDbPath?: string
}): Promise<{ result: AiVaultDeleteSessionResult; extraCachePaths: string[] }> {
  const reject = (
    reason: 'non-local-host' | 'invalid-path' | 'path-outside-known-roots'
  ): { result: AiVaultDeleteSessionResult; extraCachePaths: string[] } => ({
    result: { outcome: 'rejected', agent: args.agent, reason },
    extraCachePaths: []
  })
  if (normalizeExecutionHostId(args.executionHostId) !== LOCAL_EXECUTION_HOST_ID) {
    return reject('non-local-host')
  }
  const parsed = splitOrcaJournalSessionPath(args.filePath)
  if (!parsed) {
    return reject('invalid-path')
  }
  const { dbPath, orcaSessionId } = parsed
  const allowedJournalDb =
    args.journalDbPath ??
    (hasAppEnvironment()
      ? journalDomainDatabasePath(getProfileUserDataPath())
      : process.env.ORCA_USER_DATA
        ? journalDomainDatabasePath(process.env.ORCA_USER_DATA)
        : null)
  if (!allowedJournalDb) {
    return reject('path-outside-known-roots')
  }

  const resolvedAllowedDb = resolve(allowedJournalDb)
  const allowedParentReal = await realpath(dirname(resolvedAllowedDb)).catch(() => null)
  if (allowedParentReal === null) {
    return reject('path-outside-known-roots')
  }
  const expectedRealDb = join(allowedParentReal, basename(resolvedAllowedDb))

  let realDbPath: string | null
  try {
    realDbPath = await realpath(dbPath)
  } catch (error) {
    if (!isENOENT(error)) {
      return reject('path-outside-known-roots')
    }
    realDbPath = null
  }
  if (realDbPath !== null) {
    const st = await lstat(dbPath).catch(() => null)
    if (st === null || st.isSymbolicLink() || !st.isFile() || realDbPath !== expectedRealDb) {
      return reject('path-outside-known-roots')
    }
  } else {
    // Already gone: accept only when it targets the allowed db and the real parent dirs match.
    const dbParent = await realpath(dirname(resolve(dbPath))).catch(() => null)
    if (
      resolve(dbPath) !== resolvedAllowedDb ||
      dbParent === null ||
      dbParent !== allowedParentReal
    ) {
      return reject('path-outside-known-roots')
    }
  }

  const recordNativeIds: string[] = []
  const host = getStructuredAgentSessionHost()
  if (host && !host.deps.store.readOnly) {
    const record = host.deps.store.getRecord(orcaSessionId)
    if (record) {
      recordNativeIds.push(...record.providerHandleChain.map((link) => link.handle.nativeId))
    }
    if (host.hasSession(orcaSessionId)) {
      await host.close(orcaSessionId, 'evict', { evictedBy: 'chat-delete' }).catch(() => undefined)
    }
    if (record) {
      await host
        .serialize(orcaSessionId, async () => {
          await host.deps.store.forgetChat({
            chatId: orcaSessionId,
            sessionIds: [orcaSessionId],
            conversations: record.providerHandleChain.map((link) => ({
              provider: record.provider,
              providerSessionId: link.handle.nativeId
            }))
          })
          host.mutations.removeStatus([{ sessionId: orcaSessionId, agent: record.provider }])
        })
        .catch(() => undefined)
    }
  }

  let adoptedNativeId: string | null = null
  if (realDbPath !== null) {
    try {
      adoptedNativeId = forgetJournalChatInSqlite(realDbPath, orcaSessionId)
    } catch (error) {
      return {
        result: { outcome: 'failed', agent: args.agent, error: errorMessage(error) },
        extraCachePaths: []
      }
    }
  }

  const extraCachePaths: string[] = []
  const nativeIds = new Set<string>()
  for (const id of [args.sessionId, adoptedNativeId, ...recordNativeIds]) {
    if (typeof id === 'string') {
      const trimmedId = id.trim()
      if (/^ses/i.test(trimmedId) && OPENCODE_DELETE_SESSION_ID_PATTERN.test(trimmedId)) {
        nativeIds.add(trimmedId)
      }
    }
  }
  const defaultOpenCodeDb =
    resolveOpenCodeDatabasePath() ?? join(resolveOpenCodeDataDirectory(), 'opencode.db')
  for (const sesId of nativeIds) {
    extraCachePaths.push(
      defaultOpenCodeDb,
      buildOpenCodeSqliteCandidatePath(defaultOpenCodeDb, sesId)
    )
    if (existsSync(defaultOpenCodeDb)) {
      await deleteHostOpenCodeSession({
        agent: args.agent,
        filePath: defaultOpenCodeDb,
        sessionId: sesId,
        executionHostId: args.executionHostId,
        wslHomeDirs: args.wslHomeDirs
      }).catch(() => undefined)
    }
  }
  return { result: { outcome: 'deleted' }, extraCachePaths }
}

function forgetJournalChatInSqlite(realDbPath: string, orcaSessionId: string): string | null {
  const db = new SyncDatabase(realDbPath, { fileMustExist: true, timeout: 5000 })
  try {
    db.exec('BEGIN IMMEDIATE')
    try {
      let adoptedNativeId: string | null = null
      if (tableExists(db, 'agent_session_records')) {
        const row: unknown = db
          .prepare('SELECT adopted_native_id FROM agent_session_records WHERE session_id = ?')
          .get(orcaSessionId)
        if (
          row !== null &&
          typeof row === 'object' &&
          'adopted_native_id' in row &&
          typeof row.adopted_native_id === 'string'
        ) {
          adoptedNativeId = row.adopted_native_id
        }
      }
      for (const table of [
        'agent_session_records',
        'journal_chat_state',
        'journal_items',
        'agent_session_tabs',
        'journal_settlements',
        'journal_input_end_observations',
        'journal_submission_attempts',
        'journal_send_receipts',
        'journal_provider_activity'
      ]) {
        if (tableExists(db, table)) {
          db.prepare(`DELETE FROM ${table} WHERE session_id = ?`).run(orcaSessionId)
        }
      }
      if (tableExists(db, 'agent_session_store_meta')) {
        db.prepare(
          'INSERT OR REPLACE INTO agent_session_store_meta (key, value) VALUES (?, ?)'
        ).run(`journal.forgotten-chat:${orcaSessionId}`, '{"deletedByAiVault":true}')
      }
      db.exec('COMMIT')
      return adoptedNativeId
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  } finally {
    db.close()
  }
}

// A scanned row stores the database path and the session id separately; older clients used db#id.
export function resolveOpenCodeSessionRow(
  filePath: string,
  sessionId: string | undefined
): { dbPath: string; sessionId: string } | null {
  const trimmed = filePath.trim()
  if (!trimmed) {
    return null
  }
  const requestedSessionId = sessionId?.trim()
  if (!requestedSessionId) {
    const parsed = splitDbSessionPath(trimmed)
    return parsed && OPENCODE_DELETE_SESSION_ID_PATTERN.test(parsed.sessionId) ? parsed : null
  }
  if (!OPENCODE_DELETE_SESSION_ID_PATTERN.test(requestedSessionId)) {
    return null
  }
  const parsed = splitDbSessionPath(trimmed)
  if (parsed && /^ses/i.test(parsed.sessionId)) {
    return parsed.sessionId === requestedSessionId ? parsed : null
  }
  // The scanned row stores the database path alone; a '#' may be part of a directory name.
  return { dbPath: trimmed, sessionId: requestedSessionId }
}

function splitDbSessionPath(candidatePath: string): { dbPath: string; sessionId: string } | null {
  const separatorIndex = candidatePath.lastIndexOf('#')
  if (separatorIndex <= 0 || separatorIndex === candidatePath.length - 1) {
    return null
  }
  return {
    dbPath: candidatePath.slice(0, separatorIndex),
    sessionId: candidatePath.slice(separatorIndex + 1)
  }
}

type OpenCodeDeleteTarget =
  | { dbPath: string; wslDistro?: string; missing?: false }
  | { missing: true }
  | { error: string }

async function resolveOpenCodeDeleteTarget(
  dbPath: string,
  wslHomeDirs: readonly string[]
): Promise<OpenCodeDeleteTarget | null> {
  const wsl = parseWslUncPath(dbPath)
  if (wsl) {
    const normalizedLinuxPath = posix.normalize(wsl.linuxPath)
    const roots = wslHomeDirs.flatMap((homeDir) => {
      const parsed = parseWslUncPath(homeDir)
      return parsed && parsed.distro.toLowerCase() === wsl.distro.toLowerCase()
        ? [posix.join(posix.normalize(parsed.linuxPath), '.local', 'share', 'opencode')]
        : []
    })
    if (!roots.some((root) => isPathInsideOrEqual(root, normalizedLinuxPath))) {
      return null
    }
    const existence = await wslDatabaseExistence(dbPath)
    if (existence !== 'exists') {
      return existence === 'missing' ? { missing: true } : existence
    }
    return { dbPath: normalizedLinuxPath, wslDistro: wsl.distro }
  }

  const resolvedDbPath = resolve(dbPath)
  const roots = nativeDatabaseRoots()
  if (!roots.some((root) => isPathInsideOrEqual(root, resolvedDbPath))) {
    return null
  }
  const containment = await resolveNativeDatabaseContainment(resolvedDbPath, roots)
  if (containment === 'outside') {
    return null
  }
  return containment === 'missing' ? { missing: true } : { dbPath: resolvedDbPath }
}

function nativeDatabaseRoots(): string[] {
  const override = resolveOpenCodeDatabasePath()
  const roots = new Set<string>([
    resolveOpenCodeDataDirectory(),
    ...(override ? [dirname(override)] : []),
    ...managedOpenCodeAccountDataDirs()
  ])
  return [...roots].filter((root) => isAbsolute(root))
}

async function resolveNativeDatabaseContainment(
  dbPath: string,
  roots: readonly string[]
): Promise<'inside' | 'outside' | 'missing'> {
  let realDbPath: string
  try {
    realDbPath = await realpath(dbPath)
  } catch (error) {
    return isENOENT(error) ? 'missing' : 'outside'
  }
  if (!(await stat(realDbPath).catch(() => null))?.isFile()) {
    return 'outside'
  }
  // A symlinked parent could escape the textual check; require the real path inside a real root.
  const realRoots = await Promise.all(roots.map((root) => realpath(root).catch(() => null)))
  return realRoots.some((root) => root && isPathInsideOrEqual(root, realDbPath))
    ? 'inside'
    : 'outside'
}

async function wslDatabaseExistence(
  dbPath: string
): Promise<'exists' | 'missing' | { error: string }> {
  try {
    return (await stat(dbPath)).isFile()
      ? 'exists'
      : { error: 'OpenCode database path is not a file.' }
  } catch (error) {
    return isENOENT(error) ? 'missing' : { error: errorMessage(error) }
  }
}
