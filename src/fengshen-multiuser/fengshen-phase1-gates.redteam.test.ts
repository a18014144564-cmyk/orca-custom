import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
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
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import { ALL_RPC_METHODS } from '../main/runtime/rpc/methods/rpc-method-registry'
import { acpSharedServerSpec } from '../main/acp/shared-server/acp-shared-server-key'
import { codexSharedServerSpec } from '../main/codex/app-server/shared-servers/codex-shared-server-key'
import { spawnNativeDaemonPty } from '../main/daemon/pty-subprocess/native-pty-spawn'
import { spawnDaemonChildProcess } from '../main/daemon/launch/daemon-launched-child-spawn'
import { spawnUnifiedPty } from '../main/pty/rust-pty-host/pty-backend'
import { spawnNodePtyFallback } from '../main/pty/rust-pty-host/node-pty-fallback'
import { loadLocalPtyRuntimeSpawn } from '../main/providers/local-pty/local-pty-runtime-spawn'
import { isSafeMobileRelativePath } from '../main/runtime/files/mobile-file-kind'
import { normalizeRuntimeRelativePath } from '../main/runtime/files/paths/runtime-relative-paths'
import { RuntimeFileReads } from '../main/runtime/files/file-reads'
import { resolveRuntimeAuthorizedPath } from '../main/runtime/files/chat-scratch-file-root'
import { RuntimeWorkspaceFileTargets } from '../main/runtime/workspaces/workspace-file-session-targets'
import { structuredAgentSessionCreateIntentFingerprint } from '../main/runtime/rpc/methods/structured-sessions/creation/structured-agent-session-create-intent'
import { createProviderSpawnSpec } from '../main/provider-process/provider-process-supervisor'
import { createSessionTabsTabDeltaEncoder } from '../shared/remote-runtime/session-graph/session-tabs-tab-delta'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../shared/workspace/identity/floating-workspace-id'
import { SESSION_TABS_TAB_DELTA_RUNTIME_CAPABILITY } from '../shared/remote-runtime/protocol/session-tabs-runtime-capabilities'
import { limitRuntimeRpcReplySize } from '../main/runtime/rpc/server/runtime-rpc-reply-size-limit'
import {
  RuntimeRpcStagedReplies,
  wrappedCallInPartsRequest
} from '../main/runtime/rpc/server/runtime-rpc-staged-replies'
import { REMOTE_RUNTIME_MAX_OUTBOUND_JSON_BYTES } from '../shared/remote-runtime/remote-runtime-memory-limits'
import { errorResponse, successResponse } from '../main/runtime/rpc/responses/rpc-response'
import type { RpcRequest, RpcResponse } from '../main/runtime/rpc/core'
import {
  CreateParams,
  SendParams
} from '../shared/rpc-contract/structured-agent-session/structured-agent-session-core-params'
import { ReadVisualImageParams } from '../shared/rpc-contract/structured-agent-session/agent-session-visual-params'
import {
  ActiveUserRevalidator,
  DROP_FILTERED_FRAME,
  DailyTokenQuotaGuard,
  FORBIDDEN_MANAGED_METHOD_CODE,
  FengshenMultiUserController,
  LocalAiMeteringProxy,
  MANAGED_RPC_POLICY_TABLE,
  ManagedCronJobGuard,
  SANDBOX_AI_PORT,
  applyFengshenSandboxToProviderSpec,
  assertManagedMultiUserForbidsHostShell,
  buildBwrapSpawnSpec,
  ensureUserDirectories,
  getActiveFengshenExecutionContext,
  readMultiUserRuntimeConfig,
  registerFengshenChildProcess,
  resolveManagedMultiUserAuthorizedRoot,
  runInFengshenOwnedSessionContextIfActive,
  runWithFengshenExecutionContext,
  signHmacHeaders,
  type FengshenUserContext,
  type TrackableProcessHandle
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

/** Required direct guard entry points that MUST contain sandbox, host-shell, or unix-socket hooks. */
const REQUIRED_GUARDED_ENTRY_FILES = [
  {
    file: 'src/main/provider-process/provider-process-spawn.ts',
    guardToken: 'applyFengshenSandboxToProviderSpec'
  },
  {
    file: 'src/main/provider-process/provider-process-spawn.ts',
    guardToken: 'registerFengshenChildProcess(child, timeoutMs)'
  },
  {
    file: 'src/main/native-chat/agent-session-wire/delivery/structured-agent-session-delivery-loop.ts',
    guardToken: 'runInFengshenOwnedSessionContextIfActive'
  },
  {
    file: 'src/main/runtime/rpc/server/runtime-rpc-request-admission.ts',
    guardToken: 'isManagedMultiUserActive'
  },
  {
    file: 'src/main/runtime/rpc/server/runtime-rpc-device-dispatch.ts',
    guardToken: 'device.transformReply'
  },
  {
    file: 'src/main/runtime/rpc/server/runtime-rpc-device-dispatch.ts',
    guardToken: 'SESSION_TABS_TAB_DELTA_RUNTIME_CAPABILITY'
  },
  {
    file: 'src/main/runtime/construction/runtime-file-command-state.ts',
    guardToken: 'resolveManagedMultiUserAuthorizedRoot'
  },
  {
    file: 'src/main/runtime/workspaces/workspace-file-session-targets.ts',
    guardToken: 'resolveManagedMultiUserAuthorizedRoot'
  },
  {
    file: 'src/main/runtime/files/chat-scratch-file-root.ts',
    guardToken: 'getManagedMultiUserAuthorizedExtraRoots'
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

describe('Phase 1 Isolation Gate Refactoring — Enumerative Red-Team & Official-Schema Contract Suite', () => {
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
      'ssh.',
      'nativeChat.',
      'agent.'
    ]

    const explicitlyRemovedMethods = [
      'files.readChatImage',
      'nativeChat.readSession',
      'nativeChat.subscribe',
      'agentSession.ensure',
      'agent.list',
      'agent.wait',
      'settings.update'
    ]
    for (const removed of explicitlyRemovedMethods) {
      expect(Object.prototype.hasOwnProperty.call(MANAGED_RPC_POLICY_TABLE, removed)).toBe(false)
    }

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
        for (const badPrefix of forbiddenPrefixes) {
          expect(
            method.startsWith(badPrefix),
            `Forbidden prefix ${badPrefix} must never be whitelisted (${method})`
          ).toBe(false)
        }
      }
    }

    expect(deniedCount).toBeGreaterThan(150)
    expect(whitelistedCount).toBeGreaterThan(20)

    // `agentSession.currentRequests` MUST be session_scoped (denies missing or unowned sessionId)
    expect(
      (
        await controller.guardRpcRequestAsync({
          deviceId: 'dev_a',
          method: 'agentSession.currentRequests',
          params: { sessionId: 'unowned_sess_1' }
        })
      ).ok
    ).toBe(false)
  })

  it('Step 1: aiVault.deleteSession allows own opencode2 sessions inside tenant .local/share/opencode; denies cross-user, non-opencode2, and path escapes', () => {
    const tenantRoot = makeTempDir()
    const opencodeDir = join(tenantRoot, '.local', 'share', 'opencode')
    mkdirSync(opencodeDir, { recursive: true })
    const dbPath = join(opencodeDir, 'opencode.db')
    writeFileSync(dbPath, 'opencode-db', 'utf8')
    const secretCfgDir = join(tenantRoot, '.config', 'orca')
    mkdirSync(secretCfgDir, { recursive: true })
    writeFileSync(join(secretCfgDir, 'auth_devices.json'), '{}', 'utf8')

    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: true })
    })
    controller.deviceStore.bindDevice({ deviceId: 'dev_a', userContext: STAFF_A })
    controller.ownershipStore.bindCreatedSession('sess_a_1', STAFF_A)
    controller.ownershipStore.bindCreatedSession('sess_boss_1', BOSS_USER)

    // Server-side list filter keeps the owned structured row AND binds the native `ses_xxx` id to STAFF_A
    const filteredVault = controller.filterRpcResult(
      'aiVault.listSessions',
      {
        total: 1,
        sessions: [
          {
            agent: 'opencode2',
            sessionId: 'ses_oc_a_1',
            filePath: dbPath,
            structuredSession: { sessionId: 'sess_a_1' }
          }
        ]
      },
      STAFF_A
    )
    expect(filteredVault).toEqual({
      total: 1,
      sessions: [expect.objectContaining({ sessionId: 'ses_oc_a_1' })]
    })
    expect(controller.ownershipStore.ownerOfSession('ses_oc_a_1')).toBe(STAFF_A.userId)

    // Own opencode2 session: plain db path AND `#ses_oc_a_1` suffix both pass
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'aiVault.deleteSession',
        params: { agent: 'opencode2', sessionId: 'ses_oc_a_1', filePath: dbPath }
      }).ok
    ).toBe(true)
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'aiVault.deleteSession',
        params: { agent: 'opencode2', sessionId: 'ses_oc_a_1', filePath: `${dbPath}#ses_oc_a_1` }
      }).ok
    ).toBe(true)

    // Boss-owned or unbound sessionIds are refused
    for (const sessionId of ['sess_boss_1', 'ses_unowned_1']) {
      expect(
        controller.guardRpcRequest({
          deviceId: 'dev_a',
          method: 'aiVault.deleteSession',
          params: { agent: 'opencode2', sessionId, filePath: dbPath }
        }).ok
      ).toBe(false)
    }

    // Non-opencode2 agents are refused even for an owned session
    for (const agent of ['claude', 'codex', 'antigravity']) {
      expect(
        controller.guardRpcRequest({
          deviceId: 'dev_a',
          method: 'aiVault.deleteSession',
          params: { agent, sessionId: 'ses_oc_a_1', filePath: dbPath }
        }).ok
      ).toBe(false)
    }

    // Out-of-scope paths and mismatched `#sid` suffix are refused
    for (const filePath of [
      join(tenantRoot, '.config', 'orca', 'auth_devices.json'),
      join(tenantRoot, '..', 'other', '.local', 'share', 'opencode', 'opencode.db'),
      `${dbPath}#ses_other`
    ]) {
      expect(
        controller.guardRpcRequest({
          deviceId: 'dev_a',
          method: 'aiVault.deleteSession',
          params: { agent: 'opencode2', sessionId: 'ses_oc_a_1', filePath }
        }).ok
      ).toBe(false)
    }
  })

  it('Step 1b: aiVault.deleteSession allows own native opencode rows and own #orca-journal projections; denies cross-user journal hijack, forged/traversal/symlink escapes, and non-opencode agents', () => {
    const tenantRoot = makeTempDir()
    const opencodeDir = join(tenantRoot, '.local', 'share', 'opencode')
    mkdirSync(opencodeDir, { recursive: true })
    const dbPath = join(opencodeDir, 'opencode.db')
    writeFileSync(dbPath, 'opencode-db', 'utf8')
    const orcaDataDir = join(tenantRoot, '.orca-data')
    mkdirSync(orcaDataDir, { recursive: true })
    const journalDb = join(orcaDataDir, 'agent-session-domain.db')
    writeFileSync(journalDb, 'journal-db', 'utf8')
    const secretCfgDir = join(tenantRoot, '.config', 'orca')
    mkdirSync(secretCfgDir, { recursive: true })
    writeFileSync(join(secretCfgDir, 'auth_devices.json'), '{}', 'utf8')

    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: true })
    })
    controller.deviceStore.bindDevice({ deviceId: 'dev_a', userContext: STAFF_A })
    controller.ownershipStore.bindCreatedSession('sess_a_1', STAFF_A)
    controller.ownershipStore.bindCreatedSession('sess_boss_1', BOSS_USER)

    // Server-side list filter binds the native `ses_oc_a_1` id to STAFF_A (agent opencode)
    controller.filterRpcResult(
      'aiVault.listSessions',
      {
        total: 1,
        sessions: [
          {
            agent: 'opencode',
            sessionId: 'ses_oc_a_1',
            filePath: dbPath,
            structuredSession: { sessionId: 'sess_a_1' }
          }
        ]
      },
      STAFF_A
    )
    expect(controller.ownershipStore.ownerOfSession('ses_oc_a_1')).toBe(STAFF_A.userId)

    // 1. Own native opencode session: plain db path AND `#ses_oc_a_1` suffix both pass
    for (const filePath of [dbPath, `${dbPath}#ses_oc_a_1`]) {
      expect(
        controller.guardRpcRequest({
          deviceId: 'dev_a',
          method: 'aiVault.deleteSession',
          params: { agent: 'opencode', sessionId: 'ses_oc_a_1', filePath }
        }).ok
      ).toBe(true)
    }

    // 2. Own `#orca-journal:<uuid>` projection passes with either the native or structured sessionId
    for (const sessionId of ['ses_oc_a_1', 'sess_a_1']) {
      expect(
        controller.guardRpcRequest({
          deviceId: 'dev_a',
          method: 'aiVault.deleteSession',
          params: {
            agent: 'opencode',
            sessionId,
            filePath: `${journalDb}#orca-journal:sess_a_1`
          }
        }).ok
      ).toBe(true)
    }

    // 3. Cross-user hijack: own sessionId but Boss-owned journal uuid -> forbidden
    const crossUserDecision = controller.guardRpcRequest({
      deviceId: 'dev_a',
      method: 'aiVault.deleteSession',
      params: {
        agent: 'opencode',
        sessionId: 'ses_oc_a_1',
        filePath: `${journalDb}#orca-journal:sess_boss_1`
      }
    })
    expect(crossUserDecision.ok).toBe(false)
    if (!crossUserDecision.ok) {
      expect(crossUserDecision.code).toMatch(/forbidden/)
    }

    // 4. Forged db basename and `..` traversal out of the journal root -> path escape refused
    for (const filePath of [
      `${join(orcaDataDir, 'other.db')}#orca-journal:sess_a_1`,
      `${join(tenantRoot, '.orca-data', '..', '.config', 'orca', 'auth_devices.json')}#orca-journal:sess_a_1`
    ]) {
      const escapeDecision = controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'aiVault.deleteSession',
        params: { agent: 'opencode', sessionId: 'ses_oc_a_1', filePath }
      })
      expect(escapeDecision.ok).toBe(false)
      if (!escapeDecision.ok) {
        expect(escapeDecision.code).toMatch(/forbidden|escape|path/)
      }
    }

    // 4b. Symlinked journal DB pointing outside the tenant root -> path escape refused
    //     (skipped when the platform disallows creating file symlinks, e.g. Windows without privilege)
    const linkTenantRoot = makeTempDir('orca-phase1-symlink-')
    const linkOrcaDataDir = join(linkTenantRoot, '.orca-data')
    mkdirSync(linkOrcaDataDir, { recursive: true })
    const outsideDir = makeTempDir('orca-phase1-outside-')
    const outsideDb = join(outsideDir, 'agent-session-domain.db')
    writeFileSync(outsideDb, 'outside-db', 'utf8')
    const linkDb = join(linkOrcaDataDir, 'agent-session-domain.db')
    let symlinkCreated = false
    try {
      symlinkSync(outsideDb, linkDb, 'file')
      symlinkCreated = true
    } catch {
      symlinkCreated = false
    }
    if (symlinkCreated) {
      const linkConfig = readMultiUserRuntimeConfig({
        ORCA_MANAGED_MULTI_USER: '1',
        ORCA_TENANT_ROOT: linkTenantRoot,
        ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
      })
      const linkController = new FengshenMultiUserController(linkConfig, {
        statusFetcher: async () => ({ isActive: true })
      })
      linkController.deviceStore.bindDevice({ deviceId: 'dev_a', userContext: STAFF_A })
      linkController.ownershipStore.bindCreatedSession('sess_a_1', STAFF_A)
      const symlinkDecision = linkController.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'aiVault.deleteSession',
        params: {
          agent: 'opencode',
          sessionId: 'sess_a_1',
          filePath: `${linkDb}#orca-journal:sess_a_1`
        }
      })
      expect(symlinkDecision.ok).toBe(false)
      if (!symlinkDecision.ok) {
        expect(symlinkDecision.code).toMatch(/forbidden|escape|path/)
      }
    }

    // 5. Non-opencode/opencode2 agents are refused even for an owned session
    for (const agent of ['claude', 'codex', 'devin']) {
      const agentDecision = controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'aiVault.deleteSession',
        params: { agent, sessionId: 'ses_oc_a_1', filePath: dbPath }
      })
      expect(agentDecision.ok).toBe(false)
      if (!agentDecision.ok) {
        expect(agentDecision.code).toMatch(/forbidden/)
      }
    }
  })

  it('P0-1: rpc.callInParts unwraps inner terminal.create (rejected) AND filters oversize aiVault.listSessions BEFORE stagedReplies caches it', async () => {
    const tenantRoot = makeTempDir()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: true })
    })
    controller.deviceStore.bindDevice({ deviceId: 'dev_a', userContext: STAFF_A })
    controller.deviceStore.bindDevice({ deviceId: 'dev_b', userContext: STAFF_B })
    controller.ownershipStore.bindCreatedSession('sess_a_1', STAFF_A)
    controller.ownershipStore.bindCreatedSession('sess_b_1', STAFF_B)
    controller.ownershipStore.bindCreatedSession('sess_boss_1', BOSS_USER)

    // 1. `rpc.callInParts` wrapping forbidden `terminal.create` MUST be rejected after unwrap
    const evilOuter: RpcRequest = {
      id: 'req-evil',
      authToken: '',
      method: 'rpc.callInParts',
      params: { method: 'terminal.create', params: { worktree: 'default' } }
    }
    const unwrappedEvil = wrappedCallInPartsRequest(evilOuter)
    expect(unwrappedEvil).not.toBeNull()
    expect(unwrappedEvil).not.toBe('invalid')
    if (unwrappedEvil && unwrappedEvil !== 'invalid') {
      const guardEvil = controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: unwrappedEvil.method,
        params: unwrappedEvil.params
      })
      expect(guardEvil.ok).toBe(false)
      if (!guardEvil.ok) {
        expect(guardEvil.code).toBe(FORBIDDEN_MANAGED_METHOD_CODE)
      }
    }

    // 2. Oversize (>3 MiB) `aiVault.listSessions` through `rpc.callInParts` -> `transformManagedRpcResponse`
    //    MUST run BEFORE `limitRuntimeRpcReplySize` / `RuntimeRpcStagedReplies`, so `rpc.readStagedReply`
    //    NEVER sees Staff B or Boss data!
    const stagedReplies = new RuntimeRpcStagedReplies(() => 'rt-test')
    const listOuter: RpcRequest = {
      id: 'req-big-list',
      authToken: '',
      method: 'rpc.callInParts',
      params: { method: 'aiVault.listSessions', params: {} }
    }
    const unwrappedList = wrappedCallInPartsRequest(listOuter)
    expect(unwrappedList && unwrappedList !== 'invalid').toBe(true)
    const guardList = controller.guardRpcRequest({
      deviceId: 'dev_a',
      method: (unwrappedList as RpcRequest).method,
      params: (unwrappedList as RpcRequest).params
    })
    expect(guardList.ok).toBe(true)
    const bindingA = guardList.ok ? guardList.binding : null
    expect(bindingA).not.toBeNull()

    const admitted = stagedReplies.admit(listOuter, JSON.stringify(listOuter), 'dev_a', () => {})
    expect(admitted).not.toBeNull()

    const replies: string[] = []
    const boundedReply = limitRuntimeRpcReplySize(
      admitted!.request.id,
      (frame) => replies.push(frame),
      (id, code, message) => errorResponse(id, { runtimeId: 'rt-test' }, code, message),
      admitted!.stager(undefined, false, undefined, undefined)
    )

    // Construct >4 MiB raw response (exceeds REMOTE_RUNTIME_MAX_OUTBOUND_JSON_BYTES) containing Staff A, Staff B, and Boss secrets
    const bigPadA = 'A'.repeat(REMOTE_RUNTIME_MAX_OUTBOUND_JSON_BYTES + 4096)
    const rawResponse: RpcResponse = successResponse(
      admitted!.request.id,
      { runtimeId: 'rt-test' },
      {
        total: 3,
        sessions: [
          { sessionId: 'sess_a_1', title: `STAFF_A_OWN_${bigPadA}` },
          { sessionId: 'sess_b_1', title: 'STAFF_B_SECRET_PAYROLL' },
          { sessionId: 'sess_boss_1', title: 'BOSS_SECRET_LEDGER' }
        ]
      }
    )

    // Exact dispatchForDevice sendReply sequence: transform BEFORE limitRuntimeRpcReplySize/stager
    const transformed = controller.transformManagedRpcResponse(
      admitted!.request.method,
      bindingA!,
      rawResponse
    )
    expect(transformed).not.toBeNull()
    boundedReply(JSON.stringify(transformed))

    expect(replies).toHaveLength(1)
    const stagedNotice = JSON.parse(replies[0]!) as {
      ok: false
      error: { code: string; data: { replyId: string; length: number } }
    }
    expect(stagedNotice.ok).toBe(false)
    expect(stagedNotice.error.code).toBe('reply_in_parts')
    const { replyId, length } = stagedNotice.error.data

    // Colleague `dev_b` trying to read `dev_a`'s staged reply -> not_found!
    const bReplies: string[] = []
    stagedReplies.admit(
      { id: 'r-b', authToken: '', method: 'rpc.readStagedReply', params: { replyId, offset: 0 } },
      '',
      'dev_b',
      (r) => bReplies.push(r)
    )
    expect(JSON.parse(bReplies[0]!).ok).toBe(false)

    // Owner `dev_a` reassembles all parts -> contains ONLY Staff A's session, ZERO Staff B / Boss data!
    let fullText = ''
    let offset = 0
    while (offset < length) {
      const partReplies: string[] = []
      stagedReplies.admit(
        {
          id: `r-${offset}`,
          authToken: '',
          method: 'rpc.readStagedReply',
          params: { replyId, offset }
        },
        '',
        'dev_a',
        (r) => partReplies.push(r)
      )
      const partObj = JSON.parse(partReplies[0]!) as { ok: true; result: { text: string } }
      expect(partObj.ok).toBe(true)
      fullText += partObj.result.text
      offset += partObj.result.text.length
    }
    expect(fullText).toContain('STAFF_A_OWN_')
    expect(fullText).not.toContain('STAFF_B_SECRET_PAYROLL')
    expect(fullText).not.toContain('BOSS_SECRET_LEDGER')
  })

  it('P0-2 & P1-1: files.* rewritten params pass real isSafeMobileRelativePath & normalizeRuntimeRelativePath, block symlink escapes & misclassified subdirs, and lock down agentSession.readVisualImage', () => {
    const tenantRoot = makeTempDir()
    const layoutA = ensureUserDirectories(tenantRoot, STAFF_A.userId)
    const layoutBoss = ensureUserDirectories(tenantRoot, BOSS_USER.userId)

    const secretCfgDir = join(tenantRoot, '.config', 'orca')
    mkdirSync(secretCfgDir, { recursive: true })
    const tenantEnvFile = join(secretCfgDir, 'tenant.env')
    writeFileSync(tenantEnvFile, 'ORCA_TENANT_AI_KEY=sk-secret\n', 'utf8')

    const bossSecretFile = join(layoutBoss.workspaceDir, 'boss_chart.png')
    writeFileSync(bossSecretFile, 'PNG_BOSS_SECRET', 'utf8')

    // Legitimate private file AND a private subdir named `sub/company_shared_files/a.txt`!
    mkdirSync(join(layoutA.workspaceDir, 'sub', 'company_shared_files'), { recursive: true })
    const trickyPrivateFile = join(layoutA.workspaceDir, 'sub', 'company_shared_files', 'a.txt')
    writeFileSync(trickyPrivateFile, 'private note inside subdir', 'utf8')
    writeFileSync(join(layoutA.workspaceDir, 'notes.txt'), 'notes', 'utf8')
    writeFileSync(join(layoutA.companySharedDir, 'sop.md'), 'company sop', 'utf8')

    // Symlink / directory junction escapes
    const linkCfgDir = join(layoutA.workspaceDir, 'leak_cfg_dir')
    const linkBossDir = join(layoutA.workspaceDir, 'leak_boss_dir')
    symlinkSync(secretCfgDir, linkCfgDir, process.platform === 'win32' ? 'junction' : 'dir')
    symlinkSync(
      layoutBoss.workspaceDir,
      linkBossDir,
      process.platform === 'win32' ? 'junction' : 'dir'
    )

    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: true })
    })
    controller.deviceStore.bindDevice({ deviceId: 'dev_a', userContext: STAFF_A })
    controller.deviceStore.bindDevice({ deviceId: 'dev_boss', userContext: BOSS_USER })
    controller.ownershipStore.bindCreatedSession('sess_a_1', STAFF_A)

    // 1. Official contract validation: rewritten `relativePath` passes BOTH `isSafeMobileRelativePath` & `normalizeRuntimeRelativePath`!
    const canonicalWsA = realpathSync.native(layoutA.workspaceDir)
    const canonicalShared = realpathSync.native(layoutA.companySharedDir)

    const readParams: Record<string, unknown> = {
      worktree: 'id:evil_boss_wt',
      relativePath: 'notes.txt'
    }
    expect(
      controller.guardRpcRequest({ deviceId: 'dev_a', method: 'files.read', params: readParams }).ok
    ).toBe(true)
    expect(readParams.worktree).toBe(`path:${canonicalWsA}`)
    expect(readParams.relativePath).toBe('notes.txt')
    expect(isSafeMobileRelativePath(String(readParams.relativePath))).toBe(true)
    expect(normalizeRuntimeRelativePath(String(readParams.relativePath))).toBe('notes.txt')

    // 2. Private subdir named `sub/company_shared_files/a.txt` MUST stay in workspace (NOT misrouted to company_shared_files!)
    const trickyWriteParams: Record<string, unknown> = {
      worktree: 'default',
      relativePath: 'sub/company_shared_files/a.txt',
      content: 'staff can edit own private subdir'
    }
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'files.write',
        params: trickyWriteParams
      }).ok
    ).toBe(true)
    expect(trickyWriteParams.worktree).toBe(`path:${canonicalWsA}`)
    expect(trickyWriteParams.relativePath).toBe('sub/company_shared_files/a.txt')
    expect(isSafeMobileRelativePath(String(trickyWriteParams.relativePath))).toBe(true)

    // 3. Explicit `company_shared_files/sop.md`: staff can read, staff CANNOT write, boss CAN write
    const sharedRead: Record<string, unknown> = { relativePath: 'company_shared_files/sop.md' }
    expect(
      controller.guardRpcRequest({ deviceId: 'dev_a', method: 'files.read', params: sharedRead }).ok
    ).toBe(true)
    expect(sharedRead.worktree).toBe(`path:${canonicalShared}`)
    expect(sharedRead.relativePath).toBe('sop.md')
    expect(isSafeMobileRelativePath(String(sharedRead.relativePath))).toBe(true)

    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'files.write',
        params: { relativePath: 'company_shared_files/sop.md', content: 'hack' }
      }).ok
    ).toBe(false)
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_boss',
        method: 'files.write',
        params: { relativePath: 'company_shared_files/sop.md', content: 'boss update' }
      }).ok
    ).toBe(true)

    // 4. `files.copy` and `files.rename` rewrite cleanly and forbid staff touching `company_shared_files` as write target
    const copyParams: Record<string, unknown> = {
      sourceRelativePath: 'notes.txt',
      destinationRelativePath: 'sub/notes_copy.txt'
    }
    expect(
      controller.guardRpcRequest({ deviceId: 'dev_a', method: 'files.copy', params: copyParams }).ok
    ).toBe(true)
    expect(normalizeRuntimeRelativePath(String(copyParams.sourceRelativePath))).toBe('notes.txt')
    expect(normalizeRuntimeRelativePath(String(copyParams.destinationRelativePath))).toBe(
      'sub/notes_copy.txt'
    )

    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'files.rename',
        params: {
          oldRelativePath: 'company_shared_files/sop.md',
          newRelativePath: 'company_shared_files/hijacked.md'
        }
      }).ok
    ).toBe(false)

    // 5. Symlink / junction escape blocked with `forbidden_symlink_escape`
    for (const escapePath of [
      'leak_cfg_dir/tenant.env',
      'leak_boss_dir/boss_chart.png',
      'leak_cfg_dir/not_yet_created.env'
    ]) {
      const r = controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'files.read',
        params: { relativePath: escapePath }
      })
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.code).toBe('forbidden_symlink_escape')
      }
    }

    // 6. `agentSession.readVisualImage`: validates official `ReadVisualImageParams` and blocks host/boss image reads!
    const validVisual = ReadVisualImageParams.parse({ sessionId: 'sess_a_1', src: 'chart.png' })
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.readVisualImage',
        params: validVisual
      }).ok
    ).toBe(true)

    const bossPathVisual = ReadVisualImageParams.parse({
      sessionId: 'sess_a_1',
      src: bossSecretFile
    })
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.readVisualImage',
        params: bossPathVisual
      }).ok
    ).toBe(false)

    const bossFileUrlVisual = ReadVisualImageParams.parse({
      sessionId: 'sess_a_1',
      src: pathToFileURL(bossSecretFile).href
    })
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.readVisualImage',
        params: bossFileUrlVisual
      }).ok
    ).toBe(false)

    const scratchFolderVisual = ReadVisualImageParams.parse({
      scratchFolder: `path:${layoutBoss.workspaceDir}`,
      src: 'boss_chart.png'
    })
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.readVisualImage',
        params: scratchFolderVisual
      }).ok
    ).toBe(false)
  })

  it('P0-4 & P0-7: list_filtered matches exact official schemas (snapshots/tabsDelta, titles array, nested session/completion/prompt, clientEvents, settings/ui redaction) and fails closed on unknown shapes', () => {
    const tenantRoot = makeTempDir()
    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: true })
    })
    controller.ownershipStore.bindCreatedSession('sess_a_1', STAFF_A)
    controller.ownershipStore.bindCreatedSession('sess_boss_1', BOSS_USER)

    // 1. `session.tabs.listAll` real `{ snapshots: RuntimeMobileSessionTabsResult[] }`
    const listAllRaw = {
      authoritative: true,
      snapshots: [
        {
          worktree: 'id:wt1',
          activeTabId: 'agent-session:sess_boss_1',
          tabs: [
            {
              type: 'agent-session',
              id: 'agent-session:sess_a_1',
              sessionId: 'sess_a_1',
              title: 'A Chat'
            },
            {
              type: 'agent-session',
              id: 'agent-session:sess_boss_1',
              sessionId: 'sess_boss_1',
              title: 'Boss Chat'
            },
            { type: 'terminal', id: 'term-1', ptyId: 'pty-9', title: 'bash' }
          ]
        }
      ]
    }
    const listAllFiltered = controller.filterRpcResult(
      'session.tabs.listAll',
      listAllRaw,
      STAFF_A
    ) as {
      snapshots: Array<{ activeTabId: string | null; tabs: Array<{ sessionId: string }> }>
    }
    expect(listAllFiltered.snapshots[0]!.tabs.map((t) => t.sessionId)).toEqual(['sess_a_1'])
    expect(listAllFiltered.snapshots[0]!.activeTabId).toBeNull()

    // 2. `session.tabs.subscribeAll` real `{ type: 'updated', worktree, tabsDelta: { baseRevision, tabs } }`
    const tabsDeltaRaw = {
      type: 'updated',
      worktree: 'id:wt1',
      tabsRevision: 2,
      tabsDelta: {
        baseRevision: 1,
        tabs: [
          0, // numeric ref to unfiltered server index MUST be dropped
          {
            type: 'agent-session',
            id: 'agent-session:sess_a_1',
            sessionId: 'sess_a_1',
            title: 'A'
          },
          {
            type: 'agent-session',
            id: 'agent-session:sess_boss_1',
            sessionId: 'sess_boss_1',
            title: 'Boss'
          }
        ]
      }
    }
    const deltaFiltered = controller.filterRpcResult(
      'session.tabs.subscribeAll',
      tabsDeltaRaw,
      STAFF_A
    ) as {
      tabsDelta: { tabs: Array<{ sessionId: string }> }
    }
    expect(deltaFiltered.tabsDelta.tabs.map((t) => t.sessionId)).toEqual(['sess_a_1'])

    // 3. `aiVault.resolveSessionTitles` real `{ titles: AiVaultSessionTitle[] }` (Array, NOT Record!)
    const titlesRaw = {
      titles: [
        { agent: 'claude', sessionId: 'sess_a_1', title: 'My Sales' },
        { agent: 'claude', sessionId: 'sess_boss_1', title: 'Boss Secret Payroll' }
      ]
    }
    const titlesFiltered = controller.filterRpcResult(
      'aiVault.resolveSessionTitles',
      titlesRaw,
      STAFF_A
    ) as {
      titles: Array<{ sessionId: string; title: string }>
    }
    expect(titlesFiltered.titles).toEqual([
      { agent: 'claude', sessionId: 'sess_a_1', title: 'My Sales' }
    ])

    // `aiVault.resolveSessionTitles` rejects `transcriptPath` in params
    controller.deviceStore.bindDevice({ deviceId: 'dev_a', userContext: STAFF_A })
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'aiVault.resolveSessionTitles',
        params: {
          requests: [
            { agent: 'claude', sessionId: 'sess_a_1', transcriptPath: '/home/p/boss.jsonl' }
          ]
        }
      }).ok
    ).toBe(false)

    // 4. `agentSession.subscribeStatus` exact official stream frames
    expect(
      controller.filterRpcResult(
        'agentSession.subscribeStatus',
        {
          type: 'status',
          session: {
            sessionId: 'sess_boss_1',
            latestPrompt: '给我看全公司利润',
            lastAssistantMessage: '净利润 800 万'
          }
        },
        STAFF_A
      )
    ).toBe(DROP_FILTERED_FRAME)

    const statusSnapFiltered = controller.filterRpcResult(
      'agentSession.subscribeStatus',
      {
        type: 'snapshot',
        sessions: [
          { sessionId: 'sess_a_1', latestPrompt: 'A' },
          { sessionId: 'sess_boss_1', latestPrompt: 'BOSS' }
        ],
        conversationNames: [
          { sessionId: 'sess_a_1', name: 'A Name' },
          { sessionId: 'sess_boss_1', name: 'Boss Name' }
        ],
        namingActiveSessionIds: ['sess_a_1', 'sess_boss_1']
      },
      STAFF_A
    ) as {
      sessions: Array<{ sessionId: string }>
      conversationNames: Array<{ sessionId: string }>
      namingActiveSessionIds: string[]
    }
    expect(statusSnapFiltered.sessions.map((s) => s.sessionId)).toEqual(['sess_a_1'])
    expect(statusSnapFiltered.conversationNames.map((c) => c.sessionId)).toEqual(['sess_a_1'])
    expect(statusSnapFiltered.namingActiveSessionIds).toEqual(['sess_a_1'])

    expect(
      controller.filterRpcResult(
        'agentSession.subscribeStatus',
        { type: 'removed', sessionIds: ['sess_boss_1'] },
        STAFF_A
      )
    ).toBe(DROP_FILTERED_FRAME)

    // 5. `agentSession.subscribeTurnCompletions` exact official nested `{ completion: { sessionId } }` & `{ prompt: { sessionId } }`
    expect(
      controller.filterRpcResult(
        'agentSession.subscribeTurnCompletions',
        { type: 'completion', completion: { sessionId: 'sess_boss_1', turnId: 't1' } },
        STAFF_A
      )
    ).toBe(DROP_FILTERED_FRAME)
    expect(
      controller.filterRpcResult(
        'agentSession.subscribeTurnCompletions',
        { type: 'prompt', prompt: { sessionId: 'sess_boss_1', text: 'secret' } },
        STAFF_A
      )
    ).toBe(DROP_FILTERED_FRAME)
    expect(
      controller.filterRpcResult(
        'agentSession.subscribeTurnCompletions',
        { type: 'completion', completion: { sessionId: 'sess_a_1', turnId: 't2' } },
        STAFF_A
      )
    ).toEqual({ type: 'completion', completion: { sessionId: 'sess_a_1', turnId: 't2' } })

    // 6. Fail-closed on unknown payload shapes (NEVER passes raw object through!)
    expect(
      controller.filterRpcResult(
        'agentSession.subscribeStatus',
        { type: 'futureUnknownEvent', secret: 'boss_data' },
        STAFF_A
      )
    ).toBe(DROP_FILTERED_FRAME)
    expect(
      controller.filterRpcResult(
        'aiVault.listSessions',
        { unexpectedKey: [{ sessionId: 'sess_boss_1', secret: 'leak' }] },
        STAFF_A
      )
    ).toEqual({ sessions: [], total: 0 })

    // 7. P0-7: `runtime.clientEvents.subscribe`, `settings.get`, `ui.get` redaction & global-event drop
    const readyFiltered = controller.filterRpcResult(
      'runtime.clientEvents.subscribe',
      {
        type: 'ready',
        subscriptionId: 'sub-1',
        snapshot: {
          sshStates: [{ targetId: 'prod-db-host', state: 'connected' }],
          botQueueFollowUps: true,
          nativeChatQueueFollowUps: true,
          nativeChatCiResultLines: 5
        }
      },
      STAFF_A
    ) as { snapshot: { sshStates: unknown[]; botQueueFollowUps: boolean } }
    expect(readyFiltered.snapshot.sshStates).toEqual([])
    expect(readyFiltered.snapshot.botQueueFollowUps).toBe(false)

    for (const globalEvt of [
      { type: 'orchestrationSessionWorkersChanged', workers: ['boss'] },
      { type: 'pullRequestChanged', repo: 'private' },
      { type: 'activateWorktree', worktreeId: 'wt-boss' },
      { type: 'workspaceMetadataSet', metadata: {} },
      { type: 'sshStateChanged', targetId: 'prod' }
    ]) {
      expect(controller.filterRpcResult('runtime.clientEvents.subscribe', globalEvt, STAFF_A)).toBe(
        DROP_FILTERED_FRAME
      )
    }

    const sanitizedSettings = controller.filterRpcResult(
      'settings.get',
      {
        settings: {
          theme: 'light',
          agentDefaultEnv: { OPENAI_API_KEY: 'sk-leak' },
          agentCmdOverrides: { claude: '/evil' },
          workspaceDir: '/home/phase1_co/secret',
          githubProjects: ['org/private']
        }
      },
      STAFF_A
    ) as { settings: Record<string, unknown> }
    expect(sanitizedSettings.settings).toEqual({ theme: 'light' })

    const sanitizedUi = controller.filterRpcResult(
      'ui.get',
      {
        ui: {
          theme: 'light',
          lastActiveWorktreeId: 'wt-boss',
          trustedOrcaHooks: { '/repo/orca.yaml': true },
          notificationsMutedByWorktree: { 'wt-boss': true }
        }
      },
      STAFF_A
    ) as { ui: Record<string, unknown> }
    expect(sanitizedUi.ui).toEqual({ theme: 'light' })
  })

  it('P0-6 & P1-1: agentSession.create blocks AttachParams/resumeFrom/foreign worktree; SendParams & queuedMessageUpdate validate image-ref & skills paths', () => {
    const tenantRoot = makeTempDir()
    const sharedSkillsDir = makeTempDir('orca-shared-skills-')
    const layoutA = ensureUserDirectories(tenantRoot, STAFF_A.userId)
    const layoutBoss = ensureUserDirectories(tenantRoot, BOSS_USER.userId)
    const bossImg = join(layoutBoss.workspaceDir, 'secret.png')
    writeFileSync(bossImg, 'secret', 'utf8')
    const ownImg = join(layoutA.workspaceDir, 'own.png')
    writeFileSync(ownImg, 'own', 'utf8')
    const allowedSkill = join(sharedSkillsDir, 'ops.md')
    writeFileSync(allowedSkill, '# skill', 'utf8')

    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_SHARED_SKILLS_DIR: sharedSkillsDir,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET
    })
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: true })
    })
    controller.deviceStore.bindDevice({ deviceId: 'dev_a', userContext: STAFF_A })
    controller.ownershipStore.bindCreatedSession('sess_a_1', STAFF_A)
    controller.ownershipStore.bindCreatedSession('sess_boss_1', BOSS_USER)

    // 1. Official `AttachParams` rejected on `agentSession.create`
    const attachPayload = CreateParams.parse({
      envelope: {
        sessionId: 'sess_hijack_1',
        clientOperationId: 'op1',
        expectedRuntimeFence: null,
        payloadFingerprint: 'a'.repeat(64)
      },
      location: {
        executionHostId: 'local',
        wslDistro: null,
        workspaceId: 'wt-boss',
        workspaceKind: 'folder'
      },
      provider: 'claude',
      agent: 'claude',
      accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: '/home/phase1_co/.claude' },
      runtimeKind: 'native',
      providerHandle: { kind: 'claude', sessionId: 'boss-provider-sess', leafUuid: null }
    })
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.create',
        params: attachPayload
      }).ok
    ).toBe(false)

    // 2. `resumeFrom.providerSessionId` rejected on `agentSession.create`
    const resumePayload = CreateParams.parse({
      envelope: {
        sessionId: 'sess_resume_1',
        clientOperationId: 'op2',
        expectedRuntimeFence: null,
        payloadFingerprint: 'b'.repeat(64)
      },
      worktree: 'default',
      agent: 'opencode',
      resumeFrom: { providerSessionId: 'boss_cli_sess_999' }
    })
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.create',
        params: resumePayload
      }).ok
    ).toBe(false)

    // 3. `forkFrom` pointing at Boss's session rejected; foreign `worktree` rejected; valid create locks `worktree`
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.create',
        params: {
          envelope: { sessionId: 'sess_fork_1' },
          worktree: 'default',
          agent: 'opencode',
          forkFrom: { sessionId: 'sess_boss_1', throughItemId: 'item1' }
        }
      }).ok
    ).toBe(false)

    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.create',
        params: {
          envelope: { sessionId: 'sess_wt_1' },
          worktree: `path:${layoutBoss.workspaceDir}`,
          agent: 'opencode'
        }
      }).ok
    ).toBe(false)

    const okCreateParams: Record<string, unknown> = {
      envelope: { sessionId: 'sess_ok_1' },
      worktree: 'default',
      agent: 'opencode'
    }
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.create',
        params: okCreateParams
      }).ok
    ).toBe(true)
    expect(okCreateParams.worktree).toBe(`path:${realpathSync.native(layoutA.workspaceDir)}`)

    // 4. P1-1: `agentSession.send` blocks boss image-ref & outside skill path; allows own image & shared-skills
    const evilSend = SendParams.parse({
      envelope: {
        sessionId: 'sess_a_1',
        clientOperationId: 'op3',
        expectedRuntimeFence: null,
        payloadFingerprint: 'c'.repeat(64)
      },
      body: {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'image-ref', path: bossImg }]
      }
    })
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.send',
        params: evilSend
      }).ok
    ).toBe(false)

    const okSend = SendParams.parse({
      envelope: {
        sessionId: 'sess_a_1',
        clientOperationId: 'op4',
        expectedRuntimeFence: null,
        payloadFingerprint: 'd'.repeat(64)
      },
      body: {
        kind: 'message',
        role: 'user',
        blocks: [{ type: 'image-ref', path: ownImg }],
        skills: [{ name: 'ops', path: allowedSkill }]
      }
    })
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.send',
        params: okSend
      }).ok
    ).toBe(true)

    // `queuedMessageUpdate` blocks outside image-ref
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.queuedMessageUpdate',
        params: {
          envelope: { sessionId: 'sess_a_1' },
          images: [{ type: 'image-ref', path: bossImg }]
        }
      }).ok
    ).toBe(false)
  })

  it('Contract #2: scans src/main/**/*.ts for ALL child_process / node-pty spawn sites and verifies all required guards (incl. Unix socket & delivery loop)', () => {
    const repoRoot = resolve(__dirname, '../..')
    const mainDir = join(repoRoot, 'src', 'main')

    const guardedFileSet = new Set<string>()
    for (const req of REQUIRED_GUARDED_ENTRY_FILES) {
      const abs = join(repoRoot, req.file)
      expect(existsSync(abs), `Expected guarded file to exist: ${req.file}`).toBe(true)
      const content = readFileSync(abs, 'utf8')
      expect(content.includes(req.guardToken), `${req.file} MUST invoke ${req.guardToken}`).toBe(
        true
      )
      guardedFileSet.add(req.file)
    }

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

  it('Task 2 & P0-5: fail-closed sandbox, PTY block, per-user shared-server isolation, worker ProviderChild tracking/timeout, and runForOwnedSession ALS restoration', async () => {
    process.env.ORCA_MANAGED_MULTI_USER = '1'

    expect(() =>
      applyFengshenSandboxToProviderSpec({
        program: '/usr/bin/opencode',
        args: ['run'],
        env: { PATH: '/usr/bin', ORCA_TENANT_AI_KEY: 'sk-master-must-not-leak' }
      })
    ).toThrow(/without authenticated user context/i)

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
      codexSharedServerSpec(
        { command: '/usr/bin/codex', args: ['app-server'], cwd: tenantRoot, env: {} },
        []
      )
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

    // P0-5: Worker-launched ProviderChild handle (pid initially undefined, populated async) enters
    // per-user tracking and is killed immediately on `deactivateUserImmediately`!
    let staffActive = true
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: staffActive })
    })
    controller.deviceStore.bindDevice({ deviceId: 'dev_a', userContext: STAFF_A })
    controller.ownershipStore.bindCreatedSession('sess_a_worker', STAFF_A)

    // Background delivery outside any ALS restores STAFF_A's verified ALS context via `runForOwnedSession`
    expect(getActiveFengshenExecutionContext()).toBeUndefined()
    const killSpy = vi.fn(() => true)
    const fakeWorkerProviderChild = Object.assign(new EventEmitter(), {
      pid: undefined as number | undefined,
      kill: killSpy
    }) as TrackableProcessHandle

    const capturedUserId = await controller.runForOwnedSession('sess_a_worker', async () => {
      const ctx = getActiveFengshenExecutionContext()
      registerFengshenChildProcess(fakeWorkerProviderChild, 60_000)
      return ctx?.user.userId
    })
    expect(capturedUserId).toBe(STAFF_A.userId)
    expect(controller.activeProcessesByUser.get(STAFF_A.userId)?.size).toBe(1)

    // Revoking STAFF_A kills the worker-launched ProviderChild handle!
    const outcome = controller.deactivateUserImmediately(STAFF_A.userId, 'offboarded')
    expect(outcome.killedProcessCount).toBe(1)
    expect(killSpy).toHaveBeenCalledWith('SIGKILL')

    // Unowned session or deactivated owner fails closed in `runForOwnedSession`
    staffActive = false
    await expect(controller.runForOwnedSession('unowned_bg_sess', async () => 1)).rejects.toThrow(
      /unowned session/i
    )
    await expect(controller.runForOwnedSession('sess_a_worker', async () => 1)).rejects.toThrow(
      /no active device binding/i
    )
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

    for (let i = 0; i < spec.args.length - 2; i += 1) {
      if (spec.args[i] === '--bind') {
        expect(spec.args[i + 2]).not.toBe('/run/orca-proxy')
      }
    }
  })

  it('Task 5 (P1-2 & P1-3): /internal/revoke-user revokes AI tokens, kills live child process, persists cron pause across restart, and revalidator fails closed', async () => {
    const tenantRoot = makeTempDir()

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

      const preAi = await fetch(`${controller.aiMeteringProxy.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenRec.token}`
        },
        body: JSON.stringify({ model: 'test', messages: [] })
      })
      expect(preAi.status).toBe(200)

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

      const postAi = await fetch(`${controller.aiMeteringProxy.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenRec.token}`
        },
        body: JSON.stringify({ model: 'test', messages: [] })
      })
      expect([401, 403]).toContain(postAi.status)

      const exitInfo = await sleeperExited
      expect(exitInfo.code !== 0 || exitInfo.signal !== null).toBe(true)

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

  it('Round-3 P0-A..P0-D & P1-A/B: real RuntimeFileReads/FileTargets, create fingerprint & firstMessage wake, Linux 8-FD supervisor unwrap, session lifetime & sliding AI token, aiVault structuredSession.sessionId, and tabsDelta capability strip', async () => {
    process.env.ORCA_MANAGED_MULTI_USER = '1'
    const tenantRoot = makeTempDir('orca-r3-runtime-')
    installFakeAppEnvironment({ getPath: (name) => join(tenantRoot, name) })
    const layoutA = ensureUserDirectories(tenantRoot, STAFF_A.userId)
    const layoutBoss = ensureUserDirectories(tenantRoot, BOSS_USER.userId)
    const staffNote = join(layoutA.workspaceDir, 'daily_sales.txt')
    const bossSecret = join(layoutBoss.workspaceDir, 'boss_ledger.txt')
    writeFileSync(staffNote, 'STAFF_A_REAL_FILE_CONTENT', 'utf8')
    writeFileSync(bossSecret, 'BOSS_TOP_SECRET_CONTENT', 'utf8')

    const config = readMultiUserRuntimeConfig({
      ORCA_MANAGED_MULTI_USER: '1',
      ORCA_TENANT_ROOT: tenantRoot,
      ORCA_INTERNAL_HMAC_SECRET: HMAC_SECRET,
      ORCA_TENANT_AI_KEY: 'sk-master-r3-test',
      ORCA_BWRAP_ENABLED: '0'
    })
    const controller = new FengshenMultiUserController(config, {
      statusFetcher: async () => ({ isActive: true })
    })
    controller.deviceStore.bindDevice({ deviceId: 'dev_a', userContext: STAFF_A })
    controller.ownershipStore.bindCreatedSession('sess_a_1', STAFF_A)
    controller.ownershipStore.bindCreatedSession('sess_boss_1', BOSS_USER)

    // 1. P0-A: Real RuntimeWorkspaceFileTargets + RuntimeFileReads + resolveRuntimeAuthorizedPath with EMPTY store!
    const emptyStore = {
      getRepos: () => [],
      getRepo: () => undefined,
      getProjects: () => [],
      getProjectGroups: () => [],
      getTaskFolders: () => [],
      getWorktrees: () => [],
      getAllWorktreeMeta: () => ({}),
      getFolderWorkspaces: () => [],
      getSettings: () => ({}),
      getUIState: () => ({})
    } as unknown as Parameters<typeof resolveRuntimeAuthorizedPath>[1]

    const fileTargets = new RuntimeWorkspaceFileTargets({
      getStore: () => emptyStore,
      requireStore: () => emptyStore,
      resolveFolderScope: async () => null,
      folderToWorktree: () => {
        throw new Error('unused')
      },
      resolveFloatingPath: async () => {
        throw new Error('should not fall through to global floating')
      },
      floatingToWorktree: (dirPath) =>
        ({
          id: `path:${dirPath}`,
          repoId: 'floating',
          path: dirPath,
          name: 'workspace',
          branch: '',
          isMainWorktree: false,
          git: { isGitRepo: false, branch: '', dirty: false }
        }) as unknown as ReturnType<
          ConstructorParameters<typeof RuntimeWorkspaceFileTargets>[0]['floatingToWorktree']
        >,
      resolveGitWorktree: async () => {
        throw new Error('worktree_not_found')
      },
      peekListedWorktrees: () => undefined
    })

    const fileReads = new RuntimeFileReads({
      requireStore: () => emptyStore,
      resolveRuntimeFileTarget: (selector) => fileTargets.resolveFileTarget(selector)
    })

    const readParams: Record<string, unknown> = {
      worktree: 'floating',
      relativePath: 'daily_sales.txt'
    }
    expect(
      controller.guardRpcRequest({ deviceId: 'dev_a', method: 'files.read', params: readParams }).ok
    ).toBe(true)

    const readResult = await controller.runWithBinding(
      controller.deviceStore.resolve('dev_a')!,
      async () => {
        // Floating (both official sentinel `global-floating-terminal` and `floating`) resolves directly to Staff A's workspaceDir
        expect(resolveManagedMultiUserAuthorizedRoot(FLOATING_TERMINAL_WORKTREE_ID)).toBe(
          realpathSync.native(layoutA.workspaceDir)
        )
        expect(resolveManagedMultiUserAuthorizedRoot('floating')).toBe(
          realpathSync.native(layoutA.workspaceDir)
        )
        // Boss's path is STILL blocked by resolveRuntimeAuthorizedPath
        await expect(resolveRuntimeAuthorizedPath(bossSecret, emptyStore)).rejects.toThrow()
        // Staff A's rewritten `path:<canonicalWorkspace>` + `daily_sales.txt` succeeds through REAL RuntimeFileReads!
        return fileReads.readMobileFile(
          String(readParams.worktree),
          String(readParams.relativePath)
        )
      }
    )
    expect(readResult.content).toBe('STAFF_A_REAL_FILE_CONTENT')

    // 2. P0-B: `agentSession.create` with official `FLOATING_TERMINAL_WORKTREE_ID` & `'floating'` preserves exact official payloadFingerprint;
    //    `default` recomputes fingerprint cleanly; synchronous `firstMessage` wake inside create succeeds!
    for (const floatSelector of [
      FLOATING_TERMINAL_WORKTREE_ID,
      `id:${FLOATING_TERMINAL_WORKTREE_ID}`,
      'floating'
    ]) {
      const floatingCreateInput = {
        envelope: {
          sessionId: `sess_floating_${floatSelector}`,
          clientOperationId: `op-float-${floatSelector}`,
          expectedRuntimeFence: null,
          payloadFingerprint: ''
        },
        worktree: floatSelector,
        agent: 'opencode'
      }
      floatingCreateInput.envelope.payloadFingerprint =
        structuredAgentSessionCreateIntentFingerprint(floatingCreateInput)
      const floatingRes = controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.create',
        params: floatingCreateInput
      })
      expect(floatingRes.ok, `floating create failed for selector=${floatSelector}`).toBe(true)
      expect(floatingCreateInput.worktree).toBe(floatSelector)
      expect(structuredAgentSessionCreateIntentFingerprint(floatingCreateInput)).toBe(
        floatingCreateInput.envelope.payloadFingerprint
      )
      // Pre-bound BEFORE handler return so synchronous `firstMessage` -> `wakeDelivery` NEVER throws `unowned session`!
      expect(controller.ownershipStore.ownerOfSession(`sess_floating_${floatSelector}`)).toBe(
        STAFF_A.userId
      )
    }

    const defaultCreateInput = {
      envelope: {
        sessionId: 'sess_default_new_2',
        clientOperationId: 'op-def-2',
        expectedRuntimeFence: null,
        payloadFingerprint: ''
      },
      worktree: 'default',
      agent: 'opencode'
    }
    defaultCreateInput.envelope.payloadFingerprint =
      structuredAgentSessionCreateIntentFingerprint(defaultCreateInput)
    expect(
      controller.guardRpcRequest({
        deviceId: 'dev_a',
        method: 'agentSession.create',
        params: defaultCreateInput
      }).ok
    ).toBe(true)
    expect(defaultCreateInput.worktree).toBe(`path:${realpathSync.native(layoutA.workspaceDir)}`)
    expect(structuredAgentSessionCreateIntentFingerprint(defaultCreateInput)).toBe(
      defaultCreateInput.envelope.payloadFingerprint
    )

    // Even a fresh sessionId created synchronously inside an authenticated ALS stack auto-binds without error
    const wakeUid = await controller.runWithBinding(controller.deviceStore.resolve('dev_a')!, () =>
      runInFengshenOwnedSessionContextIfActive('sess_sync_first_msg_3', async () => {
        return getActiveFengshenExecutionContext()?.user.userId
      })
    )
    expect(wakeUid).toBe(STAFF_A.userId)

    // 3. P0-C & P0-D: Real Linux `createProviderSpawnSpec` 8-FD supervisor is unwrapped cleanly ->
    //    `supervised: false`, `detached: true`, no `--cli-input-fd7`, and `lifetime: 'session'` has `timeoutMs: null` + `tracked: true`!
    const linuxSupervisedSessionSpec = createProviderSpawnSpec(
      { command: '/usr/bin/opencode', args: ['serve', '--port', '0'], cwd: tenantRoot, env: {} },
      { PATH: '/usr/bin:/bin' },
      'linux',
      { lifetime: 'session' }
    )
    expect(linuxSupervisedSessionSpec.supervised).toBe(true)
    expect(linuxSupervisedSessionSpec.args).toContain('--cli-input-fd7')

    const unwrappedSession = runWithFengshenExecutionContext(
      { user: STAFF_A, seatDatabaseUrl: '', deviceId: 'dev_a', config },
      () => applyFengshenSandboxToProviderSpec(linuxSupervisedSessionSpec)
    )
    expect(unwrappedSession.spec.supervised).toBe(false)
    expect(unwrappedSession.spec.detached).toBe(true)
    expect(unwrappedSession.spec.program).toBe('/usr/bin/opencode')
    expect(unwrappedSession.spec.args).toEqual(['serve', '--port', '0'])
    expect(unwrappedSession.spec.args.join(' ')).not.toContain('--cli-input-fd7')
    expect(unwrappedSession.timeoutMs).toBeNull()
    expect(unwrappedSession.tracked).toBe(true)

    const linuxOneShotSpec = createProviderSpawnSpec(
      { command: '/usr/bin/opencode', args: ['--version'], cwd: tenantRoot, env: {} },
      { PATH: '/usr/bin:/bin' },
      'linux',
      { lifetime: 'one-shot' }
    )
    const unwrappedOneShot = runWithFengshenExecutionContext(
      { user: STAFF_A, seatDatabaseUrl: '', deviceId: 'dev_a', config },
      () => applyFengshenSandboxToProviderSpec(linuxOneShotSpec)
    )
    expect(unwrappedOneShot.spec.supervised).toBe(false)
    expect(unwrappedOneShot.timeoutMs).toBe(180_000)
    expect(unwrappedOneShot.tracked).toBe(true)

    // 4. P0-D: `LocalAiMeteringProxy` sliding TTL renewal keeps active session alive past initial TTL,
    //    while deactivated user is immediately rejected with 403/401!
    let clockMs = 1_000_000
    let activeUser = true
    const proxy = new LocalAiMeteringProxy({
      tenantAiKey: 'sk-master-r3-sliding',
      upstreamBaseUrl: 'http://127.0.0.1:3010/v1',
      quotaGuard: new DailyTokenQuotaGuard(tenantRoot, 1_000_000),
      tokenTtlMs: 60_000,
      nowFn: () => clockMs,
      checkUserActive: async () => ({ active: activeUser }),
      upstreamForward: async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: Buffer.from(JSON.stringify({ id: 'ok', usage: { total_tokens: 5 } }))
      })
    })
    const started = await proxy.start({ port: 0 })
    try {
      const tok = proxy.mintUserToken(STAFF_A)
      // At t + 50s (within 60s TTL): succeeds and slides expiry to t + 110s
      clockMs += 50_000
      const r1 = await fetch(`${started.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok.token}` },
        body: JSON.stringify({ model: 'm', messages: [] })
      })
      expect(r1.status).toBe(200)

      // At t + 100s (PAST original 60s TTL!): still succeeds because sliding window extended to t + 110s!
      clockMs += 50_000
      const r2 = await fetch(`${started.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok.token}` },
        body: JSON.stringify({ model: 'm', messages: [] })
      })
      expect(r2.status).toBe(200)

      // Once user is deactivated, immediate 403 + token revocation -> subsequent call 401
      activeUser = false
      const r3 = await fetch(`${started.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok.token}` },
        body: JSON.stringify({ model: 'm', messages: [] })
      })
      expect(r3.status).toBe(403)
      const r4 = await fetch(`${started.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok.token}` },
        body: JSON.stringify({ model: 'm', messages: [] })
      })
      expect(r4.status).toBe(401)
    } finally {
      await proxy.stop()
    }

    // 5. P1-A: `aiVault.listSessions` matches nested `item.structuredSession.sessionId` (official AiVaultSession shape)
    const aiVaultRealRows = {
      total: 2,
      sessions: [
        {
          sessionId: 'raw-cli-transcript-uuid-111',
          agent: 'opencode',
          structuredSession: { sessionId: 'sess_a_1', title: 'Staff A Structured Chat' }
        },
        {
          sessionId: 'raw-cli-transcript-uuid-222',
          agent: 'opencode',
          structuredSession: { sessionId: 'sess_boss_1', title: 'Boss Structured Chat' }
        }
      ]
    }
    const filteredVault = controller.filterRpcResult(
      'aiVault.listSessions',
      aiVaultRealRows,
      STAFF_A
    ) as { total: number; sessions: Array<{ structuredSession: { sessionId: string } }> }
    expect(filteredVault.total).toBe(1)
    expect(filteredVault.sessions.map((s) => s.structuredSession.sessionId)).toEqual(['sess_a_1'])

    // 6. P1-B: Stripping `SESSION_TABS_TAB_DELTA_RUNTIME_CAPABILITY` forces full `tabs` frames (no numeric `tabsDelta`)
    const clientCaps = [SESSION_TABS_TAB_DELTA_RUNTIME_CAPABILITY, 'other.cap.v1']
    const strippedCaps = clientCaps.filter((c) => c !== SESSION_TABS_TAB_DELTA_RUNTIME_CAPABILITY)
    const encoder = createSessionTabsTabDeltaEncoder(strippedCaps)
    const tab1 = { type: 'agent-session', id: 'agent-session:sess_a_1', sessionId: 'sess_a_1' }
    encoder.full({ worktree: 'id:wt1', tabs: [tab1] })
    const secondFrame = encoder.update({ worktree: 'id:wt1', tabs: [tab1] }) as Record<
      string,
      unknown
    >
    expect(Array.isArray(secondFrame.tabs)).toBe(true)
    expect(secondFrame.tabsDelta).toBeUndefined()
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
        const out = await new Promise<{ status: number | null; stdout: string; stderr: string }>(
          (resolveRun, rejectRun) => {
            const child = spawn(spec.file, spec.args, {
              cwd: spec.cwd,
              env: spec.env,
              stdio: ['ignore', 'pipe', 'pipe']
            })
            let stdout = ''
            let stderr = ''
            child.stdout.on('data', (c) => {
              stdout += String(c)
            })
            child.stderr.on('data', (c) => {
              stderr += String(c)
            })
            const timer = setTimeout(() => {
              child.kill('SIGKILL')
              rejectRun(new Error(`bwrap ro-bind test timed out: ${stderr}`))
            }, 15_000)
            child.once('error', (err) => {
              clearTimeout(timer)
              rejectRun(err)
            })
            child.once('close', (code) => {
              clearTimeout(timer)
              resolveRun({ status: code, stdout, stderr })
            })
          }
        )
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
