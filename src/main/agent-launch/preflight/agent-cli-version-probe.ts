import { access, constants, stat } from 'node:fs/promises'
import { delimiter, join, resolve, win32 } from 'node:path'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import { withTimeout } from '../../../shared/concurrency/promise-timeout-fallback'
import {
  assertStructuredAgentResolutionCurrent,
  bareCommandAbsentFromSpawnPath,
  type StructuredAgentResolutionOperation
} from '../../native-chat/agent-launch/structured-agent-command-resolution'
import {
  compareAppVersions,
  parseCliVersion
} from '../../../shared/app-lifecycle/identity/app-version'
import { runProcess } from '@orca/process-host'
import {
  agentCliMinimumVersion,
  type AgentCliMinimumVersionPolicy
} from './agent-cli-minimum-version'
import { isPermissionError } from '../../filesystem/permission-errors'
import type { ProcessSpec } from '@orca/process-host/process-spec'
import { windowsDiscovery } from '../../worker-thread-child-process/windows-discovery'
import {
  boundWindowsPathEnv,
  firstWindowsPathKey,
  isWindowsNoMemoryExitCode,
  windowsPathLength
} from '../../../shared/shell/launch/windows-path-budget'
import { isRunnableCommandAsync } from '../../../shared/shell/command-resolution/cli-fs-reads'
import { withCliRuntimeOnPathAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { stripWindowsPathQuotes } from '../../../shared/shell/command-resolution/node-cli-command-resolution'
import { readWindowsDiscoveryPath } from '../../pty/environment/windows-app-path'

const EXPLICIT_WINDOWS_EXEC_EXT = /\.(com|exe|cmd|bat)$/i

async function resolveBareWindowsDiscoveryProgram(
  program: string,
  pathEnv: string | undefined,
  signal?: AbortSignal
): Promise<string | null> {
  // Match Process Host (windows-path-executable.ts): absolute PATH entries only,
  // native .com/.exe for extensionless bare names, and literal names for explicit extensions.
  const names = EXPLICIT_WINDOWS_EXEC_EXT.test(program)
    ? [program]
    : [`${program}.com`, `${program}.exe`]
  if (!pathEnv) {
    return null
  }
  for (const rawEntry of pathEnv.split(';')) {
    const dir = stripWindowsPathQuotes(rawEntry.trim()).trim()
    if (!dir || !win32.isAbsolute(dir)) {
      continue
    }
    for (const name of names) {
      const candidate = join(dir, name)
      if (await isRunnableCommandAsync('win32', candidate, { signal })) {
        return candidate
      }
    }
  }
  return null
}

function warnRefused(program: string, why: string, output = ''): void {
  const said = output.trim().replace(/\s+/g, ' ').slice(0, 200)
  console.warn(`[agent-cli-version] ${program} --version: ${why}${said ? `: ${said}` : ''}`)
}

/** Unknown versions permit launch; missing means the program never started; cwdAccessDenied, that it could not enter its cwd. */
export type AgentCliVersionCheck =
  | { status: 'ready'; version: string }
  | { status: 'tooOld'; version: string; minimumVersion: string }
  | { status: 'unknown' | 'missing' | 'cwdAccessDenied'; version: null }

export type AgentCliVersionInput = Pick<ProcessSpec, 'program' | 'cwd' | 'env'> & {
  operation?: StructuredAgentResolutionOperation
  timeoutMs?: number | null
  prefixArgs?: readonly string[]
}

type VersionProbeResult = { version: string | null; started?: false; cwdAccessDenied?: true }
export type AgentCliVersionReader = (input: AgentCliVersionInput) => Promise<VersionProbeResult>

type VersionProbeStat = {
  mtimeMs: number
  size: number
  ctimeMs?: number
  mode?: number
  isFile(): boolean
}

type VersionProbeOptions = {
  now?: () => number
  stat?: (path: string) => Promise<VersionProbeStat>
  runProcess?: typeof runProcess
}

export const AGENT_CLI_VERSION_CACHE_TTL_MS = 5 * 60_000
const VERSION_CACHE_LIMIT = 128

function createVersionCache() {
  return {
    results: new Map<string, { result: VersionProbeResult; expiresAt: number }>(),
    inFlight: new Map<string, Promise<VersionProbeResult>>()
  }
}

let versionCache = createVersionCache()
let testCaches = new WeakMap<VersionProbeOptions, ReturnType<typeof createVersionCache>>()
let loggedChecks = new WeakMap<VersionProbeResult, Set<string>>()

export function clearAgentCliVersionCacheForTests(): void {
  versionCache = createVersionCache()
  testCaches = new WeakMap()
  loggedChecks = new WeakMap()
}

function shouldLogCheck(result: VersionProbeResult, program: string, minimum?: string): boolean {
  const key = JSON.stringify([program, minimum])
  const prior = loggedChecks.get(result)
  if (prior?.has(key)) {
    return false
  }
  if (prior) {
    prior.add(key)
  } else {
    loggedChecks.set(result, new Set([key]))
  }
  return true
}

export async function checkAgentCliVersion(
  input: AgentCliVersionInput,
  minimumVersions: AgentCliMinimumVersionPolicy,
  read: AgentCliVersionReader = readAgentCliVersion
): Promise<AgentCliVersionCheck> {
  const result = await read(input)
  const { version, started, cwdAccessDenied } = result
  if (version === null) {
    if (cwdAccessDenied) {
      return { status: 'cwdAccessDenied', version: null }
    }
    return { status: started === false ? 'missing' : 'unknown', version: null }
  }
  const minimumVersion = agentCliMinimumVersion(version, minimumVersions)
  if (minimumVersion !== null && compareAppVersions(version, minimumVersion) < 0) {
    if (shouldLogCheck(result, input.program, minimumVersion)) {
      warnRefused(input.program, `${version} is older than ${minimumVersion}`)
    }
    return { status: 'tooOld', version, minimumVersion }
  }
  if (shouldLogCheck(result, input.program)) {
    console.info(`[agent-cli-version] ${input.program} --version: ${version} is supported`)
  }
  return { status: 'ready', version }
}

export function launchableRelease(check: AgentCliVersionCheck): boolean {
  return check.status === 'ready' || check.status === 'unknown'
}

/** A spawn's chdir runs before exec, so a denied spawn in an unsearchable cwd is the folder's fault. */
async function cwdDenied(cwd: string | undefined, spawnError: unknown): Promise<boolean> {
  if (!cwd || !isPermissionError(spawnError)) {
    return false
  }
  return access(cwd, constants.X_OK).then(() => false, isPermissionError)
}

async function versionCacheKey(
  input: AgentCliVersionInput,
  readStat: NonNullable<VersionProbeOptions['stat']> = stat
): Promise<string | null> {
  const env = input.env ?? process.env
  const windows = process.platform === 'win32'
  const pathKey = windows ? firstWindowsPathKey(env) : undefined
  const pathEnv = pathKey ? env[pathKey] : (env.PATH ?? env.Path)
  const cwd = resolve(input.cwd ?? process.cwd())
  try {
    if (input.cwd !== undefined) {
      await access(cwd, constants.X_OK)
      if (!(await stat(cwd)).isDirectory()) {
        return null
      }
    }
    let program: string | null = input.program
    if (windows && !/[\\/]/.test(program)) {
      program = await resolveBareWindowsDiscoveryProgram(
        program,
        readWindowsDiscoveryPath(env, 'win32', pathKey) ?? pathEnv,
        input.operation?.signal
      )
    } else if (!program.includes('/') && !windows) {
      program = null
      for (const dir of (env.PATH ?? '/usr/bin:/bin').split(delimiter)) {
        const candidate = resolve(cwd, dir, input.program)
        if (
          await isRunnableCommandAsync(process.platform, candidate, { signal: input.operation?.signal })
        ) {
          program = candidate
          break
        }
      }
    }
    if (!program) {
      return null
    }
    const resolved = resolve(cwd, program)
    const info = await readStat(resolved)
    if (!info.isFile()) {
      return null
    }
    return JSON.stringify([
      resolved,
      info.mtimeMs,
      info.size,
      info.ctimeMs,
      info.mode,
      input.prefixArgs ?? []
    ])
  } catch {
    return null
  }
}

export async function readAgentCliVersion(
  input: AgentCliVersionInput,
  parseVersion: typeof parseCliVersion = parseCliVersion,
  options?: VersionProbeOptions
): Promise<VersionProbeResult> {
  const { operation, ...launch } = input
  assertStructuredAgentResolutionCurrent(operation)
  const run = options?.runProcess ?? runProcess
  if (parseVersion !== parseCliVersion || windowsDiscovery?.runVersion) {
    return probeAgentCliVersion(input, parseVersion, run)
  }
  const key = await versionCacheKey(input, options?.stat)
  assertStructuredAgentResolutionCurrent(operation)
  if (key === null) {
    return probeAgentCliVersion(input, parseVersion, run)
  }

  let cache = options ? testCaches.get(options) : versionCache
  if (!cache) {
    cache = createVersionCache()
    testCaches.set(options!, cache)
  }
  const { results, inFlight } = cache
  const now = options?.now ?? Date.now
  const cached = results.get(key)
  if (cached) {
    results.delete(key)
    if (now() < cached.expiresAt) {
      results.set(key, cached)
      return cached.result
    }
  }

  const flightKey = JSON.stringify([key, launch.timeoutMs === undefined ? 5_000 : launch.timeoutMs])
  let pending = inFlight.get(flightKey)
  if (!pending) {
    pending = probeAgentCliVersion(launch, parseVersion, run)
      .then((result) => {
        if (result.version !== null && !result.cwdAccessDenied) {
          results.delete(key)
          results.set(key, { result, expiresAt: now() + AGENT_CLI_VERSION_CACHE_TTL_MS })
          if (results.size > VERSION_CACHE_LIMIT) {
            results.delete(results.keys().next().value!)
          }
        }
        return result
      })
      .finally(() => inFlight.delete(flightKey))
    inFlight.set(flightKey, pending)
  }
  try {
    const waiting = operation?.signal ? waitForPromiseWithSignal(pending, operation.signal) : pending
    if (operation?.deadline !== undefined && input.timeoutMs !== null) {
      return await withTimeout(waiting, Math.max(1, operation.deadline - Date.now()), {
        version: null
      })
    }
    return await waiting
  } finally {
    assertStructuredAgentResolutionCurrent(operation)
  }
}

async function probeAgentCliVersion(
  input: AgentCliVersionInput,
  parseVersion: typeof parseCliVersion,
  run: typeof runProcess
): Promise<VersionProbeResult> {
  const { prefixArgs = [], operation, timeoutMs = 5_000, ...launch } = input
  assertStructuredAgentResolutionCurrent(operation)
  const windows = process.platform === 'win32'
  const sourceEnv = launch.env ?? process.env
  let spawnEnv = windows ? { ...sourceEnv } : sourceEnv
  const rawPathKey = windows ? firstWindowsPathKey(sourceEnv) : undefined
  const discoveryPath = windows
    ? (readWindowsDiscoveryPath(sourceEnv, 'win32', rawPathKey) ??
      (rawPathKey ? sourceEnv[rawPathKey] : undefined))
    : undefined
  boundWindowsPathEnv(spawnEnv)
  const pathKey = windows ? firstWindowsPathKey(spawnEnv) : undefined
  const spawnPath = pathKey ? spawnEnv[pathKey] : (spawnEnv.PATH ?? spawnEnv.Path)
  let program = launch.program
  if (windows && discoveryPath !== spawnPath && !/[\\/]/.test(program)) {
    // Budgeted child PATH may drop tail directories; resolve bare commands against the full OS PATH.
    const found = await resolveBareWindowsDiscoveryProgram(
      program,
      discoveryPath,
      operation?.signal
    )
    assertStructuredAgentResolutionCurrent(operation)
    if (!found || !win32.isAbsolute(found)) {
      return { version: null, started: false }
    }
    program = found
    spawnEnv = await withCliRuntimeOnPathAsync(found, spawnEnv, {
      platform: 'win32',
      signal: operation?.signal
    })
    assertStructuredAgentResolutionCurrent(operation)
    boundWindowsPathEnv(spawnEnv)
  } else {
    // A bare name the spawn's PATH lacks is an agent this host does not have, not a failed start.
    const absent = await bareCommandAbsentFromSpawnPath(
      program,
      spawnPath,
      launch.cwd ?? process.cwd(),
      operation?.signal
    )
    assertStructuredAgentResolutionCurrent(operation)
    if (absent) {
      return { version: null, started: false }
    }
  }
  const effectivePathLength = windows ? windowsPathLength(spawnEnv) : null
  const warn = (why: string, output = ''): void =>
    warnRefused(
      input.program,
      windows ? `${why} (effective PATH length=${effectivePathLength ?? 'unknown'} chars)` : why,
      output
    )
  let result
  try {
    result = await (windowsDiscovery?.runVersion ?? run)({
      ...launch,
      program,
      ...(windows ? { env: spawnEnv } : {}),
      args: [...prefixArgs, '--version'],
      terminationBarrier: true,
      signal: operation?.signal,
      timeoutMs:
        timeoutMs === null
          ? null
          : Math.max(
              1,
              Math.min(
                timeoutMs,
                operation?.deadline === undefined ? Infinity : operation.deadline - Date.now()
              )
            ),
      maxOutputBytes: 4_096,
      killOnOutputLimit: true
    })
  } catch (error) {
    if (
      windowsDiscovery &&
      !(error instanceof Error && 'syscall' in error && String(error.syscall).startsWith('spawn'))
    ) {
      assertStructuredAgentResolutionCurrent(operation)
      warn('version probe unavailable')
      return { version: null }
    }
    const cwdAccessDenied = await cwdDenied(launch.cwd, error)
    assertStructuredAgentResolutionCurrent(operation)
    if (cwdAccessDenied) {
      warn(`cannot enter its working directory (${String(error)})`)
      return { version: null, started: false, cwdAccessDenied }
    }
    warn(`did not start (${String(error)})`)
    return { version: null, started: false }
  }
  assertStructuredAgentResolutionCurrent(operation)
  const output = `${result.stdout}\n${result.stderr}`
  if (result.timedOut || result.outputTruncated || result.code !== 0) {
    const why = result.timedOut
      ? 'timed out'
      : result.outputTruncated
        ? 'printed too much'
        : windows && isWindowsNoMemoryExitCode(result.code)
          ? `exited ${result.code} (0xC0000017 STATUS_NO_MEMORY; check PATH length against the Windows 32,767-character limit)`
          : `exited ${result.code ?? result.signal}`
    warn(why, output)
    return { version: null }
  }
  const version = parseVersion(output)
  if (version === null) {
    warn('printed no version', output)
    return { version: null }
  }
  return { version }
}
