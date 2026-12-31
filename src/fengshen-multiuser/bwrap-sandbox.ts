import {
  accessSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { prepareEffectiveAgentsMd } from './persona-store'
import { ensureUserDirectories, userDirectoryLayout } from './tenant-directory-router'
import {
  SANDBOX_AI_PORT,
  SANDBOX_COLLECTION_PORT,
  SANDBOX_EGRESS_PORT,
  SANDBOX_PG_PORT,
  type FengshenUserContext,
  type MultiUserRuntimeConfig
} from './types'

export type SandboxedSpawnResult = {
  file: string
  args: string[]
  cwd: string
  env: Record<string, string>
  timeoutMs: number
  taskTimeoutMs: number
}

export const SANDBOX_OPENCODE_CONFIG_DIR = '/etc/orca-opencode'
export const SANDBOX_OPENCODE_CONFIG_PATH = '/etc/orca-opencode/opencode.json'
export const WORKSPACE_OPENCODE_CONFIG_PATH = '/workspace/.config/opencode/opencode.json'
export const WORKSPACE_AGENTS_MD_PATH = '/workspace/AGENTS.md'

export function resolveTenantOpencodeConfigPath(tenantRoot: string): string {
  return join(resolve(tenantRoot), '.config', 'opencode', 'opencode.json')
}

export function resolveTenantAgentsMdPath(tenantRoot: string): string {
  return join(resolve(tenantRoot), 'workspace', 'AGENTS.md')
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

/**
 * R2 Security Invariant:
 * Master company AI keys (`ORCA_TENANT_AI_KEY`, `NEW_API_KEY`, `OPENAI_API_KEY`, etc.),
 * HMAC secrets, and admin DB credentials MUST NEVER enter child process environments.
 */
const FORBIDDEN_ENV_PREFIXES = [
  'ORCA_TENANT_AI_KEY',
  'ORCA_INTERNAL_HMAC',
  'AUTH_GATE_',
  'OPENAI_API_KEY',
  'NEW_API_KEY',
  'ANTHROPIC_API_KEY',
  'GEMINI_API_KEY',
  'PGPASSWORD',
  'PGPASSFILE',
  'AWS_SECRET',
  'GITHUB_TOKEN',
  'GH_TOKEN'
]

export const WORKSPACE_QUOTA_CACHE_TTL_MS = 30_000
const WORKSPACE_QUOTA_CACHE_LIMIT = 256

type WorkspaceQuotaCacheOptions = { bypassCache?: boolean; ttlMs?: number; nowMs?: number }
type WorkspaceQuotaCacheEntry = {
  dirMtimeMs: number
  dirCtimeMs: number
  dirIno: number
  dirDev: number
  dirSize: number
  dirLinks: number
  measuredAt: number
  maxFiles: number
  usedBytes: number
  expiresAt: number
}

const workspaceQuotaCache = new Map<string, WorkspaceQuotaCacheEntry>()

export function invalidateWorkspaceQuotaCache(dirPath?: string): void {
  if (dirPath === undefined) {
    workspaceQuotaCache.clear()
  } else {
    workspaceQuotaCache.delete(resolve(dirPath))
  }
}

/**
 * Recursively computes workspace byte size (bounded walk) to enforce per-employee disk quota.
 */
export function measureDirectoryBytes(
  dirPath: string,
  maxFiles = 20_000,
  options?: WorkspaceQuotaCacheOptions
): number {
  const dir = resolve(dirPath)
  const now = options?.nowMs ?? Date.now()
  const ttlMs = options?.ttlMs ?? WORKSPACE_QUOTA_CACHE_TTL_MS
  let before
  try {
    before = statSync(dir)
  } catch {
    workspaceQuotaCache.delete(dir)
    return 0
  }
  const entry = workspaceQuotaCache.get(dir)
  const cacheable = !options?.bypassCache && ttlMs > 0
  if (
    cacheable &&
    entry &&
    now >= entry.measuredAt &&
    now < Math.min(entry.expiresAt, entry.measuredAt + ttlMs) &&
    entry.dirMtimeMs === before.mtimeMs &&
    entry.dirCtimeMs === before.ctimeMs &&
    entry.dirIno === before.ino &&
    entry.dirDev === before.dev &&
    entry.dirSize === before.size &&
    entry.dirLinks === before.nlink &&
    entry.maxFiles === maxFiles
  ) {
    workspaceQuotaCache.delete(dir)
    workspaceQuotaCache.set(dir, entry)
    return entry.usedBytes
  }
  workspaceQuotaCache.delete(dir)
  const usedBytes = scanDirectoryBytes(dir, maxFiles)
  if (cacheable && before.isDirectory()) {
    workspaceQuotaCache.set(dir, {
      dirMtimeMs: before.mtimeMs,
      dirCtimeMs: before.ctimeMs,
      dirIno: before.ino,
      dirDev: before.dev,
      dirSize: before.size,
      dirLinks: before.nlink,
      measuredAt: now,
      maxFiles,
      usedBytes,
      expiresAt: now + ttlMs
    })
    if (workspaceQuotaCache.size > WORKSPACE_QUOTA_CACHE_LIMIT) {
      workspaceQuotaCache.delete(workspaceQuotaCache.keys().next().value!)
    }
  }
  return usedBytes
}

function scanDirectoryBytes(dir: string, maxFiles: number): number {
  let total = 0
  let visited = 0
  const stack = [dir]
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
  quotaMb: number,
  options?: WorkspaceQuotaCacheOptions
): { usedBytes: number; limitBytes: number } {
  const limitBytes = quotaMb * 1024 * 1024
  const usedBytes = measureDirectoryBytes(workspaceDir, undefined, options)
  if (usedBytes > limitBytes) {
    throw new Error(
      `个人工作区磁盘占用已超过上限（${Math.ceil(usedBytes / (1024 * 1024))}MB / ${quotaMb}MB），请先清理旧文件后再执行。`
    )
  }
  return { usedBytes, limitBytes }
}

/**
 * Builds a minimal, secret-scrubbed environment for the employee's sandboxed child process.
 *
 * R2 Guarantee:
 * - NEVER injects `ORCA_TENANT_AI_KEY` (even if present in `config.tenantAiKey` or `baseEnv`!).
 * - Injects ONLY the employee's short-lived local proxy token (`fs_local_...`), local AI
 *   metering proxy URL/socket, controlled DingTalk egress whitelist proxy URL/socket,
 *   employee read-only `DATABASE_URL`, and private `DWS_*` dirs.
 */
export function buildSandboxedChildEnv(args: {
  baseEnv: Record<string, string | undefined>
  user: FengshenUserContext
  config: MultiUserRuntimeConfig
  seatDatabaseUrl: string
  localAiProxyToken?: string
  localAiProxyUrl?: string
  egressProxyUrl?: string
  collectionBridgeUrl?: string
  inContainerPaths?: boolean
  pathExists?: (p: string) => boolean
}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(args.baseEnv)) {
    if (typeof v !== 'string') {
      continue
    }
    if (FORBIDDEN_ENV_PREFIXES.some((prefix) => k === prefix || k.startsWith(prefix))) {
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
  env.ORCA_TOOL_TIMEOUT_MS = String(args.config.subprocessTimeoutMs)
  env.ORCA_AGENT_TASK_TIMEOUT_MS = String(args.config.agentTaskTimeoutMs)

  if (
    useContainer &&
    (args.pathExists ?? existsSync)(resolveTenantOpencodeConfigPath(args.config.tenantRoot))
  ) {
    env.OPENCODE_CONFIG = SANDBOX_OPENCODE_CONFIG_PATH
  }

  // NODE_OPTIONS is intentionally NOT in SAFE_PASSTHROUGH_ENV_KEYS: host values (e.g. --require)
  // must never reach the sandbox. Only the sandbox-controlled V8 physical heap cap is injected.
  if (args.config.subprocessNodeMaxOldSpaceMb > 0) {
    env.NODE_OPTIONS = `--max-old-space-size=${args.config.subprocessNodeMaxOldSpaceMb}`
  }

  if (args.seatDatabaseUrl) {
    env.DATABASE_URL = args.seatDatabaseUrl
  }

  // R2: Master key is NEVER placed in env; only short-lived per-user local proxy token & endpoints.
  if (args.localAiProxyToken) {
    if (args.config.tenantAiKey && args.localAiProxyToken === args.config.tenantAiKey) {
      throw new Error(
        'Security invariant violated: master AI key cannot be used as local proxy token'
      )
    }
    env.ORCA_LOCAL_AI_PROXY_TOKEN = args.localAiProxyToken
    env.OPENAI_API_KEY = args.localAiProxyToken
  }
  if (args.localAiProxyUrl) {
    env.ORCA_LOCAL_AI_PROXY_URL = args.localAiProxyUrl
    env.OPENAI_BASE_URL = args.localAiProxyUrl.endsWith('/v1')
      ? args.localAiProxyUrl
      : `${args.localAiProxyUrl.replace(/\/+$/, '')}/v1`
  }
  if (useContainer) {
    env.ORCA_AI_PROXY_SOCKET = '/run/orca-proxy/ai-meter.sock'
    env.ORCA_EGRESS_PROXY_SOCKET = '/run/orca-proxy/egress.sock'
    env.ORCA_COLLECTION_BRIDGE_SOCKET = '/run/orca-proxy/collection.sock'
  }
  if (useContainer && args.config.bwrapUnshareNet) {
    env.ORCA_COLLECTION_BRIDGE_URL = `http://127.0.0.1:${SANDBOX_COLLECTION_PORT}`
  } else if (args.collectionBridgeUrl) {
    env.ORCA_COLLECTION_BRIDGE_URL = args.collectionBridgeUrl
  }
  if (
    args.config.sandboxCollectionCliScript &&
    (args.pathExists ?? existsSync)(args.config.sandboxCollectionCliScript)
  ) {
    env.ORCA_COLLECTION_CLI = args.config.sandboxCollectionCliScript
  }
  if (useContainer && args.config.bwrapUnshareNet) {
    // Under bwrap --unshare-net, host 127.0.0.1 is unreachable; sandbox-uds-bridge.mjs
    // binds fixed in-sandbox loopback ports forwarding to the mounted host Unix sockets.
    const sandboxAiUrl = `http://127.0.0.1:${SANDBOX_AI_PORT}/v1`
    const sandboxEgressUrl = `http://127.0.0.1:${SANDBOX_EGRESS_PORT}`
    env.ORCA_LOCAL_AI_PROXY_URL = sandboxAiUrl
    env.OPENAI_BASE_URL = sandboxAiUrl
    env.HTTP_PROXY = sandboxEgressUrl
    env.HTTPS_PROXY = sandboxEgressUrl
    env.http_proxy = sandboxEgressUrl
    env.https_proxy = sandboxEgressUrl
    env.NO_PROXY = '127.0.0.1,localhost'
    env.no_proxy = '127.0.0.1,localhost'
  } else if (args.egressProxyUrl) {
    env.HTTP_PROXY = args.egressProxyUrl
    env.HTTPS_PROXY = args.egressProxyUrl
    env.http_proxy = args.egressProxyUrl
    env.https_proxy = args.egressProxyUrl
    env.NO_PROXY = '127.0.0.1,localhost'
    env.no_proxy = '127.0.0.1,localhost'
  }

  // Final defense-in-depth scrub: assert master key value never appears in any env entry.
  delete env.ORCA_TENANT_AI_KEY
  if (args.config.tenantAiKey) {
    for (const [k, v] of Object.entries(env)) {
      if (v.includes(args.config.tenantAiKey)) {
        delete env[k]
      }
    }
  }
  return env
}

function isPathInsideDir(filePath: string, dirPath: string): boolean {
  if (!filePath || !dirPath) {
    return false
  }
  const normFile = filePath.replace(/\\/g, '/').replace(/\/+$/, '')
  const normDir = dirPath.replace(/\\/g, '/').replace(/\/+$/, '')
  if (!normDir) {
    return false
  }
  return normFile === normDir || normFile.startsWith(`${normDir}/`)
}

export function resolveSandboxNodeBinary(
  config: MultiUserRuntimeConfig,
  checkExists: (p: string) => boolean = existsSync
): string {
  if (config.sandboxNodeBinary) {
    return config.sandboxNodeBinary
  }
  if (process.execPath && isPathInsideDir(process.execPath, config.runtimesDir)) {
    return process.execPath
  }
  try {
    if (existsSync(config.runtimesDir)) {
      const entries = readdirSync(config.runtimesDir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isDirectory() && entry.name.startsWith('node-')) {
          const candidate = `${config.runtimesDir.replace(/\/+$/, '')}/${entry.name}/bin/node`
          if (checkExists(candidate)) {
            return candidate
          }
        }
      }
    }
  } catch {
    // Fall back to /usr/bin/node when runtimes dir cannot be scanned (e.g. non-Linux tests).
  }
  return '/usr/bin/node'
}

export type SandboxBridgeCheckOptions = {
  platform?: NodeJS.Platform
  pathExists?: (p: string) => boolean
  isReadable?: (p: string) => boolean
  isExecutable?: (p: string) => boolean
}

/**
 * R2 fail-fast startup self-check for `bwrap --unshare-net`.
 * Verifies the TCP->UDS bridge script, its mount directory, and the resolved sandbox Node binary
 * are deployed, accessible, and located inside a directory that `bwrap` will `--ro-bind` into the sandbox.
 */
export function assertSandboxBridgeReady(
  config: MultiUserRuntimeConfig,
  options?: SandboxBridgeCheckOptions
): void {
  const platform = options?.platform ?? process.platform
  if (platform !== 'linux' || !config.bwrapEnabled || !config.bwrapUnshareNet) {
    return
  }

  const checkExists = options?.pathExists ?? existsSync
  const checkReadable =
    options?.isReadable ??
    ((p: string) => {
      try {
        accessSync(p, fsConstants.R_OK)
        return true
      } catch {
        return false
      }
    })
  const checkExecutable =
    options?.isExecutable ??
    ((p: string) => {
      try {
        accessSync(p, fsConstants.X_OK)
        return true
      } catch {
        return false
      }
    })

  if (!config.sandboxBridgeDir || !checkExists(config.sandboxBridgeDir)) {
    throw new Error(
      `沙箱转发器目录未部署（sandbox bridge directory missing）：${config.sandboxBridgeDir || '(empty)'} 不存在，请先执行运行时安装脚本（deploy/publish_orca_cloud.sh）。`
    )
  }

  if (
    !config.sandboxBridgeScript ||
    !checkExists(config.sandboxBridgeScript) ||
    !checkReadable(config.sandboxBridgeScript)
  ) {
    throw new Error(
      `沙箱转发器未部署或不可读（sandbox bridge script missing/unreadable）：${config.sandboxBridgeScript || '(empty)'} 不存在或不可读，请先执行运行时安装脚本（deploy/publish_orca_cloud.sh）。`
    )
  }

  const nodeBin = resolveSandboxNodeBinary(config, checkExists)
  if (!nodeBin || !checkExists(nodeBin) || !checkExecutable(nodeBin)) {
    throw new Error(
      `沙箱 Node 运行时不可用（sandbox node binary missing or not executable）：${nodeBin || '(empty)'} 不存在或无执行权限，请部署运行时 Node 或配置 ORCA_SANDBOX_NODE_BIN。`
    )
  }

  const mountableNodeDirs = [config.runtimesDir, config.sandboxBridgeDir, '/usr', '/bin'].filter(
    (dir) => Boolean(dir) && checkExists(dir)
  )
  const insideMountedDir = mountableNodeDirs.some((dir) => isPathInsideDir(nodeBin, dir))
  if (!insideMountedDir) {
    throw new Error(
      `沙箱 Node 运行时位于未挂载目录（sandbox node binary outside bwrap --ro-bind mounts）：${nodeBin} 不在可挂载目录（${config.runtimesDir} / ${config.sandboxBridgeDir} / /usr / /bin）下，沙箱内将无法执行转发器。`
    )
  }
}

/**
 * Constructs a Linux bubblewrap (`bwrap`) command line that physically enforces R2 isolation:
 *   - `--unshare-net`: physically cuts off direct external internet/LAN egress (rootless!)
 *   - `--unshare-pid --proc /proc`: hides host PIDs & `/proc/<pid>/environ`
 *   - Mounts ONLY the host controlled proxy socket dir (`/run/orca-proxy`) for AI metering
 *     and DingTalk allowlist egress — NO raw internet, NO host secrets
 *   - Physically hides `tenant.env`, `auth_devices.json`, `.seat_creds`, and sibling `users/u_*`
 */
export function buildBwrapSpawnSpec(args: {
  program: string
  programArgs: readonly string[]
  baseEnv: Record<string, string | undefined>
  user: FengshenUserContext
  config: MultiUserRuntimeConfig
  seatDatabaseUrl: string
  localAiProxyToken?: string
  localAiProxyUrl?: string
  egressProxyUrl?: string
  collectionBridgeUrl?: string
  proxySocketDir?: string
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
    localAiProxyToken: args.localAiProxyToken,
    localAiProxyUrl: args.localAiProxyUrl,
    egressProxyUrl: args.egressProxyUrl,
    collectionBridgeUrl: args.collectionBridgeUrl,
    inContainerPaths: useBwrap,
    pathExists: checkExists
  })

  if (!useBwrap) {
    return {
      file: args.program,
      args: [...args.programArgs],
      cwd: layout.workspaceDir,
      env: childEnv,
      timeoutMs: args.config.subprocessTimeoutMs,
      taskTimeoutMs: args.config.agentTaskTimeoutMs
    }
  }

  const bwrapArgs: string[] = [
    '--unshare-pid',
    '--unshare-ipc',
    '--unshare-uts',
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--die-with-parent',
    '--new-session',
    '--tmpfs',
    '/tmp',
    '--tmpfs',
    '/dev/shm',
    '--clearenv'
  ]

  // R2: Rootless network namespace isolation — child has ZERO direct outbound internet/LAN access.
  if (args.config.bwrapUnshareNet) {
    bwrapArgs.unshift('--unshare-net')
  }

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
    args.config.runtimesDir,
    args.config.opencodeDir
  ]
  for (const mountPath of roSystemMounts) {
    if (mountPath && checkExists(mountPath)) {
      bwrapArgs.push('--ro-bind', mountPath, mountPath)
    }
  }

  // R2 double-guard: under --unshare-net, sandboxBridgeDir MUST exist (never silently skip mount).
  if (args.config.bwrapUnshareNet) {
    if (!args.config.sandboxBridgeDir || !checkExists(args.config.sandboxBridgeDir)) {
      throw new Error(
        `沙箱转发器目录未部署（sandboxBridgeDir missing under bwrap --unshare-net）：${args.config.sandboxBridgeDir || '(empty)'} 不存在，无法挂载 sandbox-uds-bridge.mjs。`
      )
    }
    bwrapArgs.push('--ro-bind', args.config.sandboxBridgeDir, args.config.sandboxBridgeDir)
  } else if (args.config.sandboxBridgeDir && checkExists(args.config.sandboxBridgeDir)) {
    bwrapArgs.push('--ro-bind', args.config.sandboxBridgeDir, args.config.sandboxBridgeDir)
  }

  // Mount ONLY the host controlled proxy Unix Socket directory READ-ONLY into /run/orca-proxy.
  // Phase 1 (P0-4): --ro-bind prevents any sandbox process from unlink/rename/bind hijacking sibling sockets
  // while still permitting connect() on existing S_ISSOCK nodes on Linux.
  const proxyDir = args.proxySocketDir || join(resolve(args.config.tenantRoot), '.proxy')
  if (checkExists(proxyDir)) {
    bwrapArgs.push('--dir', '/run', '--ro-bind', proxyDir, '/run/orca-proxy')
  } else {
    try {
      mkdirSync(proxyDir, { recursive: true, mode: 0o700 })
      bwrapArgs.push('--dir', '/run', '--ro-bind', proxyDir, '/run/orca-proxy')
    } catch {
      if (args.config.bwrapUnshareNet) {
        throw new Error(
          `代理目录不可用（proxySocketDir unavailable under bwrap --unshare-net）：${proxyDir}`
        )
      }
    }
  }

  const tenantOpencodeConfigPath = resolveTenantOpencodeConfigPath(args.config.tenantRoot)
  const hasTenantOpencodeConfig = checkExists(tenantOpencodeConfigPath)
  if (hasTenantOpencodeConfig) {
    bwrapArgs.push(
      '--dir',
      SANDBOX_OPENCODE_CONFIG_DIR,
      '--ro-bind',
      tenantOpencodeConfigPath,
      SANDBOX_OPENCODE_CONFIG_PATH
    )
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
    '--dir',
    '/workspace/.agents'
  )
  if (hasTenantOpencodeConfig) {
    bwrapArgs.push(
      '--dir',
      '/workspace/.config',
      '--dir',
      '/workspace/.config/opencode',
      '--ro-bind',
      tenantOpencodeConfigPath,
      WORKSPACE_OPENCODE_CONFIG_PATH
    )
  }
  const tenantAgentsMdPath = resolveTenantAgentsMdPath(args.config.tenantRoot)
  const effectiveAgentsMd = prepareEffectiveAgentsMd(
    args.config.tenantRoot,
    args.user.userId,
    tenantAgentsMdPath,
    checkExists
  )
  if (effectiveAgentsMd) {
    bwrapArgs.push('--ro-bind', effectiveAgentsMd, WORKSPACE_AGENTS_MD_PATH)
  }
  if (checkExists(args.config.sharedSkillsDir)) {
    bwrapArgs.push('--ro-bind', args.config.sharedSkillsDir, '/workspace/.agents/skills')
  }

  // Company shared files: boss gets RW, non-boss employees strictly RO
  const sharedMountFlag = args.user.isBoss ? '--bind' : '--ro-bind'
  bwrapArgs.push(sharedMountFlag, layout.companySharedDir, '/workspace/company_shared_files')

  bwrapArgs.push('--chdir', '/workspace', '--')

  // Under --unshare-net, wrap the target command with the in-sandbox TCP->UDS bridge so
  // opencode (127.0.0.1:18080), dws (127.0.0.1:18081), and psql (127.0.0.1:5432) reach the mounted host sockets.
  const pgSockHostPath = join(proxyDir, 'pg.sock')
  const bridgeMappings: string[] = [
    '--map',
    `127.0.0.1:${SANDBOX_AI_PORT}=/run/orca-proxy/ai-meter.sock`,
    '--map',
    `127.0.0.1:${SANDBOX_EGRESS_PORT}=/run/orca-proxy/egress.sock`
  ]
  if (checkExists(pgSockHostPath)) {
    bridgeMappings.push('--map', `127.0.0.1:${SANDBOX_PG_PORT}=/run/orca-proxy/pg.sock`)
  }
  const collectionSockHostPath = join(proxyDir, 'collection.sock')
  if (checkExists(collectionSockHostPath)) {
    bridgeMappings.push(
      '--map',
      `127.0.0.1:${SANDBOX_COLLECTION_PORT}=/run/orca-proxy/collection.sock`
    )
  }
  const execCommand: string[] = args.config.bwrapUnshareNet
    ? [
        resolveSandboxNodeBinary(args.config, checkExists),
        args.config.sandboxBridgeScript,
        ...bridgeMappings,
        '--',
        args.program,
        ...args.programArgs
      ]
    : [args.program, ...args.programArgs]

  // Physical memory is enforced by systemd cgroup MemoryMax (tenant runtime unit) plus
  // NODE_OPTIONS=--max-old-space-size (V8 physical heap cap). ulimit -v (RLIMIT_AS) caps only
  // virtual address reservations and causes Chromium/headless-shell PartitionAlloc + V8 guard
  // pages (>16 GB PROT_NONE at ~131 MB real RSS) to crash immediately with SIGTRAP, so it
  // defaults to disabled (0) and remains opt-in via ORCA_SUBPROCESS_MEM_LIMIT_KB.
  const memKb = args.config.subprocessMemLimitKb
  if (memKb > 0) {
    bwrapArgs.push(
      '/bin/sh',
      '-c',
      `ulimit -v ${memKb} 2>/dev/null || true; exec "$@"`,
      '--',
      ...execCommand
    )
  } else {
    bwrapArgs.push(...execCommand)
  }

  // Sanity guard: verify forbidden tenant files & master AI key NEVER appear in bwrap args
  const resolvedRoot = resolve(args.config.tenantRoot)
  const forbiddenPaths = [
    join(resolvedRoot, 'auth_devices.json'),
    join(resolvedRoot, '.config'),
    join(resolvedRoot, '.config', 'orca'),
    join(resolvedRoot, '.seat_creds'),
    '/opt/orca-runtime/orcad'
  ]
  for (const forbidden of forbiddenPaths) {
    if (bwrapArgs.includes(forbidden)) {
      throw new Error(`Security invariant violated: forbidden path mounted in bwrap: ${forbidden}`)
    }
  }
  // Security invariant (P0-4): /run/orca-proxy must NEVER be mounted with writable --bind.
  for (let i = 0; i < bwrapArgs.length - 2; i += 1) {
    if (bwrapArgs[i] === '--bind' && bwrapArgs[i + 2] === '/run/orca-proxy') {
      throw new Error('Security invariant violated: /run/orca-proxy must be mounted with --ro-bind')
    }
  }
  if (args.config.tenantAiKey && bwrapArgs.some((a) => a.includes(args.config.tenantAiKey))) {
    throw new Error('Security invariant violated: master AI key leaked into bwrap arguments')
  }

  return {
    file: args.config.bwrapBinary,
    args: bwrapArgs,
    cwd: layout.workspaceDir,
    env: childEnv,
    timeoutMs: args.config.subprocessTimeoutMs,
    taskTimeoutMs: args.config.agentTaskTimeoutMs
  }
}

