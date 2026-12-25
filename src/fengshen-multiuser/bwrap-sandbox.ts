import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { ensureUserDirectories, userDirectoryLayout } from './tenant-directory-router'
import type { FengshenUserContext, MultiUserRuntimeConfig } from './types'

export type SandboxedSpawnResult = {
  file: string
  args: string[]
  cwd: string
  env: Record<string, string>
  timeoutMs: number
}

const SAFE_PASSTHROUGH_ENV_KEYS = new Set([
  'PATH',
  'LANG',
  'LC_ALL',
  'TZ',
  'TERM',
  'COLORTERM',
  'NODE_ENV',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR'
])

const FORBIDDEN_ENV_PREFIXES = [
  'ORCA_INTERNAL_HMAC',
  'AUTH_GATE_',
  'PGPASSWORD',
  'PGPASSFILE',
  'AWS_SECRET',
  'GITHUB_TOKEN',
  'GH_TOKEN'
]

/**
 * Recursively computes workspace byte size (bounded walk) to enforce per-employee disk quota.
 */
export function measureDirectoryBytes(dirPath: string, maxFiles = 20_000): number {
  if (!existsSync(dirPath)) {
    return 0
  }
  let total = 0
  let visited = 0
  const stack = [dirPath]
  while (stack.length > 0 && visited < maxFiles) {
    const current = stack.pop()!
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      visited += 1
      if (visited > maxFiles) {
        break
      }
      const full = join(current, entry.name)
      try {
        if (entry.isSymbolicLink()) {
          continue
        }
        if (entry.isDirectory()) {
          stack.push(full)
        } else if (entry.isFile()) {
          total += statSync(full).size
        }
      } catch {
        // Ignore vanished transient files.
      }
    }
  }
  return total
}

export function assertUserWorkspaceWithinQuota(
  workspaceDir: string,
  quotaMb: number
): { usedBytes: number; limitBytes: number } {
  const limitBytes = quotaMb * 1024 * 1024
  const usedBytes = measureDirectoryBytes(workspaceDir)
  if (usedBytes > limitBytes) {
    throw new Error(
      `个人工作区磁盘占用已超过上限（${Math.ceil(usedBytes / (1024 * 1024))}MB / ${quotaMb}MB），请先清理旧文件后再执行。`
    )
  }
  return { usedBytes, limitBytes }
}

/**
 * Builds a minimal, secret-scrubbed environment for the employee's sandboxed child process.
 * Injects ONLY this employee's read-only DATABASE_URL, private DWS dirs, and company ORCA_TENANT_AI_KEY.
 */
export function buildSandboxedChildEnv(args: {
  baseEnv: Record<string, string | undefined>
  user: FengshenUserContext
  config: MultiUserRuntimeConfig
  seatDatabaseUrl: string
  inContainerPaths?: boolean
}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(args.baseEnv)) {
    if (typeof v !== 'string') {
      continue
    }
    if (FORBIDDEN_ENV_PREFIXES.some((prefix) => k.startsWith(prefix))) {
      continue
    }
    if (SAFE_PASSTHROUGH_ENV_KEYS.has(k)) {
      env[k] = v
    }
  }

  const layout = userDirectoryLayout(args.config.tenantRoot, args.user.userId)
  const useContainer = args.inContainerPaths !== false
  env.HOME = useContainer ? '/workspace' : layout.workspaceDir
  env.USER = `u_${args.user.userId}`
  env.DWS_CONFIG_DIR = useContainer ? '/dws' : layout.dwsDir
  env.DWS_KEYCHAIN_DIR = useContainer ? '/dws-keychain' : layout.dwsKeychainDir
  env.DWS_NO_UPDATE_CHECK = '1'
  env.PLAYWRIGHT_BROWSERS_PATH = args.config.playwrightBrowsersDir
  env.ORCA_USER_ID = String(args.user.userId)
  env.ORCA_USER_ROLE = args.user.role
  env.ORCA_TENANT_SLUG = args.user.tenantSlug

  if (args.seatDatabaseUrl) {
    env.DATABASE_URL = args.seatDatabaseUrl
  }
  if (args.config.tenantAiKey) {
    env.ORCA_TENANT_AI_KEY = args.config.tenantAiKey
  }
  return env
}

/**
 * Constructs a Linux bubblewrap (`bwrap`) command line that physically hides:
 *   - tenant.env, auth_devices.json, .seat_creds, internal_hmac.secret
 *   - sibling users/u_* directories (including boss's private workspace)
 *   - host /proc PIDs & /proc/<pid>/environ (via --unshare-pid --proc /proc)
 *
 * Mounts ONLY:
 *   - read-only system libs/bins & shared-skills/py-renderer/ms-playwright/runtimes
 *   - company_shared_files (RO for employees, RW for boss)
 *   - employee's own users/u_<uid>/{workspace,.dws,.dws-keychain}
 */
