import { spawn, type ChildProcess } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeSync
} from 'node:fs'
import { join, resolve } from 'node:path'

export const DEFAULT_GLOBAL_SLOTS_DIR = '/run/orca-global-slots'
export const DEFAULT_GLOBAL_MAX_SLOTS = 9

export type GlobalSlotLease = {
  slotIndex: number
  lockPath: string
  mode: 'linux_flock' | 'atomic_lockfile' | 'degraded'
  release: () => void
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false
  }
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code
    // EPERM means process exists but owned by another Linux tenant user — treat as ALIVE!
    return code === 'EPERM'
  }
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

/**
 * R2 Host-Level Cross-Tenant Global Concurrency Semaphore.
 *
 * Caps total concurrent heavy subprocesses (opencode / headless Chromium / scheduled jobs)
 * across ALL tenants on the host (default max 9 slots in `/run/orca-global-slots/slot_*.lock`).
 *
 * - On Linux with `/usr/bin/flock`: acquires a real kernel `flock -n` lease via a tiny
 *   holder subprocess whose stdin stays open; if `orcad` or the lease crashes (`SIGKILL`),
 *   the Linux kernel immediately closes the FD and releases `flock` with ZERO deadlocks.
 * - On Windows / environments without `/usr/bin/flock`: uses atomic `O_CREAT | O_EXCL` (`wx`)
 *   slot lockfiles with dead-PID stale recovery so multi-tenant concurrency tests work identically.
 */
export class GlobalSlotSemaphore {
  readonly slotsDir: string
  readonly maxSlots: number
  private readonly pollIntervalMs: number
  private readonly acquireTimeoutMs: number
  private readonly useLinuxFlock: boolean

  constructor(options?: {
    slotsDir?: string
    maxSlots?: number
    pollIntervalMs?: number
    acquireTimeoutMs?: number
    forceLockfileMode?: boolean
  }) {
    this.slotsDir = resolve(
      options?.slotsDir || process.env.ORCA_GLOBAL_SLOTS_DIR || DEFAULT_GLOBAL_SLOTS_DIR
    )
    const rawMax =
      options?.maxSlots ??
      Number.parseInt(process.env.ORCA_GLOBAL_MAX_SLOTS || String(DEFAULT_GLOBAL_MAX_SLOTS), 10)
    this.maxSlots = Number.isInteger(rawMax) && rawMax >= 1 ? Math.min(rawMax, 128) : DEFAULT_GLOBAL_MAX_SLOTS
    this.pollIntervalMs = Math.max(2, options?.pollIntervalMs ?? 15)
    this.acquireTimeoutMs = Math.max(50, options?.acquireTimeoutMs ?? 120_000)
    this.useLinuxFlock =
      !options?.forceLockfileMode && process.platform === 'linux' && existsSync('/usr/bin/flock')
    this.ensureDir()
  }

  private ensureDir(): boolean {
    try {
      mkdirSync(this.slotsDir, { recursive: true })
      return true
    } catch (error) {
      console.warn(
        `[fengshen-global-slots] failed to ensure ${this.slotsDir} (${error instanceof Error ? error.message : String(error)}); degrading to tenant-local concurrency.`
      )
      return false
    }
  }

  private tryAcquireFlockSlot(slotIndex: number): Promise<GlobalSlotLease | null> {
    const lockPath = join(this.slotsDir, `slot_${slotIndex}.lock`)
    return new Promise((resolveTry) => {
      let settled = false
      const child: ChildProcess = spawn(
        '/usr/bin/flock',
        ['-n', lockPath, '/bin/sh', '-c', 'echo LOCKED; read _'],
        { stdio: ['pipe', 'pipe', 'ignore'] }
      )
      const finish = (lease: GlobalSlotLease | null): void => {
        if (settled) {
          return
        }
        settled = true
        resolveTry(lease)
      }
      child.stdout?.once('data', (chunk: Buffer) => {
        if (chunk.toString('utf8').includes('LOCKED')) {
          let released = false
          finish({
            slotIndex,
            lockPath,
            mode: 'linux_flock',
            release: () => {
              if (released) {
                return
              }
              released = true
              try {
                child.stdin?.end('\n')
              } catch {
                // Ignore.
              }
              try {
                child.kill('SIGTERM')
              } catch {
                // Ignore.
              }
            }
          })
        }
      })
      child.once('exit', () => finish(null))
      child.once('error', () => finish(null))
    })
  }

