import { AsyncLocalStorage } from 'node:async_hooks'
import { realpathSync } from 'node:fs'
import { isAbsolute, join, posix, relative, resolve } from 'node:path'
import { encodePairingOffer } from '../shared/remote-runtime/pairing/pairing'
import { PAIRING_OFFER_VERSION } from '../shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { isFloatingWorkspaceSelector } from '../shared/workspace/identity/floating-workspace-worktree'
import type { DeviceRegistry } from '../main/runtime/rpc/server/pairing/device-registry'
import {
  ManagedCronJobGuard,
  UserActiveRevalidator,
  createAuthGateStatusFetcher,
  isTransientRevalidationFailureReason,
  type LiveStatusFetcher
} from './active-user-revalidator'
import { AuthDeviceStore } from './auth-device-store'
import {
  assertSandboxBridgeReady,
  attachHardTimeout,
  buildBwrapSpawnSpec,
  killProcessTree,
  type TrackableProcessHandle
} from './bwrap-sandbox'
import {
  DROP_FILTERED_FRAME,
  FORBIDDEN_MANAGED_METHOD_CODE,
  FORBIDDEN_MANAGED_METHOD_MESSAGE,
  extractCreatedSessionIds,
  filterManagedRpcResult,
  lookupManagedRpcPolicy,
  readNestedStringField,
  refreshAgentSessionPayloadFingerprint,
  validateAiVaultDeleteSessionParams,
  validateAndRewriteFileRpcParams,
  validateCreateSessionRpcParams,
  validateResolveSessionTitlesParams,
  validateSendMessagePaths,
  validateVisualImageRpcParams
} from './rpc-policy-whitelist'
import {
  DailyTokenQuotaGuard,
  HeavyProcessQueue,
  canManageTeamUsage,
  computeOnTheHourJitterMs,
  formatFriendlyQuotaError,
  isOpsReadonlyUser
} from './concurrency-and-quota'
import {
  DingTalkBroadcastError,
  DingTalkBroadcastService,
  type CronBroadcastSummary,
  type DingTalkRobotFetchFn
} from './dingtalk-broadcast'
import {
  DingTalkQuotaTracker,
  cancelUserDingTalkDeviceBind,
  disconnectUserDingTalkWorkspace,
  forwardCostLedgerCommitLoopback,
  probeUserDingTalkStatus,
  startUserDingTalkDeviceBind,
  validateEmployeeDwsInterval,
  type CostLedgerCommitInput
} from './dingtalk-and-incident'
import {
  CollectionBridgeError,
  buildCollectionAdvisorContext,
  canManageCollectionUser,
  diagnoseCollectionLoopback,
  fetchCollectionStatusLoopback,
  isCollectionTroubleshootingQuery,
  issueRemoteLoginTicketLoopback,
  performCollectionActionLoopback,
  recheckRemoteLoginLoopback,
  syncUserCollectionAdvisorContextFile,
  updateCollectionScheduleLoopback,
  type CollectionAdvisorContext
} from './collection-bridge'
import { CollectionSandboxBridgeServer } from './collection-sandbox-bridge'
import { LocalPgUdsBridge, SandboxEgressWhitelistProxy } from './egress-whitelist-proxy'
import { GlobalSlotSemaphore } from './global-slot-semaphore'
import { FengshenInternalHmacServer } from './internal-hmac-server'
import { LocalAiMeteringProxy } from './local-ai-metering-proxy'
import {
  ModulePolicyError,
  ThreeTierModuleEngine,
  type DeclarativeModuleRecord,
  type ModuleScope
} from './module-engine'
import { PersonaValidationError, readEmployeePersona, updateEmployeePersona } from './persona-store'
import * as projectStore from './project-store'
import { WorkspaceImageReadError, readUserWorkspaceImageChunkAsync } from './workspace-image-reader'
import {
  PlatformAdminBridgeError,
  createPlatformAdminTenantBossLoopback,
  fetchPlatformAdminOverviewLoopback,
  listPlatformAdminTenantBossesLoopback,
  onboardPlatformAdminTenantLoopback,
  requirePlatformAdminTier,
  setPlatformAdminTenantQuotaLoopback,
  setPlatformAdminTenantStatusLoopback,
  syncPlatformAdminTenantSeatsLoopback,
  triggerPlatformAdminCollectionLoopback,
  updatePlatformAdminPlanPresetsLoopback,
  updatePlatformAdminSchedulerConfigLoopback,
  type PlatformAdminCreateTenantBossInput,
  type PlatformAdminLoopbackOptions,
  type PlatformAdminOnboardTenantInput,
  type PlatformAdminPlanPreset,
  type PlatformAdminPlanTierKey,
  type PlatformAdminSchedulerUpdateInput
} from './platform-admin-bridge'
import {
  TeamMembersBridgeError,
  buildAuthMeSummary,
  changeOwnPasswordLoopback,
  createTeamMemberLoopback,
  fetchTeamMembersOverviewLoopback,
  requireTeamMembersManager,
  resetTeamMemberPasswordLoopback,
  setTeamMemberStatusLoopback,
  updateTeamMemberLoopback,
  validateOwnPasswordRpcParams,
  type TeamMembersLoopbackOptions
} from './team-members-bridge'
import {
  MultiUserAccessError,
  PrivateResourceOwnershipStore,
  assertPathInsideRoot,
  ensureUserDirectories,
  userDirectoryLayout
} from './tenant-directory-router'
import {
  isFengshenMultiUserEnabled,
  readMultiUserRuntimeConfig,
  type FengshenUserContext,
  type MultiUserRuntimeConfig,
  type PersistedDeviceBinding
} from './types'
import { isOpencodeAcpCommand, WarmStandbyPool } from './warm-standby-pool'

const WARM_STANDBY_COOLDOWN_MS = 10_000

type ProjectRequest = { projectId: string } | { deletedSessionId: string }

function objectRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function injectProjectInstructions(body: unknown, instructions: string | null): boolean {
  const record = objectRecord(body)
  if (!instructions || !record || !Array.isArray(record.blocks)) {
    return false
  }
  const first = objectRecord(record.blocks[0])
  if (
    first?.type === 'text' && typeof first.text === 'string' &&
    first.text.startsWith('[项目说明]\n') && first.text.includes('[/项目说明]')
  ) {
    return false
  }
  const guarded = projectStore.buildGuardedProjectInstructionsBlock(instructions)
  if (record.blocks.length >= 64 && first?.type === 'text' && typeof first.text === 'string') {
    first.text = `${guarded}\n\n${first.text}`
  } else {
    record.blocks = [{ type: 'text', text: guarded }, ...record.blocks]
  }
  return true
}

function revalidationFailureError(reason: string): {
  code: 'service_unavailable' | 'unauthorized'
  message: string
} {
  if (isTransientRevalidationFailureReason(reason)) {
    return { code: 'service_unavailable', message: '身份状态核验服务短暂不可用，请稍后重试。' }
  }
  return {
    code: 'unauthorized',
    message: '该员工账号已停用或无有效权限，当前会话与名下定时任务已自动中断。'
  }
}

function withoutFallbackGatewayCredentials(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const childEnv = { ...env }
  for (const key of Object.keys(childEnv)) {
    const upper = key.toUpperCase()
    if (
      upper === 'ORCA_UPSTREAM_AI_FALLBACK_API_KEY' ||
      upper === 'ORCA_UPSTREAM_AI_FALLBACK_BASE_URL'
    ) {
      delete childEnv[key]
    }
  }
  return childEnv
}

export type ActiveFengshenExecutionContext = {
  user: FengshenUserContext
  seatDatabaseUrl: string
  deviceId: string
  config: MultiUserRuntimeConfig
  localAiProxyToken?: string
  localAiProxyUrl?: string
  egressProxyUrl?: string
  collectionBridgeUrl?: string
  proxySocketDir?: string
  onChildSpawned?: (child: TrackableProcessHandle) => void
  creatingProjectId?: string
}

const executionContextStorage = new AsyncLocalStorage<ActiveFengshenExecutionContext>()

export type FengshenRpcServerBridgeHost = {
  getDeviceRegistry(): DeviceRegistry | null
  getE2EEPublicKey(): string | null
  revokePairingDevice(deviceId: string): unknown
  closeSocketsForDevices?(deviceIds: ReadonlySet<string>): void
}

/**
 * Self-contained runtime controller for single-orcad multi-user mode (R2 Hardened).
 * Official Orca files only delegate to this controller via thin 1-5 line hooks.
 */
export class FengshenMultiUserController {
  readonly config: MultiUserRuntimeConfig
  readonly deviceStore: AuthDeviceStore
  readonly ownershipStore: PrivateResourceOwnershipStore
  readonly quotaGuard: DailyTokenQuotaGuard
  readonly heavyQueue: HeavyProcessQueue
  readonly globalSemaphore: GlobalSlotSemaphore
  readonly warmStandbyPool: WarmStandbyPool
  readonly moduleEngine: ThreeTierModuleEngine
  readonly dingtalkQuota: DingTalkQuotaTracker
  readonly dingtalkBroadcast: DingTalkBroadcastService
  readonly cronGuard: ManagedCronJobGuard
  readonly revalidator: UserActiveRevalidator
  readonly aiMeteringProxy: LocalAiMeteringProxy
  readonly egressProxy: SandboxEgressWhitelistProxy
  readonly pgUdsBridge: LocalPgUdsBridge
  readonly collectionSandboxBridge: CollectionSandboxBridgeServer
  readonly activeProcessesByUser = new Map<number, Set<TrackableProcessHandle>>()
  private readonly activeDeliverySessions = new Map<string, number>()
  private readonly projectRequests = new WeakMap<PersistedDeviceBinding, ProjectRequest>()
  private readonly activeProjectCreates = new Map<string, number>()
  private readonly advisorCollectionRefreshes = new Set<number>()
  private readonly warmStandbyCooldowns = new Map<number, number>()
  private warmStandbyStopping = false
  private internalServer: FengshenInternalHmacServer | null = null
  private activeHost: FengshenRpcServerBridgeHost | null = null
  private readonly platformAdminFetch?: typeof fetch
  private readonly teamMembersFetch?: typeof fetch
  private readonly nowFn: () => number