export function buildBwrapSpawnSpec(args: {
  program: string
  programArgs: readonly string[]
  baseEnv: Record<string, string | undefined>
  user: FengshenUserContext
  config: MultiUserRuntimeConfig
  seatDatabaseUrl: string
  platform?: NodeJS.Platform
  pathExists?: (p: string) => boolean
  enforceQuota?: boolean
}): SandboxedSpawnResult {
  const platform = args.platform ?? process.platform
  const checkExists = args.pathExists ?? existsSync
  const layout = ensureUserDirectories(args.config.tenantRoot, args.user.userId)

  if (args.enforceQuota !== false) {
    assertUserWorkspaceWithinQuota(layout.workspaceDir, args.config.userWorkspaceQuotaMb)
  }

  const useBwrap = platform === 'linux' && args.config.bwrapEnabled
  const childEnv = buildSandboxedChildEnv({
    baseEnv: args.baseEnv,
    user: args.user,
    config: args.config,
    seatDatabaseUrl: args.seatDatabaseUrl,
    inContainerPaths: useBwrap
  })

  if (!useBwrap) {
    return {
      file: args.program,
      args: [...args.programArgs],
      cwd: layout.workspaceDir,
      env: childEnv,
      timeoutMs: args.config.subprocessTimeoutMs
    }
  }

  const bwrapArgs: string[] = [
    '--unshare-pid',
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--die-with-parent',
    '--new-session',
    '--tmpfs',
    '/tmp',
    '--clearenv'
  ]

  // Inject sanitized env vars explicitly through bwrap --setenv so parent secrets never leak.
  for (const [k, v] of Object.entries(childEnv)) {
    bwrapArgs.push('--setenv', k, v)
  }

  // Read-only OS & shared runtime mounts
  const roSystemMounts = [
    '/usr',
    '/bin',
    '/lib',
    '/lib64',
    '/etc/ssl',
    '/etc/ca-certificates',
    '/etc/resolv.conf',
    '/etc/hosts',
    '/etc/nsswitch.conf',
    '/etc/fonts',
    args.config.sharedSkillsDir,
    args.config.pyRendererDir,
    args.config.playwrightBrowsersDir,
    args.config.runtimesDir
  ]
  for (const mountPath of roSystemMounts) {
    if (mountPath && checkExists(mountPath)) {
      bwrapArgs.push('--ro-bind', mountPath, mountPath)
    }
  }

  // Mount employee's own isolated workspace & DingTalk credential folders
  bwrapArgs.push(
    '--bind',
    layout.workspaceDir,
    '/workspace',
    '--bind',
    layout.dwsDir,
    '/dws',
    '--bind',
    layout.dwsKeychainDir,
    '/dws-keychain',
    // Mount shared skills into /workspace/.agents/skills read-only so OpenCode discovers all 8 skills
    '--dir',
    '/workspace/.agents'
  )
  if (checkExists(args.config.sharedSkillsDir)) {
    bwrapArgs.push('--ro-bind', args.config.sharedSkillsDir, '/workspace/.agents/skills')
  }

  // Company shared files: boss gets RW, non-boss employees strictly RO
  const sharedMountFlag = args.user.isBoss ? '--bind' : '--ro-bind'
  bwrapArgs.push(sharedMountFlag, layout.companySharedDir, '/workspace/company_shared_files')

  bwrapArgs.push('--chdir', '/workspace', '--')

  // Enforce per-subprocess virtual memory limit via ulimit -v before exec
  const memKb = args.config.subprocessMemLimitKb
  if (memKb > 0) {
    bwrapArgs.push(
      '/bin/sh',
      '-c',
      `ulimit -v ${memKb} 2>/dev/null || true; exec "$@"`,
      '--',
      args.program,
      ...args.programArgs
    )
  } else {
    bwrapArgs.push(args.program, ...args.programArgs)
  }

  // Sanity guard: verify forbidden tenant files are NEVER referenced in bwrap mount arguments
  const resolvedRoot = resolve(args.config.tenantRoot)
  const forbiddenPaths = [
    join(resolvedRoot, 'auth_devices.json'),
    join(resolvedRoot, '.config', 'orca'),
    join(resolvedRoot, '.seat_creds')
  ]
  for (const forbidden of forbiddenPaths) {
    if (bwrapArgs.includes(forbidden)) {
      throw new Error(`Security invariant violated: forbidden path mounted in bwrap: ${forbidden}`)
    }
  }

  return {
    file: args.config.bwrapBinary,
    args: bwrapArgs,
    cwd: layout.workspaceDir,
    env: childEnv,
    timeoutMs: args.config.subprocessTimeoutMs
  }
}

/**
 * Attaches a hard execution timeout (default 180s) to a spawned child process, sending
 * SIGTERM followed by SIGKILL if it refuses to exit.
 */
export function attachHardTimeout(child: ChildProcess, timeoutMs: number): () => void {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return () => {}
  }
  let killTimer: ReturnType<typeof setTimeout> | null = null
  const timer = setTimeout(() => {
    try {
      child.kill('SIGTERM')
    } catch {
      // Already exited.
    }
    killTimer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        // Already exited.
      }
    }, 3_000)
    killTimer.unref?.()
  }, timeoutMs)
  timer.unref?.()

  const clear = (): void => {
    clearTimeout(timer)
    if (killTimer) {
      clearTimeout(killTimer)
      killTimer = null
    }
  }
  child.once('exit', clear)
  child.once('error', clear)
  return clear
}
