import type { runProcess } from '@orca/process-host'
import { ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_CLI_VERSION_CACHE_TTL_MS,
  clearAgentCliVersionCacheForTests,
  readAgentCliVersion,
  type AgentCliVersionInput
} from '../main/agent-launch/preflight/agent-cli-version-probe'
import {
  assertUserWorkspaceWithinQuota,
  buildBwrapSpawnSpec,
  invalidateWorkspaceQuotaCache,
  measureDirectoryBytes,
  WORKSPACE_QUOTA_CACHE_TTL_MS
} from './bwrap-sandbox'
import { GlobalSlotSemaphore } from './global-slot-semaphore'
import {
  createFengshenMultiUserBridgeIfEnabled,
  registerFengshenChildProcess,
  tryTakeWarmStandbyProviderChild
} from './hooks'
import { readMultiUserRuntimeConfig, type FengshenUserContext } from './types'
import { WarmStandbyPool, type WarmStandbySpawnFn } from './warm-standby-pool'

vi.mock('../main/worker-thread-child-process/windows-discovery', () => ({
  windowsDiscovery: undefined
}))

const directories: string[] = []
const pools: WarmStandbyPool[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'orca-warm-standby-'))
  directories.push(dir)
  return dir
}

afterEach(() => {
  for (const pool of pools.splice(0)) {
    pool.disposeAll()
  }
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  clearAgentCliVersionCacheForTests()
  invalidateWorkspaceQuotaCache()
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function probeResult(overrides?: { code?: number; timedOut?: boolean; stdout?: string }) {
  return {
    stdout: '1.2.3\n',
    stderr: '',
    timedOut: false,
    outputTruncated: false,
    code: 0,
    signal: null,
    ...overrides
  } as Awaited<ReturnType<typeof runProcess>>
}

function probeFixture() {
  const cwd = tempDir()
  const program = join(cwd, 'opencode')
  writeFileSync(program, 'binary')
  const input = { program, cwd }
  let now = 10_000
  const run = vi.fn(async (_spec: Parameters<typeof runProcess>[0]) => probeResult())
  const options = { runProcess: run, now: () => now, stat: (path: string) => stat(path) }
  return {
    input,
    run,
    options,
    advance: (ms: number) => {
      now += ms
    },
    read: (extra?: Partial<AgentCliVersionInput>) =>
      readAgentCliVersion({ ...input, ...extra }, undefined, options)
  }
}

describe('CLI version probe cache', () => {
  it('reuses a successful probe and invalidates on binary modification and expiry', async () => {
    const { input, run, read, advance } = probeFixture()
    expect(await read()).toEqual({ version: '1.2.3' })
    expect(await read()).toEqual({ version: '1.2.3' })
    expect(run).toHaveBeenCalledTimes(1)
    const changed = new Date('2020-01-01T00:00:00Z')
    writeFileSync(input.program, 'updated binary')
    utimesSync(input.program, changed, changed)
    expect(await read()).toEqual({ version: '1.2.3' })
    expect(run).toHaveBeenCalledTimes(2)
    advance(AGENT_CLI_VERSION_CACHE_TTL_MS + 1)
    expect(await read()).toEqual({ version: '1.2.3' })
    expect(run).toHaveBeenCalledTimes(3)
  })

  it('merges five concurrent probes', async () => {
    const { run, read, options } = probeFixture()
    const allStatted = deferred<void>()
    const entered = deferred<void>()
    const result = deferred<ReturnType<typeof probeResult>>()
    let statCount = 0
    options.stat = async (path) => {
      const info = await stat(path)
      if (++statCount === 5) {
        allStatted.resolve(undefined)
      }
      await allStatted.promise
      return info
    }
    run.mockImplementation(() => {
      entered.resolve(undefined)
      return result.promise
    })
    const pending = Promise.all(Array.from({ length: 5 }, () => read()))
    await entered.promise
    result.resolve(probeResult())
    expect(await pending).toEqual(Array.from({ length: 5 }, () => ({ version: '1.2.3' })))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('shares one version probe across five distinct cwd and PATH pairs', async () => {
    const { run, read } = probeFixture()
    const callers = Array.from({ length: 5 }, () => {
      const cwd = tempDir()
      return { cwd, env: { PATH: join(cwd, 'bin') } }
    })
    const results = await Promise.all(callers.slice(0, 3).map((caller) => read(caller)))
    for (const caller of callers.slice(3)) {
      results.push(await read(caller))
    }
    expect(results).toEqual(Array.from({ length: 5 }, () => ({ version: '1.2.3' })))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('does not attach caller cancellation to a shared probe', async () => {
    const { run, read } = probeFixture()
    const entered = deferred<void>()
    const result = deferred<ReturnType<typeof probeResult>>()
    run.mockImplementationOnce(() => {
      entered.resolve(undefined)
      return result.promise
    })
    const aborter = new AbortController()
    const operation = {
      signal: aborter.signal,
      deadline: Date.now() + 60_000
    } as NonNullable<AgentCliVersionInput['operation']>
    const canceled = expect(read({ operation })).rejects.toThrow()
    await entered.promise
    expect(run.mock.calls[0]?.[0].signal).toBeUndefined()
    const survivor = read()
    aborter.abort(new Error('canceled version read'))
    await canceled
    await expect(read({ operation })).rejects.toThrow()
    result.resolve(probeResult())
    expect(await survivor).toEqual({ version: '1.2.3' })
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('retries nonzero exit, timeout, unparseable and missing results', async () => {
    const { run, read } = probeFixture()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const missing = Object.assign(new Error('not found'), { code: 'ENOENT', syscall: 'spawn' })
    run
      .mockResolvedValueOnce(probeResult({ code: 3 }))
      .mockResolvedValueOnce(probeResult({ timedOut: true }))
      .mockResolvedValueOnce(probeResult({ stdout: 'no version' }))
      .mockRejectedValueOnce(missing)
    for (let n = 0; n < 3; n += 1) {
      expect(await read()).toEqual({ version: null })
    }
    expect(await read()).toEqual({ version: null, started: false })
    expect(await read()).toEqual({ version: '1.2.3' })
    expect(run).toHaveBeenCalledTimes(5)
  })
})

describe('workspace quota cache', () => {
  it('reuses a scan within the TTL and supports explicit invalidation and expiry', () => {
    const dir = tempDir()
    const nested = join(dir, 'nested')
    mkdirSync(nested)
    const file = join(nested, 'data')
    writeFileSync(file, 'ab')
    expect(measureDirectoryBytes(dir, undefined, { nowMs: 1 })).toBe(2)
    writeFileSync(file, 'abcd')
    expect(measureDirectoryBytes(dir, undefined, { nowMs: 2 })).toBe(2)
    expect(measureDirectoryBytes(dir, undefined, { nowMs: WORKSPACE_QUOTA_CACHE_TTL_MS + 1 })).toBe(4)
    writeFileSync(file, 'abcdef')
    invalidateWorkspaceQuotaCache(dir)
    expect(measureDirectoryBytes(dir, undefined, { nowMs: WORKSPACE_QUOTA_CACHE_TTL_MS + 2 })).toBe(6)
  })

  it('rejects an oversized workspace after a top-level create despite a fresh scan', () => {
    const dir = tempDir()
    const prior = new Date('2020-01-01T00:00:00Z')
    utimesSync(dir, prior, prior)
    expect(assertUserWorkspaceWithinQuota(dir, 1).usedBytes).toBe(0)
    writeFileSync(join(dir, 'large'), Buffer.alloc(1024 * 1024 + 1))
    expect(() => assertUserWorkspaceWithinQuota(dir, 1)).toThrow('超过上限')
  })
})

const actor: FengshenUserContext = {
  userId: 1,
  tenantId: 'tenant-1',
  tenantSlug: 'test-tenant',
  username: 'employee',
  role: 'operator',
  roleCodes: [],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: [],
  scopeHash: 'scope-1'
}

function poolFixture(maxSlots = 2, enabled = '1') {
  const dir = tempDir()
  const semaphore = new GlobalSlotSemaphore({ slotsDir: dir, maxSlots, forceLockfileMode: true })
  const config = readMultiUserRuntimeConfig({
    ORCA_MANAGED_MULTI_USER: '1',
    ORCA_TENANT_ROOT: dir,
    ORCA_WARM_STANDBY_ENABLED: enabled,
    ORCA_WARM_STANDBY_IDLE_MS: '5000'
  })
  const makeChild = () => {
    const child = Object.assign(new ChildProcess(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough()
    })
    vi.spyOn(child, 'kill').mockReturnValue(true)
    return child
  }
  const spawn = vi.fn((_spec: Parameters<WarmStandbySpawnFn>[0]) => makeChild())
  const buildSpec = vi.fn(() => ({
    file: 'fake-bwrap',
    args: [],
    cwd: dir,
    env: {},
    timeoutMs: 1,
    taskTimeoutMs: 1
  }))
  const pool = new WarmStandbyPool(config, semaphore, { spawnFn: spawn, buildSpec })
  pools.push(pool)
  const request = { user: actor, seatDatabaseUrl: 'postgres://seat-a', baseEnv: {} }
  const target = { ...request, targetProgram: config.warmStandbyOpencodeBin, args: ['acp'] }
  return { dir, semaphore, config, pool, request, target, spawn }
}

describe('warm standby pool and global slots', () => {
  it('spawns standby through the same isolated sandbox and bridge as a cold launch', async () => {
    const { config, request, semaphore, spawn } = poolFixture()
    const pool = new WarmStandbyPool(
      { ...config, sandboxNodeBinary: '/usr/bin/node', tenantAiKey: 'master-key-not-for-child' },
      semaphore,
      {
        spawnFn: spawn,
        buildSpec: (input) => buildBwrapSpawnSpec({ ...input, platform: 'linux', pathExists: () => true })
      }
    )
    pools.push(pool)
    expect(await pool.warmupForUser({ ...request, localAiProxyToken: 'fs_local_test' })).toBe(true)
    const spec = spawn.mock.calls[0]![0]
    expect(spec.program).toBe(config.bwrapBinary)
    expect(spec.detached).toBe(true)
    expect(spec.args).toEqual(expect.arrayContaining([
      '--unshare-net',
      '--unshare-pid',
      config.sandboxBridgeScript,
      config.warmStandbyOpencodeBin,
      'acp'
    ]))
    expect(spec.env.DATABASE_URL).toBe(request.seatDatabaseUrl)
    expect(spec.env.ORCA_LOCAL_AI_PROXY_TOKEN).toBe('fs_local_test')
    expect(JSON.stringify(spec)).not.toContain('master-key-not-for-child')
  })

  it('deduplicates startup, hands off once and releases the lease only on exit or close', async () => {
    const { pool, request, target, spawn, semaphore } = poolFixture()
    const first = pool.warmupForUser(request)
    const second = pool.warmupForUser(request)
    expect(first).toBe(second)
    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(await pool.warmupForUser(request)).toBe(true)
    expect(spawn).toHaveBeenCalledTimes(1)
    const child = spawn.mock.results[0]!.value
    expect(pool.takeForUser(target)).toBe(child)
    expect(pool.takeForUser(target)).toBeNull()
    expect(pool.getStats()).toMatchObject({ activeCount: 0, hits: 1, misses: 1 })
    expect(await semaphore.tryAcquireOnce('', { reserveFreeSlots: 1 })).toBeNull()
    child.emit('close', 0, null)
    const lease = await semaphore.tryAcquireOnce('', { reserveFreeSlots: 1 })
    expect(lease).not.toBeNull()
    child.emit('exit', 0, null)
    expect(await semaphore.tryAcquireOnce('', { reserveFreeSlots: 1 })).toBeNull()
    lease?.release()
  })

  it('can hand over a spawned child before the warmup promise completes', async () => {
    const { pool, request, target, spawn } = poolFixture()
    const makeChild = spawn.getMockImplementation()!
    const spawned = deferred<ReturnType<typeof makeChild>>()
    spawn.mockImplementationOnce((spec) => {
      const child = makeChild(spec)
      spawned.resolve(child)
      return child
    })
    const warming = pool.warmupForUser(request)
    const child = await spawned.promise
    expect(pool.takeForUser(target)).toBe(child)
    expect(pool.takeForUser(target)).toBeNull()
    expect(await warming).toBe(true)
    child.emit('exit', 0, null)
  })

  it('cancels a pending slot request when a cold launch wins before spawn', async () => {
    const { pool, request, target, spawn, semaphore } = poolFixture(1)
    const lease = await semaphore.tryAcquireOnce()
    const pending = deferred<typeof lease>()
    const requested = deferred<void>()
    vi.spyOn(semaphore, 'tryAcquireOnce').mockImplementationOnce(() => {
      requested.resolve(undefined)
      return pending.promise
    })
    const warming = pool.warmupForUser(request)
    await requested.promise
    expect(pool.takeForUser(target)).toBeNull()
    pending.resolve(lease)
    expect(await warming).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
    const available = await semaphore.tryAcquireOnce()
    expect(available).not.toBeNull()
    available?.release()
  })

  it.each(['scope', 'seat'] as const)('evicts a process after a %s change', async (change) => {
    const { pool, request, target, spawn, semaphore } = poolFixture()
    expect(await pool.warmupForUser(request)).toBe(true)
    const changed = change === 'scope'
      ? { ...target, user: { ...actor, scopeHash: 'other-scope' } }
      : { ...target, seatDatabaseUrl: 'postgres://other-seat' }
    expect(pool.takeForUser(changed)).toBeNull()
    expect(spawn.mock.results[0]!.value.kill).toHaveBeenCalledWith('SIGKILL')
    expect(pool.getStats()).toMatchObject({ activeCount: 0, evictions: 1 })
    const lease = await semaphore.tryAcquireOnce('', { reserveFreeSlots: 1 })
    expect(lease).not.toBeNull()
    lease?.release()
  })

  it('kills idle, explicitly evicted and disposed standby entries', async () => {
    vi.useFakeTimers()
    const { pool, request, spawn, semaphore, config } = poolFixture(3)
    expect(await pool.warmupForUser(request)).toBe(true)
    vi.advanceTimersByTime(config.warmStandbyIdleMs)
    expect(spawn.mock.results[0]!.value.kill).toHaveBeenCalledWith('SIGKILL')
    expect(pool.getStats().activeCount).toBe(0)
    expect(await pool.warmupForUser(request)).toBe(true)
    expect(await pool.warmupForUser({ ...request, user: { ...actor, userId: 2 } })).toBe(true)
    pool.evictUser(actor.userId)
    expect(spawn.mock.results[1]!.value.kill).toHaveBeenCalledWith('SIGKILL')
    expect(pool.getStats().userIds).toEqual([2])
    pool.disposeAll()
    expect(spawn.mock.results[2]!.value.kill).toHaveBeenCalledWith('SIGKILL')
    expect(pool.getStats()).toMatchObject({ activeCount: 0, evictions: 3 })
    const lease = await semaphore.tryAcquireOnce('', { reserveFreeSlots: 2 })
    expect(lease).not.toBeNull()
    lease?.release()
  })

  it('skips immediately when one or zero slots are free and leaves the reserve available', async () => {
    const { pool, request, spawn, semaphore } = poolFixture()
    const work = await semaphore.tryAcquireOnce()
    expect(work).not.toBeNull()
    expect(await pool.warmupForUser(request)).toBe(false)
    const otherWork = await semaphore.tryAcquireOnce()
    expect(otherWork).not.toBeNull()
    expect(await pool.warmupForUser(request)).toBe(false)
    expect(pool.getStats().skippedBusy).toBe(2)
    expect(spawn).not.toHaveBeenCalled()
    otherWork?.release()
    work?.release()
    expect(await pool.warmupForUser(request)).toBe(true)
    const free = await semaphore.tryAcquireOnce()
    expect(free).not.toBeNull()
    expect(await semaphore.tryAcquireOnce()).toBeNull()
    free?.release()
  })

  it('does not use a degraded slot when the slot directory is unavailable', async () => {
    const file = join(tempDir(), 'not-a-directory')
    writeFileSync(file, '')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const semaphore = new GlobalSlotSemaphore({ slotsDir: file, forceLockfileMode: true })
    expect(await semaphore.tryAcquireOnce()).toBeNull()
  })

  it('disables both warmup and reuse via the environment kill switch', async () => {
    const { pool, request, target, spawn, semaphore } = poolFixture(1, '0')
    const acquire = vi.spyOn(semaphore, 'tryAcquireOnce')
    expect(await pool.warmupForUser(request)).toBe(false)
    expect(pool.takeForUser(target)).toBeNull()
    expect(acquire).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
  })

  it('the hook consumes only authenticated opencode ACP sessions and permits child tracking', async () => {
    const { pool, request, spawn, dir } = poolFixture()
    vi.stubEnv('ORCA_MANAGED_MULTI_USER', '1')
    vi.stubEnv('ORCA_TENANT_ROOT', dir)
    vi.stubEnv('ORCA_GLOBAL_SLOTS_DIR', dir)
    vi.stubEnv('ORCA_WARM_STANDBY_ENABLED', '1')
    const controller = createFengshenMultiUserBridgeIfEnabled()!
    vi.spyOn(controller.warmStandbyPool, 'takeForUser').mockImplementation((input) => pool.takeForUser(input))
    await pool.warmupForUser(request)
    const spec = {
      program: 'orca-supervisor',
      args: ['--cli-input-fd7', '--', '/usr/local/bin/opencode', 'acp'],
      supervised: true,
      lifetime: 'session'
    }
    expect(tryTakeWarmStandbyProviderChild(spec)).toBeNull()
    await controller.runWithBinding({
      deviceId: 'device-1',
      userContext: actor,
      seatDatabaseUrl: request.seatDatabaseUrl,
      boundAt: 1,
      lastSeenAt: 1
    }, async () => {
      expect(tryTakeWarmStandbyProviderChild({ ...spec, lifetime: 'one-shot' })).toBeNull()
      expect(tryTakeWarmStandbyProviderChild({ ...spec, args: ['--', 'claude', 'acp'] })).toBeNull()
      expect(tryTakeWarmStandbyProviderChild({ ...spec, args: ['--', 'opencode', 'run'] })).toBeNull()
      const child = spawn.mock.results[0]!.value
      const hit = tryTakeWarmStandbyProviderChild(spec)
      expect(hit).toEqual({ child, timeoutMs: null, tracked: true })
      if (hit) {
        registerFengshenChildProcess(hit.child, hit.timeoutMs)
      }
      expect(controller.activeProcessesByUser.get(actor.userId)?.has(child)).toBe(true)
      child.emit('exit', 0, null)
      expect(controller.activeProcessesByUser.has(actor.userId)).toBe(false)
      expect(tryTakeWarmStandbyProviderChild(spec)).toBeNull()
    })
  })
})
