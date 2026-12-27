import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  rewriteAcpSessionParamsForSandbox,
  runWithFengshenExecutionContext,
  translateHostPathToSandboxPath,
  type ActiveFengshenExecutionContext
} from './hooks'
import {
  SANDBOX_OPENCODE_CONFIG_DIR,
  SANDBOX_OPENCODE_CONFIG_PATH,
  WORKSPACE_AGENTS_MD_PATH,
  WORKSPACE_OPENCODE_CONFIG_PATH,
  buildBwrapSpawnSpec,
  buildSandboxedChildEnv,
  resolveTenantAgentsMdPath,
  resolveTenantOpencodeConfigPath
} from './bwrap-sandbox'
import { userDirectoryLayout } from './tenant-directory-router'
import { readMultiUserRuntimeConfig } from './types'
import { setupAcpSession } from '../main/acp/protocol/acp-session-setup'

type RuntimeConfig = ActiveFengshenExecutionContext['config']
type UserContext = ActiveFengshenExecutionContext['user']
type SetupInitialized = Parameters<typeof setupAcpSession>[0]
type SetupOptions = Parameters<typeof setupAcpSession>[1]
type SetupRequest = Parameters<typeof setupAcpSession>[2]

const MASTER_KEY = 'sk-master-tenant-key'

const makeUser = (userId: number): UserContext => ({
  tenantId: 'tenant_1',
  tenantSlug: 'acme',
  userId,
  username: `u_${userId}`,
  role: 'employee',
  roleCodes: [],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'unrestricted',
  allowedViews: [],
  scopeHash: 'scope-hash'
})

const makeConfig = (tenantRoot: string, overrides: Partial<RuntimeConfig> = {}): RuntimeConfig => ({
  ...readMultiUserRuntimeConfig({
    ORCA_MANAGED_MULTI_USER: '1',
    ORCA_TENANT_ROOT: tenantRoot,
    ORCA_BWRAP_ENABLED: '1',
    ORCA_BWRAP_UNSHARE_NET: '0',
    ORCA_TENANT_AI_KEY: MASTER_KEY,
    ORCA_SUBPROCESS_MEM_LIMIT_KB: '0'
  }),
  sharedSkillsDir: join(tenantRoot, 'shared-skills'),
  pyRendererDir: join(tenantRoot, 'py-renderer'),
  playwrightBrowsersDir: join(tenantRoot, 'browsers'),
  runtimesDir: join(tenantRoot, 'runtimes'),
  opencodeDir: join(tenantRoot, 'opencode'),
  sandboxBridgeDir: join(tenantRoot, 'bridge'),
  sandboxBridgeScript: join(tenantRoot, 'bridge', 'sandbox-uds-bridge.mjs'),
  sandboxNodeBinary: '/usr/bin/node',
  subprocessNodeMaxOldSpaceMb: 4096,
  userWorkspaceQuotaMb: 1024,
  ...overrides
})

const makeContext = (
  tenantRoot: string,
  configOverrides: Partial<RuntimeConfig> = {}
): ActiveFengshenExecutionContext => ({
  user: makeUser(7),
  seatDatabaseUrl: '',
  deviceId: 'dev_test',
  config: makeConfig(tenantRoot, configOverrides)
})

const roots: string[] = []
const makeTenantRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'orca-bwrap-acp-'))
  roots.push(root)
  return root
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
})

const indexOfSequence = (args: readonly string[], sequence: readonly string[]): number => {
  for (let i = 0; i <= args.length - sequence.length; i += 1) {
    if (sequence.every((value, offset) => args[i + offset] === value)) {
      return i
    }
  }
  return -1
}

const linuxOpts: { platform: NodeJS.Platform } = { platform: 'linux' }