  constructor(
    config: MultiUserRuntimeConfig = readMultiUserRuntimeConfig(),
    options?: {
      statusFetcher?: LiveStatusFetcher | null
      nowFn?: () => number
      platformAdminFetch?: typeof fetch
      teamMembersFetch?: typeof fetch
      dingtalkBroadcastFetch?: DingTalkRobotFetchFn
    }
  ) {
    this.config = config
    this.platformAdminFetch = options?.platformAdminFetch
    this.teamMembersFetch = options?.teamMembersFetch
    this.nowFn = options?.nowFn ?? (() => Date.now())
    this.deviceStore = new AuthDeviceStore(config.tenantRoot)
    this.ownershipStore = new PrivateResourceOwnershipStore(config.tenantRoot)
    this.quotaGuard = new DailyTokenQuotaGuard(
      config.tenantRoot,
      config.dailyTokenSoftCap,
      config.monthlyTokenQuota ?? null,
      config.dailyComputeSoftCap,
      config.monthlyComputeQuota ?? null
    )
    this.heavyQueue = new HeavyProcessQueue(config.maxHeavyConcurrency)
    this.globalSemaphore = new GlobalSlotSemaphore({
      slotsDir: config.globalSlotsDir,
      maxSlots: config.globalMaxSlots
    })
    this.warmStandbyPool = new WarmStandbyPool(config, this.globalSemaphore)
    this.moduleEngine = new ThreeTierModuleEngine({ tenantRoot: config.tenantRoot })
    this.dingtalkQuota = new DingTalkQuotaTracker(config.tenantRoot)
    this.dingtalkBroadcast = new DingTalkBroadcastService(config.tenantRoot, {
      fetchFn: options?.dingtalkBroadcastFetch,
      nowFn: options?.nowFn
    })
    this.cronGuard = new ManagedCronJobGuard(config.tenantRoot)

    const defaultFetcher: LiveStatusFetcher | null =
      options && 'statusFetcher' in options
        ? (options.statusFetcher ?? null)
        : config.enabled &&
            config.internalHmacSecret &&
            config.authGateUrl.startsWith('http://127.0.0.1:')
          ? createAuthGateStatusFetcher({
              authGateUrl: config.authGateUrl,
              hmacSecret: config.internalHmacSecret
            })
          : null

    this.revalidator = new UserActiveRevalidator({
      ttlMs: config.activeRevalidateTtlMs,
      fetcher: defaultFetcher,
      nowFn: options?.nowFn,
      onDeactivated: (userId, reason) => {
        this.deactivateUserImmediately(userId, reason)
      }
    })

    this.aiMeteringProxy = new LocalAiMeteringProxy({
      tenantAiKey: config.tenantAiKey,
      upstreamBaseUrl: config.upstreamAiBaseUrl,
      fallbackUpstreamBaseUrl: config.upstreamAiFallbackBaseUrl,
      fallbackTenantAiKey: config.upstreamAiFallbackApiKey,
      failoverCooldownMs: config.upstreamAiFailoverCooldownMs,
      connectTimeoutMs: config.upstreamAiConnectTimeoutMs,
      quotaGuard: this.quotaGuard,
      nowFn: this.nowFn,
      modelTierRoutes: config.modelTierRoutes,
      modelComputeRates: config.modelComputeRates,
      checkUserActive: async (user) => {
        const res = await this.revalidator.ensureActive(user)
        return res.active ? { active: true } : { active: false, reason: res.reason }
      }
    })

    this.egressProxy = new SandboxEgressWhitelistProxy({
      allowlistHosts: config.egressAllowlist
    })
    this.pgUdsBridge = new LocalPgUdsBridge()
    this.collectionSandboxBridge = new CollectionSandboxBridgeServer({
      resolveToken: (token) => this.aiMeteringProxy.resolveToken(token),
      ensureUserActive: (user) => this.revalidator.ensureActive(user),
      authGateUrl: config.authGateUrl,
      hmacSecret: config.internalHmacSecret
    })
  }

  trackChildProcess(userId: number, child: TrackableProcessHandle): void {
    let set = this.activeProcessesByUser.get(userId)
    if (!set) {
      set = new Set<TrackableProcessHandle>()
      this.activeProcessesByUser.set(userId, set)
    }
    set.add(child)
    const cleanup = (): void => {
      const bucket = this.activeProcessesByUser.get(userId)
      if (!bucket) {
        return
      }
      bucket.delete(child)
      if (bucket.size === 0) {
        this.activeProcessesByUser.delete(userId)
      }
    }
    child.once('exit', cleanup)
    child.once('close', cleanup)
    child.once('error', cleanup)
  }

  killActiveProcessesForUser(userId: number): number {
    const bucket = this.activeProcessesByUser.get(userId)
    if (!bucket || bucket.size === 0) {
      return 0
    }
    const procs = Array.from(bucket)
    bucket.clear()
    this.activeProcessesByUser.delete(userId)
    let killed = 0
    for (const child of procs) {
      killProcessTree(child, 'SIGKILL')
      killed += 1
    }
    return killed
  }

  /**
   * Immediately kicks active WS sockets, revokes persisted device tokens, invalidates local AI
   * metering proxy tokens, persists paused state for ALL cron jobs owned by `userId`, and
   * terminates every active sandboxed subprocess for `userId`.
   */
  deactivateUserImmediately(
    userId: number,
    reason = 'user_deactivated'
  ): {
    revokedDeviceIds: string[]
    revokedProxyTokens: number
    pausedCronJobIds: string[]
    killedProcessCount: number
  } {
    this.warmStandbyPool.evictUser(userId)
    this.warmStandbyCooldowns.delete(userId)
    const revokedDeviceIds = this.deviceStore.revokeUser(userId)
    if (revokedDeviceIds.length > 0 && this.activeHost) {
      const idSet = new Set(revokedDeviceIds)
      for (const deviceId of idSet) {
        this.activeHost.revokePairingDevice(deviceId)
      }
      this.activeHost.closeSocketsForDevices?.(idSet)
    }
    const revokedProxyTokens = this.aiMeteringProxy.revokeUserTokens(userId)
    const pausedCronJobIds = this.cronGuard.pauseUserJobs(userId, reason)
    this.revalidator.invalidate(userId)
    const killedProcessCount = this.killActiveProcessesForUser(userId)
    return { revokedDeviceIds, revokedProxyTokens, pausedCronJobIds, killedProcessCount }
  }

  attachHost(host: FengshenRpcServerBridgeHost): void {
    this.activeHost = host
  }

