import { AsyncLocalStorage } from 'node:async_hooks'
import type { ChildProcess } from 'node:child_process'
import { encodePairingOffer } from '../shared/remote-runtime/pairing/pairing'
import { PAIRING_OFFER_VERSION } from '../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import type { DeviceRegistry } from '../main/runtime/rpc/server/pairing/device-registry'
import { AuthDeviceStore } from './auth-device-store'
import { attachHardTimeout, buildBwrapSpawnSpec } from './bwrap-sandbox'
import {
  DailyTokenQuotaGuard,
  HeavyProcessQueue,
  computeOnTheHourJitterMs,
  formatFriendlyQuotaError
} from './concurrency-and-quota'
import {
  DingTalkQuotaTracker,
  forwardCostLedgerCommitLoopback,
  validateEmployeeDwsInterval,
  type CostLedgerCommitInput
} from './dingtalk-and-incident'
import { FengshenInternalHmacServer } from './internal-hmac-server'
import {
  ModulePolicyError,
  ThreeTierModuleEngine,
  type DeclarativeModuleRecord,
  type ModuleScope
} from './module-engine'
import {
  MultiUserAccessError,
  PrivateResourceOwnershipStore,
  resolveCompanySharedFile,
  resolvePrivateUserFile,
  userDirectoryLayout
} from './tenant-directory-router'
import {
  isFengshenMultiUserEnabled,
  readMultiUserRuntimeConfig,
  type FengshenUserContext,
  type MultiUserRuntimeConfig,
  type PersistedDeviceBinding
} from './types'

export type ActiveFengshenExecutionContext = {
  user: FengshenUserContext
  seatDatabaseUrl: string
  deviceId: string
  config: MultiUserRuntimeConfig
}

const executionContextStorage = new AsyncLocalStorage<ActiveFengshenExecutionContext>()

export type FengshenRpcServerBridgeHost = {
  getDeviceRegistry(): DeviceRegistry | null
  getE2EEPublicKey(): string | null
  revokePairingDevice(deviceId: string): unknown
  closeSocketsForDevices?(deviceIds: ReadonlySet<string>): void
}

/**
 * Self-contained runtime controller for single-orcad multi-user mode.
 * Official Orca files only delegate to this controller via thin 1-5 line hooks.
 */
export class FengshenMultiUserController {
  readonly config: MultiUserRuntimeConfig
  readonly deviceStore: AuthDeviceStore
  readonly ownershipStore: PrivateResourceOwnershipStore
  readonly quotaGuard: DailyTokenQuotaGuard
  readonly heavyQueue: HeavyProcessQueue
  readonly moduleEngine: ThreeTierModuleEngine
  readonly dingtalkQuota: DingTalkQuotaTracker
  private internalServer: FengshenInternalHmacServer | null = null

  constructor(config: MultiUserRuntimeConfig = readMultiUserRuntimeConfig()) {
    this.config = config
    this.deviceStore = new AuthDeviceStore(config.tenantRoot)
    this.ownershipStore = new PrivateResourceOwnershipStore(config.tenantRoot)
    this.quotaGuard = new DailyTokenQuotaGuard(config.tenantRoot, config.dailyTokenSoftCap)
    this.heavyQueue = new HeavyProcessQueue(config.maxHeavyConcurrency)
    this.moduleEngine = new ThreeTierModuleEngine({ tenantRoot: config.tenantRoot })
    this.dingtalkQuota = new DingTalkQuotaTracker(config.tenantRoot)
  }