describe('translateHostPathToSandboxPath', () => {
  it('maps workspaceDir root and nested subdirectories', () => {
    const root = makeTenantRoot()
    const layout = userDirectoryLayout(root, 7)
    mkdirSync(join(layout.workspaceDir, 'reports', 'q4'), { recursive: true })
    runWithFengshenExecutionContext(makeContext(root), () => {
      expect(translateHostPathToSandboxPath(layout.workspaceDir, linuxOpts)).toBe('/workspace')
      expect(
        translateHostPathToSandboxPath(join(layout.workspaceDir, 'reports', 'q4'), linuxOpts)
      ).toBe('/workspace/reports/q4')
    })
  })

  it('maps symlinked and realpath-resolved workspace subdirectories', () => {
    const root = makeTenantRoot()
    const layout = userDirectoryLayout(root, 7)
    const realDir = join(layout.workspaceDir, 'reports', 'q4')
    mkdirSync(realDir, { recursive: true })
    const linkPath = join(root, 'ws-link')
    let symlinkUsable = true
    try {
      symlinkSync(realDir, linkPath, 'dir')
    } catch {
      symlinkUsable = false
    }
    runWithFengshenExecutionContext(makeContext(root), () => {
      if (symlinkUsable) {
        expect(translateHostPathToSandboxPath(linkPath, linuxOpts)).toBe('/workspace/reports/q4')
      }
      expect(translateHostPathToSandboxPath(realpathSync.native(realDir), linuxOpts)).toBe(
        '/workspace/reports/q4'
      )
      expect(
        translateHostPathToSandboxPath(realpathSync.native(layout.workspaceDir), linuxOpts)
      ).toBe('/workspace')
    })
  })

  it('rejects symlink inside workspaceDir that escapes outside authorized roots', () => {
    const root = makeTenantRoot()
    const layout = userDirectoryLayout(root, 7)
    const outsideDir = join(root, '.config', 'orca')
    mkdirSync(layout.workspaceDir, { recursive: true })
    mkdirSync(outsideDir, { recursive: true })
    const escapingLink = join(layout.workspaceDir, 'evil-link')
    let symlinkUsable = true
    try {
      symlinkSync(outsideDir, escapingLink, 'dir')
    } catch {
      symlinkUsable = false
    }
    if (!symlinkUsable) {
      return
    }
    runWithFengshenExecutionContext(makeContext(root), () => {
      expect(translateHostPathToSandboxPath(escapingLink, linuxOpts)).toBe('/workspace')
      expect(
        translateHostPathToSandboxPath(escapingLink, { ...linuxOpts, fallbackToWorkspace: false })
      ).toBeNull()
    })
  })

  it('maps companySharedDir and its subpaths', () => {
    const root = makeTenantRoot()
    const layout = userDirectoryLayout(root, 7)
    mkdirSync(join(layout.companySharedDir, 'policies'), { recursive: true })
    runWithFengshenExecutionContext(makeContext(root), () => {
      expect(translateHostPathToSandboxPath(layout.companySharedDir, linuxOpts)).toBe(
        '/workspace/company_shared_files'
      )
      expect(
        translateHostPathToSandboxPath(join(layout.companySharedDir, 'policies'), linuxOpts)
      ).toBe('/workspace/company_shared_files/policies')
    })
  })

  it('falls back to /workspace for out-of-root paths and to null without fallback', () => {
    const root = makeTenantRoot()
    const siblingWorkspace = userDirectoryLayout(root, 99).workspaceDir
    const outOfRoot = ['/etc/passwd', siblingWorkspace, join(root, '.config', 'orca')]
    runWithFengshenExecutionContext(makeContext(root), () => {
      for (const hostPath of outOfRoot) {
        expect(translateHostPathToSandboxPath(hostPath, linuxOpts)).toBe('/workspace')
        expect(
          translateHostPathToSandboxPath(hostPath, { ...linuxOpts, fallbackToWorkspace: false })
        ).toBeNull()
      }
    })
  })

  it('keeps already-sandboxed paths idempotent and rejects workspace escapes', () => {
    const root = makeTenantRoot()
    runWithFengshenExecutionContext(makeContext(root), () => {
      expect(translateHostPathToSandboxPath('/workspace', linuxOpts)).toBe('/workspace')
      expect(translateHostPathToSandboxPath('/workspace/sub', linuxOpts)).toBe('/workspace/sub')
      expect(translateHostPathToSandboxPath('/workspace/../etc', linuxOpts)).toBe('/workspace')
      expect(
        translateHostPathToSandboxPath('/workspace/../etc', {
          ...linuxOpts,
          fallbackToWorkspace: false
        })
      ).toBeNull()
    })
  })

  it('treats empty, whitespace-only and NUL-containing paths as misses', () => {
    const root = makeTenantRoot()
    runWithFengshenExecutionContext(makeContext(root), () => {
      for (const hostPath of ['', '   ', 'bad\0path']) {
        expect(translateHostPathToSandboxPath(hostPath, linuxOpts)).toBe('/workspace')
        expect(
          translateHostPathToSandboxPath(hostPath, { ...linuxOpts, fallbackToWorkspace: false })
        ).toBeNull()
      }
    })
  })
})