  async start(host: FengshenRpcServerBridgeHost): Promise<number | null> {
    this.activeHost = host
    if (!this.config.enabled || !this.config.internalHmacSecret) {
      return null
    }
    if (this.internalServer) {
      return this.internalServer.port
    }

    // Phase 1 (P1-3) fail-fast: refuse to boot managed multi-user mode without a loopback revalidator.
    if (!this.revalidator.hasFetcher) {
      throw new Error(
        `托管多用户模式缺少合法的本机在岗校验通道（authGateUrl=${this.config.authGateUrl || '(empty)'} 必须为 http://127.0.0.1:<port> 且配置内部 HMAC 密钥）。`
      )
    }

    // R2 fail-fast startup check: refuse to boot half-broken if bwrap --unshare-net bridge/node is missing.
    assertSandboxBridgeReady(this.config)

    // Start local AI metering proxy & DingTalk egress whitelist proxy (UDS + loopback)
    const proxyDir = join(resolve(this.config.tenantRoot), '.proxy')
    const aiInfo = await this.aiMeteringProxy.start({
      socketPath: process.platform === 'linux' ? join(proxyDir, 'ai-meter.sock') : undefined
    })
    this.egressProxy.setLocalAiProxyPort(aiInfo.port)
    await this.egressProxy.start({
      socketPath: process.platform === 'linux' ? join(proxyDir, 'egress.sock') : undefined
    })
    if (process.platform === 'linux') {
      await this.pgUdsBridge.start(join(proxyDir, 'pg.sock'))
    }
    await this.collectionSandboxBridge.start({
      socketPath: process.platform === 'linux' ? join(proxyDir, 'collection.sock') : undefined
    })

    this.revalidator.startPeriodicSweep(() =>
      this.deviceStore.listBindings().map((b) => b.userContext)
    )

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
          this.scheduleWarmStandby(device.deviceId)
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
        },
        deactivateUser: (userId, reason) => this.deactivateUserImmediately(userId, reason)
      }
    )
    this.warmStandbyStopping = false
    return this.internalServer.start()
  }

  async stop(): Promise<void> {
    this.warmStandbyStopping = true
    await this.collectionSandboxBridge.stop()
    this.warmStandbyPool.disposeAll()
    this.warmStandbyCooldowns.clear()
    this.revalidator.stopPeriodicSweep()
    if (this.internalServer) {
      await this.internalServer.stop()
      this.internalServer = null
    }
    await this.pgUdsBridge.stop()
    await this.egressProxy.stop()
    await this.aiMeteringProxy.stop()
  }

  resolveBinding(
    deviceId: string,
    deviceToken?: string | null,
    parentDeviceId?: string | null
  ): PersistedDeviceBinding | null {
    const direct = this.deviceStore.resolve(deviceId, deviceToken)
    if (direct) {
      return direct
    }
    if (parentDeviceId && parentDeviceId !== deviceId) {
      const parentBinding = this.deviceStore.resolve(parentDeviceId)
      if (parentBinding) {
        return this.deviceStore.bindDevice({
          deviceId,
          deviceToken: deviceToken ?? undefined,
          userContext: parentBinding.userContext,
          seatDatabaseUrl: parentBinding.seatDatabaseUrl
        })
      }
    }
    return null
  }

  /**
   * Resolves persisted device binding and performs <=30s fail-closed `is_active` revalidation.
   * Used both before `rpc.readStagedReply` / `rpc.callInParts` unwrapping and inside `guardRpcRequestAsync`.
   */
  async authenticateAndRevalidateDevice(args: {
    deviceId: string
    parentDeviceId?: string | null
    deviceToken?: string | null
    method?: string
    params?: unknown
  }): Promise<
    { ok: true; binding: PersistedDeviceBinding } | { ok: false; code: string; message: string }
  > {
    const binding = this.resolveBinding(args.deviceId, args.deviceToken, args.parentDeviceId)
    if (!binding) {
      return {
        ok: false,
        code: 'unauthorized',
        message: '登录身份已失效或已撤权，请重新使用风神账号登录。'
      }
    }
    if (args.method?.startsWith('fengshen.teamMembers.')) {
      try {
        requireTeamMembersManager(binding.userContext)
      } catch (error) {
        if (error instanceof TeamMembersBridgeError) {
          return { ok: false, code: error.code, message: error.message }
        }
        throw error
      }
    }
    if (args.method === 'fengshen.account.changePassword' && Object.hasOwn(args, 'params')) {
      try {
        validateOwnPasswordRpcParams(binding.userContext, args.params)
      } catch (error) {
        if (error instanceof TeamMembersBridgeError) {
          return { ok: false, code: error.code, message: error.message }
        }
        return { ok: false, code: 'account_unavailable', message: '修改密码失败，请稍后重试。' }
      }
    }
    const activeCheck = await this.revalidator.ensureActive(binding.userContext)
    if (!activeCheck.active) {
      return { ok: false, ...revalidationFailureError(activeCheck.reason) }
    }
    return { ok: true, binding }
  }

  /**
   * R2 async RPC ingress guard: runs <=30s live `is_active` revalidation first (kicking sockets
   * and pausing cron jobs on deactivation), then enforces strict default-deny whitelist & isolation.
   */
  async guardRpcRequestAsync(args: {
    deviceId: string
    parentDeviceId?: string | null
    deviceToken?: string | null
    method: string
    params: unknown
  }): Promise<
    { ok: true; binding: PersistedDeviceBinding } | { ok: false; code: string; message: string }
  > {
    const auth = await this.authenticateAndRevalidateDevice(args)
    if (!auth.ok) {
      return auth
    }
    const result = this.guardRpcRequest(args)
    if (
      result.ok &&
      (args.method === 'aiVault.listSessions' || args.method === 'agentSession.list')
    ) {
      const { userId } = result.binding.userContext
      if (!this.warmStandbyPool.hasUser(userId) && !this.activeProcessesByUser.has(userId)) {
        this.scheduleWarmStandby(result.binding.deviceId)
      }
    }
    return result
  }

  /**
   * Synchronous default-deny whitelist, path realpath rewrite, ownership, and quota guard
   * at WebSocket RPC ingress.
   */
  guardRpcRequest(args: {
    deviceId: string
    parentDeviceId?: string | null
    deviceToken?: string | null
    method: string
    params: unknown
  }): { ok: true; binding: PersistedDeviceBinding } | { ok: false; code: string; message: string } {
    const binding = this.resolveBinding(args.deviceId, args.deviceToken, args.parentDeviceId)
    if (!binding) {
      return {
        ok: false,
        code: 'unauthorized',
        message: '登录身份已失效或已撤权，请重新使用风神账号登录。'
      }
    }

    // Phase 1 (P0-1): Strict default-deny whitelist lookup.
    const policy = lookupManagedRpcPolicy(args.method)
    if (!policy) {
      return {
        ok: false,
        code: FORBIDDEN_MANAGED_METHOD_CODE,
        message: FORBIDDEN_MANAGED_METHOD_MESSAGE
      }
    }

    const user = binding.userContext
    const params =
      args.params && typeof args.params === 'object' && !Array.isArray(args.params)
        ? (args.params as Record<string, unknown>)
        : {}

    let projectRequest: ProjectRequest | undefined
    try {
      if (policy.kind === 'bootstrap_readonly') {
        if (policy.optionalSessionIdFields) {
          for (const field of policy.optionalSessionIdFields) {
            const sid = readNestedStringField(params, field)
            if (sid) {
              this.ownershipStore.assertSessionAccess(sid, user)
            }
          }
        }
      } else if (policy.kind === 'session_create') {
        // P0-6 + P1-1: forbid AttachParams & resumeFrom, lock worktree, validate forkFrom & firstMessage paths
        const projectId = validateCreateSessionRpcParams({
          tenantRoot: this.config.tenantRoot,
          sharedSkillsDir: this.config.sharedSkillsDir,
          user,
          params,
          ownershipStore: this.ownershipStore
        })
        // P0-B: Pre-bind the client-supplied new sessionId BEFORE handler execution so synchronous
        // `firstMessage` -> `foundConversation` -> `wakeDelivery(sessionId)` sees the owner immediately!
        const preBindSid =
          readNestedStringField(params, 'envelope.sessionId') ??
          readNestedStringField(params, 'sessionId')
        if (projectId) {
          const instructions = projectStore.getProjectInstructions(this.config.tenantRoot, user.userId, projectId)
          if (injectProjectInstructions(objectRecord(params.firstMessage)?.body, instructions)) {
            refreshAgentSessionPayloadFingerprint('agentSession.create', params)
          }
          projectRequest = { projectId }
        }
        if (preBindSid) {
          if (projectId && this.isSessionActive(preBindSid) &&
              projectStore.getSessionProjectId(this.config.tenantRoot, user.userId, preBindSid) !== projectId) {
            throw new projectStore.ProjectStoreError('project_has_active_session', '对话进行中，请先停止对话再修改项目归属。')
          }
          this.ownershipStore.bindCreatedSession(preBindSid, user)
          if (projectId) {
            projectStore.bindSessionToProject(this.config.tenantRoot, user.userId, {
              sessionId: preBindSid,
              projectId
            })
          }
        }
      } else if (policy.kind === 'session_scoped') {
        let sessionId: string | null = null
        for (const field of policy.sessionIdFields) {
          sessionId = readNestedStringField(params, field)
          if (sessionId) {
            break
          }
        }
        if (!sessionId) {
          return { ok: false, code: 'forbidden', message: '缺少有效的私密会话标识。' }
        }
        // Fail-closed: unowned or other-user sessionId is ALWAYS refused (no first-come-first-served claiming).
        this.ownershipStore.assertSessionAccess(sessionId, user)

        if (args.method === 'aiVault.deleteSession') {
          validateAiVaultDeleteSessionParams({
            tenantRoot: this.config.tenantRoot,
            params,
            user,
            ownershipStore: this.ownershipStore
          })
          projectRequest = { deletedSessionId: sessionId }
        }

        if (policy.validatesVisualImageSrc) {
          validateVisualImageRpcParams({
            tenantRoot: this.config.tenantRoot,
            user,
            params
          })
        }
        if (policy.validatesSendBody === 'send') {
          const body =
            params.body && typeof params.body === 'object' && !Array.isArray(params.body)
              ? (params.body as Record<string, unknown>)
              : null
          if (body) {
            validateSendMessagePaths({
              tenantRoot: this.config.tenantRoot,
              sharedSkillsDir: this.config.sharedSkillsDir,
              user,
              blocks: body.blocks,
              skills: body.skills
            })
          }
        } else if (policy.validatesSendBody === 'queuedUpdate') {
          validateSendMessagePaths({
            tenantRoot: this.config.tenantRoot,
            sharedSkillsDir: this.config.sharedSkillsDir,
            user,
            images: params.images,
            skills: params.skills
          })
        }
        if (policy.consumesQuota) {
          const capCheck = this.quotaGuard.checkCanConsume(user, new Date(this.nowFn()))
          if (!capCheck.allowed) {
            return { ok: false, code: 'quota_exceeded', message: capCheck.message }
          }
        }
        if (args.method === 'agentSession.send' || args.method === 'agentSession.sendRecorded') {
          const instructions = projectStore.getProjectInstructionsForSession(
            this.config.tenantRoot, user.userId, sessionId
          )
          if (injectProjectInstructions(params.body, instructions)) {
            refreshAgentSessionPayloadFingerprint(args.method, params)
          }
        }
      } else if (policy.kind === 'file_scoped') {
        // P0-2 + P1-1: Realpath symlink escape check + in-place rewrite of worktree & clean relative paths.
        validateAndRewriteFileRpcParams({
          tenantRoot: this.config.tenantRoot,
          user,
          params,
          rule: policy
        })
      } else if (policy.kind === 'list_filtered') {
        if (args.method === 'aiVault.resolveSessionTitles') {
          validateResolveSessionTitlesParams({
            params,
            user,
            ownershipStore: this.ownershipStore
          })
        }
      }
      // `fengshen_custom` passes ingress and is validated inside `handleBuiltinRpc`.
    } catch (error) {
      if (error instanceof MultiUserAccessError) {
        return { ok: false, code: error.code, message: error.message }
      }
      const quotaMsg = formatFriendlyQuotaError(error)
      if (quotaMsg) {
        return { ok: false, code: 'quota_exceeded', message: quotaMsg }
      }
      return { ok: false, code: 'forbidden', message: '访问被拒绝。' }
    }

    if (policy.kind === 'session_scoped' && policy.validatesSendBody === 'send') {
      this.refreshAdvisorCollectionContextInBackground(user, params)
    }
    if (projectRequest) {
      const requestBinding = { ...binding }
      this.projectRequests.set(requestBinding, projectRequest)
      return { ok: true, binding: requestBinding }
    }
    return { ok: true, binding }
  }

  /**
   * Server-side post-handler result filter (fail-closed) for `list_filtered` and sanitized
   * `bootstrap_readonly` (`settings.get`, `ui.get`) RPCs.
   */
  filterRpcResult(
    method: string,
    result: unknown,
    user: FengshenUserContext
  ): unknown | typeof DROP_FILTERED_FRAME {
    const policy = lookupManagedRpcPolicy(method)
    if (!policy) {
      return DROP_FILTERED_FRAME
    }
    if (
      policy.kind === 'list_filtered' ||
      (policy.kind === 'bootstrap_readonly' && policy.sanitizeResponse)
    ) {
      return filterManagedRpcResult({
        method,
        result,
        user,
        ownershipStore: this.ownershipStore
      })
    }
    return result
  }

  /**
   * P0-1: Transforms an `RpcResponse` object BEFORE `limitRuntimeRpcReplySize` / `stagedReplies`
   * caches or transmits it!
   *  - On `session_create` success, authoritatively binds returned sessionId(s) to `binding.userContext`.
   *  - On `list_filtered` / sanitized `settings.get` & `ui.get`, filters/redacts `response.result`.
   *  - Returns `null` when a cross-user streaming event must be dropped completely.
   */
  transformManagedRpcResponse<T extends { ok: boolean; result?: unknown }>(
    method: string,
    binding: PersistedDeviceBinding,
    response: T
  ): T | null {
    if (!response || typeof response !== 'object' || response.ok !== true) {
      return response
    }
    const policy = lookupManagedRpcPolicy(method)
    if (!policy) {
      return null
    }
    const projectRequest = this.projectRequests.get(binding)
    const { userId } = binding.userContext
    if (policy.kind === 'session_create') {
      const createdIds = extractCreatedSessionIds(response.result)
      for (const sid of createdIds) {
        this.ownershipStore.bindCreatedSession(sid, binding.userContext)
        if (projectRequest && 'projectId' in projectRequest) {
          projectStore.bindSessionToProject(this.config.tenantRoot, userId, {
            sessionId: sid,
            projectId: projectRequest.projectId
          })
        }
      }
      return response
    }
    if (method === 'aiVault.deleteSession' && projectRequest && 'deletedSessionId' in projectRequest) {
      const result = objectRecord(response.result)
      if (response.result !== false && result?.deleted !== false && result?.ok !== false) {
        projectStore.unbindSessionFromProject(this.config.tenantRoot, userId, projectRequest.deletedSessionId)
      }
    }
    if (
      policy.kind === 'list_filtered' ||
      (policy.kind === 'bootstrap_readonly' && policy.sanitizeResponse)
    ) {
      const filtered = this.filterRpcResult(method, response.result, binding.userContext)
      if (filtered === DROP_FILTERED_FRAME) {
        return null
      }
      return { ...response, result: filtered }
    }
    return response
  }

  /**
   * Legacy string-level reply wrapper retained for direct tests & callers outside `dispatchForDevice`.
   */
  wrapManagedReply(
    method: string,
    binding: PersistedDeviceBinding,
    reply: (response: string, method?: string) => void
  ): (response: string, replyMethod?: string) => void {
    return (rawResponse: string, replyMethod?: string) => {
      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(rawResponse) as Record<string, unknown>
      } catch {
        reply(rawResponse, replyMethod)
        return
      }
      const transformed = this.transformManagedRpcResponse(
        method,
        binding,
        parsed as { ok: boolean; result?: unknown }
      )
      if (transformed === null) {
        return
      }
      reply(JSON.stringify(transformed), replyMethod)
    }
  }

  /**
   * P0-5: Re-establishes the authoritative owner's verified AsyncLocalStorage execution context
   * for background async loops (e.g. `StructuredAgentSessionDeliveryLoop`) that outlive the
   * originating WebSocket RPC frame. Fail-closed if session is unowned or owner is revoked/inactive.
   */
  async runForOwnedSession<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const ownerUserId = this.ownershipStore.ownerOfSession(sessionId)
    if (ownerUserId === undefined) {
      throw new Error(
        `Refusing background session delivery for unowned session (${sessionId}) in managed multi-user mode`
      )
    }
    const binding = this.deviceStore.findByUserId(ownerUserId)
    if (!binding) {
      throw new Error(
        `Refusing background session delivery: owner u_${ownerUserId} has no active device binding`
      )
    }
    return this.trackActive(this.activeDeliverySessions, sessionId, async () => {
      const active = await this.revalidator.ensureActive(binding.userContext)
      if (!active.active) {
        throw new Error(
          `Refusing background session delivery: owner u_${ownerUserId} is inactive (${active.reason})`
        )
      }
      return this.runWithBinding(binding, fn)
    })
  }

  isSessionActive(sessionId: string): boolean {
    return this.activeDeliverySessions.has(sessionId)
  }

  private async trackActive<T>(counts: Map<string, number>, key: string, fn: () => Promise<T>): Promise<T> {
    counts.set(key, (counts.get(key) ?? 0) + 1)
    try {
      return await fn()
    } finally {
      const remaining = (counts.get(key) ?? 1) - 1
      if (remaining > 0) {
        counts.set(key, remaining)
      } else {
        counts.delete(key)
      }
    }
  }

  /**
   * Executes a heavy workload gated by BOTH tenant-level concurrency (2-3) AND host-level
   * cross-tenant `flock` global semaphore (<=9).
   */
  async runHeavyWithTwoLevelGate<T>(
    tenantSlug: string,
    fn: () => Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    return this.heavyQueue.run(
      () => this.globalSemaphore.run(tenantSlug, () => fn(), signal),
      signal
    )
  }

  private scheduleWarmStandby(deviceId: string): void {
    if (!this.warmStandbyStopping && this.warmStandbyPool.enabled) {
      setImmediate(() => {
        void this.triggerWarmStandbyForBinding(deviceId).catch(() => undefined)
      }).unref?.()
    }
  }

  private async triggerWarmStandbyForBinding(deviceId: string): Promise<void> {
    if (this.warmStandbyStopping || !this.warmStandbyPool.enabled) {
      return
    }
    const binding = this.deviceStore.resolve(deviceId)
    if (!binding) {
      return
    }
    const { userContext: user } = binding
    const { userId } = user
    const canSpawn = (): boolean =>
      !this.warmStandbyStopping && !this.activeProcessesByUser.has(userId)
    if (this.warmStandbyPool.hasUser(userId) || !canSpawn()) {
      return
    }
    const now = Date.now()
    if (now < (this.warmStandbyCooldowns.get(userId) ?? 0)) {
      return
    }
    for (const [id, expiresAt] of this.warmStandbyCooldowns) {
      if (expiresAt <= now) {
        this.warmStandbyCooldowns.delete(id)
      }
    }
    this.warmStandbyCooldowns.set(userId, now + WARM_STANDBY_COOLDOWN_MS)
    const active = await this.revalidator.ensureActive(user)
    if (!active.active || !canSpawn()) {
      return
    }
    const current = this.deviceStore.resolve(deviceId)
    if (
      !current ||
      current.seatDatabaseUrl !== binding.seatDatabaseUrl ||
      JSON.stringify(current.userContext) !== JSON.stringify(user)
    ) {
      return
    }
    await this.runWithBinding(current, () => {
      const ctx = executionContextStorage.getStore()!
      return this.warmStandbyPool.warmupForUser({
        user: ctx.user,
        seatDatabaseUrl: ctx.seatDatabaseUrl,
        localAiProxyToken: ctx.localAiProxyToken,
        localAiProxyUrl: ctx.localAiProxyUrl,
        egressProxyUrl: ctx.egressProxyUrl,
        collectionBridgeUrl: ctx.collectionBridgeUrl,
        proxySocketDir: ctx.proxySocketDir,
        baseEnv: withoutFallbackGatewayCredentials(process.env),
        canSpawn
      })
    })
  }

  runWithBinding<T>(binding: PersistedDeviceBinding, fn: () => Promise<T>): Promise<T> {
    const tokenRec = this.aiMeteringProxy.mintUserToken(binding.userContext)
    const ctx: ActiveFengshenExecutionContext = {
      user: binding.userContext,
      seatDatabaseUrl: binding.seatDatabaseUrl ?? '',
      deviceId: binding.deviceId,
      config: this.config,
      localAiProxyToken: tokenRec.token,
      localAiProxyUrl: this.aiMeteringProxy.baseUrl || undefined,
      egressProxyUrl: this.egressProxy.proxyUrl || undefined,
      collectionBridgeUrl: this.collectionSandboxBridge.baseUrl || undefined,
      proxySocketDir: join(resolve(this.config.tenantRoot), '.proxy'),
      onChildSpawned: (child) => this.trackChildProcess(binding.userContext.userId, child)
    }
    const request = this.projectRequests.get(binding)
    if (request && 'projectId' in request) {
      const { projectId } = request
      const key = `${ctx.user.userId}:${projectId}`
      return this.trackActive(this.activeProjectCreates, key, () =>
        executionContextStorage.run({ ...ctx, creatingProjectId: projectId }, fn)
      )
    }
    return executionContextStorage.run(ctx, fn)
  }

  computeCronJitterMs(jobId: string, cronExpr: string): number {
    return computeOnTheHourJitterMs(jobId, cronExpr, this.config.cronHourlyMaxJitterSec)
  }

  /**
   * Executes the fault-isolated Cron auto-broadcast hook after a scheduled task finishes.
   * Resolves `broadcastChannelIds` from explicit input or persisted `ManagedCronJobGuard` state.
   */
  async dispatchCronBroadcast(args: {
    jobId?: string
    jobName: string
    rawContent: string
    title?: string
    broadcastChannelIds?: readonly string[]
  }): Promise<CronBroadcastSummary> {
    const channelIds =
      args.broadcastChannelIds !== undefined
        ? args.broadcastChannelIds
        : args.jobId
          ? this.cronGuard.getJob(args.jobId)?.broadcastChannelIds
          : undefined
    return this.dingtalkBroadcast.executeCronBroadcastHook({
      jobName: args.jobName,
      rawContent: args.rawContent,
      title: args.title,
      broadcastChannelIds: channelIds
    })
  }

  private async requireActiveCollectionUser(user: FengshenUserContext): Promise<void> {
    const active = await this.revalidator.ensureActive(user)
    if (!active.active) {
      const error = revalidationFailureError(active.reason)
      throw new CollectionBridgeError(error.code, error.message)
    }
  }

  private collectionLoopbackOptions(user: FengshenUserContext) {
    return {
      actor: user,
      authGateUrl: this.config.authGateUrl,
      hmacSecret: this.config.internalHmacSecret
    }
  }

  private platformAdminLoopbackOptions(user: FengshenUserContext): PlatformAdminLoopbackOptions {
    return {
      actor: user,
      authGateUrl: this.config.authGateUrl,
      hmacSecret:
        process.env.ORCA_PLATFORM_ADMIN_HMAC_SECRET?.trim() || this.config.internalHmacSecret,
      fetchImpl: this.platformAdminFetch
    }
  }

  private teamMembersLoopbackOptions(user: FengshenUserContext): TeamMembersLoopbackOptions {
    return { ...this.collectionLoopbackOptions(user), fetchImpl: this.teamMembersFetch }
  }

  async getAdvisorCollectionContext(
    user: FengshenUserContext,
    queryText?: string
  ): Promise<CollectionAdvisorContext | null> {
    if (queryText !== undefined && !isCollectionTroubleshootingQuery(queryText)) {
      return null
    }
    await this.requireActiveCollectionUser(user)
    const status = await fetchCollectionStatusLoopback(this.collectionLoopbackOptions(user))
    return buildCollectionAdvisorContext(status)
  }

  private refreshAdvisorCollectionContextInBackground(
    user: FengshenUserContext,
    params: Record<string, unknown>
  ): void {
    if (this.advisorCollectionRefreshes.has(user.userId)) {
      return
    }
    const body = params.body as { blocks?: unknown } | null | undefined
    if (!Array.isArray(body?.blocks)) {
      return
    }
    let text = ''
    const blocks: unknown[] = body.blocks
    for (const block of blocks) {
      if (!block || typeof block !== 'object') {
        continue
      }
      const { type, text: blockText } = block as Record<string, unknown>
      if (type === 'text' && typeof blockText === 'string') {
        text += `${blockText.slice(0, 4096 - text.length)} `
        if (text.length >= 4096) {
          break
        }
      }
    }
    if (!isCollectionTroubleshootingQuery(text)) {
      return
    }
    this.advisorCollectionRefreshes.add(user.userId)
    void Promise.resolve()
      .then(() => this.getAdvisorCollectionContext(user))
      .then((context) => {
        if (context) {
          syncUserCollectionAdvisorContextFile(this.config.tenantRoot, user.userId, context)
        }
      })
      .catch(() => undefined)
      .finally(() => this.advisorCollectionRefreshes.delete(user.userId))
  }

  /**
   * Handles built-in `fengshen.*` RPCs directly without touching official RPC registries.
   */
  async handleBuiltinRpc(
    request: { id: string; method: string; params?: unknown },
    binding: PersistedDeviceBinding
  ): Promise<
    | { handled: false }
    | { handled: true; ok: true; result: unknown }
    | { handled: true; ok: false; code: string; message: string; retryAfterSeconds?: number }
  > {
    if (!request.method.startsWith('fengshen.')) {
      return { handled: false }
    }
    const p =
      request.params && typeof request.params === 'object'
        ? (request.params as Record<string, unknown>)
        : {}
    const user = binding.userContext
    try {
      switch (request.method) {
        case 'fengshen.auth.me':
          return { handled: true, ok: true, result: buildAuthMeSummary(user) }
        case 'fengshen.model.lastAutoRoute': {
          await this.requireActiveCollectionUser(user)
          const record = this.aiMeteringProxy.getLastAutoRouteForUser(user.userId)
          return {
            handled: true,
            ok: true,
            result: record
              ? { tier: record.tier, updatedAt: record.requestedAt }
              : { tier: null, updatedAt: null }
          }
        }
        case 'fengshen.account.changePassword': {
          const passwords = validateOwnPasswordRpcParams(user, p)
          await this.requireActiveCollectionUser(user)
          const result = await changeOwnPasswordLoopback({
            ...this.teamMembersLoopbackOptions(user),
            ...passwords
          })
          return { handled: true, ok: true, result }
        }
        case 'fengshen.teamMembers.overview':
        case 'fengshen.teamMembers.create':
        case 'fengshen.teamMembers.update':
        case 'fengshen.teamMembers.setStatus':
        case 'fengshen.teamMembers.resetPassword': {
          requireTeamMembersManager(user)
          await this.requireActiveCollectionUser(user)
          const options = this.teamMembersLoopbackOptions(user)
          const target = { ...options, targetUserId: p.targetUserId }
          let result: unknown
          switch (request.method) {
            case 'fengshen.teamMembers.overview':
              result = await fetchTeamMembersOverviewLoopback(options)
              break
            case 'fengshen.teamMembers.create':
              result = await createTeamMemberLoopback({ ...options, input: request.params })
              break
            case 'fengshen.teamMembers.update':
              result = await updateTeamMemberLoopback({ ...target, input: request.params })
              break
            case 'fengshen.teamMembers.setStatus':
              result = await setTeamMemberStatusLoopback({ ...target, isActive: p.isActive })
              break
            case 'fengshen.teamMembers.resetPassword':
              result = await resetTeamMemberPasswordLoopback(target)
              break
          }
          return { handled: true, ok: true, result }
        }
        case 'fengshen.projects.list':
        case 'fengshen.projects.createGroup':
        case 'fengshen.projects.renameGroup':
        case 'fengshen.projects.deleteGroup':
        case 'fengshen.projects.create':
        case 'fengshen.projects.update':
        case 'fengshen.projects.delete':
        case 'fengshen.projects.bindSession':
        case 'fengshen.projects.files.list':
        case 'fengshen.projects.files.uploadChunk':
        case 'fengshen.projects.files.downloadChunk':
        case 'fengshen.projects.files.delete': {
          const active = await this.revalidator.ensureActive(user)
          if (!active.active) {
            return { handled: true, ok: false, ...revalidationFailureError(active.reason) }
          }
          if (isOpsReadonlyUser(user)) {
            return {
              handled: true, ok: false, code: 'ops_readonly_forbidden',
              message: '运维巡检账号无权访问个人项目。'
            }
          }
          const { tenantRoot } = this.config
          const { userId } = user
          let result: unknown
          switch (request.method) {
            case 'fengshen.projects.list':
              result = projectStore.listUserProjects(tenantRoot, userId)
              break
            case 'fengshen.projects.createGroup':
              result = projectStore.createProjectGroup(tenantRoot, userId, { name: p.name })
              break
            case 'fengshen.projects.renameGroup':
              result = projectStore.renameProjectGroup(tenantRoot, userId, { groupId: p.groupId, name: p.name })
              break
            case 'fengshen.projects.deleteGroup':
              result = projectStore.deleteProjectGroup(tenantRoot, userId, { groupId: p.groupId })
              break
            case 'fengshen.projects.create':
              result = projectStore.createProject(tenantRoot, userId, {
                name: p.name, groupId: p.groupId, instructions: p.instructions
              })
              break
            case 'fengshen.projects.update':
              result = projectStore.updateProject(tenantRoot, userId, {
                projectId: p.projectId, name: p.name, groupId: p.groupId, instructions: p.instructions
              })
              break
            case 'fengshen.projects.delete':
              if (typeof p.projectId === 'string' && this.activeProjectCreates.has(`${userId}:${p.projectId}`)) {
                throw new projectStore.ProjectStoreError('project_has_active_session', '该项目存在进行中的对话，请先停止对话后再删除。')
              }
              result = projectStore.deleteProject(tenantRoot, userId, {
                projectId: p.projectId, isSessionActive: (sid) => this.isSessionActive(sid)
              })
              break
            case 'fengshen.projects.bindSession': {
              const sessionId = typeof p.sessionId === 'string' ? p.sessionId.trim() : ''
              if (!sessionId) {
                throw new projectStore.ProjectStoreError('invalid_params', '缺少有效的对话标识。')
              }
              this.ownershipStore.assertSessionAccess(sessionId, user)
              if (this.isSessionActive(sessionId)) {
                throw new projectStore.ProjectStoreError('project_has_active_session', '对话进行中，请先停止对话再修改项目归属。')
              }
              const projectId = projectStore.bindSessionToProject(tenantRoot, userId, { sessionId, projectId: p.projectId })
              result = { ok: true, sessionId, projectId }
              break
            }
            case 'fengshen.projects.files.list':
              result = projectStore.listProjectFiles(tenantRoot, userId, { projectId: p.projectId })
              break
            case 'fengshen.projects.files.uploadChunk': {
              const quotaMb = this.config.userWorkspaceQuotaMb
              result = projectStore.uploadProjectFileChunk(tenantRoot, userId, {
                projectId: p.projectId, fileName: p.fileName, contentBase64: p.contentBase64,
                offset: p.offset, totalSize: p.totalSize, quotaMb
              })
              break
            }
            case 'fengshen.projects.files.downloadChunk':
              result = projectStore.downloadProjectFileChunk(tenantRoot, userId, {
                projectId: p.projectId, relativePath: p.relativePath, offset: p.offset, length: p.length
              })
              break
            case 'fengshen.projects.files.delete':
              result = projectStore.deleteProjectFile(tenantRoot, userId, {
                projectId: p.projectId, relativePath: p.relativePath
              })
              break
          }
          return { handled: true, ok: true, result }
        }
        case 'fengshen.workspace.readImage':
          return await this.handleWorkspaceReadImageRpc(p, user)
        case 'fengshen.persona.get':
        case 'fengshen.persona.update': {
          if (!user) {
            return { handled: true, ok: false, code: 'unauthorized', message: '请先登录员工账号。' }
          }
          const active = await this.revalidator.ensureActive(user)
          if (!active.active) {
            return { handled: true, ok: false, ...revalidationFailureError(active.reason) }
          }
          const { tenantRoot } = this.config
          const { userId } = user
          const displayName = user.displayName || user.username
          if (request.method === 'fengshen.persona.get') {
            return {
              handled: true,
              ok: true,
              result: { ok: true, displayName, ...readEmployeePersona(tenantRoot, userId) }
            }
          }
          const raw = request.params
          let patch = raw
          if (raw && typeof raw === 'object') {
            const prototype = Object.getPrototypeOf(raw)
            if (prototype === Object.prototype || prototype === null) {
              const fields = Object.getOwnPropertyDescriptors(raw)
              for (const key of ['userId', 'tenantId', 'user_id', 'tenant_id']) {
                delete fields[key]
              }
              patch = Object.create(null, fields)
            }
          }
          const { record, identityChanged } = updateEmployeePersona(tenantRoot, userId, patch)
          if (identityChanged) {
            this.warmStandbyPool.evictUser(userId)
            this.warmStandbyCooldowns.delete(userId)
          }
          return {
            handled: true,
            ok: true,
            result: { ok: true, displayName, ...record, warmStandbyEvicted: identityChanged }
          }
        }
        case 'fengshen.usage.summary':
        case 'fengshen.usage.setEmployeeDailyCap': {
          await this.requireActiveCollectionUser(user)
          if (isOpsReadonlyUser(user)) {
            return {
              handled: true,
              ok: false,
              code: 'ops_readonly_forbidden',
              message: '运维巡检账号无权查看企业员工额度明细。'
            }
          }
          if (request.method === 'fengshen.usage.summary') {
            const period = p.period === undefined ? 'month' : p.period
            if (period !== 'today' && period !== 'month') {
              return {
                handled: true,
                ok: false,
                code: 'invalid_period',
                message: '统计周期必须为 today 或 month。'
              }
            }
            return {
              handled: true,
              ok: true,
              result: this.quotaGuard.getUsageSummary(user, period, new Date(this.nowFn()))
            }
          }
          if (!canManageTeamUsage(user)) {
            return {
              handled: true,
              ok: false,
              code: 'usage_manage_forbidden',
              message: '仅企业管理员可调整成员每日额度上限。'
            }
          }
          const { targetUserId, dailyCap, dailyCapPoints } = p
          if (dailyCapPoints !== undefined) {
            if (
              typeof targetUserId !== 'number' ||
              !Number.isSafeInteger(targetUserId) ||
              targetUserId <= 0 ||
              (dailyCapPoints !== null &&
                (typeof dailyCapPoints !== 'number' ||
                  !Number.isFinite(dailyCapPoints) ||
                  dailyCapPoints < 1 ||
                  dailyCapPoints > 10_000_000))
            ) {
              return {
                handled: true,
                ok: false,
                code: 'invalid_params',
                message: '员工 ID 必须为正安全整数，每日观澜算力上限必须为 1 至 10000000 的正数或 null。'
              }
            }
            this.quotaGuard.setUserDailyComputeCap(user, targetUserId, dailyCapPoints)
            return {
              handled: true,
              ok: true,
              result: { ok: true, targetUserId, dailyCapPoints }
            }
          }
          if (
            typeof targetUserId !== 'number' ||
            !Number.isSafeInteger(targetUserId) ||
            targetUserId <= 0 ||
            (dailyCap !== null &&
              (typeof dailyCap !== 'number' ||
                !Number.isInteger(dailyCap) ||
                dailyCap < 1 ||
                dailyCap > 100_000_000))
          ) {
            return {
              handled: true,
              ok: false,
              code: 'invalid_params',
              message: '员工 ID 必须为正安全整数，每日额度必须为 1 至 100000000 的整数或 null。'
            }
          }
          this.quotaGuard.setUserDailyCap(user, targetUserId, dailyCap)
          return { handled: true, ok: true, result: { ok: true, targetUserId, dailyCap } }
        }
        case 'fengshen.platformAdmin.overview':
        case 'fengshen.platformAdmin.triggerCollection':
        case 'fengshen.platformAdmin.setTenantStatus':
        case 'fengshen.platformAdmin.setTenantQuota':
        case 'fengshen.platformAdmin.onboardTenant':
        case 'fengshen.platformAdmin.updateSchedulerConfig':
        case 'fengshen.platformAdmin.updatePlanPresets':
        case 'fengshen.platformAdmin.syncTenantSeats':
        case 'fengshen.platformAdmin.listTenantBosses':
        case 'fengshen.platformAdmin.createTenantBoss': {
          const method = request.method
          requirePlatformAdminTier(
            user,
            method !== 'fengshen.platformAdmin.overview' &&
              method !== 'fengshen.platformAdmin.triggerCollection'
          )
          await this.requireActiveCollectionUser(user)
          const options = this.platformAdminLoopbackOptions(user)
          const tenantId = typeof p.tenantId === 'string' ? p.tenantId : ''
          let result: unknown
          switch (method) {
            case 'fengshen.platformAdmin.overview':
              result = await fetchPlatformAdminOverviewLoopback({
                ...options,
                aiGatewayHealth: this.aiMeteringProxy.getUpstreamHealth()
              })
              break
            case 'fengshen.platformAdmin.triggerCollection':
              result = await triggerPlatformAdminCollectionLoopback({
                ...options,
                tenantId,
                taskKey: p.taskKey as string | undefined,
                accountId: p.accountId as string | number | undefined
              })
              break
            case 'fengshen.platformAdmin.setTenantStatus':
              result = await setPlatformAdminTenantStatusLoopback({
                ...options,
                tenantId,
                enabled: p.enabled as boolean
              })
              break
            case 'fengshen.platformAdmin.setTenantQuota':
              result = await setPlatformAdminTenantQuotaLoopback({
                ...options,
                tenantId,
                monthlyQuota: p.monthlyQuota as number | null | undefined,
                monthlyQuotaPoints: p.monthlyQuotaPoints as number | null | undefined,
                planTier: p.planTier as PlatformAdminPlanTierKey | 'custom' | null | undefined
              })
              break
            case 'fengshen.platformAdmin.onboardTenant': {
              const input: PlatformAdminOnboardTenantInput = {
                companyName: p.companyName as string,
                slug: p.slug as string,
                bossUsername: p.bossUsername as string,
                bossName: p.bossName as string | null | undefined,
                boss_name: p.boss_name as string | null | undefined,
                monthlyQuota: p.monthlyQuota as number | null | undefined,
                monthlyQuotaPoints: p.monthlyQuotaPoints as number | null | undefined,
                planTier: p.planTier as PlatformAdminPlanTierKey | 'custom' | null | undefined,
                agencyId: p.agencyId as string | null | undefined
              }
              result = await onboardPlatformAdminTenantLoopback({ ...options, input })
              break
            }
            case 'fengshen.platformAdmin.updatePlanPresets':
              result = await updatePlatformAdminPlanPresetsLoopback({
                ...options,
                presets: p.presets as PlatformAdminPlanPreset[]
              })
              break
            case 'fengshen.platformAdmin.updateSchedulerConfig':
              result = await updatePlatformAdminSchedulerConfigLoopback({
                ...options,
                config: p.config as PlatformAdminSchedulerUpdateInput
              })
              break
            case 'fengshen.platformAdmin.syncTenantSeats':
              result = await syncPlatformAdminTenantSeatsLoopback({ ...options, tenantId })
              break
            case 'fengshen.platformAdmin.listTenantBosses':
              result = await listPlatformAdminTenantBossesLoopback({ ...options, tenantId })
              break
            case 'fengshen.platformAdmin.createTenantBoss': {
              const input: PlatformAdminCreateTenantBossInput = {
                tenantId,
                username: typeof p.username === 'string' ? p.username : '',
                displayName:
                  typeof p.displayName === 'string' || p.displayName === null || p.displayName === undefined
                    ? p.displayName
                    : null,
                password:
                  typeof p.password === 'string' || p.password === null || p.password === undefined
                    ? p.password
                    : null
              }
              result = await createPlatformAdminTenantBossLoopback({ ...options, input })
              break
            }
          }
          return { handled: true, ok: true, result }
        }
      }
      if (request.method === 'fengshen.collection.advisorContext') {
        return { handled: true, ok: true, result: await this.getAdvisorCollectionContext(user) }
      }
      if (
        request.method === 'fengshen.collection.status' ||
        request.method === 'fengshen.collection.diagnose'
      ) {
        await this.requireActiveCollectionUser(user)
        const options = this.collectionLoopbackOptions(user)
        const result =
          request.method === 'fengshen.collection.status'
            ? await fetchCollectionStatusLoopback(options)
            : await diagnoseCollectionLoopback(options)
        return { handled: true, ok: true, result }
      }
      if (
        request.method === 'fengshen.collection.action' ||
        request.method === 'fengshen.collection.schedule'
      ) {
        await this.requireActiveCollectionUser(user)
        if (!canManageCollectionUser(user)) {
          throw new CollectionBridgeError(
            'collection_manage_forbidden',
            '仅企业老板、操盘手或具备采集管理权限的管理员可执行此操作。'
          )
        }
        const options = { ...this.collectionLoopbackOptions(user), input: p }
        const result =
          request.method === 'fengshen.collection.schedule'
            ? await updateCollectionScheduleLoopback(options)
            : await performCollectionActionLoopback(options)
        return { handled: true, ok: true, result }
      }
      if (
        request.method === 'fengshen.collection.remoteLoginTicket' ||
        request.method === 'fengshen.collection.remoteLoginRecheck'
      ) {
        await this.requireActiveCollectionUser(user)
        const options = this.collectionLoopbackOptions(user)
        const result =
          request.method === 'fengshen.collection.remoteLoginTicket'
            ? await issueRemoteLoginTicketLoopback(options)
            : await recheckRemoteLoginLoopback(options)
        return { handled: true, ok: true, result }
      }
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
      if (request.method === 'fengshen.modules.bossPreviewPromote') {
        return {
          handled: true,
          ok: true,
          result: this.moduleEngine.previewBossPromoteToCompany(
            user,
            Number(p.targetUserId),
            String(p.moduleId ?? '')
          )
        }
      }
      if (request.method === 'fengshen.modules.bossPromote') {
        return {
          handled: true,
          ok: true,
          result: this.moduleEngine.bossPromoteToCompany(
            user,
            Number(p.targetUserId),
            String(p.moduleId ?? ''),
            {
              reviewConfirmed: p.reviewConfirmed === true,
              expectedPreviewDigest:
                typeof p.expectedPreviewDigest === 'string' ? p.expectedPreviewDigest : ''
            }
          )
        }
      }
      if (request.method === 'fengshen.modules.runZeroToken') {
        const res = await this.runHeavyWithTwoLevelGate(user.tenantSlug, () =>
          this.moduleEngine.runZeroToken({
            actor: user,
            scope: (String(p.scope ?? 'official') as ModuleScope) || 'official',
            moduleId: String(p.moduleId ?? ''),
            seatDatabaseUrl: binding.seatDatabaseUrl ?? '',
            params:
              p.params && typeof p.params === 'object' ? (p.params as Record<string, unknown>) : {}
          })
        )
        return { handled: true, ok: true, result: res }
      }
      if (request.method === 'fengshen.modules.filterOptions') {
        const active = await this.revalidator.ensureActive(user)
        if (!active.active) {
          return { handled: true, ok: false, ...revalidationFailureError(active.reason) }
        }
        const res = await this.runHeavyWithTwoLevelGate(user.tenantSlug, () =>
          this.moduleEngine.getFilterOptions({
            actor: user,
            seatDatabaseUrl: binding.seatDatabaseUrl ?? ''
          })
        )
        return { handled: true, ok: true, result: res }
      }
      if (request.method === 'fengshen.dingtalk.quota') {
        return { handled: true, ok: true, result: this.dingtalkQuota.status() }
      }
      if (
        request.method === 'fengshen.dingtalk.status' ||
        request.method === 'fengshen.dingtalk.disconnect' ||
        request.method === 'fengshen.dingtalk.startBind' ||
        request.method === 'fengshen.dingtalk.cancelBind'
      ) {
        const active = await this.revalidator.ensureActive(user)
        if (!active.active) {
          return { handled: true, ok: false, ...revalidationFailureError(active.reason) }
        }
        const blockedRoles = new Set(['ops_readonly', 'ops_support', 'auditor_readonly'])
        const roleKey = String(user.role || '')
          .trim()
          .toLowerCase()
        const isOpsReadonly =
          blockedRoles.has(roleKey) ||
          (Array.isArray(user.roleCodes) &&
            user.roleCodes.some((rc) => blockedRoles.has(String(rc).trim().toLowerCase())))
        if (isOpsReadonly) {
          return {
            handled: true,
            ok: false,
            code: 'ops_readonly_forbidden',
            message: '运维巡检账号无权访问或操作员工私有钉钉工作区。'
          }
        }
        if (request.method === 'fengshen.dingtalk.status') {
          const res = await probeUserDingTalkStatus({
            tenantRoot: this.config.tenantRoot,
            userId: user.userId
          })
          return { handled: true, ok: true, result: res }
        }
        if (request.method === 'fengshen.dingtalk.startBind') {
          const res = await startUserDingTalkDeviceBind({
            tenantRoot: this.config.tenantRoot,
            userId: user.userId,
            onChildSpawned: (child) => this.trackChildProcess(user.userId, child)
          })
          return { handled: true, ok: true, result: res }
        }
        if (request.method === 'fengshen.dingtalk.cancelBind') {
          return {
            handled: true,
            ok: true,
            result: cancelUserDingTalkDeviceBind(user.userId)
          }
        }
        const res = await disconnectUserDingTalkWorkspace({
          tenantRoot: this.config.tenantRoot,
          userId: user.userId
        })
        return { handled: true, ok: true, result: res }
      }
      if (request.method.startsWith('fengshen.dingtalkBroadcast.')) {
        return await this.handleDingTalkBroadcastRpc(request.method, p, user)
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
      if (request.method === 'fengshen.workspace.readImage') {
        return formatWorkspaceImageRpcError(error)
      }
      if (request.method.startsWith('fengshen.projects.')) {
        if (error instanceof projectStore.ProjectStoreError || error instanceof MultiUserAccessError) {
          return { handled: true, ok: false, code: error.code, message: error.message }
        }
        const quotaMessage = formatFriendlyQuotaError(error)
        return quotaMessage
          ? { handled: true, ok: false, code: 'quota_exceeded', message: quotaMessage }
          : { handled: true, ok: false, code: 'projects_unavailable', message: '暂时无法操作个人项目，请稍后重试。' }
      }
      const isAccountMethod = request.method.startsWith('fengshen.account.')
      if (isAccountMethod || request.method.startsWith('fengshen.teamMembers.')) {
        if (error instanceof TeamMembersBridgeError) {
          return { handled: true, ok: false, code: error.code, message: error.message }
        }
        if (error instanceof CollectionBridgeError && error.code === 'unauthorized') {
          return { handled: true, ok: false, ...revalidationFailureError('user_deactivated') }
        }
        return {
          handled: true,
          ok: false,
          code: isAccountMethod ? 'account_unavailable' : 'team_members_unavailable',
          message: isAccountMethod ? '修改密码失败，请稍后重试。' : '团队账号服务暂不可用，请稍后重试。'
        }
      }
      if (error instanceof PlatformAdminBridgeError || error instanceof CollectionBridgeError) {
        return {
          handled: true,
          ok: false,
          code: error.code,
          message: error.message,
          ...(error.retryAfterSeconds !== undefined && {
            retryAfterSeconds: error.retryAfterSeconds
          })
        }
      }
      if (request.method.startsWith('fengshen.platformAdmin.')) {
        return {
          handled: true,
          ok: false,
          code: 'platform_admin_unavailable',
          message: '平台运维服务暂不可用，请稍后再试。'
        }
      }
      if (request.method.startsWith('fengshen.collection.')) {
        return {
          handled: true,
          ok: false,
          code: 'collection_unavailable',
          message: '数据采集暂时无法查看，请稍后重试。'
        }
      }
      if (error instanceof DingTalkBroadcastError) {
        return { handled: true, ok: false, code: error.code, message: error.message }
      }
      if (request.method.startsWith('fengshen.dingtalkBroadcast.')) {
        return {
          handled: true,
          ok: false,
          code: 'dingtalk_broadcast_unavailable',
          message: '钉钉播报服务暂不可用，请稍后重试。'
        }
      }
      if (error instanceof ModulePolicyError || error instanceof PersonaValidationError) {
        return { handled: true, ok: false, code: error.code, message: error.message }
      }
      if (request.method.startsWith('fengshen.persona.')) {
        return {
          handled: true,
          ok: false,
          code: 'persona_unavailable',
          message: '暂时无法访问人设档案，请稍后重试。'
        }
      }
      return {
        handled: true,
        ok: false,
        code: 'operation_failed',
        message: error instanceof Error ? error.message : '操作暂未完成，请稍后重试。'
      }
    }
  }

  private async handleDingTalkBroadcastRpc(
    method: string,
    p: Record<string, unknown>,
    user: FengshenUserContext
  ): Promise<
    | { handled: true; ok: true; result: unknown }
    | { handled: true; ok: false; code: string; message: string }
  > {
    const active = await this.revalidator.ensureActive(user)
    if (!active.active) {
      return { handled: true, ok: false, ...revalidationFailureError(active.reason) }
    }
    switch (method) {
      case 'fengshen.dingtalkBroadcast.list':
        return { handled: true, ok: true, result: this.dingtalkBroadcast.listChannels() }
      case 'fengshen.dingtalkBroadcast.logs': {
        const limit = typeof p.limit === 'number' && Number.isFinite(p.limit) ? p.limit : 50
        return { handled: true, ok: true, result: this.dingtalkBroadcast.listLogs(limit) }
      }
      case 'fengshen.dingtalkBroadcast.create':
        return {
          handled: true,
          ok: true,
          result: this.dingtalkBroadcast.createChannel(user, {
            name: p.name,
            webhookUrl: p.webhookUrl,
            secret: p.secret,
            remark: p.remark,
            enabled: p.enabled
          })
        }
      case 'fengshen.dingtalkBroadcast.update':
        return {
          handled: true,
          ok: true,
          result: this.dingtalkBroadcast.updateChannel(user, {
            id: p.id,
            name: p.name,
            webhookUrl: p.webhookUrl,
            secret: p.secret,
            remark: p.remark,
            enabled: p.enabled
          })
        }
      case 'fengshen.dingtalkBroadcast.delete':
        return {
          handled: true,
          ok: true,
          result: this.dingtalkBroadcast.deleteChannel(user, p.id)
        }
      case 'fengshen.dingtalkBroadcast.test':
        return {
          handled: true,
          ok: true,
          result: await this.dingtalkBroadcast.testChannel(user, p.id)
        }
      case 'fengshen.dingtalkBroadcast.send':
        return {
          handled: true,
          ok: true,
          result: await this.dingtalkBroadcast.sendManualBroadcast(user, {
            channelId: p.channelId,
            title: p.title,
            content: p.content,
            confirmed: p.confirmed
          })
        }
      case 'fengshen.dingtalkBroadcast.dispatchCron': {
        if (isOpsReadonlyUser(user)) {
          return {
            handled: true,
            ok: false,
            code: 'ops_readonly_forbidden',
            message: '运维巡检账号无权触发客户钉钉群播报。'
          }
        }
        const broadcastChannelIds = Array.isArray(p.broadcastChannelIds)
          ? p.broadcastChannelIds.filter((id): id is string => typeof id === 'string')
          : undefined
        const summary = await this.dispatchCronBroadcast({
          jobId: typeof p.jobId === 'string' ? p.jobId : undefined,
          jobName: typeof p.jobName === 'string' ? p.jobName : '定时播报任务',
          title: typeof p.title === 'string' ? p.title : undefined,
          rawContent: typeof p.content === 'string' ? p.content : '',
          broadcastChannelIds
        })
        return { handled: true, ok: true, result: summary }
      }
      default:
        return { handled: true, ok: false, code: 'method_not_found', message: '未知托管业务接口。' }
    }
  }

  private async handleWorkspaceReadImageRpc(
    p: Record<string, unknown>,
    user: FengshenUserContext
  ): Promise<
    | { handled: true; ok: true; result: unknown }
    | { handled: true; ok: false; code: string; message: string }
  > {
    const active = await this.revalidator.ensureActive(user)
    if (!active.active) {
      return { handled: true, ok: false, ...revalidationFailureError(active.reason) }
    }
    if (isOpsReadonlyUser(user)) {
      return {
        handled: true,
        ok: false,
        code: 'ops_readonly_forbidden',
        message: '运维巡检账号无权读取员工工作区图片。'
      }
    }
    const result = await readUserWorkspaceImageChunkAsync(this.config.tenantRoot, user.userId, {
      path: p.path,
      offset: p.offset,
      length: p.length
    })
    return { handled: true, ok: true, result }
  }
}