  async start(host: FengshenRpcServerBridgeHost): Promise<number | null> {
    if (!this.config.enabled || !this.config.internalHmacSecret) {
      return null
    }
    if (this.internalServer) {
      return this.internalServer.port
    }
    this.internalServer = new FengshenInternalHmacServer(
      this.config,
      this.deviceStore,
      this.quotaGuard,
      {
        mintPairingOffer: async (address) => {
          const registry = host.getDeviceRegistry()
          const publicKeyB64 = host.getE2EEPublicKey()
          if (!registry || !publicKeyB64) {
            throw new Error('pairing_identity_unavailable')
          }
          // Always allocate an isolated device row per employee login (never share pending offers).
          const device = registry.addDevice(
            `Employee ${new Date().toISOString().slice(0, 10)}`,
            'runtime',
            'network',
            [],
            { offerTtlMs: 5 * 60_000 }
          )
          const pairingUrl = encodePairingOffer({
            v: PAIRING_OFFER_VERSION,
            endpoint: address,
            deviceToken: device.token,
            publicKeyB64,
            pairedDeviceId: device.deviceId,
            scope: 'runtime'
          })
          return {
            available: true,
            pairingUrl,
            endpoint: address,
            deviceId: device.deviceId
          }
        },
        revokeDeviceIds: (deviceIds) => {
          const idSet = new Set(deviceIds)
          for (const deviceId of idSet) {
            host.revokePairingDevice(deviceId)
          }
          host.closeSocketsForDevices?.(idSet)
        }
      }
    )
    return this.internalServer.start()
  }

  async stop(): Promise<void> {
    if (this.internalServer) {
      await this.internalServer.stop()
      this.internalServer = null
    }
  }

  resolveBinding(deviceId: string, deviceToken?: string | null): PersistedDeviceBinding | null {
    return this.deviceStore.resolve(deviceId, deviceToken)
  }

  /**
   * Enforces per-employee privacy and quota guards at WebSocket RPC ingress.
   * Returns an error descriptor `{ code, message }` if refused, or `{ binding }` if admitted.
   */
  guardRpcRequest(args: {
    deviceId: string
    deviceToken?: string | null
    method: string
    params: unknown
  }): { ok: true; binding: PersistedDeviceBinding } | { ok: false; code: string; message: string } {
    const binding = this.resolveBinding(args.deviceId, args.deviceToken)
    if (!binding) {
      return {
        ok: false,
        code: 'unauthorized',
        message: '登录身份已失效或已撤权，请重新使用风神账号登录。'
      }
    }
    const user = binding.userContext
    const params =
      args.params && typeof args.params === 'object'
        ? (args.params as Record<string, unknown>)
        : {}

    try {
      // 1. Session ownership isolation (private by default, even boss cannot view staff sessions)
      const sessionId =
        typeof params.sessionId === 'string'
          ? params.sessionId
          : typeof params.conversationId === 'string'
            ? params.conversationId
            : null
      if (sessionId) {
        if (
          args.method.endsWith('.create') ||
          args.method.endsWith('.start') ||
          args.method.endsWith('.open')
        ) {
          this.ownershipStore.claimSession(sessionId, user)
        } else if (
          args.method.includes('session') ||
          args.method.includes('chat') ||
          args.method.includes('conversation')
        ) {
          this.ownershipStore.assertSessionAccess(sessionId, user)
        }
      }

      // 2. Personal cron job ownership isolation + hourly jitter enforcement
      const cronId =
        typeof params.automationId === 'string'
          ? params.automationId
          : typeof params.jobId === 'string'
            ? params.jobId
            : null
      if (cronId && (args.method.includes('automation') || args.method.includes('cron'))) {
        if (args.method.includes('create') || args.method.includes('upsert')) {
          this.ownershipStore.claimCronJob(cronId, user)
        } else {
          this.ownershipStore.assertCronJobAccess(cronId, user)
        }
      }

      // 3. File path isolation: private workspace vs company_shared_files (owner RW, staff RO)
      const targetPath =
        typeof params.path === 'string'
          ? params.path
          : typeof params.filePath === 'string'
            ? params.filePath
            : null
      if (
        targetPath &&
        (args.method.includes('file') ||
          args.method.includes('fs.') ||
          args.method.includes('upload') ||
          args.method.includes('download'))
      ) {
        const isWrite =
          args.method.includes('write') ||
          args.method.includes('save') ||
          args.method.includes('delete') ||
          args.method.includes('remove') ||
          args.method.includes('upload') ||
          args.method.includes('mkdir')
        const layout = userDirectoryLayout(this.config.tenantRoot, user.userId)
        const normalizedTarget = targetPath.replace(/\\/g, '/')
        const isShared =
          normalizedTarget.includes('/company_shared_files') ||
          normalizedTarget.startsWith('company_shared_files/')
        if (isShared) {
          const rel = normalizedTarget.replace(/^.*company_shared_files\/?/, '')
          resolveCompanySharedFile(this.config.tenantRoot, user, rel, isWrite ? 'write' : 'read')
        } else {
          resolvePrivateUserFile(
            this.config.tenantRoot,
            user,
            'workspace',
            targetPath.startsWith(layout.workspaceDir)
              ? targetPath
              : targetPath.replace(/^\/workspace\/?/, '')
          )
        }
      }

      // 4. Daily token soft cap check on LLM prompt/turn submission RPCs
      if (
        args.method.includes('send') ||
        args.method.includes('turn') ||
        args.method.includes('prompt')
      ) {
        const capCheck = this.quotaGuard.checkCanConsume(user)
        if (!capCheck.allowed) {
          return { ok: false, code: 'quota_exceeded', message: capCheck.message }
        }
      }
    } catch (error) {
      if (error instanceof MultiUserAccessError) {
        return { ok: false, code: 'forbidden', message: error.message }
      }
      const quotaMsg = formatFriendlyQuotaError(error)
      if (quotaMsg) {
        return { ok: false, code: 'quota_exceeded', message: quotaMsg }
      }
      return { ok: false, code: 'forbidden', message: '访问被拒绝。' }
    }

    return { ok: true, binding }
  }

