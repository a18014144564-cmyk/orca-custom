import { spawnProcess } from '@orca/process-host'
import { realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import type { ProviderChild } from '../main/provider-process/provider-child'
import { assertProviderSpawnAllowed } from '../main/startup/quit/host-shutdown-state'
import {
  assertUserWorkspaceWithinQuota,
  buildBwrapSpawnSpec,
  killProcessTree
} from './bwrap-sandbox'
import type { GlobalSlotLease, GlobalSlotSemaphore } from './global-slot-semaphore'
import { userDirectoryLayout } from './tenant-directory-router'
import type { FengshenUserContext, MultiUserRuntimeConfig } from './types'

export type WarmStandbySpawnFn = (spec: {
  program: string
  args: string[]
  cwd: string
  env: Record<string, string>
  detached: boolean
}) => ProviderChild

type WarmupInput = Omit<
  Parameters<typeof buildBwrapSpawnSpec>[0],
  'program' | 'programArgs' | 'config' | 'platform' | 'pathExists' | 'enforceQuota'
> & { canSpawn?: () => boolean }

type TakeInput = Pick<WarmupInput, 'user' | 'seatDatabaseUrl'> & {
  targetProgram: string
  args: readonly string[]
}

type WarmEntry = {
  identity: string
  seatDatabaseUrl: string
  timer: ReturnType<typeof setTimeout>
  promise: Promise<boolean>
  child?: ProviderChild
  lease?: GlobalSlotLease
}

const spawnStandby: WarmStandbySpawnFn = (spec) => {
  assertProviderSpawnAllowed()
  const child = spawnProcess({ ...spec, stdio: ['pipe', 'pipe', 'pipe'] })
  const { stdin, stdout, stderr } = child
  if (!stdin || !stdout || !stderr) {
    killProcessTree(child)
    throw new Error('Provider launch did not create its required pipes')
  }
  return Object.assign(child, { stdin, stdout, stderr })
}

export function isOpencodeAcpCommand(program: string, args: readonly string[]): boolean {
  return /(?:^|[\\/])opencode(?:\.exe)?$/i.test(program) && args.length === 1 && args[0] === 'acp'
}

function userIdentity(user: FengshenUserContext): string {
  return JSON.stringify([
    user.tenantId,
    user.tenantSlug,
    user.userId,
    user.username,
    user.scopeHash,
    user.scopeMode,
    user.role,
    user.roleCodes,
    user.isBoss,
    user.isSuperAdmin,
    user.allowedViews,
    user.scopePredicates
  ])
}

export class WarmStandbyPool {
  private readonly entries = new Map<number, WarmEntry>()
  private readonly spawnFn: WarmStandbySpawnFn
  private readonly buildSpec: typeof buildBwrapSpawnSpec
  private readonly canUseSandbox: boolean
  private hits = 0
  private misses = 0
  private evictions = 0
  private skippedBusy = 0

  constructor(
    private readonly config: MultiUserRuntimeConfig,
    private readonly semaphore: Pick<GlobalSlotSemaphore, 'maxSlots' | 'tryAcquireOnce'>,
    options?: { spawnFn?: WarmStandbySpawnFn; buildSpec?: typeof buildBwrapSpawnSpec }
  ) {
    this.spawnFn = options?.spawnFn ?? spawnStandby
    this.buildSpec = options?.buildSpec ?? buildBwrapSpawnSpec
    this.canUseSandbox =
      Boolean(options?.spawnFn) ||
      (process.platform === 'linux' && config.bwrapEnabled && config.bwrapUnshareNet)
  }

  get enabled(): boolean {
    return this.config.enabled && this.config.warmStandbyEnabled && this.canUseSandbox
  }

  hasUser(userId: number): boolean {
    return this.entries.has(userId)
  }

  warmupForUser(input: WarmupInput): Promise<boolean> {
    const { user, seatDatabaseUrl } = input
    const program = this.config.warmStandbyOpencodeBin
    if (!this.enabled || !program) {
      return Promise.resolve(false)
    }
    const id = user.userId
    const identity = userIdentity(user)
    const existing = this.entries.get(id)
    if (existing) {
      if (
        !existing.child?.killed &&
        existing.child?.exitCode == null &&
        existing.identity === identity &&
        existing.seatDatabaseUrl === seatDatabaseUrl
      ) {
        return existing.promise
      }
      this.evictUser(id)
    }
    const timer = setTimeout(() => this.evictUser(id), this.config.warmStandbyIdleMs)
    timer.unref?.()
    const promise = Promise.resolve().then(() => this.start(input, program, entry))
    const entry: WarmEntry = { identity, seatDatabaseUrl, timer, promise }
    this.entries.set(id, entry)
    return promise
  }

  private async start(input: WarmupInput, program: string, entry: WarmEntry): Promise<boolean> {
    const { canSpawn, ...sandbox } = input
    const id = sandbox.user.userId
    let started = false
    try {
      if (this.entries.get(id) !== entry || canSpawn?.() === false) {
        return false
      }
      const lease = await this.semaphore.tryAcquireOnce(sandbox.user.tenantSlug, {
        reserveFreeSlots: this.semaphore.maxSlots === 1 ? 0 : 1
      })
      if (!lease) {
        if (this.entries.get(id) === entry) {
          this.skippedBusy += 1
        }
        return false
      }
      entry.lease = lease
      if (this.entries.get(id) !== entry || canSpawn?.() === false) {
        return false
      }
      const spec = this.buildSpec({
        ...sandbox,
        config: this.config,
        program,
        programArgs: ['acp']
      })
      const child = this.spawnFn({
        program: spec.file,
        args: spec.args,
        cwd: spec.cwd,
        env: spec.env,
        detached: true
      })
      entry.child = child
      const finish = (): void => this.finish(id, entry)
      child.once('exit', finish)
      child.once('close', finish)
      child.once('error', finish)
      if (child.killed || child.exitCode != null || this.entries.get(id) !== entry) {
        killProcessTree(child)
        return false
      }
      started = true
      return true
    } catch {
      if (entry.child) {
        killProcessTree(entry.child)
      }
      return false
    } finally {
      if (!started) {
        this.finish(id, entry)
      }
    }
  }

  takeForUser(input: TakeInput): ProviderChild | null {
    if (!this.enabled || !isOpencodeAcpCommand(input.targetProgram, input.args)) {
      return null
    }
    const id = input.user.userId
    const entry = this.entries.get(id)
    if (entry) {
      if (
        !entry.child ||
        entry.child.killed ||
        entry.child.exitCode != null ||
        entry.identity !== userIdentity(input.user) ||
        entry.seatDatabaseUrl !== input.seatDatabaseUrl ||
        !this.matchesProgram(input.targetProgram)
      ) {
        this.evictUser(id)
      } else {
        try {
          const { workspaceDir } = userDirectoryLayout(this.config.tenantRoot, id)
          assertUserWorkspaceWithinQuota(workspaceDir, this.config.userWorkspaceQuotaMb)
          this.detach(id, entry)
          this.hits += 1
          return entry.child
        } catch {
          this.evictUser(id)
        }
      }
    }
    this.misses += 1
    return null
  }

  private matchesProgram(program: string): boolean {
    const configured = this.config.warmStandbyOpencodeBin
    if (program === configured || program === 'opencode') {
      return true
    }
    if (isAbsolute(program) && isAbsolute(configured)) {
      try {
        return realpathSync(program) === realpathSync(configured)
      } catch {
        return false
      }
    }
    return false
  }

  private detach(userId: number, entry: WarmEntry): void {
    if (this.entries.get(userId) === entry) {
      this.entries.delete(userId)
    }
    clearTimeout(entry.timer)
  }

  private finish(userId: number, entry: WarmEntry): void {
    this.detach(userId, entry)
    const lease = entry.lease
    entry.lease = undefined
    lease?.release()
  }

  evictUser(userId: number): void {
    const entry = this.entries.get(userId)
    if (entry) {
      this.detach(userId, entry)
      if (entry.child) {
        killProcessTree(entry.child)
      }
      this.finish(userId, entry)
      this.evictions += 1
    }
  }

  disposeAll(): void {
    for (const userId of this.entries.keys()) {
      this.evictUser(userId)
    }
  }

  getStats(): {
    activeCount: number
    userIds: readonly number[]
    hits: number
    misses: number
    evictions: number
    skippedBusy: number
  } {
    return {
      activeCount: this.entries.size,
      userIds: [...this.entries.keys()],
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      skippedBusy: this.skippedBusy
    }
  }
}