function formatWorkspaceImageRpcError(error: unknown): {
  handled: true
  ok: false
  code: string
  message: string
} {
  if (error instanceof WorkspaceImageReadError) {
    return { handled: true, ok: false, code: error.code, message: error.message }
  }
  if (error instanceof MultiUserAccessError) {
    return { handled: true, ok: false, code: error.code, message: '无权读取该路径的图片文件。' }
  }
  return {
    handled: true,
    ok: false,
    code: 'workspace_image_unavailable',
    message: '暂时无法加载该图片，请稍后重试。'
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

export function isManagedMultiUserActive(): boolean {
  return Boolean(activeController?.config.enabled) || isFengshenMultiUserEnabled()
}

/**
 * Phase 1 (P0-2) defense-in-depth guard placed on all PTY / terminal / host-shell spawn entry points.
 * No-ops completely unless managed multi-user mode is active.
 */
export function assertManagedMultiUserForbidsHostShell(site?: string): void {
  if (isManagedMultiUserActive()) {
    throw new Error(
      `Host terminal/PTY or unsandboxed shell execution is forbidden in managed multi-user mode${site ? ` (${site})` : ''}`
    )
  }
}

/**
 * Phase 1 (P0-3) shared-server pool partition key.
 * Returns `null` in personal/desktop mode; in managed multi-user mode, requires an authenticated
 * ALS user context (fail-closed) and returns a strict per-employee partition key so two employees
 * can NEVER share a pooled provider server process.
 */
export function getManagedMultiUserPoolPartitionKey(site?: string): string | null {
  if (!isManagedMultiUserActive()) {
    return null
  }
  const ctx = executionContextStorage.getStore()
  if (!ctx || !ctx.user || !Number.isInteger(ctx.user.userId) || ctx.user.userId <= 0) {
    throw new Error(
      `Refusing to open shared provider server without authenticated user context in managed multi-user mode${site ? ` (${site})` : ''}`
    )
  }
  return `fengshen_u_${ctx.user.tenantSlug}_${ctx.user.userId}`
}

/**
 * P0-A: Returns the canonical authorized directory roots (`[workspaceDir, companySharedDir]`)
 * for the currently authenticated managed user in AsyncLocalStorage (empty array outside managed mode).
 */
export function getManagedMultiUserAuthorizedExtraRoots(): string[] {
  if (!isManagedMultiUserActive()) {
    return []
  }
  const ctx = executionContextStorage.getStore()
  if (!ctx || !ctx.user || !Number.isInteger(ctx.user.userId) || ctx.user.userId <= 0) {
    return []
  }
  const layout = ensureUserDirectories(ctx.config.tenantRoot, ctx.user.userId)
  const canon = (dir: string): string => {
    try {
      return realpathSync.native(resolve(dir))
    } catch {
      return resolve(dir)
    }
  }
  return [canon(layout.workspaceDir), canon(layout.companySharedDir)]
}

/**
 * P0-A & P0-B: Resolves a managed user's authorized file/workspace root from either:
 *  - a `path:<dir>` selector (matching canonical `workspaceDir` or `companySharedDir`),
 *  - a floating workspace selector (`floating` / `id:floating` -> employee's own `workspaceDir`),
 *  - or a raw filesystem path inside `workspaceDir` / `companySharedDir`.
 * Returns `null` when managed mode is inactive, no ALS user is bound, or the selector is unauthorized.
 */
export function resolveManagedMultiUserAuthorizedRoot(
  candidatePathOrSelector: string
): string | null {
  if (!isManagedMultiUserActive()) {
    return null
  }
  const ctx = executionContextStorage.getStore()
  if (!ctx || !ctx.user || !Number.isInteger(ctx.user.userId) || ctx.user.userId <= 0) {
    return null
  }
  const roots = getManagedMultiUserAuthorizedExtraRoots()
  if (roots.length === 0) {
    return null
  }
  const [canonicalWorkspace, canonicalShared] = roots
  const trimmed = candidatePathOrSelector.trim()
  if (!trimmed) {
    return null
  }
  if (isFloatingWorkspaceSelector(trimmed) || trimmed === 'floating' || trimmed === 'id:floating') {
    return canonicalWorkspace!
  }
  const rawPath = trimmed.startsWith('path:') ? trimmed.slice('path:'.length) : trimmed
  if (trimmed.startsWith('path:')) {
    try {
      const project = projectStore.resolveOwnedProjectWorktreeDir(ctx.config.tenantRoot, ctx.user.userId, rawPath)
      if (project) {
        return isOpsReadonlyUser(ctx.user) ? null : project.canonicalProjectDir
      }
    } catch {
      return null
    }
  }
  for (const root of [canonicalWorkspace, canonicalShared]) {
    if (!root) {
      continue
    }
    try {
      const resolved = assertPathInsideRoot(root, rawPath)
      if (trimmed.startsWith('path:') ? resolved === root : true) {
        return root
      }
    } catch {
      // Not inside this root.
    }
  }
  return null
}

function sandboxPathMappingLayout(options?: {
  platform?: NodeJS.Platform
}): ReturnType<typeof userDirectoryLayout> | null {
  const ctx = executionContextStorage.getStore()
  const managedActive = isManagedMultiUserActive() || Boolean(ctx?.config.enabled)
  const platform = options?.platform ?? process.platform
  if (
    !managedActive ||
    platform !== 'linux' ||
    ctx?.config.bwrapEnabled !== true ||
    !ctx?.user ||
    !Number.isInteger(ctx.user.userId) ||
    ctx.user.userId <= 0
  ) {
    return null
  }
  return userDirectoryLayout(ctx.config.tenantRoot, ctx.user.userId)
}

export function translateHostPathToSandboxPath(
  hostPath: string,
  options?: { platform?: NodeJS.Platform; fallbackToWorkspace?: boolean }
): string | null {
  const layout = sandboxPathMappingLayout(options)
  if (!layout) {
    return hostPath
  }
  const fallback = options?.fallbackToWorkspace !== false ? '/workspace' : null
  if (typeof hostPath !== 'string' || hostPath.trim() === '' || hostPath.includes('\0')) {
    return fallback
  }
  const slashPath = hostPath.replace(/\\/g, '/')
  if (slashPath === '/workspace' || slashPath.startsWith('/workspace/')) {
    const normalized = posix.normalize(slashPath)
    if (normalized === '/workspace' || normalized.startsWith('/workspace/')) {
      return normalized
    }
    return fallback
  }
  const canon = (p: string): string => {
    try {
      return realpathSync.native(resolve(p))
    } catch {
      return resolve(p)
    }
  }
  const matchSubpath = (bases: readonly string[], targets: readonly string[]): string | null => {
    for (const base of bases) {
      for (const target of targets) {
        const rel = relative(base, target)
        if (rel === '') {
          return ''
        }
        if (rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../') && !isAbsolute(rel)) {
          return rel.replace(/\\/g, '/')
        }
      }
    }
    return null
  }
  const workspaceBases = [resolve(layout.workspaceDir), canon(layout.workspaceDir)]
  const sharedBases = [resolve(layout.companySharedDir), canon(layout.companySharedDir)]
  const targets = [canon(hostPath)]
  const workspaceRel = matchSubpath(workspaceBases, targets)
  if (workspaceRel !== null) {
    return workspaceRel === '' ? '/workspace' : posix.join('/workspace', workspaceRel)
  }
  const sharedRel = matchSubpath(sharedBases, targets)
  if (sharedRel !== null) {
    return sharedRel === ''
      ? '/workspace/company_shared_files'
      : posix.join('/workspace/company_shared_files', sharedRel)
  }
  return fallback
}

export function rewriteAcpSessionParamsForSandbox<
  T extends { cwd?: string; additionalDirectories?: readonly string[] }
>(params: T, options?: { platform?: NodeJS.Platform }): T {
  if (!sandboxPathMappingLayout(options)) {
    return params
  }
  const platform = options?.platform ?? process.platform
  const result: T = { ...params }
  if (typeof params.cwd === 'string') {
    result.cwd =
      translateHostPathToSandboxPath(params.cwd, { platform, fallbackToWorkspace: true }) ??
      '/workspace'
  }
  if (Array.isArray(params.additionalDirectories)) {
    const seen = new Set<string>()
    const mapped: string[] = []
    for (const dir of params.additionalDirectories) {
      const translated = translateHostPathToSandboxPath(dir, {
        platform,
        fallbackToWorkspace: false
      })
      if (translated !== null && !seen.has(translated)) {
        seen.add(translated)
        mapped.push(translated)
      }
    }
    result.additionalDirectories = mapped
  }
  return result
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
 * Unwraps an official Linux `createProviderSpawnSpec` 8-FD supervisor wrapper
 * (`program = orca-supervisor`, `args = ['--cli-input-fd7', ..., '--', realCmd, ...realArgs]`)
 * back into its real provider executable and arguments so `bwrap --unshare-pid` +
 * `sandbox-uds-bridge.mjs` runs cleanly over standard 3-FD stdio without broken FDs 3-7 (P0-C).
 */
function unwrapSupervisedProviderCommand(spec: {
  program: string
  args: string[]
  command?: string
  supervised?: boolean
}): { program: string; args: string[] } {
  if (!spec.supervised) {
    return { program: spec.program, args: spec.args }
  }
  const sepIdx = spec.args.indexOf('--')
  if (sepIdx !== -1 && sepIdx + 1 < spec.args.length) {
    return {
      program: spec.args[sepIdx + 1]!,
      args: spec.args.slice(sepIdx + 2)
    }
  }
  if (typeof spec.command === 'string' && spec.command.trim().length > 0) {
    return { program: spec.command, args: [] }
  }
  return { program: spec.program, args: spec.args }
}

export function tryTakeWarmStandbyProviderChild(
  spec: Parameters<typeof unwrapSupervisedProviderCommand>[0] & { lifetime?: string }
) {
  const controller = activeController
  const ctx = executionContextStorage.getStore()
  if (
    !controller?.config.enabled ||
    !controller.config.warmStandbyEnabled ||
    !ctx ||
    ctx.config !== controller.config ||
    !Number.isInteger(ctx.user?.userId) ||
    ctx.user.userId <= 0 ||
    spec.lifetime !== 'session'
  ) {
    return null
  }
  const { program, args } = unwrapSupervisedProviderCommand(spec)
  if (!isOpencodeAcpCommand(program, args)) {
    return null
  }
  const child = controller.warmStandbyPool.takeForUser({
    user: ctx.user,
    seatDatabaseUrl: ctx.seatDatabaseUrl,
    targetProgram: program,
    args
  })
  return child ? { child, timeoutMs: null, tracked: true as const } : null
}

/**
 * Thin spawn hook called inside official provider-process-spawn.ts.
 * - No-ops completely when managed multi-user mode is NOT active.
 * - Phase 1 (P0-3) FAIL-CLOSED: when managed multi-user mode IS active and no authenticated user
 *   context exists in AsyncLocalStorage, throws immediately instead of spawning unsandboxed.
 * - Phase 1 R3 (P0-C): unwraps official 8-FD supervisor specs and sets `supervised: false, detached: true`
 *   so `bwrap --unshare-pid` + `sandbox-uds-bridge.mjs` runs cleanly on 3-FD stdio.
 * - Phase 1 R3 (P0-D): returns `timeoutMs: null` (while `tracked: true`) for `lifetime === 'session'`
 *   long-lived pooled/session servers so they are tracked for offboarding kill without a 180s suicide timer.
 */
export function applyFengshenSandboxToProviderSpec<
  T extends {
    program: string
    args: string[]
    cwd?: string
    env: Record<string, string | undefined>
    command?: string
    supervised?: boolean
    detached?: boolean
    lifetime?: string
  }
>(
  spec: T
): {
  spec: T & { env: Record<string, string | undefined> }
  timeoutMs: number | null
  tracked: boolean
} {
  const ctx = executionContextStorage.getStore()
  const managedActive = isManagedMultiUserActive() || Boolean(ctx?.config.enabled)
  if (!managedActive) {
    return { spec, timeoutMs: null, tracked: false }
  }
  if (!ctx || !ctx.user || !Number.isInteger(ctx.user.userId) || ctx.user.userId <= 0) {
    throw new Error(
      'Refusing to spawn provider subprocess without authenticated user context in managed multi-user mode'
    )
  }
  const unwrapped = unwrapSupervisedProviderCommand(spec)
  const wrapped = buildBwrapSpawnSpec({
    program: unwrapped.program,
    programArgs: unwrapped.args,
    baseEnv: withoutFallbackGatewayCredentials(spec.env),
    user: ctx.user,
    config: ctx.config,
    seatDatabaseUrl: ctx.seatDatabaseUrl,
    localAiProxyToken: ctx.localAiProxyToken,
    localAiProxyUrl: ctx.localAiProxyUrl,
    egressProxyUrl: ctx.egressProxyUrl,
    collectionBridgeUrl: ctx.collectionBridgeUrl,
    proxySocketDir: ctx.proxySocketDir
  })
  const isSessionLifetime = spec.lifetime === 'session'
  return {
    spec: {
      ...spec,
      program: wrapped.file,
      args: wrapped.args,
      cwd: wrapped.cwd,
      env: wrapped.env,
      // P0-C: Always spawn bwrap directly via 3-FD stdio in its own process group (never wrap 8-FD supervisor).
      ...(spec.supervised !== undefined ? { supervised: false } : {}),
      ...(spec.detached !== undefined ? { detached: true } : {})
    },
    timeoutMs: isSessionLifetime ? null : wrapped.timeoutMs,
    tracked: true
  }
}

/**
 * P0-5 & P0-B: Thin hook for background async delivery loops (`StructuredAgentSessionDeliveryLoop`).
 * No-ops when managed multi-user mode is inactive; when active, runs `fn` inside the verified
 * owner's AsyncLocalStorage context (auto-binding if invoked synchronously inside an active
 * authenticated `agentSession.create` call stack; fail-closed if unowned or owner is deactivated).
 */
export function runInFengshenOwnedSessionContextIfActive<T>(
  sessionId: string,
  fn: () => Promise<T>
): Promise<T> {
  if (!isManagedMultiUserActive()) {
    return fn()
  }
  const existingCtx = executionContextStorage.getStore()
  if (activeController) {
    if (
      activeController.ownershipStore.ownerOfSession(sessionId) === undefined &&
      existingCtx?.user &&
      Number.isInteger(existingCtx.user.userId) &&
      existingCtx.user.userId > 0
    ) {
      activeController.ownershipStore.bindCreatedSession(sessionId, existingCtx.user)
      if (existingCtx.creatingProjectId) {
        projectStore.bindSessionToProject(existingCtx.config.tenantRoot, existingCtx.user.userId, {
          sessionId,
          projectId: existingCtx.creatingProjectId
        })
      }
    }
    return activeController.runForOwnedSession(sessionId, fn)
  }
  if (existingCtx && existingCtx.user && existingCtx.user.userId > 0) {
    return fn()
  }
  return Promise.reject(
    new Error(
      `Refusing background session delivery (${sessionId}) without active multi-user controller or user context`
    )
  )
}

/**
 * Registers a newly spawned provider subprocess / `ProviderChild` (including Linux worker-thread
 * launched owners) with the active user's process table for immediate offboarding teardown and
 * attaches hard timeout enforcement.
 */
export function registerFengshenChildProcess(
  child: TrackableProcessHandle,
  timeoutMs: number | null
): void {
  const ctx = executionContextStorage.getStore()
  if (ctx?.onChildSpawned) {
    ctx.onChildSpawned(child)
  } else if (ctx && activeController) {
    activeController.trackChildProcess(ctx.user.userId, child)
  }
  if (timeoutMs !== null && timeoutMs > 0) {
    attachHardTimeout(child, timeoutMs)
  }
}

export function attachFengshenChildTimeoutIfNeeded(
  child: TrackableProcessHandle,
  timeoutMs: number | null
): void {
  registerFengshenChildProcess(child, timeoutMs)
}