  runWithBinding<T>(binding: PersistedDeviceBinding, fn: () => Promise<T>): Promise<T> {
    const ctx: ActiveFengshenExecutionContext = {
      user: binding.userContext,
      seatDatabaseUrl: binding.seatDatabaseUrl ?? '',
      deviceId: binding.deviceId,
      config: this.config
    }
    return executionContextStorage.run(ctx, fn)
  }

  computeCronJitterMs(jobId: string, cronExpr: string): number {
    return computeOnTheHourJitterMs(jobId, cronExpr, this.config.cronHourlyMaxJitterSec)
  }

  /**
   * Handles built-in `fengshen.*` RPCs (3-tier modules, 0-Token run, DingTalk quota,
   * and confirmed offline cost commit) directly without touching official RPC registries.
   */
  async handleBuiltinRpc(
    request: { id: string; method: string; params?: unknown },
    binding: PersistedDeviceBinding
  ): Promise<{ handled: false } | { handled: true; ok: true; result: unknown } | { handled: true; ok: false; code: string; message: string }> {
    if (!request.method.startsWith('fengshen.')) {
      return { handled: false }
    }
    const p =
      request.params && typeof request.params === 'object'
        ? (request.params as Record<string, unknown>)
        : {}
    const user = binding.userContext
    try {
      if (request.method === 'fengshen.modules.list') {
        return { handled: true, ok: true, result: this.moduleEngine.listForActor(user) }
      }
      if (request.method === 'fengshen.modules.savePrivate') {
        return {
          handled: true,
          ok: true,
          result: this.moduleEngine.savePrivateModule(user, p as Partial<DeclarativeModuleRecord>)
        }
      }
      if (request.method === 'fengshen.modules.shareToCompany') {
        return {
          handled: true,
          ok: true,
          result: this.moduleEngine.sharePrivateToCompany(user, String(p.moduleId ?? ''))
        }
      }
      if (request.method === 'fengshen.modules.bossPromote') {
        return {
          handled: true,
          ok: true,
          result: this.moduleEngine.bossPromoteToCompany(
            user,
            Number(p.targetUserId),
            String(p.moduleId ?? '')
          )
        }
      }
      if (request.method === 'fengshen.modules.runZeroToken') {
        const res = this.moduleEngine.runZeroToken({
          actor: user,
          scope: (String(p.scope ?? 'official') as ModuleScope) || 'official',
          moduleId: String(p.moduleId ?? ''),
          seatDatabaseUrl: binding.seatDatabaseUrl ?? '',
          params:
            p.params && typeof p.params === 'object' ? (p.params as Record<string, unknown>) : {}
        })
        return { handled: true, ok: true, result: res }
      }
      if (request.method === 'fengshen.dingtalk.quota') {
        return { handled: true, ok: true, result: this.dingtalkQuota.status() }
      }
      if (request.method === 'fengshen.cron.validateInterval') {
        validateEmployeeDwsInterval(Number(p.intervalSeconds), user.isBoss)
        return {
          handled: true,
          ok: true,
          result: {
            valid: true,
            jitterMs: this.computeCronJitterMs(String(p.jobId ?? 'job'), String(p.cronExpr ?? ''))
          }
        }
      }
      if (request.method === 'fengshen.costLedger.commit') {
        const res = await forwardCostLedgerCommitLoopback({
          actor: user,
          input: p as unknown as CostLedgerCommitInput,
          hmacSecret: this.config.internalHmacSecret
        })
        if (res.status >= 400) {
          return {
            handled: true,
            ok: false,
            code: String(res.body.code ?? 'commit_rejected'),
            message: String(res.body.error ?? '入账提交未通过校验。')
          }
        }
        return { handled: true, ok: true, result: res.body }
      }
      return { handled: true, ok: false, code: 'method_not_found', message: '未知托管业务接口。' }
    } catch (error) {
      if (error instanceof ModulePolicyError) {
        return { handled: true, ok: false, code: error.code, message: error.message }
      }
      return {
        handled: true,
        ok: false,
        code: 'operation_failed',
        message: error instanceof Error ? error.message : '操作暂未完成，请稍后重试。'
      }
    }
  }
}