describe('rewriteAcpSessionParamsForSandbox', () => {
  it('rewrites cwd and additionalDirectories with filtering and order-preserving dedup', () => {
    const root = makeTenantRoot()
    const layout = userDirectoryLayout(root, 7)
    const params = {
      cwd: join(layout.workspaceDir, 'reports'),
      additionalDirectories: [
        layout.companySharedDir,
        join(layout.workspaceDir, 'reports'),
        '/etc/passwd',
        layout.companySharedDir,
        '/workspace/company_shared_files'
      ],
      mcpServers: []
    }
    runWithFengshenExecutionContext(makeContext(root), () => {
      const result = rewriteAcpSessionParamsForSandbox(params, linuxOpts)
      expect(result.cwd).toBe('/workspace/reports')
      expect(result.additionalDirectories).toEqual([
        '/workspace/company_shared_files',
        '/workspace/reports'
      ])
      expect(params.cwd).toBe(join(layout.workspaceDir, 'reports'))
      expect(params.additionalDirectories).toHaveLength(5)
    })
  })

  it('does not invent additionalDirectories when the field is absent', () => {
    const root = makeTenantRoot()
    const layout = userDirectoryLayout(root, 7)
    runWithFengshenExecutionContext(makeContext(root), () => {
      const result = rewriteAcpSessionParamsForSandbox({ cwd: layout.workspaceDir }, linuxOpts)
      expect(result.cwd).toBe('/workspace')
      expect('additionalDirectories' in result).toBe(false)
    })
  })

  it('is a strict no-op when unmanaged, non-linux, bwrap-disabled or without ALS user', () => {
    const root = makeTenantRoot()
    const layout = userDirectoryLayout(root, 7)
    const params = { cwd: layout.workspaceDir, additionalDirectories: [layout.companySharedDir] }
    runWithFengshenExecutionContext(makeContext(root, { enabled: false }), () => {
      expect(rewriteAcpSessionParamsForSandbox(params, linuxOpts)).toBe(params)
      expect(translateHostPathToSandboxPath(layout.workspaceDir, linuxOpts)).toBe(
        layout.workspaceDir
      )
    })
    runWithFengshenExecutionContext(makeContext(root, { bwrapEnabled: false }), () => {
      expect(rewriteAcpSessionParamsForSandbox(params, linuxOpts)).toBe(params)
    })
    runWithFengshenExecutionContext(makeContext(root), () => {
      const nonLinuxPlatforms: readonly NodeJS.Platform[] = ['win32', 'darwin']
      for (const platform of nonLinuxPlatforms) {
        expect(rewriteAcpSessionParamsForSandbox(params, { platform })).toBe(params)
        expect(translateHostPathToSandboxPath(layout.workspaceDir, { platform })).toBe(
          layout.workspaceDir
        )
      }
    })
    runWithFengshenExecutionContext({ ...makeContext(root), user: makeUser(0) }, () => {
      expect(rewriteAcpSessionParamsForSandbox(params, linuxOpts)).toBe(params)
    })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    expect(rewriteAcpSessionParamsForSandbox(params)).toBe(params)
    expect(translateHostPathToSandboxPath(layout.workspaceDir)).toBe(layout.workspaceDir)
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    runWithFengshenExecutionContext(makeContext(root), () => {
      expect(rewriteAcpSessionParamsForSandbox(params)).toBe(params)
    })
  })
})