export type TrackableProcessHandle = {
  readonly pid?: number
  readonly writerPid?: number
  readonly watcherPid?: number
  kill(signal?: NodeJS.Signals | number): boolean | void
  once(event: 'exit' | 'close' | 'error', listener: (...args: unknown[]) => void): unknown
}

/**
 * Terminates a sandboxed child / ProviderChild handle and (on POSIX) its process group(s)
 * so no detached worker-launched descendant survives timeout or offboarding revocation.
 */
export function killProcessTree(
  child: Pick<TrackableProcessHandle, 'pid' | 'writerPid' | 'watcherPid' | 'kill'>,
  signal: NodeJS.Signals = 'SIGKILL'
): void {
  const pids = new Set<number>()
  for (const candidate of [child.pid, child.writerPid, child.watcherPid]) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate > 0) {
      pids.add(candidate)
    }
  }
  if (process.platform !== 'win32') {
    for (const pid of pids) {
      try {
        process.kill(-pid, signal)
      } catch {
        // Process may not be a group leader or already exited.
      }
      try {
        process.kill(pid, signal)
      } catch {
        // Already exited.
      }
    }
  }
  try {
    child.kill(signal)
  } catch {
    // Already exited.
  }
}

/**
 * Attaches a hard execution timeout (default 180s per command, 15m task cap) to a spawned child
 * or `ProviderChild` (including Linux worker-thread launched children).
 */
export function attachHardTimeout(child: TrackableProcessHandle, timeoutMs: number): () => void {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return () => {}
  }
  let killTimer: ReturnType<typeof setTimeout> | null = null
  const timer = setTimeout(() => {
    killProcessTree(child, 'SIGTERM')
    killTimer = setTimeout(() => {
      killProcessTree(child, 'SIGKILL')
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
