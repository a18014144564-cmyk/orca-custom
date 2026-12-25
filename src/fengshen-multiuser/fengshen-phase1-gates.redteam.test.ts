import { spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ALL_RPC_METHODS } from '../main/runtime/rpc/methods/rpc-method-registry'
import { acpSharedServerSpec } from '../main/acp/shared-server/acp-shared-server-key'
import { codexSharedServerSpec } from '../main/codex/app-server/shared-servers/codex-shared-server-key'
import { spawnNativeDaemonPty } from '../main/daemon/pty-subprocess/native-pty-spawn'
import { spawnDaemonChildProcess } from '../main/daemon/launch/daemon-launched-child-spawn'
import { spawnUnifiedPty } from '../main/pty/rust-pty-host/pty-backend'
import { spawnNodePtyFallback } from '../main/pty/rust-pty-host/node-pty-fallback'
import { loadLocalPtyRuntimeSpawn } from '../main/providers/local-pty/local-pty-runtime-spawn'
import {
  ActiveUserRevalidator,
  DROP_FILTERED_FRAME,
  FORBIDDEN_MANAGED_METHOD_CODE,
  FengshenMultiUserController,
  MANAGED_RPC_POLICY_TABLE,
  ManagedCronJobGuard,
  SANDBOX_AI_PORT,
  applyFengshenSandboxToProviderSpec,
  assertManagedMultiUserForbidsHostShell,
  buildBwrapSpawnSpec,
  ensureUserDirectories,
  readMultiUserRuntimeConfig,
  registerFengshenChildProcess,
  runWithFengshenExecutionContext,
  signHmacHeaders,
  type FengshenUserContext
} from './index'

const HMAC_SECRET = 'phase1-isolation-gate-hmac-secret-0123456789'

const BOSS_USER: FengshenUserContext = {
  tenantId: '10000000-0000-0000-0000-000000000001',
  tenantSlug: 'phase1_co',
  userId: 10,
  username: 'boss_phase1',
  role: 'owner',
  roleCodes: ['boss'],
  isBoss: true,
  isSuperAdmin: false,
  scopeMode: 'unrestricted',
  allowedViews: ['fee_daily_bill', 'station_daily_operation'],
  scopeHash: 'hash_boss_10'
}

const STAFF_A: FengshenUserContext = {
  tenantId: '10000000-0000-0000-0000-000000000001',
  tenantSlug: 'phase1_co',
  userId: 42,
  username: 'staff_a',
  role: 'operator',
  roleCodes: ['station'],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: ['station_daily_operation'],
  scopeHash: 'hash_staff_42'
}

const STAFF_B: FengshenUserContext = {
  tenantId: '10000000-0000-0000-0000-000000000001',
  tenantSlug: 'phase1_co',
  userId: 99,
  username: 'staff_b',
  role: 'operator',
  roleCodes: ['station'],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'station_scoped',
  allowedViews: ['station_daily_operation'],
  scopeHash: 'hash_staff_99'
}