  private tryAcquireAtomicLockfileSlot(slotIndex: number, tenantSlug: string): GlobalSlotLease | null {
    const lockPath = join(this.slotsDir, `slot_${slotIndex}.lock`)
    const nowMs = Date.now()
    const payload = JSON.stringify({
      pid: process.pid,
      tenantSlug,
      startedAt: nowMs,
      acquiredAt: nowMs
    })
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const fd = openSync(lockPath, 'wx', 0o666)
        try {
          writeSync(fd, payload)
        } finally {
          closeSync(fd)
        }
        let released = false
        return {
          slotIndex,
          lockPath,
          mode: 'atomic_lockfile',
          release: () => {
            if (released) {
              return
            }
            released = true
            try {
              unlinkSync(lockPath)
            } catch {
              // Ignore if already unlinked.
            }
          }
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code
        if (code !== 'EEXIST') {
          return null
        }
        // Check for crashed dead-PID stale lockfile (zero-deadlock recovery).
        try {
          const raw = readFileSync(lockPath, 'utf8')
          const parsed = JSON.parse(raw) as { pid?: number }
          if (typeof parsed.pid === 'number' && !isPidAlive(parsed.pid)) {
            unlinkSync(lockPath)
            continue
          }
        } catch {
          // Lock file currently being written or owned by live process; skip this slot.
        }
        return null
      }
    }
    return null
  }

  async tryAcquireOnce(
    tenantSlug = '',
    options?: { reserveFreeSlots?: number }
  ): Promise<GlobalSlotLease | null> {
    const required = 1 + Math.max(0, Math.ceil(options?.reserveFreeSlots ?? 0))
    if (!Number.isFinite(required) || required > this.maxSlots || !this.ensureDir()) {
      return null
    }
    const leases: GlobalSlotLease[] = []
    try {
      for (let slotIndex = 0; slotIndex < this.maxSlots; slotIndex += 1) {
        const lease = this.useLinuxFlock
          ? await this.tryAcquireFlockSlot(slotIndex)
          : this.tryAcquireAtomicLockfileSlot(slotIndex, tenantSlug)
        if (lease) {
          leases.push(lease)
          if (leases.length === required) {
            return leases.shift()!
          }
        }
      }
      return null
    } finally {
      for (const lease of leases) {
        lease.release()
      }
    }
  }

  async acquire(tenantSlug = '', signal?: AbortSignal): Promise<GlobalSlotLease> {
    if (!this.ensureDir()) {
      return {
        slotIndex: -1,
        lockPath: join(this.slotsDir, 'degraded.lock'),
        mode: 'degraded',
        release: () => {}
      }
    }
    const deadline = Date.now() + this.acquireTimeoutMs
    let round = 0
    while (true) {
      if (signal?.aborted) {
        throw signal.reason ?? new Error('global_slot_aborted')
      }
      const startOffset = (process.pid + round) % this.maxSlots
      round += 1
      for (let step = 0; step < this.maxSlots; step += 1) {
        const slotIndex = (startOffset + step) % this.maxSlots
        const lease = this.useLinuxFlock
          ? await this.tryAcquireFlockSlot(slotIndex)
          : this.tryAcquireAtomicLockfileSlot(slotIndex, tenantSlug)
        if (lease) {
          return lease
        }
      }
      if (Date.now() >= deadline) {
        throw new Error(`母机全局并发队列繁忙（上限 ${this.maxSlots} 路），请稍后再试。`)
      }
      await sleepMs(this.pollIntervalMs)
    }
  }

  async run<T>(tenantSlug: string, fn: (lease: GlobalSlotLease) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const lease = await this.acquire(tenantSlug, signal)
    try {
      return await fn(lease)
    } finally {
      lease.release()
    }
  }
}