describe('setupAcpSession sandbox path rewriting', () => {
  const initialized: SetupInitialized = {
    protocolVersion: 1,
    agentCapabilities: {
      loadSession: true,
      sessionCapabilities: { resume: {}, additionalDirectories: {} }
    }
  }

  const makeRequest = (): {
    calls: { method: string; params: unknown }[]
    request: SetupRequest
  } => {
    const calls: { method: string; params: unknown }[] = []
    const request: SetupRequest = async (method, params, schema, received) => {
      calls.push({ method, params })
      const raw = method === 'session/new' ? { sessionId: 'ses_new_1' } : {}
      const parsed = schema.parse(raw)
      received?.(parsed)
      return parsed
    }
    return { calls, request }
  }

  it('rewrites session/new, session/load and session/resume params in managed linux ALS context', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    const root = makeTenantRoot()
    const layout = userDirectoryLayout(root, 7)
    const ctx = makeContext(root)
    const { calls, request } = makeRequest()
    const baseOptions: SetupOptions = {
      cwd: layout.workspaceDir,
      mcpServers: [],
      additionalDirectories: [layout.companySharedDir, join(layout.workspaceDir, 'reports')]
    }
    await runWithFengshenExecutionContext(ctx, () =>
      setupAcpSession(initialized, baseOptions, request)
    )
    await runWithFengshenExecutionContext(ctx, () =>
      setupAcpSession(
        initialized,
        { ...baseOptions, sessionId: 'ses_1', resumePreference: 'load' },
        request
      )
    )
    await runWithFengshenExecutionContext(ctx, () =>
      setupAcpSession(
        initialized,
        { ...baseOptions, sessionId: 'ses_1', resumePreference: 'resume' },
        request
      )
    )
    expect(calls.map((call) => call.method)).toEqual([
      'session/new',
      'session/load',
      'session/resume'
    ])
    for (const call of calls) {
      expect(call.params).toMatchObject({
        cwd: '/workspace',
        additionalDirectories: ['/workspace/company_shared_files', '/workspace/reports']
      })
    }
  })

  it('passes params through unchanged when unmanaged or without ALS context', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    const root = makeTenantRoot()
    const layout = userDirectoryLayout(root, 7)
    const { calls, request } = makeRequest()
    const options: SetupOptions = {
      cwd: layout.workspaceDir,
      mcpServers: [],
      additionalDirectories: [layout.companySharedDir]
    }
    await runWithFengshenExecutionContext(makeContext(root, { enabled: false }), () =>
      setupAcpSession(initialized, options, request)
    )
    await setupAcpSession(initialized, options, request)
    expect(calls).toHaveLength(2)
    for (const call of calls) {
      expect(call.params).toMatchObject({
        cwd: layout.workspaceDir,
        additionalDirectories: [layout.companySharedDir]
      })
    }
  })
})