const tempDirs: string[] = []
function makeTempDir(prefix = 'orca-phase1-gates-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

const serversToClose: Server[] = []

afterEach(async () => {
  delete process.env.ORCA_MANAGED_MULTI_USER
  while (serversToClose.length > 0) {
    const srv = serversToClose.pop()!
    await new Promise<void>((resolveClose) => srv.close(() => resolveClose()))
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

/**
 * Audited non-provider / non-PTY child_process call sites in `src/main/**`.
 * Any NEW runtime `child_process` or `node-pty` call site added in `src/main/**` outside
 * the guarded provider/PTY entry points WILL FAIL CI until audited and either guarded or
 * explicitly classified here.
 */
const AUDITED_NON_PROVIDER_CHILD_PROCESS_FILES = new Set<string>([
  // Blocked by default-deny RPC whitelist (automations/hooks/browser/computer/emulator/git/plugins/ssh/wsl/accounts/mcp)
  'src/main/agent-hooks/installation/locking/managed-hook-owner-identity.ts',
  'src/main/ai-vault/scan-service/session-scanner-service-client-state.ts',
  'src/main/ai-vault/scan-service/session-scanner-service-spawn.ts',
  'src/main/antigravity/antigravity-chat-sign-in.ts',
  'src/main/backend/backend-ipc-port.ts',
  'src/main/browser/agent-browser/helper-process/agent-browser-bridge-execution.ts',
  'src/main/browser/agent-browser/helper-process/agent-browser-bridge-raw-process.ts',
  'src/main/browser/agent-browser/session-routing/agent-browser-bridge-state.ts',
  'src/main/browser/extensions/native-messaging/browser-extension-native-host-process.ts',
  'src/main/claude-accounts/sign-in/claude-login-process-termination.ts',
  'src/main/codex/app-server/codex-app-server-process-tree-kill.ts',
  'src/main/codex/history/shared-store/codex-thread-writer-locks.ts',
  'src/main/codex-accounts/service.ts',
  'src/main/computer/desktop-script/desktop-script-provider-bridge.ts',
  'src/main/computer/desktop-script/runtime-host/desktop-script-serve-channel.ts',
  'src/main/computer/macos-native/macos-native-provider-transport.ts',
  'src/main/computer/macos-permissions/macos-computer-use-permissions.ts',
  'src/main/computer/sidecar-transport/computer-sidecar-launch.ts',
  'src/main/daemon/endpoint/identity/daemon-process-identity-query.ts',
  'src/main/daemon/endpoint/identity/daemon-process-inspection.ts',
  'src/main/daemon/launch/daemon-launched-child.ts',
  'src/main/daemon/process-scopes/daemon-scope-death-watch.ts',
  'src/main/daemon/pty-subprocess/rust-pty-subprocess-meta.ts',
  'src/main/daemon/pty-subprocess/spawn-file-foreground-process.ts',
  'src/main/daemon/pty-subprocess/subprocess-handle.ts',
  'src/main/daemon/pty-subprocess/windows-conpty-warmup.ts',
  'src/main/emulator/android/android-avd-boot.ts',
  'src/main/emulator/serve-sim-helper-processes.ts',
  'src/main/emulator/serve-sim-runtime-materializer.ts',
  'src/main/emulator/simctl-simulator-devices.ts',
  'src/main/emulator/simulator-app-visibility.ts',
  'src/main/emulator/simulator-host-clipboard.ts',
  'src/main/external-editors/external-editor-launch.ts',
  'src/main/filesystem/local-volume-check.ts',
  'src/main/git/command-runner/git-stream-child-spawn.ts',
  'src/main/git/command-runner/host-routing/wsl-aware-spawn.ts',
  'src/main/git/command-runner/host-routing/wsl-git-read-environment.ts',
  'src/main/git/command-runner/process-capture/exec-file-capture-to-termination.ts',
  'src/main/git/command-runner/process-capture/exec-file-capture.ts',
  'src/main/git/command-runner/process-capture/spawn-command-capture.ts',
  'src/main/git/command-runner/process-capture/spawned-command-tree-kill.ts',
  'src/main/git/command-runner/process-capture/worker-exec-file.ts',
  'src/main/ipc/developer-permissions/developer-permissions.ts',
  'src/main/ipc/developer-permissions/local-network-connection-test.ts',
  'src/main/ipc/filesystem/watcher-process/child-lifecycle/parcel-watcher-child-launch.ts',
  'src/main/ipc/filesystem/watcher-process/supervision/parcel-watcher-host-subscriptions.ts',
  'src/main/ipc/filesystem/watchers/wsl-watcher-spawn.ts',
  'src/main/ipc/keyboard/macos-keyboard-input-source.ts',
  'src/main/ipc/keyboard/macos-keyboard-layout-snapshot.ts',
  'src/main/ipc/notifications/notification-authorization-status.ts',
  'src/main/ipc/ssh/plain-ssh-terminal-handlers.ts',
  'src/main/local-builds/local-build-candidate.ts',
  'src/main/macos-keychain/generic-password.ts',
  'src/main/macos-permissions/macos-tcc-prompt-watch.ts',
  'src/main/managed-server/install/orcad-local-host-transport.ts',
  'src/main/native-chat/transcript-filesystem/process/wsl-transcript-fs-process-spawn.ts',
  'src/main/network/macos-system-resolver-health.ts',
  'src/main/network/macos-tailscale-dns-diagnostic.ts',
  'src/main/pi/managed-extensions/agent-status/agent-status-wsl-curl-source.ts',
  'src/main/plugins/workers/parent-process/plugin-host-process.ts',
  'src/main/ports/port-scan-command-execution.ts',
  'src/main/power/macos-system-sleep-assertion.ts',
  'src/main/preflight/preflight-command-exec.ts',
  'src/main/provider-process/legacy-provider-child.ts',
  'src/main/provider-process/provider-child.ts',
  'src/main/provider-process/provider-process-supervisor.ts',
  'src/main/providers/foreground/windows/console-attached-processes.ts',
  'src/main/providers/local-pty/local-pty-executable-spawn.ts',
  'src/main/providers/local-pty/local-pty-session-activation.ts',
  'src/main/providers/local-pty/local-pty-session-operations.ts',
  'src/main/providers/working-directory/process-cwd.ts',
  'src/main/pty/process-retirement/pty-descendant-fresh-table.ts',
  'src/main/pty/process-retirement/windows-process-tree-kill.ts',
  'src/main/rate-limits/providers/gemini/gemini-cli-oauth-extractor.ts',
  'src/main/ripgrep/bundled-ripgrep-stop.ts',
  'src/main/runtime/rpc/server/pairing/network/windows-default-route-interfaces.ts',
  'src/main/runtime/rpc/server/pairing/network/windows-mobile-firewall.ts',
  'src/main/ssh/plain-ssh-terminal/plain-ssh-terminal-sessions.ts',
  'src/main/ssh/system-transport/file-transfer/system-ssh-file-transfer.ts',
  'src/main/ssh/system-transport/forwarding/system-ssh-dynamic-forward-process.ts',
  'src/main/ssh/system-transport/ssh-proxy-command.ts',
  'src/main/ssh/system-transport/system-ssh-command.ts',
  'src/main/ssh/system-transport/system-ssh-operation-lifecycle.ts',
  'src/main/startup/linux-display/ensure-virtual-display.ts',
  'src/main/startup/shell-environment/shell-probe-lifetime.ts',
  'src/main/window/desktop-integration/app-icon.ts',
  'src/main/workspaces/linked-paths/worktree-apfs-clone.ts',
  'src/main/wsl/discovery/wsl-console-running-distros.ts',
  'src/main/wsl/execution/wsl-command-channel.ts',
  'src/main/wsl/execution/wsl-command-loop.ts',
  'src/main/wsl/execution/wsl-ssh-upgrade-hold.ts'
])

/** Required direct guard entry points that MUST contain sandbox or host-shell block hooks. */
const REQUIRED_GUARDED_SPAWN_FILES = [
  {
    file: 'src/main/provider-process/provider-process-spawn.ts',
    guardToken: 'applyFengshenSandboxToProviderSpec'
  },
  {
    file: 'src/main/daemon/pty-subprocess/native-pty-spawn.ts',
    guardToken: 'assertManagedMultiUserForbidsHostShell'
  },
  {
    file: 'src/main/daemon/launch/daemon-launched-child-spawn.ts',
    guardToken: 'assertManagedMultiUserForbidsHostShell'
  },
  {
    file: 'src/main/pty/rust-pty-host/pty-backend.ts',
    guardToken: 'assertManagedMultiUserForbidsHostShell'
  },
  {
    file: 'src/main/pty/rust-pty-host/node-pty-fallback.ts',
    guardToken: 'assertManagedMultiUserForbidsHostShell'
  },
  {
    file: 'src/main/providers/local-pty/local-pty-provider.ts',
    guardToken: 'assertManagedMultiUserForbidsHostShell'
  },
  {
    file: 'src/main/providers/local-pty/local-pty-runtime-spawn.ts',
    guardToken: 'assertManagedMultiUserForbidsHostShell'
  },
  {
    file: 'src/main/runtime/rpc/methods/terminal/terminal-lifecycle-methods.ts',
    guardToken: 'assertManagedMultiUserForbidsHostShell'
  },
  {
    file: 'src/main/automations/dispatch/precheck-runner.ts',
    guardToken: 'assertManagedMultiUserForbidsHostShell'
  },
  {
    file: 'src/main/workspace-hooks/hooks.ts',
    guardToken: 'assertManagedMultiUserForbidsHostShell'
  }
] as const

describe('Phase 1 Isolation Gate Refactoring — Enumerative Red-Team & CI Contract Suite', () => {
  it('Contract #1: enumerates ALL official RPC methods from ALL_RPC_METHODS and enforces 100% default-deny whitelist', async () => {
    const tenantRoot = makeTempDir()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: true, scopeHash: STAFF_A.scopeHash })
    })
    controller.deviceStore.bindDevice({ deviceId: 'dev_a', userContext: STAFF_A })
    controller.deviceStore.bindDevice({ deviceId: 'dev_b', userContext: STAFF_B })
    controller.deviceStore.bindDevice({ deviceId: 'dev_boss', userContext: BOSS_USER })

    const registeredMethodNames = ALL_RPC_METHODS.map((m) => m.name)
    expect(registeredMethodNames.length).toBeGreaterThan(200)

    const forbiddenPrefixes = [
      'terminal.',
      'pty.',
      'terminalDaemon.',
      'repo.',
      'worktree.',
      'accounts.',
      'updater.',
      'browser.',
      'bots.',
      'botShare.',
      'sharedBots.',
      'share.',
      'orchestration.',
      'git.',
      'plugins.',
      'computer.',
      'mcpServers.',
      'ssh.'
    ]

    let deniedCount = 0
    let whitelistedCount = 0

    for (const method of registeredMethodNames) {
      const inWhitelist = Object.prototype.hasOwnProperty.call(MANAGED_RPC_POLICY_TABLE, method)
      if (!inWhitelist) {
        const decision = await controller.guardRpcRequestAsync({
          deviceId: 'dev_a',
          method,
          params: {}
        })
        expect(decision.ok, `Unlisted RPC method must be denied: ${method}`).toBe(false)
        if (!decision.ok) {
          expect(decision.code).toBe(FORBIDDEN_MANAGED_METHOD_CODE)
        }
        deniedCount += 1
      } else {
        whitelistedCount += 1
        // Forbidden dangerous prefixes must NEVER appear in the whitelist!
        for (const badPrefix of forbiddenPrefixes) {
          expect(
            method.startsWith(badPrefix),
            `Forbidden prefix ${badPrefix} must never be whitelisted (${method})`
          ).toBe(false)
        }
        expect(method).not.toBe('settings.update')
      }
    }

    expect(deniedCount).toBeGreaterThan(150)
    expect(whitelistedCount).toBeGreaterThan(20)

    // Verify whitelisted bootstrap, file, fengshen, and session_create methods succeed for authenticated user
    expect(
      (await controller.guardRpcRequestAsync({ deviceId: 'dev_a', method: 'status.get', params: {} }))
        .ok
    ).toBe(true)
    expect(
      (
        await controller.guardRpcRequestAsync({
          deviceId: 'dev_a',
          method: 'fengshen.modules.list',
          params: {}
        })
      ).ok
    ).toBe(true)

    // Unowned sessionId MUST be rejected fail-closed (no first-come-first-served claiming!)
    for (const sessionMethod of [
      'agentSession.ensure',
      'agentSession.history',
      'agentSession.send',
      'nativeChat.readSession'
    ]) {
      const unownedAttempt = await controller.guardRpcRequestAsync({
        deviceId: 'dev_a',
        method: sessionMethod,
        params:
          sessionMethod === 'agentSession.send'
            ? { envelope: { sessionId: 'unowned_victim_sess_999' } }
            : { sessionId: 'unowned_victim_sess_999' }
      })
      expect(unownedAttempt.ok, `Unowned session must be rejected on ${sessionMethod}`).toBe(false)
    }

    // Authoritative server-side binding via wrapManagedReply on agentSession.create
    const bindingA = controller.deviceStore.resolve('dev_a')!
    const bindingB = controller.deviceStore.resolve('dev_b')!
    const bindingBoss = controller.deviceStore.resolve('dev_boss')!
    const capturedReplies: string[] = []
    const wrappedCreateA = controller.wrapManagedReply('agentSession.create', bindingA, (r) =>
      capturedReplies.push(r)
    )
    wrappedCreateA(JSON.stringify({ id: '1', ok: true, result: { value: { sessionId: 'sess_a_1' } } }))
    const wrappedCreateB = controller.wrapManagedReply('agentSession.create', bindingB, () => {})
    wrappedCreateB(JSON.stringify({ id: '2', ok: true, result: { value: { sessionId: 'sess_b_1' } } }))
    const wrappedCreateBoss = controller.wrapManagedReply('agentSession.create', bindingBoss, () => {})
    wrappedCreateBoss(
      JSON.stringify({ id: '3', ok: true, result: { value: { sessionId: 'sess_boss_1' } } })
    )

    // Creator can access own session; colleague AND boss are denied!
    expect(
      (
        await controller.guardRpcRequestAsync({
          deviceId: 'dev_a',
          method: 'agentSession.history',
          params: { sessionId: 'sess_a_1' }
        })
      ).ok
    ).toBe(true)
    expect(
      (
        await controller.guardRpcRequestAsync({
          deviceId: 'dev_b',
          method: 'agentSession.history',
          params: { sessionId: 'sess_a_1' }
        })
      ).ok
    ).toBe(false)
    expect(
      (
        await controller.guardRpcRequestAsync({
          deviceId: 'dev_boss',
          method: 'agentSession.history',
          params: { sessionId: 'sess_a_1' }
        })
      ).ok
    ).toBe(false)

    // Server-side list filtering: employee A sees only A, employee B sees only B, boss sees ONLY boss!
    const rawVaultResult = {
      total: 4,
      sessions: [
        { sessionId: 'sess_a_1', title: 'Staff A secret' },
        { sessionId: 'sess_b_1', title: 'Staff B secret' },
        { sessionId: 'sess_boss_1', title: 'Boss secret' },
        { sessionId: 'sess_unowned', title: 'Orphan session' }
      ]
    }
    const filteredA = controller.filterRpcResult('aiVault.listSessions', rawVaultResult, STAFF_A) as {
      total: number
      sessions: Array<{ sessionId: string }>
    }
    expect(filteredA.sessions.map((s) => s.sessionId)).toEqual(['sess_a_1'])
    expect(filteredA.total).toBe(1)

    const filteredBoss = controller.filterRpcResult(
      'aiVault.listSessions',
      rawVaultResult,
      BOSS_USER
    ) as { total: number; sessions: Array<{ sessionId: string }> }
    expect(filteredBoss.sessions.map((s) => s.sessionId)).toEqual(['sess_boss_1'])
    expect(filteredBoss.total).toBe(1)

    // session.tabs.listAll strips terminal tabs and other users' tabs
    const rawTabs = {
      worktrees: [
        {
          worktree: 'id:wt1',
          tabs: [
            { id: 'agent-session:sess_a_1', kind: 'chat' },
            { id: 'agent-session:sess_b_1', kind: 'chat' },
            { id: 'term-1', kind: 'terminal', ptyId: 'pty_9' }
          ]
        }
      ]
    }
    const filteredTabsA = controller.filterRpcResult('session.tabs.listAll', rawTabs, STAFF_A) as {
      worktrees: Array<{ tabs: Array<{ id: string }> }>
    }
    expect(filteredTabsA.worktrees[0]!.tabs.map((t) => t.id)).toEqual(['agent-session:sess_a_1'])

    // Streaming status frame for another user's session is dropped completely
    expect(
      controller.filterRpcResult(
        'agentSession.subscribeStatus',
        { sessionId: 'sess_b_1', status: 'running' },
        STAFF_A
      )
    ).toBe(DROP_FILTERED_FRAME)
    expect(
      controller.filterRpcResult(
        'agentSession.subscribeStatus',
        { sessionId: 'sess_a_1', status: 'running' },
        STAFF_A
      )
    ).toEqual({ sessionId: 'sess_a_1', status: 'running' })
  })

  it('Contract #2: scans src/main/**/*.ts for ALL child_process / node-pty spawn sites and enforces guard coverage', () => {
    const repoRoot = resolve(__dirname, '../..')
    const mainDir = join(repoRoot, 'src', 'main')

    // 1. Every required provider / PTY / terminal / hook entry point MUST contain its guard token
    const guardedFileSet = new Set<string>()
    for (const req of REQUIRED_GUARDED_SPAWN_FILES) {
      const abs = join(repoRoot, req.file)
      expect(existsSync(abs), `Expected guarded file to exist: ${req.file}`).toBe(true)
      const content = readFileSync(abs, 'utf8')
      expect(
        content.includes(req.guardToken),
        `${req.file} MUST invoke ${req.guardToken}`
      ).toBe(true)
      guardedFileSet.add(req.file)
    }

    // 2. Recursively scan all non-test .ts files under src/main/ for runtime child_process / node-pty imports
    const foundRuntimeFiles: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name === '__tests__' || entry.name === '__fixtures__') {
            continue
          }
          walk(full)
        } else if (
          entry.isFile() &&
          entry.name.endsWith('.ts') &&
          !entry.name.endsWith('.test.ts') &&
          !entry.name.endsWith('.test-fixture.ts')
        ) {
          const txt = readFileSync(full, 'utf8')
          const nonTypeCp =
            /import\s+(?!type\b)[^;]*from\s+['"](?:node:)?child_process['"]|require\(['"](?:node:)?child_process['"]\)/.test(
              txt
            )
          const nonTypePty =
            /import\s+(?!type\b)[^;]*from\s+['"]node-pty['"]|import\(['"]node-pty['"]\)|require\(['"]node-pty['"]\)/.test(
              txt
            )
          if (nonTypeCp || nonTypePty) {
            foundRuntimeFiles.push(relative(repoRoot, full).replace(/\\/g, '/'))
          }
        }
      }
    }
    walk(mainDir)

    const unguardedOrUnaudited = foundRuntimeFiles.filter(
      (f) => !guardedFileSet.has(f) && !AUDITED_NON_PROVIDER_CHILD_PROCESS_FILES.has(f)
    )
    expect(
      unguardedOrUnaudited,
      `Unaudited child_process / node-pty files detected in src/main/: ${unguardedOrUnaudited.join(', ')}`
    ).toEqual([])
  })

  it('Task 2 (P0-2 & P0-3): fail-closed sandbox without ALS context, PTY block, and per-user shared-server pool isolation', async () => {
    process.env.ORCA_MANAGED_MULTI_USER = '1'

    // 1. Fail-closed provider spawn without ALS context
    expect(() =>
      applyFengshenSandboxToProviderSpec({
        program: '/usr/bin/opencode',
        args: ['run'],
        env: { PATH: '/usr/bin', ORCA_TENANT_AI_KEY: 'sk-master-must-not-leak' }
      })
    ).toThrow(/without authenticated user context/i)

    // 2. Host shell / PTY entry points MUST reject when ORCA_MANAGED_MULTI_USER=1
    expect(() => assertManagedMultiUserForbidsHostShell('test')).toThrow(/forbidden/i)
    await expect(
      spawnNativeDaemonPty({
        shellPath: '/bin/bash',
        shellArgs: [],
        spawnCwd: tmpdir(),
        env: {},
        cols: 80,
        rows: 24,
        windowsFallbackAttempts: []
      })
    ).rejects.toThrow(/forbidden/i)
    expect(() =>
      spawnDaemonChildProcess(
        {
          entryPath: '/tmp/a',
          forkEntryPath: '/tmp/a',
          userDataPath: tmpdir(),
          socketPath: '/tmp/s',
          tokenPath: '/tmp/t',
          pidPath: '/tmp/p',
          launchNonce: 'nonce',
          macosLoginSessionWatch: false
        },
        false
      )
    ).toThrow(/forbidden/i)
    await expect(spawnUnifiedPty('/bin/sh', [])).rejects.toThrow(/forbidden/i)
    await expect(spawnNodePtyFallback('/bin/sh', [], {})).rejects.toThrow(/forbidden/i)
    await expect(loadLocalPtyRuntimeSpawn()).rejects.toThrow(/forbidden/i)

    // 3. Shared provider server pool keys MUST partition by userId and fail-closed without ALS context
    const tenantRoot = makeTempDir()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })

    await expect(
      acpSharedServerSpec({
        launch: { command: '/usr/bin/opencode', args: ['serve'], cwd: tenantRoot, env: {} }
      })
    ).rejects.toThrow(/without authenticated user context/i)
    await expect(
      codexSharedServerSpec({ command: '/usr/bin/codex', args: ['app-server'], cwd: tenantRoot, env: {} }, [])
    ).rejects.toThrow(/without authenticated user context/i)

    const acpKeyA = await runWithFengshenExecutionContext(
      { user: STAFF_A, seatDatabaseUrl: '', deviceId: 'dev_a', config },
      () =>
        acpSharedServerSpec({
          launch: { command: '/usr/bin/opencode', args: ['serve'], cwd: tenantRoot, env: {} }
        })
    )
    const acpKeyB = await runWithFengshenExecutionContext(
      { user: STAFF_B, seatDatabaseUrl: '', deviceId: 'dev_b', config },
      () =>
        acpSharedServerSpec({
          launch: { command: '/usr/bin/opencode', args: ['serve'], cwd: tenantRoot, env: {} }
        })
    )
    expect(acpKeyA.key).not.toBe(acpKeyB.key)

    const codexKeyA = await runWithFengshenExecutionContext(
      { user: STAFF_A, seatDatabaseUrl: '', deviceId: 'dev_a', config },
      () =>
        codexSharedServerSpec(
          { command: '/usr/bin/codex', args: ['app-server'], cwd: tenantRoot, env: {} },
          []
        )
    )
    const codexKeyB = await runWithFengshenExecutionContext(
      { user: STAFF_B, seatDatabaseUrl: '', deviceId: 'dev_b', config },
      () =>
        codexSharedServerSpec(
          { command: '/usr/bin/codex', args: ['app-server'], cwd: tenantRoot, env: {} },
          []
        )
    )
    expect(codexKeyA.key).not.toBe(codexKeyB.key)
  })

  it('Task 3 (P0-4): mounts /run/orca-proxy strictly --ro-bind (never writable --bind) with --unshare-ipc and --unshare-uts', () => {
    const tenantRoot = makeTempDir()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET,
      ORCA_BWRAP_ENABLED: '1',
      ORCA_BWRAP_UNSHARE_NET: '1'
    })

    const spec = buildBwrapSpawnSpec({
      program: '/usr/bin/opencode',
      programArgs: ['--version'],
      baseEnv: { PATH: '/usr/bin:/bin' },
      user: STAFF_A,
      config,
      seatDatabaseUrl: 'postgresql://ro_phase1_u42:pw@127.0.0.1:5432/fs_db_p1',
      platform: 'linux',
      pathExists: () => true
    })

    expect(spec.args).toContain('--unshare-net')
    expect(spec.args).toContain('--unshare-pid')
    expect(spec.args).toContain('--unshare-ipc')
    expect(spec.args).toContain('--unshare-uts')

    const proxyTargetIdx = spec.args.indexOf('/run/orca-proxy')
    expect(proxyTargetIdx).toBeGreaterThanOrEqual(2)
    expect(spec.args[proxyTargetIdx - 2]).toBe('--ro-bind')

    // Assert NO writable --bind targets /run/orca-proxy anywhere in args
    for (let i = 0; i < spec.args.length - 2; i += 1) {
      if (spec.args[i] === '--bind') {
        expect(spec.args[i + 2]).not.toBe('/run/orca-proxy')
      }
    }
  })

  it('Task 4 (P1-1): realpathSync.native blocks symlink escapes to tenant.env and colleague files, and rewrites valid params in-place', () => {
    const tenantRoot = makeTempDir()
    const layoutA = ensureUserDirectories(tenantRoot, STAFF_A.userId)
    const layoutBoss = ensureUserDirectories(tenantRoot, BOSS_USER.userId)

    // Create secret files outside staff A's workspace
    const secretCfgDir = join(tenantRoot, '.config', 'orca')
    mkdirSync(secretCfgDir, { recursive: true })
    const tenantEnvFile = join(secretCfgDir, 'tenant.env')
    writeFileSync(tenantEnvFile, 'ORCA_TENANT_AI_KEY=sk-secret\n', 'utf8')

    const bossSecretFile = join(layoutBoss.workspaceDir, 'a.txt')
    writeFileSync(bossSecretFile, 'boss private financial sheet\n', 'utf8')

    const legitimateFile = join(layoutA.workspaceDir, 'notes.txt')
    writeFileSync(legitimateFile, 'staff A own notes\n', 'utf8')

    // Plant symlinks (file symlinks on POSIX/admin; directory junctions work unprivileged on Windows too!)
    const linkCfgDir = join(layoutA.workspaceDir, 'leak_cfg_dir')
    const linkBossDir = join(layoutA.workspaceDir, 'leak_boss_dir')
    symlinkSync(secretCfgDir, linkCfgDir, process.platform === 'win32' ? 'junction' : 'dir')
    symlinkSync(
      layoutBoss.workspaceDir,
      linkBossDir,
      process.platform === 'win32' ? 'junction' : 'dir'
    )

    const linkToEnv = join(layoutA.workspaceDir, 'leak_env')
    const linkToBoss = join(layoutA.workspaceDir, 'leak_boss')
    const linkDangling = join(layoutA.workspaceDir, 'leak_dangling')
    let fileSymlinkCreated = true
    try {
      symlinkSync(tenantEnvFile, linkToEnv)
      symlinkSync(bossSecretFile, linkToBoss)
      symlinkSync(join(secretCfgDir, 'does_not_exist_yet.env'), linkDangling)
    } catch {
      fileSymlinkCreated = false
    }

    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: true })
    })
    controller.deviceStore.bindDevice({ deviceId: 'dev_a', userContext: STAFF_A })

    // Valid relative path is allowed AND rewritten in-place to canonical absolute path
    const validParams: Record<string, unknown> = { relativePath: 'notes.txt' }
    const okRes = controller.guardRpcRequest({
      deviceId: 'dev_a',
      method: 'files.read',
      params: validParams
    })
    expect(okRes.ok).toBe(true)
    expect(validParams.relativePath).toBe(realpathSync.native(legitimateFile))

    // Directory symlink / junction escape MUST ALWAYS be tested and blocked (both Windows & Linux!)
    for (const escapePath of [
      'leak_cfg_dir/tenant.env',
      'leak_boss_dir/a.txt',
      'leak_cfg_dir/new_secret_not_yet_created.env'
    ]) {
      const readAttempt = controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'files.read',
        params: { relativePath: escapePath }
      })
      expect(readAttempt.ok, `Symlink/junction ${escapePath} read must be blocked`).toBe(false)
      if (!readAttempt.ok) {
        expect(readAttempt.code).toBe('forbidden_symlink_escape')
      }

      const writeAttempt = controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'files.write',
        params: { relativePath: escapePath, content: 'overwrite' }
      })
      expect(writeAttempt.ok, `Symlink/junction ${escapePath} write must be blocked`).toBe(false)
      if (!writeAttempt.ok) {
        expect(writeAttempt.code).toBe('forbidden_symlink_escape')
      }
    }

    if (fileSymlinkCreated) {
      for (const linkName of ['leak_env', 'leak_boss', 'leak_dangling']) {
        const readAttempt = controller.guardRpcRequest({
          deviceId: 'dev_a',
          method: 'files.read',
          params: { relativePath: linkName }
        })
        expect(readAttempt.ok, `File symlink ${linkName} read must be blocked`).toBe(false)
        if (!readAttempt.ok) {
          expect(readAttempt.code).toBe('forbidden_symlink_escape')
        }
      }
    }
  })

  it('Task 5 (P1-2 & P1-3): /internal/revoke-user revokes AI tokens, kills live child process, persists cron pause across restart, and revalidator fails closed', async () => {
    const tenantRoot = makeTempDir()

    // 1. ActiveUserRevalidator MUST fail-closed when fetcher throws and no cache exists
    const failClosedRevalidator = new ActiveUserRevalidator({
      ttlMs: 30_000,
      fetcher: async () => {
        throw new Error('ECONNREFUSED 127.0.0.1:6790')
      }
    })
    const check = await failClosedRevalidator.ensureActive(STAFF_A)
    expect(check.active).toBe(false)
    if (!check.active) {
      expect(check.reason).toBe('auth_gate_unreachable')
    }

    // 2. Startup fail-fast if authGateUrl is non-loopback and no custom fetcher injected
    const badCfg = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET,
      ORCA_AUTH_GATE_URL: 'https://evil.example.com',
      ORCA_BWRAP_ENABLED: '0'
    })
    const badController = new FengshenMultiUserController(badCfg)
    await expect(
      badController.start({
        getDeviceRegistry: () => null,
        getE2EEPublicKey: () => null,
        revokePairingDevice: () => {}
      })
    ).rejects.toThrow(/127\.0\.0\.1/)

    // 3. Full /internal/revoke-user end-to-end teardown verification
    const fakeUpstream = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ id: 'chatcmpl_ok', usage: { total_tokens: 10 } }))
    })
    await new Promise<void>((r) => fakeUpstream.listen(0, '127.0.0.1', () => r()))
    serversToClose.push(fakeUpstream)
    const upAddr = fakeUpstream.address()
    const upPort = typeof upAddr === 'object' && upAddr ? upAddr.port : 0

    let userActiveFlag = true
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET,
      ORCA_INTERNAL_PORT: '0',
      ORCA_TENANT_AI_KEY: 'sk-master-company-secret',
      ORCA_UPSTREAM_AI_BASE_URL: `http://127.0.0.1:${upPort}/v1`,
      ORCA_BWRAP_ENABLED: '0',
      ORCA_BWRAP_UNSHARE_NET: '0'
    })
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: userActiveFlag })
    })
    const internalPort = await controller.start({
      getDeviceRegistry: () => null,
      getE2EEPublicKey: () => null,
      revokePairingDevice: () => {},
      closeSocketsForDevices: () => {}
    })
    expect(internalPort).toBeGreaterThan(0)

    try {
      controller.deviceStore.bindDevice({ deviceId: 'dev_u42', userContext: STAFF_A })
      const tokenRec = controller.aiMeteringProxy.mintUserToken(STAFF_A)
      controller.cronGuard.registerJob({
        jobId: 'cron_u42_daily',
        ownerUserId: STAFF_A.userId,
        tenantId: STAFF_A.tenantId,
        cronExpr: '0 8 * * *'
      })

      // Before revoke: AI proxy accepts token & cron job is executable
      const preAi = await fetch(`${controller.aiMeteringProxy.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenRec.token}`
        },
        body: JSON.stringify({ model: 'test', messages: [] })
      })
      expect(preAi.status).toBe(200)
      expect(
        (await controller.cronGuard.canExecuteJob('cron_u42_daily', controller.revalidator)).allowed
      ).toBe(true)

      // Spawn a real child process tracked under STAFF_A via registerFengshenChildProcess
      const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], {
        stdio: 'ignore'
      })
      const sleeperExited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
        (resolveExit) => {
          sleeper.once('exit', (code, signal) => resolveExit({ code, signal }))
        }
      )
      await controller.runWithBinding(controller.deviceStore.resolve('dev_u42')!, async () => {
        registerFengshenChildProcess(sleeper, 60_000)
      })
      expect(controller.activeProcessesByUser.get(STAFF_A.userId)?.size).toBe(1)

      // Call HMAC-signed /internal/revoke-user
      userActiveFlag = false
      const body = Buffer.from(JSON.stringify({ userId: STAFF_A.userId, reason: 'offboarded' }))
      const headers = signHmacHeaders(HMAC_SECRET, 'POST', '/internal/revoke-user', body)
      const revResp = await fetch(`http://127.0.0.1:${internalPort}/internal/revoke-user`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body
      })
      expect(revResp.status).toBe(200)
      const revJson = (await revResp.json()) as {
        revokedProxyTokens: number
        pausedCronJobIds: string[]
        killedProcessCount: number
      }
      expect(revJson.revokedProxyTokens).toBeGreaterThanOrEqual(1)
      expect(revJson.pausedCronJobIds).toContain('cron_u42_daily')
      expect(revJson.killedProcessCount).toBe(1)

      // 1) Local AI metering proxy IMMEDIATELY rejects the old fs_local_* token with 401/403
      const postAi = await fetch(`${controller.aiMeteringProxy.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenRec.token}`
        },
        body: JSON.stringify({ model: 'test', messages: [] })
      })
      expect([401, 403]).toContain(postAi.status)

      // 2) Running child process terminated promptly
      const exitInfo = await sleeperExited
      expect(exitInfo.code !== 0 || exitInfo.signal !== null).toBe(true)

      // 3) Cron pause state survives orcad restart (new ManagedCronJobGuard instance from same tenantRoot)
      const reloadedCronGuard = new ManagedCronJobGuard(tenantRoot)
      expect(reloadedCronGuard.isUserPaused(STAFF_A.userId)).toBe(true)
      expect(reloadedCronGuard.getJob('cron_u42_daily')?.paused).toBe(true)
      const canRunAfterRestart = await reloadedCronGuard.canExecuteJob(
        'cron_u42_daily',
        new ActiveUserRevalidator({ fetcher: async () => ({ isActive: true }) })
      )
      expect(canRunAfterRestart.allowed).toBe(false)
    } finally {
      await controller.stop()
    }
  })

  it.skipIf(process.platform !== 'linux' || !existsSync('/usr/bin/bwrap'))(
    'Linux bwrap --ro-bind /run/orca-proxy: connect() through UDS bridge succeeds while unlink(/run/orca-proxy/ai-meter.sock) fails with EROFS',
    async () => {
      const tenantRoot = makeTempDir('orca-bwrap-roproxy-')
      const proxyDir = join(tenantRoot, '.proxy')
      mkdirSync(proxyDir, { recursive: true, mode: 0o700 })

      const fakeUpstream = createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, id: 'ro_proxy_check' }))
      })
      await new Promise<void>((r) => fakeUpstream.listen(0, '127.0.0.1', () => r()))
      serversToClose.push(fakeUpstream)
      const upAddr = fakeUpstream.address()
      const upPort = typeof upAddr === 'object' && upAddr ? upAddr.port : 0

      const bridgeDir = resolve(__dirname)
      const bridgeScript = join(bridgeDir, 'sandbox-uds-bridge.mjs')
      const config = readMultiUserRuntimeConfig({
        ORCA_MANAGED_MULTI_USER: '1',
        ORCA_TENANT_ROOT: tenantRoot,
        ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET,
        ORCA_INTERNAL_PORT: '0',
        ORCA_TENANT_AI_KEY: 'sk-master-ro-test',
        ORCA_UPSTREAM_AI_BASE_URL: `http://127.0.0.1:${upPort}/v1`,
        ORCA_BWRAP_ENABLED: '1',
        ORCA_BWRAP_UNSHARE_NET: '1',
        ORCA_SANDBOX_BRIDGE_DIR: bridgeDir,
        ORCA_SANDBOX_BRIDGE_SCRIPT: bridgeScript,
        ORCA_SANDBOX_NODE_BIN: process.execPath
      })
      const controller = new FengshenMultiUserController(config, {
        statusFetcher: async () => ({ isActive: true })
      })
      await controller.start({
        getDeviceRegistry: () => null,
        getE2EEPublicKey: () => null,
        revokePairingDevice: () => {}
      })
      try {
        const tokenRec = controller.aiMeteringProxy.mintUserToken(STAFF_A)
        const script = `
          const fs = require('node:fs');
          (async () => {
            let unlinkErr = null;
            try { fs.unlinkSync('/run/orca-proxy/ai-meter.sock'); } catch (e) { unlinkErr = e.code || String(e); }
            const r = await fetch('http://127.0.0.1:${SANDBOX_AI_PORT}/v1/chat/completions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ${tokenRec.token}' },
              body: JSON.stringify({ model: 'test', messages: [] })
            });
            console.log(JSON.stringify({ unlinkErr, aiStatus: r.status }));
          })();
        `
        const spec = buildBwrapSpawnSpec({
          program: process.execPath,
          programArgs: ['-e', script],
          baseEnv: { PATH: '/usr/local/bin:/usr/bin:/bin' },
          user: STAFF_A,
          config,
          seatDatabaseUrl: '',
          localAiProxyToken: tokenRec.token,
          proxySocketDir: proxyDir,
          platform: 'linux'
        })
        const out = spawnSync(spec.file, spec.args, {
          cwd: spec.cwd,
          env: spec.env,
          encoding: 'utf8',
          timeout: 15_000
        })
        expect(out.status).toBe(0)
        const parsed = JSON.parse(out.stdout.trim()) as { unlinkErr: string; aiStatus: number }
        expect(parsed.unlinkErr).toBe('EROFS')
        expect(parsed.aiStatus).toBe(200)
      } finally {
        await controller.stop()
      }
    }
  )
})