let activeController: FengshenMultiUserController | null = null

export function getActiveFengshenMultiUserController(): FengshenMultiUserController | null {
  return activeController
}

export function getActiveFengshenExecutionContext(): ActiveFengshenExecutionContext | undefined {
  return executionContextStorage.getStore()
}

export function runWithFengshenExecutionContext<T>(
  ctx: ActiveFengshenExecutionContext,
  fn: () => T
): T {
  return executionContextStorage.run(ctx, fn)
}

/**
 * Thin lifecycle hook called by OrcaRuntimeRpcServer constructor.
 * No-ops completely when ORCA_MANAGED_MULTI_USER !== '1'.
 */
export function createFengshenMultiUserBridgeIfEnabled(): FengshenMultiUserController | null {
  if (!isFengshenMultiUserEnabled()) {
    return null
  }
  activeController = new FengshenMultiUserController()
  return activeController
}

/**
 * Thin spawn hook called inside official provider-process-spawn.ts.
 * No-ops completely unless ORCA_MANAGED_MULTI_USER=1 AND an active user context is bound.
 */
export function applyFengshenSandboxToProviderSpec<
  T extends { program: string; args: string[]; cwd?: string; env: Record<string, string | undefined> }
>(spec: T): { spec: T & { env: Record<string, string | undefined> }; timeoutMs: number | null } {
  const ctx = executionContextStorage.getStore()
  if (!ctx || !ctx.config.enabled) {
    return { spec, timeoutMs: null }
  }
  const wrapped = buildBwrapSpawnSpec({
    program: spec.program,
    programArgs: spec.args,
    baseEnv: spec.env,
    user: ctx.user,
    config: ctx.config,
    seatDatabaseUrl: ctx.seatDatabaseUrl
  })
  return {
    spec: {
      ...spec,
      program: wrapped.file,
      args: wrapped.args,
      cwd: wrapped.cwd,
      env: wrapped.env
    },
    timeoutMs: wrapped.timeoutMs
  }
}

export function attachFengshenChildTimeoutIfNeeded(
  child: ChildProcess,
  timeoutMs: number | null
): void {
  if (timeoutMs !== null && timeoutMs > 0) {
    attachHardTimeout(child, timeoutMs)
  }
}