describe('bwrap tenant opencode.json mounts', () => {
  const makeSpawnArgs = (
    root: string,
    configOverrides: Partial<RuntimeConfig> = {}
  ): Parameters<typeof buildBwrapSpawnSpec>[0] => ({
    program: '/usr/bin/opencode',
    programArgs: ['acp'],
    baseEnv: { PATH: '/usr/bin', ORCA_TENANT_AI_KEY: MASTER_KEY },
    user: makeUser(7),
    config: makeConfig(root, configOverrides),
    seatDatabaseUrl: '',
    platform: 'linux',
    enforceQuota: false
  })

  const writeTenantConfig = (root: string): void => {
    mkdirSync(join(root, '.config', 'opencode'), { recursive: true })
    writeFileSync(resolveTenantOpencodeConfigPath(root), '{}')
  }

  it('mounts only the single config file read-only and injects OPENCODE_CONFIG', () => {
    const root = makeTenantRoot()
    const resolvedRoot = resolve(root)
    writeTenantConfig(root)
    mkdirSync(join(root, '.config', 'orca'), { recursive: true })
    writeFileSync(join(root, '.config', 'orca', 'secret.json'), '{}')
    writeFileSync(join(root, 'auth_devices.json'), '[]')
    writeFileSync(join(root, '.seat_creds'), '{}')
    const spec = buildBwrapSpawnSpec(makeSpawnArgs(root))
    const layout = userDirectoryLayout(root, 7)
    const tenantConfigPath = resolveTenantOpencodeConfigPath(root)

    expect(spec.env.OPENCODE_CONFIG).toBe(SANDBOX_OPENCODE_CONFIG_PATH)
    expect(
      indexOfSequence(spec.args, ['--setenv', 'OPENCODE_CONFIG', SANDBOX_OPENCODE_CONFIG_PATH])
    ).toBeGreaterThanOrEqual(0)
    expect(
      indexOfSequence(spec.args, [
        '--dir',
        SANDBOX_OPENCODE_CONFIG_DIR,
        '--ro-bind',
        tenantConfigPath,
        SANDBOX_OPENCODE_CONFIG_PATH
      ])
    ).toBeGreaterThanOrEqual(0)
    const workspaceBindIdx = indexOfSequence(spec.args, [
      '--bind',
      layout.workspaceDir,
      '/workspace'
    ])
    const workspaceConfigIdx = indexOfSequence(spec.args, [
      '--ro-bind',
      tenantConfigPath,
      WORKSPACE_OPENCODE_CONFIG_PATH
    ])
    expect(workspaceBindIdx).toBeGreaterThanOrEqual(0)
    expect(workspaceConfigIdx).toBeGreaterThan(workspaceBindIdx)
    expect(spec.args.filter((arg) => arg === tenantConfigPath)).toHaveLength(2)

    for (const forbidden of [
      join(resolvedRoot, '.config'),
      join(resolvedRoot, '.config', 'orca'),
      join(resolvedRoot, 'auth_devices.json'),
      join(resolvedRoot, '.seat_creds')
    ]) {
      expect(spec.args).not.toContain(forbidden)
    }
    expect(spec.env.ORCA_TENANT_AI_KEY).toBeUndefined()
    expect(Object.values(spec.env).some((value) => value.includes(MASTER_KEY))).toBe(false)
    expect(spec.args.some((arg) => arg.includes(MASTER_KEY))).toBe(false)
  })

  it('does not mount or inject OPENCODE_CONFIG when tenant opencode.json is missing', () => {
    const root = makeTenantRoot()
    const spec = buildBwrapSpawnSpec(makeSpawnArgs(root))
    expect(spec.env.OPENCODE_CONFIG).toBeUndefined()
    expect(spec.args).not.toContain(SANDBOX_OPENCODE_CONFIG_PATH)
    expect(spec.args).not.toContain(WORKSPACE_OPENCODE_CONFIG_PATH)
    expect(spec.args).not.toContain(resolveTenantOpencodeConfigPath(root))
    expect(spec.args).not.toContain(SANDBOX_OPENCODE_CONFIG_DIR)
  })

  it('skips config mounts and injection in non-container mode', () => {
    const root = makeTenantRoot()
    writeTenantConfig(root)
    const winSpec = buildBwrapSpawnSpec({ ...makeSpawnArgs(root), platform: 'win32' })
    expect(winSpec.file).toBe('/usr/bin/opencode')
    expect(winSpec.env.OPENCODE_CONFIG).toBeUndefined()
    expect(winSpec.args).not.toContain(SANDBOX_OPENCODE_CONFIG_PATH)
    expect(winSpec.args).not.toContain(WORKSPACE_OPENCODE_CONFIG_PATH)

    const bwrapDisabledSpec = buildBwrapSpawnSpec(makeSpawnArgs(root, { bwrapEnabled: false }))
    expect(bwrapDisabledSpec.env.OPENCODE_CONFIG).toBeUndefined()

    const envArgs = {
      baseEnv: {},
      user: makeUser(7),
      config: makeConfig(root),
      seatDatabaseUrl: ''
    }
    expect(
      buildSandboxedChildEnv({ ...envArgs, inContainerPaths: false, pathExists: () => true })
        .OPENCODE_CONFIG
    ).toBeUndefined()
    expect(buildSandboxedChildEnv({ ...envArgs, pathExists: () => true }).OPENCODE_CONFIG).toBe(
      SANDBOX_OPENCODE_CONFIG_PATH
    )
    expect(
      buildSandboxedChildEnv({ ...envArgs, pathExists: () => false }).OPENCODE_CONFIG
    ).toBeUndefined()
  })
})

