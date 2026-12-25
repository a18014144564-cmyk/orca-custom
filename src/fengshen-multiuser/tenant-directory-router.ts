import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  writeFileSync,
  writeSync
} from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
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
    public readonly code: 'forbidden' | 'path_escape' | 'forbidden_symlink_escape' | 'invalid_user',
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

function isInsideBase(baseDir: string, candidate: string): boolean {
  const rel = relative(baseDir, candidate)
  return !(rel === '..' || rel.startsWith('..\\') || rel.startsWith('../') || isAbsolute(rel))
}

/**
 * Resolves the real canonical path using `realpathSync.native`.
 * - If `targetPath` exists, resolves all symlink hops via `realpathSync.native`.
 * - If `targetPath` is a dangling symlink (`lstatSync` succeeds as symlink but `realpathSync.native`
 *   throws ENOENT), follows `readlinkSync` against its canonical parent so escaping dangling links
 *   are detected and rejected.
 * - If `targetPath` does not exist yet (e.g. a new file to write), walks up to the nearest existing
 *   ancestor, resolves that ancestor via `realpathSync.native`, and re-attaches remaining segments.
 */
function resolveCanonicalPath(targetPath: string): { canonical: string; crossedSymlink: boolean } {
  const absTarget = resolve(targetPath)
  try {
    const stat = lstatSync(absTarget)
    const isLink = stat.isSymbolicLink()
    try {
      const real = realpathSync.native(absTarget)
      return { canonical: real, crossedSymlink: isLink || real !== absTarget }
    } catch {
      if (isLink) {
        const linkTarget = readlinkSync(absTarget)
        const parentReal = resolveCanonicalPath(dirname(absTarget)).canonical
        const resolvedLink = isAbsolute(linkTarget)
          ? resolve(linkTarget)
          : resolve(parentReal, linkTarget)
        return { canonical: resolvedLink, crossedSymlink: true }
      }
      throw new MultiUserAccessError(
        'forbidden_symlink_escape',
        'Access denied: unable to canonicalize target path'
      )
    }
  } catch (err) {
    if (err instanceof MultiUserAccessError) {
      throw err
    }
    // Target does not exist yet: walk up to nearest existing ancestor.
    const tail: string[] = []
    let cursor = absTarget
    for (;;) {
      const parent = dirname(cursor)
      if (parent === cursor) {
        return { canonical: absTarget, crossedSymlink: false }
      }
      tail.unshift(basename(cursor))
      cursor = parent
      try {
        const st = lstatSync(cursor)
        const isLink = st.isSymbolicLink()
        try {
          const realAncestor = realpathSync.native(cursor)
          return {
            canonical: resolve(realAncestor, ...tail),
            crossedSymlink: isLink || realAncestor !== cursor
          }
        } catch {
          if (isLink) {
            const linkTarget = readlinkSync(cursor)
            const grandReal = resolveCanonicalPath(dirname(cursor)).canonical
            const linkResolved = isAbsolute(linkTarget)
              ? resolve(linkTarget)
              : resolve(grandReal, linkTarget)
            return {
              canonical: resolve(linkResolved, ...tail),
              crossedSymlink: true
            }
          }
          throw new MultiUserAccessError(
            'forbidden_symlink_escape',
            'Access denied: unable to canonicalize ancestor directory'
          )
        }
      } catch (ancErr) {
        if (ancErr instanceof MultiUserAccessError) {
          throw ancErr
        }
        // Keep walking up.
      }
    }
  }
}

export function assertPathInsideRoot(rootDir: string, candidatePath: string): string {
  if (candidatePath.includes('\0')) {
    throw new MultiUserAccessError('path_escape', 'Path contains null byte')
  }
  const resolvedRoot = resolve(rootDir)
  const resolvedTarget = isAbsolute(candidatePath)
    ? resolve(candidatePath)
    : resolve(resolvedRoot, candidatePath)
  const lexicalInside = isInsideBase(resolvedRoot, resolvedTarget)

  const { canonical: canonicalRoot } = resolveCanonicalPath(resolvedRoot)
  const { canonical: canonicalTarget, crossedSymlink } = resolveCanonicalPath(resolvedTarget)

  if (!isInsideBase(canonicalRoot, canonicalTarget)) {
    if (crossedSymlink || lexicalInside) {
      throw new MultiUserAccessError(
        'forbidden_symlink_escape',
        'Access denied: symlink escapes authorized user workspace'
      )
    }
    throw new MultiUserAccessError(
      'path_escape',
      'Access denied: path escapes authorized user workspace'
    )
  }
  return canonicalTarget
}

/**
 * Validates that `candidatePath` (resolved with `realpathSync.native`) falls inside at least one
 * of `allowedRoots`. Throws `forbidden_symlink_escape` or `path_escape` otherwise.
 */
export function assertPathInsideAnyRoot(
  allowedRoots: readonly string[],
  candidatePath: string
): { canonicalRoot: string; canonicalTarget: string } {
  if (candidatePath.includes('\0')) {
    throw new MultiUserAccessError('path_escape', 'Path contains null byte')
  }
  let sawSymlinkEscape = false
  for (const rootDir of allowedRoots) {
    if (!rootDir) {
      continue
    }
    try {
      const canonicalRoot = resolveCanonicalPath(resolve(rootDir)).canonical
      const canonicalTarget = assertPathInsideRoot(canonicalRoot, candidatePath)
      return { canonicalRoot, canonicalTarget }
    } catch (error) {
      if (error instanceof MultiUserAccessError && error.code === 'forbidden_symlink_escape') {
        sawSymlinkEscape = true
      }
    }
  }
  throw new MultiUserAccessError(
    sawSymlinkEscape ? 'forbidden_symlink_escape' : 'path_escape',
    sawSymlinkEscape
      ? 'Access denied: symlink escapes authorized user directories'
      : 'Access denied: path outside authorized user directories'
  )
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
    const tmp = `${this.filePath}.tmp.${process.pid}.${randomUUID()}`
    const fd = openSync(tmp, 'w', 0o600)
    try {
      writeSync(fd, JSON.stringify(payload, null, 2), undefined, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    try {
      chmodSync(tmp, 0o600)
    } catch {
      // Best-effort on Windows.
    }
    renameSync(tmp, this.filePath)
  }

  /**
   * Authoritatively binds a newly created sessionId (returned by server `session_create` RPC)
   * to `creator.userId`. Refuses to overwrite an existing session owned by another user.
   */
  bindCreatedSession(sessionId: string, creator: FengshenUserContext): void {
    const existing = this.sessionOwners.get(sessionId)
    if (existing !== undefined) {
      assertPrivateOwnerAccess(existing, creator, '会话')
      return
    }
    this.sessionOwners.set(sessionId, creator.userId)
    this.persist()
  }

  /**
   * Pre-check on `session_create`: if client supplied a pre-chosen `sessionId` that is already
   * owned by another user, fail-closed immediately before handler execution.
   */
  assertCanCreateSession(sessionId: string, creator: FengshenUserContext): void {
    const existing = this.sessionOwners.get(sessionId)
    if (existing !== undefined && existing !== creator.userId) {
      assertPrivateOwnerAccess(existing, creator, '会话')
    }
  }

  assertSessionAccess(sessionId: string, caller: FengshenUserContext): void {
    const owner = this.sessionOwners.get(sessionId)
    if (owner === undefined) {
      // Fail-closed: unowned/unknown sessionId can NEVER be claimed or accessed.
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
