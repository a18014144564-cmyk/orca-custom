import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { FengshenUserContext } from './types'

export type UserDirectoryLayout = {
  userRoot: string
  sessionsDir: string
  workspaceDir: string
  dwsDir: string
  dwsKeychainDir: string
  cronFile: string
  companySharedDir: string
}

export class MultiUserAccessError extends Error {
  constructor(
    public readonly code: 'forbidden' | 'path_escape' | 'invalid_user',
    message: string
  ) {
    super(message)
    this.name = 'MultiUserAccessError'
  }
}

export function userDirectoryLayout(tenantRoot: string, userId: number): UserDirectoryLayout {
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new MultiUserAccessError('invalid_user', 'Invalid userId')
  }
  const root = resolve(tenantRoot)
  const userRoot = join(root, 'users', `u_${userId}`)
  return {
    userRoot,
    sessionsDir: join(userRoot, 'sessions'),
    workspaceDir: join(userRoot, 'workspace'),
    dwsDir: join(userRoot, '.dws'),
    dwsKeychainDir: join(userRoot, '.dws-keychain'),
    cronFile: join(userRoot, 'cron.json'),
    companySharedDir: join(root, 'company_shared_files')
  }
}

export function ensureUserDirectories(tenantRoot: string, userId: number): UserDirectoryLayout {
  const layout = userDirectoryLayout(tenantRoot, userId)
  const privateDirs = [
    join(resolve(tenantRoot), 'users'),
    layout.userRoot,
    layout.sessionsDir,
    layout.workspaceDir,
    layout.dwsDir,
    layout.dwsKeychainDir
  ]
  for (const dir of privateDirs) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    try {
      chmodSync(dir, 0o700)
    } catch {
      // Best-effort on Windows test hosts.
    }
  }
  mkdirSync(layout.companySharedDir, { recursive: true, mode: 0o750 })
  if (!existsSync(layout.cronFile)) {
    writeFileSync(layout.cronFile, '[]\n', { encoding: 'utf8', mode: 0o600 })
  }
  return layout
}

export function assertPathInsideRoot(rootDir: string, candidatePath: string): string {
  if (candidatePath.includes('\0')) {
    throw new MultiUserAccessError('path_escape', 'Path contains null byte')
  }
  const resolvedRoot = resolve(rootDir)
  const resolvedTarget = isAbsolute(candidatePath)
    ? resolve(candidatePath)
    : resolve(resolvedRoot, candidatePath)
  const rel = relative(resolvedRoot, resolvedTarget)
  if (rel === '..' || rel.startsWith('..\\') || rel.startsWith('../') || isAbsolute(rel)) {
    throw new MultiUserAccessError(
      'path_escape',
      'Access denied: path escapes authorized user workspace'
    )
  }
  return resolvedTarget
}

export function resolvePrivateUserFile(
  tenantRoot: string,
  user: FengshenUserContext,
  bucket: 'workspace' | 'sessions' | 'dws',
  relPath: string
): string {
  const layout = userDirectoryLayout(tenantRoot, user.userId)
  const baseDir =
    bucket === 'workspace'
      ? layout.workspaceDir
      : bucket === 'sessions'
        ? layout.sessionsDir
        : layout.dwsDir
  return assertPathInsideRoot(baseDir, relPath)
}

export function resolveCompanySharedFile(
  tenantRoot: string,
  user: FengshenUserContext,
  relPath: string,
  mode: 'read' | 'write'
): string {
  if (mode === 'write' && !user.isBoss) {
    throw new MultiUserAccessError(
      'forbidden',
      '仅企业管理员（老板）可修改公司共享资料夹，普通员工仅只读。'
    )
  }
  const layout = userDirectoryLayout(tenantRoot, user.userId)
  return assertPathInsideRoot(layout.companySharedDir, relPath)
}

/**
 * Enforces strict private ownership: `ownerUserId === caller.userId`.
 * Even `isBoss === true` cannot read or hijack another employee's private sessions/files/cron.
 */
export function assertPrivateOwnerAccess(
  ownerUserId: number,
  caller: FengshenUserContext,
  resourceLabel = 'resource'
): void {
  if (!Number.isInteger(ownerUserId) || ownerUserId !== caller.userId) {
    throw new MultiUserAccessError(
      'forbidden',
      `无权访问他人的私密${resourceLabel}（仅创建者本人可见）。`
    )
  }
}

type OwnershipDiskState = {
  version: 1
  sessions: Record<string, number>
  cronJobs: Record<string, number>
}

/**
 * Persistent ownership index for private sessions & cron jobs inside `<tenantRoot>/session_owners.json`.
 */
export class PrivateResourceOwnershipStore {
  private readonly filePath: string
  private readonly sessionOwners = new Map<string, number>()
  private readonly cronOwners = new Map<string, number>()

  constructor(tenantRoot: string) {
    this.filePath = join(resolve(tenantRoot), 'session_owners.json')
    this.load()
  }

  private load(): void {
    this.sessionOwners.clear()
    this.cronOwners.clear()
    if (!existsSync(this.filePath)) {
      return
    }
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<OwnershipDiskState>
      for (const [id, uid] of Object.entries(parsed.sessions ?? {})) {
        if (typeof uid === 'number' && uid > 0) {
          this.sessionOwners.set(id, uid)
        }
      }
      for (const [id, uid] of Object.entries(parsed.cronJobs ?? {})) {
        if (typeof uid === 'number' && uid > 0) {
          this.cronOwners.set(id, uid)
        }
      }
    } catch {
      // Ignore corrupt index on boot.
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const payload: OwnershipDiskState = {
      version: 1,
      sessions: Object.fromEntries(this.sessionOwners.entries()),
      cronJobs: Object.fromEntries(this.cronOwners.entries())
    }
    const tmp = `${this.filePath}.tmp.${process.pid}.${Date.now()}`
    writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 })
    try {
      chmodSync(tmp, 0o600)
    } catch {
      // Best-effort on Windows.
    }
    renameSync(tmp, this.filePath)
  }

  claimSession(sessionId: string, caller: FengshenUserContext): void {
    const existing = this.sessionOwners.get(sessionId)
    if (existing !== undefined) {
      assertPrivateOwnerAccess(existing, caller, '会话')
      return
    }
    this.sessionOwners.set(sessionId, caller.userId)
    this.persist()
  }

  assertSessionAccess(sessionId: string, caller: FengshenUserContext): void {
    const owner = this.sessionOwners.get(sessionId)
    if (owner === undefined) {
      // Unknown session cannot be hijacked across users; bind lazily only on creation RPCs.
      throw new MultiUserAccessError('forbidden', '无权访问该私密会话。')
    }
    assertPrivateOwnerAccess(owner, caller, '会话')
  }

  ownerOfSession(sessionId: string): number | undefined {
    return this.sessionOwners.get(sessionId)
  }

  claimCronJob(jobId: string, caller: FengshenUserContext): void {
    const existing = this.cronOwners.get(jobId)
    if (existing !== undefined) {
      assertPrivateOwnerAccess(existing, caller, '定时任务')
      return
    }
    this.cronOwners.set(jobId, caller.userId)
    this.persist()
  }

  assertCronJobAccess(jobId: string, caller: FengshenUserContext): void {
    const owner = this.cronOwners.get(jobId)
    if (owner === undefined) {
      throw new MultiUserAccessError('forbidden', '无权访问该私密定时任务。')
    }
    assertPrivateOwnerAccess(owner, caller, '定时任务')
  }
}