describe('bwrap tenant AGENTS.md mount', () => {
  const makeSpawnArgs = (
    root: string,
    configOverrides: Partial<RuntimeConfig> = {}
  ): Parameters<typeof buildBwrapSpawnSpec>[0] => ({
    program: '/usr/bin/opencode',
    programArgs: ['acp'],
    baseEnv: { PATH: '/usr/bin', ORCA_TENANT_AI_KEY: MASTER_KEY },
    user: makeUser(7),
    config: makeConfig(root, configOverrides),
    seatDatabaseUrl: '',
    platform: 'linux',
    enforceQuota: false
  })

  const writeTenantAgentsMd = (root: string): void => {
    mkdirSync(join(resolve(root), 'workspace'), { recursive: true })
    writeFileSync(resolveTenantAgentsMdPath(root), '# tenant agents')
  }

  it('mounts only the single tenant AGENTS.md file read-only after the workspace bind', () => {
    const root = makeTenantRoot()
    const resolvedRoot = resolve(root)
    writeTenantAgentsMd(root)
    const spec = buildBwrapSpawnSpec(makeSpawnArgs(root))
    const layout = userDirectoryLayout(root, 7)
    const tenantAgentsMdPath = resolveTenantAgentsMdPath(root)

    const workspaceBindIdx = indexOfSequence(spec.args, [
      '--bind',
      layout.workspaceDir,
      '/workspace'
    ])
    const agentsMdIdx = indexOfSequence(spec.args, [
      '--ro-bind',
      tenantAgentsMdPath,
      WORKSPACE_AGENTS_MD_PATH
    ])
    expect(workspaceBindIdx).toBeGreaterThanOrEqual(0)
    expect(agentsMdIdx).toBeGreaterThan(workspaceBindIdx)
    expect(spec.args.filter((arg) => arg === tenantAgentsMdPath)).toHaveLength(1)
    expect(spec.args).not.toContain(join(resolvedRoot, 'workspace'))

    for (const forbidden of [
      join(resolvedRoot, '.config'),
      join(resolvedRoot, '.config', 'orca'),
      join(resolvedRoot, 'auth_devices.json'),
      join(resolvedRoot, '.seat_creds')
    ]) {
      expect(spec.args).not.toContain(forbidden)
    }
    expect(spec.args.some((arg) => arg.includes(MASTER_KEY))).toBe(false)
  })

  it('skips the AGENTS.md mount when tenant workspace/AGENTS.md is missing', () => {
    const root = makeTenantRoot()
    const spec = buildBwrapSpawnSpec(makeSpawnArgs(root))
    expect(spec.args).not.toContain(WORKSPACE_AGENTS_MD_PATH)
    expect(spec.args).not.toContain(resolveTenantAgentsMdPath(root))
  })

  it('skips the AGENTS.md mount on non-linux platforms or when bwrap is disabled', () => {
    const root = makeTenantRoot()
    writeTenantAgentsMd(root)
    const winSpec = buildBwrapSpawnSpec({ ...makeSpawnArgs(root), platform: 'win32' })
    expect(winSpec.file).toBe('/usr/bin/opencode')
    expect(winSpec.args).not.toContain(WORKSPACE_AGENTS_MD_PATH)
    expect(winSpec.args).not.toContain(resolveTenantAgentsMdPath(root))

    const disabledSpec = buildBwrapSpawnSpec(makeSpawnArgs(root, { bwrapEnabled: false }))
    expect(disabledSpec.args).not.toContain(WORKSPACE_AGENTS_MD_PATH)
    expect(disabledSpec.args).not.toContain(resolveTenantAgentsMdPath(root))
  })
})
