import { lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeAgentSessionPayloadFingerprint } from '../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { agentSessionSendFields } from '../shared/agent-session/requests/structured-agent-session-send-mutation'
import { isOpsReadonlyUser } from './concurrency-and-quota'
import { resolveOwnedProjectWorktreeDir } from './project-store'
import { isFloatingWorkspaceSelector } from '../shared/workspace/identity/floating-workspace-worktree'
import type { FengshenUserContext } from './types'
import {
  MultiUserAccessError,
  PrivateResourceOwnershipStore,
  assertPathInsideAnyRoot,
  assertPathInsideRoot,
  ensureUserDirectories
} from './tenant-directory-router'

export type ManagedRpcPolicyKind =
  | 'bootstrap_readonly'
  | 'session_create'
  | 'session_scoped'
  | 'list_filtered'
  | 'file_scoped'
  | 'fengshen_custom'

export type ManagedRpcPolicyRule =
  | {
      kind: 'bootstrap_readonly'
      optionalSessionIdFields?: readonly string[]
      sanitizeResponse?: 'settings' | 'ui'
    }
  | { kind: 'session_create' }
  | {
      kind: 'session_scoped'
      sessionIdFields: readonly string[]
      consumesQuota?: boolean
      validatesSendBody?: 'send' | 'queuedUpdate'
      validatesVisualImageSrc?: true
    }
  | { kind: 'list_filtered' }
  | {
      kind: 'file_scoped'
      pathFields: readonly { field: string; access: 'read' | 'write' }[]
      allowEmptyPath?: boolean
    }
  | { kind: 'fengshen_custom' }

export const FORBIDDEN_MANAGED_METHOD_CODE = 'forbidden_method_in_managed_mode'
export const FORBIDDEN_MANAGED_METHOD_MESSAGE = '托管模式下已禁用该操作'

/**
 * Strict default-deny RPC whitelist for managed multi-user mode (`ORCA_MANAGED_MULTI_USER=1`).
 *
 * Security invariant:
 * - ANY RPC method not registered in `MANAGED_RPC_POLICY_TABLE` is rejected immediately.
 * - Explicitly excluded (NEVER add here):
 *     terminal.*, pty.*, terminalDaemon.*, agentTeams.*,
 *     repo.*, project.*, projectGroup.*, projectHostSetup.*, folderWorkspace.*,
 *     git.*, github.*, gitlab.*, bitbucket.*, hostedReview.*,
 *     worktree.*, workspaceCleanup.*, workspacePorts.*, workspaceSpace.*,
 *     accounts.*, orcaAccount.*, updater.*, agentCliUpdate.*, managedRuntime.*,
 *     managedServer.*, orcad.*, environment.*, browser.*, desktopBrowserBridge.*,
 *     bots.*, botShare.*, sharedBots.*, connector.*, webhooks.*,
 *     mcp.*, mcpServers.*, agentSession.mcp*, plugins.*, computer.*, emulator.*,
 *     ssh.*, network.*, share.*, orchestration.*, pairedServerAsks.*, pairing.*,
 *     mobileRelay.*, mobileWeb.*, settings.update & all settings mutations,
 *     files.browseServerDir, files.hostPathsExist, files.resolveTerminalPath,
 *     files.readChatImage, files.*TerminalArtifact*,
 *     nativeChat.*, agent.* (CLI orchestration),
 *     agentSession.ensure (AttachParams), session.tabs.createTerminal,
 *     session.readTerminalScrollback, automation.*, skills.*, artifacts.*,
 *     clipboard.*, clientWrite.*, window.*, desktop.*
 *
 * `aiVault.deleteSession` IS whitelisted (session_scoped): protected by session ownership,
 * `agent === 'opencode' | 'opencode2'` only, and strict tenant `.local/share/opencode` /
 * `.orca-data/agent-session-domain.db` path isolation (see `validateAiVaultDeleteSessionParams`).
 */
export const MANAGED_RPC_POLICY_TABLE: Readonly<Record<string, ManagedRpcPolicyRule>> =
  Object.freeze({
    // 1. bootstrap_readonly: strictly read-only host/client bootstrap (settings/ui redacted via allowlist)
    'status.get': { kind: 'bootstrap_readonly' },
    'host.platform': { kind: 'bootstrap_readonly' },
    'host.declareClient': { kind: 'bootstrap_readonly' },
    'runtime.clientCapabilities.update': { kind: 'bootstrap_readonly' },
    'runtime.clientEvents.unsubscribe': { kind: 'bootstrap_readonly' },
    'settings.get': { kind: 'bootstrap_readonly', sanitizeResponse: 'settings' },
    'ui.get': { kind: 'bootstrap_readonly', sanitizeResponse: 'ui' },
    'preflight.check': { kind: 'bootstrap_readonly' },
    'preflight.installedAgents': { kind: 'bootstrap_readonly' },
    'preflight.agentModels': { kind: 'bootstrap_readonly' },
    'agentSession.agents': { kind: 'bootstrap_readonly' },
    'agentSession.subscribeAvailability': { kind: 'bootstrap_readonly' },
    'agentSession.createSupport': { kind: 'bootstrap_readonly' },
    'agentSession.modelCatalog': {
      kind: 'bootstrap_readonly',
      optionalSessionIdFields: ['sessionId']
    },

    // 2. session_create: strictly CreateIntentParams (forbids AttachParams & resumeFrom),
    //    locks worktree to caller workspace, and binds created sessionId server-side.
    'agentSession.create': { kind: 'session_create' },

    // 3. session_scoped: strictly bound to an existing session already owned by caller.userId
    'agentSession.send': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId'],
      consumesQuota: true,
      validatesSendBody: 'send'
    },
    'agentSession.sendRecorded': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId'],
      consumesQuota: true,
      validatesSendBody: 'send'
    },
    'agentSession.cancel': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.close': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.delete': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.history': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.find': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.subscribe': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.unsubscribe': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.liveTextShown': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.options': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.commands': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.currentRequests': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.setOption': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.setTargetSelection': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.rename': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.regenerateName': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.hold': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.release': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.respondToApproval': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.respondToQuestion': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.acknowledgeAttention': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.conversationCommand': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.conversationOutline': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.item': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.earlierOperations': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.rewind': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.rewindCheckpoint': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.readVisual': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.readVisualImage': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId'],
      validatesVisualImageSrc: true
    },
    'agentSession.queuedMessageDelete': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.queuedMessageEditHold': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.queuedMessageMove': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.queuedMessageSend': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId'],
      consumesQuota: true
    },
    'agentSession.queuedMessageUpdate': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId'],
      validatesSendBody: 'queuedUpdate'
    },
    'agentSession.queuedMessagesResume': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.queuedMessagesSendAll': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId'],
      consumesQuota: true
    },
    'aiVault.deleteSession': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId']
    },

    // 4. list_filtered: fail-closed server-side filtering against exact official schemas BEFORE staging
    'aiVault.listSessions': { kind: 'list_filtered' },
    'aiVault.searchSessions': { kind: 'list_filtered' },
    'aiVault.resolveSessionTitles': { kind: 'list_filtered' },
    'session.tabs.list': { kind: 'list_filtered' },
    'session.tabs.listAll': { kind: 'list_filtered' },
    'session.tabs.subscribe': { kind: 'list_filtered' },
    'session.tabs.subscribeAll': { kind: 'list_filtered' },
    'session.tabs.unsubscribe': { kind: 'list_filtered' },
    'session.tabs.unsubscribeAll': { kind: 'list_filtered' },
    'agentSession.subscribeStatus': { kind: 'list_filtered' },
    'agentSession.subscribeTurnCompletions': { kind: 'list_filtered' },
    'runtime.clientEvents.subscribe': { kind: 'list_filtered' },

    // 5. file_scoped: realpathSync.native validation + in-place rewrite of `worktree` to
    //    `path:<canonicalRoot>` and path fields to clean POSIX relative paths passing
    //    `isSafeMobileRelativePath` and `normalizeRuntimeRelativePath`.
    'files.read': {
      kind: 'file_scoped',
      pathFields: [{ field: 'relativePath', access: 'read' }]
    },
    'files.readPreview': {
      kind: 'file_scoped',
      pathFields: [{ field: 'relativePath', access: 'read' }]
    },
    'files.readChunk': {
      kind: 'file_scoped',
      pathFields: [{ field: 'relativePath', access: 'read' }]
    },
    'files.readDir': {
      kind: 'file_scoped',
      pathFields: [{ field: 'relativePath', access: 'read' }],
      allowEmptyPath: true
    },
    'files.stat': {
      kind: 'file_scoped',
      pathFields: [{ field: 'relativePath', access: 'read' }],
      allowEmptyPath: true
    },
    'files.write': {
      kind: 'file_scoped',
      pathFields: [{ field: 'relativePath', access: 'write' }]
    },
    'files.writeBase64': {
      kind: 'file_scoped',
      pathFields: [{ field: 'relativePath', access: 'write' }]
    },
    'files.writeBase64Chunk': {
      kind: 'file_scoped',
      pathFields: [{ field: 'relativePath', access: 'write' }]
    },
    'files.createDir': {
      kind: 'file_scoped',
      pathFields: [{ field: 'relativePath', access: 'write' }]
    },
    'files.createFile': {
      kind: 'file_scoped',
      pathFields: [{ field: 'relativePath', access: 'write' }]
    },
    'files.delete': {
      kind: 'file_scoped',
      pathFields: [{ field: 'relativePath', access: 'write' }]
    },
    'files.rename': {
      kind: 'file_scoped',
      pathFields: [
        { field: 'oldRelativePath', access: 'write' },
        { field: 'newRelativePath', access: 'write' }
      ]
    },
    'files.copy': {
      kind: 'file_scoped',
      pathFields: [
        { field: 'sourceRelativePath', access: 'read' },
        { field: 'destinationRelativePath', access: 'write' }
      ]
    },

    // 6. fengshen_custom: built-in Fengshen business RPCs (with internal role & parameter checks)
    'fengshen.modules.list': { kind: 'fengshen_custom' },
    'fengshen.modules.savePrivate': { kind: 'fengshen_custom' },
    'fengshen.modules.shareToCompany': { kind: 'fengshen_custom' },
    'fengshen.modules.bossPreviewPromote': { kind: 'fengshen_custom' },
    'fengshen.modules.bossPromote': { kind: 'fengshen_custom' },
    'fengshen.modules.runZeroToken': { kind: 'fengshen_custom' },
    'fengshen.modules.filterOptions': { kind: 'fengshen_custom' },
    'fengshen.model.lastAutoRoute': { kind: 'fengshen_custom' },
    'fengshen.usage.summary': { kind: 'fengshen_custom' },
    'fengshen.usage.setEmployeeDailyCap': { kind: 'fengshen_custom' },
    'fengshen.dingtalk.quota': { kind: 'fengshen_custom' },
    'fengshen.dingtalk.status': { kind: 'fengshen_custom' },
    'fengshen.dingtalk.disconnect': { kind: 'fengshen_custom' },
    'fengshen.dingtalk.startBind': { kind: 'fengshen_custom' },
    'fengshen.dingtalk.cancelBind': { kind: 'fengshen_custom' },
    'fengshen.dingtalkBroadcast.list': { kind: 'fengshen_custom' },
    'fengshen.dingtalkBroadcast.create': { kind: 'fengshen_custom' },
    'fengshen.dingtalkBroadcast.update': { kind: 'fengshen_custom' },
    'fengshen.dingtalkBroadcast.delete': { kind: 'fengshen_custom' },
    'fengshen.dingtalkBroadcast.test': { kind: 'fengshen_custom' },
    'fengshen.dingtalkBroadcast.send': { kind: 'fengshen_custom' },
    'fengshen.dingtalkBroadcast.logs': { kind: 'fengshen_custom' },
    'fengshen.dingtalkBroadcast.dispatchCron': { kind: 'fengshen_custom' },
    'fengshen.cron.validateInterval': { kind: 'fengshen_custom' },
    'fengshen.costLedger.commit': { kind: 'fengshen_custom' },
    'fengshen.collection.status': { kind: 'fengshen_custom' },
    'fengshen.collection.diagnose': { kind: 'fengshen_custom' },
    'fengshen.collection.action': { kind: 'fengshen_custom' },
    'fengshen.collection.schedule': { kind: 'fengshen_custom' },
    'fengshen.collection.remoteLoginTicket': { kind: 'fengshen_custom' },
    'fengshen.collection.remoteLoginRecheck': { kind: 'fengshen_custom' },
    'fengshen.collection.advisorContext': { kind: 'fengshen_custom' },
    'fengshen.persona.get': { kind: 'fengshen_custom' },
    'fengshen.persona.update': { kind: 'fengshen_custom' },
    'fengshen.projects.list': { kind: 'fengshen_custom' },
    'fengshen.projects.createGroup': { kind: 'fengshen_custom' },
    'fengshen.projects.renameGroup': { kind: 'fengshen_custom' },
    'fengshen.projects.deleteGroup': { kind: 'fengshen_custom' },
    'fengshen.projects.create': { kind: 'fengshen_custom' },
    'fengshen.projects.update': { kind: 'fengshen_custom' },
    'fengshen.projects.delete': { kind: 'fengshen_custom' },
    'fengshen.projects.bindSession': { kind: 'fengshen_custom' },
    'fengshen.projects.files.list': { kind: 'fengshen_custom' },
    'fengshen.projects.files.uploadChunk': { kind: 'fengshen_custom' },
    'fengshen.projects.files.downloadChunk': { kind: 'fengshen_custom' },
    'fengshen.projects.files.delete': { kind: 'fengshen_custom' },
    'fengshen.workspace.readImage': { kind: 'fengshen_custom' },
    'fengshen.auth.me': { kind: 'fengshen_custom' },
    'fengshen.account.changePassword': { kind: 'fengshen_custom' },
    'fengshen.teamMembers.overview': { kind: 'fengshen_custom' },
    'fengshen.teamMembers.create': { kind: 'fengshen_custom' },
    'fengshen.teamMembers.update': { kind: 'fengshen_custom' },
    'fengshen.teamMembers.setStatus': { kind: 'fengshen_custom' },
    'fengshen.teamMembers.resetPassword': { kind: 'fengshen_custom' },
    'fengshen.platformAdmin.overview': { kind: 'fengshen_custom' },
    'fengshen.platformAdmin.triggerCollection': { kind: 'fengshen_custom' },
    'fengshen.platformAdmin.setTenantStatus': { kind: 'fengshen_custom' },
    'fengshen.platformAdmin.setTenantQuota': { kind: 'fengshen_custom' },
    'fengshen.platformAdmin.onboardTenant': { kind: 'fengshen_custom' },
    'fengshen.platformAdmin.updateSchedulerConfig': { kind: 'fengshen_custom' },
    'fengshen.platformAdmin.syncTenantSeats': { kind: 'fengshen_custom' },
    'fengshen.platformAdmin.listTenantBosses': { kind: 'fengshen_custom' },
    'fengshen.platformAdmin.createTenantBoss': { kind: 'fengshen_custom' },
    'fengshen.platformAdmin.updatePlanPresets': { kind: 'fengshen_custom' }
  })

export function lookupManagedRpcPolicy(method: string): ManagedRpcPolicyRule | null {
  if (!Object.prototype.hasOwnProperty.call(MANAGED_RPC_POLICY_TABLE, method)) {
    return null
  }
  return MANAGED_RPC_POLICY_TABLE[method] ?? null
}

export function readNestedStringField(
  obj: Record<string, unknown>,
  dottedPath: string
): string | null {
  const parts = dottedPath.split('.')
  let cursor: unknown = obj
  for (const part of parts) {
    if (!cursor || typeof cursor !== 'object' || Array.isArray(cursor)) {
      return null
    }
    cursor = (cursor as Record<string, unknown>)[part]
  }
  return typeof cursor === 'string' && cursor.trim().length > 0 ? cursor.trim() : null
}

function canonicalDir(dirPath: string): string {
  try {
    return realpathSync.native(resolve(dirPath))
  } catch {
    return resolve(dirPath)
  }
}

function isExactSharedSelector(worktree: unknown, canonicalSharedDir: string): boolean {
  if (typeof worktree !== 'string') {
    return false
  }
  const trimmed = worktree.trim()
  if (trimmed === 'company_shared_files' || trimmed === 'path:company_shared_files') {
    return true
  }
  if (trimmed.startsWith('path:')) {
    const raw = trimmed.slice('path:'.length)
    return canonicalDir(raw) === canonicalSharedDir
  }
  return false
}

function parseSharedPrefix(rawPath: string): { isShared: boolean; innerPath: string } {
  const norm = rawPath.replace(/\\/g, '/')
  if (norm === 'company_shared_files' || norm === '/workspace/company_shared_files') {
    return { isShared: true, innerPath: '' }
  }
  if (norm.startsWith('company_shared_files/')) {
    return { isShared: true, innerPath: norm.slice('company_shared_files/'.length) }
  }
  if (norm.startsWith('/workspace/company_shared_files/')) {
    return { isShared: true, innerPath: norm.slice('/workspace/company_shared_files/'.length) }
  }
  return { isShared: false, innerPath: rawPath }
}

/**
 * Validates and rewrites `file_scoped` RPC parameters in-place:
 *  - Distinguishes `company_shared_files` ONLY via explicit root prefix or `params.worktree`
 *    (NEVER via `.includes('/company_shared_files/')` which misclassifies private subdirs).
 *  - Verifies `realpathSync.native` containment inside the authorized root (throws
 *    `forbidden_symlink_escape` on any symlink/junction escape).
 *  - Rewrites `params.worktree` to `path:<canonicalRoot>` and each path field to a clean
 *    POSIX relative path (`relative(canonicalRoot, canonicalTarget).replace(/\\/g, '/')`)
 *    compatible with official `isSafeMobileRelativePath` & `normalizeRuntimeRelativePath`.
 */
export function validateAndRewriteFileRpcParams(args: {
  tenantRoot: string
  user: FengshenUserContext
  params: Record<string, unknown>
  rule: Extract<ManagedRpcPolicyRule, { kind: 'file_scoped' }>
}): void {
  const layout = ensureUserDirectories(args.tenantRoot, args.user.userId)
  const canonicalWorkspace = canonicalDir(layout.workspaceDir)
  const canonicalShared = canonicalDir(layout.companySharedDir)
  const worktreeIsShared = isExactSharedSelector(args.params.worktree, canonicalShared)

  let selectedBucket: 'workspace' | 'shared' | null = null

  for (const spec of args.rule.pathFields) {
    const rawVal = args.params[spec.field]
    if (rawVal === undefined || rawVal === null) {
      if (args.rule.allowEmptyPath && args.rule.pathFields.length === 1) {
        const bucket = worktreeIsShared ? 'shared' : 'workspace'
        if (bucket === 'shared' && spec.access === 'write' && !args.user.isBoss) {
          throw new MultiUserAccessError(
            'forbidden',
            '仅企业管理员（老板）可修改公司共享资料夹，普通员工仅只读。'
          )
        }
        selectedBucket = bucket
        args.params[spec.field] = ''
        continue
      }
      throw new MultiUserAccessError('path_escape', `Missing required file path: ${spec.field}`)
    }
    if (typeof rawVal !== 'string') {
      throw new MultiUserAccessError('path_escape', `Invalid path parameter: ${spec.field}`)
    }
    if (rawVal.includes('\0')) {
      throw new MultiUserAccessError('path_escape', 'Path contains null byte')
    }

    const trimmed = rawVal.trim()
    const prefixed = parseSharedPrefix(trimmed)
    const targetBucket: 'workspace' | 'shared' =
      worktreeIsShared || prefixed.isShared ? 'shared' : 'workspace'

    if (targetBucket === 'shared' && spec.access === 'write' && !args.user.isBoss) {
      throw new MultiUserAccessError(
        'forbidden',
        '仅企业管理员（老板）可修改公司共享资料夹，普通员工仅只读。'
      )
    }

    if (selectedBucket !== null && selectedBucket !== targetBucket) {
      // Official files.rename / files.copy resolve both paths under a single `params.worktree`.
      throw new MultiUserAccessError(
        'forbidden',
        '不允许跨私有工作区与公司共享资料夹直接执行该文件操作。'
      )
    }
    selectedBucket = targetBucket

    const canonicalRoot = targetBucket === 'shared' ? canonicalShared : canonicalWorkspace
    let candidate = prefixed.isShared ? prefixed.innerPath : trimmed
    const normCandidate = candidate.replace(/\\/g, '/')
    if (targetBucket === 'workspace') {
      if (normCandidate === '/workspace') {
        candidate = ''
      } else if (normCandidate.startsWith('/workspace/')) {
        candidate = normCandidate.slice('/workspace/'.length)
      }
    }

    if (candidate === '' || candidate === '.') {
      if (!args.rule.allowEmptyPath) {
        throw new MultiUserAccessError('path_escape', `Empty path parameter: ${spec.field}`)
      }
      args.params[spec.field] = ''
      continue
    }

    // Disallow arbitrary absolute paths outside the selected canonical root
    if (isAbsolute(candidate) && !candidate.startsWith(canonicalRoot)) {
      // Let assertPathInsideRoot run so symlinks or escapes return the exact error code
      assertPathInsideRoot(canonicalRoot, candidate)
    }

    const canonicalTarget = assertPathInsideRoot(canonicalRoot, candidate)
    const relPosix = relative(canonicalRoot, canonicalTarget).replace(/\\/g, '/')
    if (relPosix === '') {
      if (!args.rule.allowEmptyPath) {
        throw new MultiUserAccessError(
          'path_escape',
          `Path resolves to workspace root: ${spec.field}`
        )
      }
      args.params[spec.field] = ''
      continue
    }
    // Sanity guard: resulting relativePath MUST be a clean forward relative path with no '..' or leading '/'
    if (
      relPosix.startsWith('/') ||
      /^[a-zA-Z]:[\\/]/.test(relPosix) ||
      relPosix.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')
    ) {
      throw new MultiUserAccessError('path_escape', 'Invalid normalized relative path')
    }
    args.params[spec.field] = relPosix
  }

  const finalRoot = selectedBucket === 'shared' ? canonicalShared : canonicalWorkspace
  args.params.worktree = `path:${finalRoot}`
}

function parseLocalOrFileUrl(raw: string): { isLocal: boolean; localPath: string | null } {
  const trimmed = raw.trim()
  if (/^file:\/\//i.test(trimmed)) {
    try {
      return { isLocal: true, localPath: fileURLToPath(trimmed) }
    } catch {
      throw new MultiUserAccessError('path_escape', 'Invalid file:// URL')
    }
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^[a-zA-Z]:[\\/]/.test(trimmed)) {
    // Non-file URL scheme (e.g. https://, data:)
    return { isLocal: false, localPath: null }
  }
  if (isAbsolute(trimmed) || /^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith('/')) {
    return { isLocal: true, localPath: trimmed }
  }
  return { isLocal: false, localPath: null }
}

/**
 * P0-2: Validates `agentSession.readVisualImage` parameters:
 *  - Forbids `scratchFolder` (caller must name an owned `sessionId`).
 *  - Forces `src` local/file:// paths to pass `realpathSync.native` inside caller's workspace,
 *    sessions dir, or company_shared_files; forbids `..` traversal in relative `src`.
 */
export function validateVisualImageRpcParams(args: {
  tenantRoot: string
  user: FengshenUserContext
  params: Record<string, unknown>
}): void {
  if (args.params.scratchFolder !== undefined) {
    throw new MultiUserAccessError('forbidden', '托管模式下禁止直接按 scratchFolder 读取图片。')
  }
  const src = args.params.src
  if (typeof src !== 'string' || !src.trim() || src.includes('\0')) {
    throw new MultiUserAccessError('path_escape', 'Invalid visual image src')
  }
  const trimmed = src.trim()
  const parsed = parseLocalOrFileUrl(trimmed)
  if (parsed.isLocal && parsed.localPath !== null) {
    const layout = ensureUserDirectories(args.tenantRoot, args.user.userId)
    assertPathInsideAnyRoot(
      [layout.workspaceDir, layout.sessionsDir, layout.companySharedDir],
      parsed.localPath
    )
    return
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    throw new MultiUserAccessError('forbidden', '托管模式下禁止通过外部 URI 读取可视化图片。')
  }
  // Relative path within session scratch folder: forbid traversal
  const parts = trimmed.replace(/\\/g, '/').split('/')
  if (parts.some((p) => p === '..' || p === '')) {
    throw new MultiUserAccessError('path_escape', 'Invalid relative visual image src')
  }
}

/**
 * P1-1: Validates all local file/image/skill path references inside `SendBody` or `queuedMessageUpdate`.
 */
export function validateSendMessagePaths(args: {
  tenantRoot: string
  sharedSkillsDir: string
  user: FengshenUserContext
  blocks?: unknown
  images?: unknown
  skills?: unknown
}): void {
  const layout = ensureUserDirectories(args.tenantRoot, args.user.userId)
  const imageRoots = [layout.workspaceDir, layout.sessionsDir, layout.companySharedDir]
  const skillRoots = [
    layout.workspaceDir,
    layout.companySharedDir,
    ...(args.sharedSkillsDir ? [args.sharedSkillsDir] : [])
  ]

  const checkImageBlock = (block: unknown): void => {
    if (!block || typeof block !== 'object' || Array.isArray(block)) {
      return
    }
    const rec = block as Record<string, unknown>
    if (rec.type !== 'image-ref') {
      return
    }
    if (typeof rec.path === 'string' && rec.path.trim().length > 0) {
      assertPathInsideAnyRoot(imageRoots, rec.path.trim())
    }
    if (typeof rec.url === 'string' && rec.url.trim().length > 0) {
      const parsed = parseLocalOrFileUrl(rec.url.trim())
      if (parsed.isLocal && parsed.localPath !== null) {
        assertPathInsideAnyRoot(imageRoots, parsed.localPath)
      }
    }
  }

  if (Array.isArray(args.blocks)) {
    for (const block of args.blocks) {
      checkImageBlock(block)
    }
  }
  if (Array.isArray(args.images)) {
    for (const img of args.images) {
      checkImageBlock(img)
    }
  }
  if (Array.isArray(args.skills)) {
    for (const skill of args.skills) {
      if (!skill || typeof skill !== 'object' || Array.isArray(skill)) {
        continue
      }
      const skillPath = (skill as Record<string, unknown>).path
      if (typeof skillPath === 'string' && skillPath.trim().length > 0) {
        assertPathInsideAnyRoot(skillRoots, skillPath.trim())
      }
    }
  }
}

/**
 * P0-6: Strict guard for `agentSession.create`:
 *  - Rejects `AttachParams` (`accountHome`, `providerHandle`, `location`, `provider`, `runtimeKind`).
 *  - Rejects `resumeFrom` (no importing arbitrary CLI transcripts/provider sessions).
 *  - Validates `forkFrom.sessionId` ownership if provided.
 *  - Locks/rewrites `worktree` to `path:<callerCanonicalWorkspace>` and rejects explicit foreign paths.
 *  - Validates `firstMessage.body` image-ref & skills paths (P1-1).
 */
export function refreshAgentSessionPayloadFingerprint(
  method: 'agentSession.create' | 'agentSession.send' | 'agentSession.sendRecorded',
  params: Record<string, unknown>
): void {
  const env = params.envelope
  if (!isPlainObject(env) || typeof env.sessionId !== 'string' || typeof env.payloadFingerprint !== 'string') {
    return
  }
  if (method === 'agentSession.create' ? typeof params.agent !== 'string' : !isPlainObject(params.body)) {
    return
  }
  const fields = method === 'agentSession.create'
    ? {
        worktree: params.worktree,
        agent: params.agent,
        resumeFrom: params.resumeFrom,
        forkFrom: params.forkFrom,
        tabId: params.tabId,
        firstMessage: params.firstMessage,
        optionsMode: params.optionsMode,
        options: params.options,
        userConversationName: params.userConversationName
      }
    : agentSessionSendFields(params as Parameters<typeof agentSessionSendFields>[0])
  env.payloadFingerprint = computeAgentSessionPayloadFingerprint({
    method: method === 'agentSession.create' ? method : 'agentSession.send',
    sessionId: env.sessionId,
    fields
  })
}

export function validateCreateSessionRpcParams(args: {
  tenantRoot: string
  sharedSkillsDir: string
  user: FengshenUserContext
  params: Record<string, unknown>
  ownershipStore: PrivateResourceOwnershipStore
}): string | null {
  const p = args.params
  for (const forbiddenKey of [
    'accountHome',
    'providerHandle',
    'location',
    'provider',
    'runtimeKind',
    'resumeFrom'
  ]) {
    if (p[forbiddenKey] !== undefined) {
      throw new MultiUserAccessError(
        'forbidden',
        `托管模式下禁止在创建会话时指定 ${forbiddenKey} 参数。`
      )
    }
  }

  const suppliedId =
    readNestedStringField(p, 'envelope.sessionId') ?? readNestedStringField(p, 'sessionId')
  if (suppliedId) {
    args.ownershipStore.assertCanCreateSession(suppliedId, args.user)
  }

  if (p.forkFrom !== undefined) {
    const forkSid = readNestedStringField(p, 'forkFrom.sessionId')
    if (!forkSid) {
      throw new MultiUserAccessError('forbidden', '无效的 forkFrom.sessionId。')
    }
    args.ownershipStore.assertSessionAccess(forkSid, args.user)
  }

  const layout = ensureUserDirectories(args.tenantRoot, args.user.userId)
  const canonicalWorkspace = canonicalDir(layout.workspaceDir)

  // P0-B: Accept official `'floating'` / `'id:floating'` without mutating `p.worktree` so
  // `envelope.payloadFingerprint` never conflicts (`resolveRuntimeFileTarget` resolves floating
  // to this employee's canonical workspaceDir via `resolveManagedMultiUserAuthorizedRoot`).
  let keepWorktreeUnchanged = false
  let project: ReturnType<typeof resolveOwnedProjectWorktreeDir> = null
  if (typeof p.worktree === 'string' && p.worktree.trim().length > 0) {
    const wt = p.worktree.trim()
    if (isFloatingWorkspaceSelector(wt) || wt === 'floating' || wt === 'id:floating') {
      keepWorktreeUnchanged = true
    } else if (wt.startsWith('path:')) {
      const candidate = wt.slice('path:'.length)
      project = resolveOwnedProjectWorktreeDir(args.tenantRoot, args.user.userId, candidate)
      if (project && isOpsReadonlyUser(args.user)) {
        throw new MultiUserAccessError('forbidden', '运维巡检账号无权访问个人项目。')
      }
      if (!project && candidate !== '/workspace' && candidate !== 'workspace') {
        assertPathInsideRoot(canonicalWorkspace, candidate)
      }
    } else if (wt !== 'default' && wt !== 'workspace') {
      // Reject arbitrary `id:<other_user_worktree>` selectors in managed mode.
      throw new MultiUserAccessError('forbidden', '托管模式下仅允许在本人专属工作区创建会话。')
    }
  }
  if (!keepWorktreeUnchanged) {
    const targetWorktree = `path:${project?.canonicalProjectDir ?? canonicalWorkspace}`
    if (p.worktree !== targetWorktree) {
      p.worktree = targetWorktree
      refreshAgentSessionPayloadFingerprint('agentSession.create', p)
    }
  }

  if (p.firstMessage && typeof p.firstMessage === 'object' && !Array.isArray(p.firstMessage)) {
    const body = (p.firstMessage as Record<string, unknown>).body
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      const b = body as Record<string, unknown>
      validateSendMessagePaths({
        tenantRoot: args.tenantRoot,
        sharedSkillsDir: args.sharedSkillsDir,
        user: args.user,
        blocks: b.blocks,
        skills: b.skills
      })
    }
  }
  return project?.projectId ?? null
}

/**
 * Validates `aiVault.resolveSessionTitles` request items:
 * rejects any `transcriptPath` override and filters/rejects unowned sessionIds.
 */
export function validateResolveSessionTitlesParams(args: {
  params: Record<string, unknown>
  user: FengshenUserContext
  ownershipStore: PrivateResourceOwnershipStore
}): void {
  const requests = args.params.requests
  if (!Array.isArray(requests)) {
    return
  }
  const safeRequests: unknown[] = []
  for (const item of requests) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue
    }
    const rec = item as Record<string, unknown>
    if (rec.transcriptPath !== undefined) {
      throw new MultiUserAccessError(
        'forbidden',
        '托管模式下禁止通过 transcriptPath 读取会话标题。'
      )
    }
    if (
      typeof rec.sessionId === 'string' &&
      args.ownershipStore.ownerOfSession(rec.sessionId) === args.user.userId
    ) {
      safeRequests.push(rec)
    }
  }
  args.params.requests = safeRequests
}

function canonicalPathViaNearestExistingAncestor(targetPath: string): string {
  let current = resolve(targetPath)
  const rest: string[] = []
  for (;;) {
    try {
      lstatSync(current)
    } catch {
      const parent = dirname(current)
      if (parent === current) {
        throw new MultiUserAccessError('path_escape', '无权操作当前企业范围外的会话文件。')
      }
      rest.unshift(basename(current))
      current = parent
      continue
    }
    try {
      const canonical = realpathSync.native(current)
      return rest.length === 0 ? canonical : join(canonical, ...rest)
    } catch {
      // Dangling symlink (lstat succeeds but realpath fails) or unreadable target: fail closed.
      throw new MultiUserAccessError('path_escape', '无权操作当前企业范围外的会话文件。')
    }
  }
}

/**
 * Strict guard for `aiVault.deleteSession` (after ownership `assertSessionAccess`):
 *  - Only `agent === 'opencode' | 'opencode2'` (参谋) transcripts may be deleted in managed mode.
 *  - Requires a non-empty `sessionId` (1..512 chars trimmed) and non-empty `filePath` without `\0`.
 *  - `#orca-journal:<uuid>` projection paths: the journal session id must be owned by the caller
 *    and the db path must canonically equal the tenant's `.orca-data/agent-session-domain.db`.
 *  - Native OpenCode SQLite paths: optional `#<sid>` suffix MUST strictly equal `sessionId`, and
 *    the db path MUST canonically resolve strictly INSIDE the tenant's `.local/share/opencode`
 *    directory (realpathSync.native, `..` traversal and symlink/dangling-symlink escapes rejected).
 */
export function validateAiVaultDeleteSessionParams(args: {
  tenantRoot: string
  params: Record<string, unknown>
  user: FengshenUserContext
  ownershipStore: PrivateResourceOwnershipStore
}): void {
  if (args.params.agent !== 'opencode' && args.params.agent !== 'opencode2') {
    throw new MultiUserAccessError('forbidden', '当前仅支持删除参谋对话记录。')
  }
  const sessionId = typeof args.params.sessionId === 'string' ? args.params.sessionId.trim() : ''
  const filePath = typeof args.params.filePath === 'string' ? args.params.filePath.trim() : ''
  if (
    sessionId.length === 0 ||
    sessionId.length > 512 ||
    filePath.length === 0 ||
    filePath.includes('\0')
  ) {
    throw new MultiUserAccessError('forbidden', '缺少有效的对话记录路径。')
  }

  const journalIdx = filePath.lastIndexOf('#orca-journal:')
  if (journalIdx > 0) {
    const journalDbPath = filePath.slice(0, journalIdx)
    const journalSessionId = filePath.slice(journalIdx + '#orca-journal:'.length)
    if (
      journalSessionId.length === 0 ||
      journalSessionId.length > 512 ||
      journalSessionId.includes('..') ||
      /[/\\#\s\0]/.test(journalSessionId)
    ) {
      throw new MultiUserAccessError('forbidden', '无效的对话记录标识。')
    }
    // Ownership of the journal session id itself: params.sessionId alone could target another user's chat.
    args.ownershipStore.assertSessionAccess(journalSessionId, args.user)
    const canonicalTenantRoot = canonicalPathViaNearestExistingAncestor(resolve(args.tenantRoot))
    const allowedOrcaDataDir = resolve(args.tenantRoot, '.orca-data')
    const canonicalOrcaDataDir = canonicalPathViaNearestExistingAncestor(allowedOrcaDataDir)
    const orcaDataRel = relative(canonicalTenantRoot, canonicalOrcaDataDir)
    if (
      orcaDataRel === '' ||
      orcaDataRel === '..' ||
      orcaDataRel.startsWith('../') ||
      orcaDataRel.startsWith('..\\') ||
      isAbsolute(orcaDataRel)
    ) {
      throw new MultiUserAccessError('path_escape', '无权操作当前企业范围外的会话文件。')
    }
    const expectedCanonicalJournalDb = join(canonicalOrcaDataDir, 'agent-session-domain.db')
    if (
      !isAbsolute(journalDbPath) ||
      canonicalPathViaNearestExistingAncestor(journalDbPath) !== expectedCanonicalJournalDb
    ) {
      throw new MultiUserAccessError('path_escape', '无权操作当前企业范围外的会话文件。')
    }
    let journalDbLstat: ReturnType<typeof lstatSync> | null = null
    try {
      journalDbLstat = lstatSync(journalDbPath)
    } catch {
      journalDbLstat = null
    }
    if (journalDbLstat?.isSymbolicLink()) {
      throw new MultiUserAccessError('path_escape', '无权操作当前企业范围外的会话文件。')
    }
    return
  }

  let dbPath = filePath
  const hashIdx = filePath.lastIndexOf('#')
  if (hashIdx !== -1) {
    const suffix = filePath.slice(hashIdx + 1)
    if (suffix !== sessionId) {
      throw new MultiUserAccessError('forbidden', '对话标识与文件路径不一致。')
    }
    dbPath = filePath.slice(0, hashIdx)
  }

  const allowedRoot = resolve(args.tenantRoot, '.local', 'share', 'opencode')
  if (!isAbsolute(dbPath)) {
    throw new MultiUserAccessError('path_escape', '无权操作当前企业范围外的会话文件。')
  }
  const canonicalAllowedRoot = canonicalPathViaNearestExistingAncestor(allowedRoot)
  const canonicalDbPath = canonicalPathViaNearestExistingAncestor(dbPath)
  const rel = relative(canonicalAllowedRoot, canonicalDbPath)
  if (
    rel === '' ||
    rel === '..' ||
    rel.startsWith('../') ||
    rel.startsWith('..\\') ||
    isAbsolute(rel)
  ) {
    throw new MultiUserAccessError('path_escape', '无权操作当前企业范围外的会话文件。')
  }
}

/**
 * Extracts newly created sessionId(s) from a `session_create` RPC response so the server
 * authoritatively binds ownership to the authenticated creator.
 */
export function extractCreatedSessionIds(result: unknown): string[] {
  const out = new Set<string>()
  const inspect = (node: unknown, depth: number): void => {
    if (!node || typeof node !== 'object' || depth > 4) {
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        inspect(item, depth + 1)
      }
      return
    }
    const rec = node as Record<string, unknown>
    for (const key of ['sessionId', 'conversationId', 'orcaSessionId']) {
      const val = rec[key]
      if (typeof val === 'string' && val.trim().length > 0) {
        out.add(val.trim())
      }
    }
    for (const nestedKey of ['value', 'session', 'conversation', 'data']) {
      if (rec[nestedKey] && typeof rec[nestedKey] === 'object') {
        inspect(rec[nestedKey], depth + 1)
      }
    }
  }
  inspect(result, 0)
  return Array.from(out)
}

export const DROP_FILTERED_FRAME = Symbol('fengshen.dropFilteredFrame')

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

function isOwnedAgentSessionTab(
  tab: unknown,
  ownershipStore: PrivateResourceOwnershipStore,
  user: FengshenUserContext
): boolean {
  if (!isPlainObject(tab)) {
    return false
  }
  // Only structured agent-session tabs are ever exposed in managed mode (never terminal/file/markdown/browser).
  if (tab.type === 'terminal' || tab.kind === 'terminal' || typeof tab.ptyId === 'string') {
    return false
  }
  if (tab.type === 'file' || tab.type === 'markdown' || tab.type === 'browser') {
    return false
  }
  const sid =
    typeof tab.sessionId === 'string' && tab.sessionId.trim().length > 0
      ? tab.sessionId.trim()
      : typeof tab.id === 'string' && tab.id.startsWith('agent-session:')
        ? tab.id.slice('agent-session:'.length).trim()
        : null
  if (!sid) {
    return false
  }
  return ownershipStore.ownerOfSession(sid) === user.userId
}

function filterSingleTabSnapshot(
  snapshot: Record<string, unknown>,
  ownershipStore: PrivateResourceOwnershipStore,
  user: FengshenUserContext
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...snapshot }
  const keptTabIds = new Set<string>()

  if (Array.isArray(next.tabs)) {
    const kept = (next.tabs as unknown[]).filter((t) =>
      isOwnedAgentSessionTab(t, ownershipStore, user)
    )
    next.tabs = kept
    for (const t of kept) {
      if (isPlainObject(t) && typeof t.id === 'string') {
        keptTabIds.add(t.id)
      }
    }
  }

  if (isPlainObject(next.tabsDelta) && Array.isArray(next.tabsDelta.tabs)) {
    // Filter delta entries strictly to owned tab objects; drop numeric index refs because
    // indices refer to the unfiltered host snapshot and could reference another user's tab.
    const keptDeltaTabs = (next.tabsDelta.tabs as unknown[]).filter((entry) =>
      isOwnedAgentSessionTab(entry, ownershipStore, user)
    )
    next.tabsDelta = {
      ...next.tabsDelta,
      tabs: keptDeltaTabs
    }
    for (const t of keptDeltaTabs) {
      if (isPlainObject(t) && typeof t.id === 'string') {
        keptTabIds.add(t.id)
      }
    }
  }

  // Strip cross-user metadata fields (activeTabId, groups, browserPages, agentSenders, agentSenderDelta)
  if (typeof next.activeTabId === 'string' && !keptTabIds.has(next.activeTabId)) {
    next.activeTabId = null
  }
  if ('browserPages' in next) {
    next.browserPages = []
  }
  if ('groups' in next) {
    delete next.groups
  }
  if ('agentSenders' in next) {
    delete next.agentSenders
  }
  if ('agentSenderDelta' in next) {
    delete next.agentSenderDelta
  }
  return next
}

function filterSessionTabsResult(
  method: string,
  result: unknown,
  ownershipStore: PrivateResourceOwnershipStore,
  user: FengshenUserContext
): unknown | typeof DROP_FILTERED_FRAME {
  const isStream = method.endsWith('.subscribe') || method.endsWith('.subscribeAll')
  if (!isPlainObject(result)) {
    return isStream ? DROP_FILTERED_FRAME : { snapshots: [] }
  }
  if (result.type === 'end') {
    return result
  }
  // `session.tabs.listAll` -> `{ snapshots: RuntimeMobileSessionTabsResult[], authoritative? }`
  // `session.tabs.subscribeAll` census -> `{ type: 'snapshots', snapshots: [...], authoritative? }`
  if (Array.isArray(result.snapshots)) {
    return {
      ...result,
      snapshots: (result.snapshots as unknown[])
        .filter(isPlainObject)
        .map((snap) => filterSingleTabSnapshot(snap, ownershipStore, user))
    }
  }
  // Single-worktree snapshot or updated delta (`session.tabs.list`, `session.tabs.subscribe`, `session.tabs.subscribeAll` update)
  if (
    typeof result.worktree === 'string' &&
    (Array.isArray(result.tabs) ||
      (isPlainObject(result.tabsDelta) && Array.isArray(result.tabsDelta.tabs)) ||
      result.removed === true)
  ) {
    return filterSingleTabSnapshot(result, ownershipStore, user)
  }
  // Unsubscribe ack
  if (method.endsWith('.unsubscribe') || method.endsWith('.unsubscribeAll')) {
    return { unsubscribed: Boolean(result.unsubscribed) }
  }
  // Fail-closed on any unrecognized shape
  return isStream ? DROP_FILTERED_FRAME : { snapshots: [] }
}

function filterAiVaultSessionRow(
  item: unknown,
  ownershipStore: PrivateResourceOwnershipStore,
  user: FengshenUserContext
): boolean {
  if (!isPlainObject(item)) {
    return false
  }
  // P1-A + Phase 2 cleanup: when structuredSession.sessionId is present, it is authoritative —
  // never fall back to top-level item.sessionId if not owned by caller!
  const structuredSid =
    isPlainObject(item.structuredSession) &&
    typeof item.structuredSession.sessionId === 'string' &&
    item.structuredSession.sessionId.trim().length > 0
      ? item.structuredSession.sessionId.trim()
      : null
  if (structuredSid) {
    if (ownershipStore.ownerOfSession(structuredSid) !== user.userId) {
      return false
    }
    const rawSid = typeof item.sessionId === 'string' ? item.sessionId.trim() : ''
    if (rawSid && rawSid !== structuredSid) {
      const rawOwner = ownershipStore.ownerOfSession(rawSid)
      if (rawOwner !== undefined && rawOwner !== user.userId) {
        return false
      }
      if (rawOwner === undefined) {
        // Server-scanned row confirms this native `ses_xxx` id belongs to the caller's owned
        // structuredSession: bind it so the caller can delete it via `aiVault.deleteSession`.
        ownershipStore.bindCreatedSession(rawSid, user)
      }
    }
    return true
  }
  const sid =
    typeof item.sessionId === 'string' && item.sessionId.trim().length > 0
      ? item.sessionId.trim()
      : typeof item.orcaSessionId === 'string' && item.orcaSessionId.trim().length > 0
        ? item.orcaSessionId.trim()
        : typeof item.id === 'string' && item.id.trim().length > 0
          ? item.id.trim()
          : null
  if (!sid) {
    return false
  }
  return ownershipStore.ownerOfSession(sid) === user.userId
}

const SAFE_MANAGED_SETTINGS_KEYS = new Set([
  'theme',
  'fontSize',
  'fontFamily',
  'locale',
  'language',
  'nativeChatQueueFollowUps',
  'nativeChatCiResultLines',
  'sendOnEnter',
  'compactMode',
  'reduceMotion',
  'sidebarWidth'
])

const SAFE_MANAGED_UI_KEYS = new Set([
  'theme',
  'locale',
  'sidebarCollapsed',
  'rightSidebarCollapsed',
  'sidebarWidth'
])

export function sanitizeManagedSettingsResult(result: unknown): Record<string, unknown> {
  const rawSettings = isPlainObject(result) && isPlainObject(result.settings) ? result.settings : {}
  const safeSettings: Record<string, unknown> = {}
  for (const key of SAFE_MANAGED_SETTINGS_KEYS) {
    if (key in rawSettings) {
      safeSettings[key] = rawSettings[key]
    }
  }
  return { settings: safeSettings }
}

export function sanitizeManagedUiResult(result: unknown): Record<string, unknown> {
  const rawUi = isPlainObject(result) && isPlainObject(result.ui) ? result.ui : {}
  const safeUi: Record<string, unknown> = {}
  for (const key of SAFE_MANAGED_UI_KEYS) {
    if (key in rawUi) {
      safeUi[key] = rawUi[key]
    }
  }
  return { ui: safeUi }
}

/**
 * FAIL-CLOSED server-side response filter for `list_filtered` and sanitized `bootstrap_readonly`
 * RPCs. Executed BEFORE `limitRuntimeRpcReplySize` / `stagedReplies` so no unfiltered payload
 * can ever enter the staged reply buffer.
 *
 * Security invariant: NO fallback `return next`. Any unknown method or unknown payload shape
 * returns an empty safe container or `DROP_FILTERED_FRAME`.
 */
export function filterManagedRpcResult(args: {
  method: string
  result: unknown
  user: FengshenUserContext
  ownershipStore: PrivateResourceOwnershipStore
}): unknown | typeof DROP_FILTERED_FRAME {
  const { method, result, user, ownershipStore } = args

  // 1. Settings & UI allowlist sanitization (P0-7)
  if (method === 'settings.get') {
    return sanitizeManagedSettingsResult(result)
  }
  if (method === 'ui.get') {
    return sanitizeManagedUiResult(result)
  }

  // 2. Session tabs (`list`, `listAll`, `subscribe`, `subscribeAll`, `unsubscribe*`) (P0-4)
  if (method.startsWith('session.tabs.')) {
    return filterSessionTabsResult(method, result, ownershipStore, user)
  }

  // 3. `aiVault.resolveSessionTitles` -> `{ titles: Array<{ agent, sessionId, title, kind? }> }` (P0-4)
  if (method === 'aiVault.resolveSessionTitles') {
    if (!isPlainObject(result) || !Array.isArray(result.titles)) {
      return { titles: [] }
    }
    const kept = (result.titles as unknown[]).filter(
      (entry) =>
        isPlainObject(entry) &&
        typeof entry.sessionId === 'string' &&
        ownershipStore.ownerOfSession(entry.sessionId) === user.userId
    )
    return { titles: kept }
  }

  // 4. `aiVault.listSessions` & `aiVault.searchSessions` (P0-4)
  if (method === 'aiVault.listSessions' || method === 'aiVault.searchSessions') {
    if (!isPlainObject(result)) {
      return { sessions: [], total: 0 }
    }
    if (result.unchanged === true && !('sessions' in result) && !('hits' in result)) {
      return { unchanged: true }
    }
    const next: Record<string, unknown> = {}
    let matchedKnownArray = false
    for (const key of ['sessions', 'hits', 'results']) {
      if (Array.isArray(result[key])) {
        matchedKnownArray = true
        const kept = (result[key] as unknown[]).filter((item) =>
          filterAiVaultSessionRow(item, ownershipStore, user)
        )
        next[key] = kept
        if (typeof result.total === 'number') {
          next.total = kept.length
        }
        if (typeof result.count === 'number') {
          next.count = kept.length
        }
      }
    }
    if (!matchedKnownArray) {
      return { sessions: [], total: 0 }
    }
    if (typeof result.fingerprint === 'string') {
      next.fingerprint = result.fingerprint
    }
    if (typeof result.hasMore === 'boolean') {
      next.hasMore = false
    }
    return next
  }

  // 5. `agentSession.subscribeStatus` (P0-4): exact official stream event schema
  if (method === 'agentSession.subscribeStatus') {
    if (!isPlainObject(result)) {
      return DROP_FILTERED_FRAME
    }
    if (result.type === 'end') {
      return result
    }
    if (result.type === 'snapshot' && Array.isArray(result.sessions)) {
      const sessions = (result.sessions as unknown[]).filter(
        (s) =>
          isPlainObject(s) &&
          typeof s.sessionId === 'string' &&
          ownershipStore.ownerOfSession(s.sessionId) === user.userId
      )
      const next: Record<string, unknown> = { type: 'snapshot', sessions }
      if (Array.isArray(result.conversationNames)) {
        next.conversationNames = (result.conversationNames as unknown[]).filter(
          (note) =>
            isPlainObject(note) &&
            typeof note.sessionId === 'string' &&
            ownershipStore.ownerOfSession(note.sessionId) === user.userId
        )
      }
      if (Array.isArray(result.namingActiveSessionIds)) {
        next.namingActiveSessionIds = (result.namingActiveSessionIds as unknown[]).filter(
          (sid) => typeof sid === 'string' && ownershipStore.ownerOfSession(sid) === user.userId
        )
      }
      return next
    }
    if (result.type === 'status' && isPlainObject(result.session)) {
      const sid = result.session.sessionId
      if (typeof sid === 'string' && ownershipStore.ownerOfSession(sid) === user.userId) {
        return result
      }
      return DROP_FILTERED_FRAME
    }
    if (result.type === 'removed' && Array.isArray(result.sessionIds)) {
      const sessionIds = (result.sessionIds as unknown[]).filter(
        (sid) => typeof sid === 'string' && ownershipStore.ownerOfSession(sid) === user.userId
      )
      return sessionIds.length > 0 ? { type: 'removed', sessionIds } : DROP_FILTERED_FRAME
    }
    return DROP_FILTERED_FRAME
  }

  // 6. `agentSession.subscribeTurnCompletions` (P0-4): exact official stream event schema
  if (method === 'agentSession.subscribeTurnCompletions') {
    if (!isPlainObject(result)) {
      return DROP_FILTERED_FRAME
    }
    if (result.type === 'end') {
      return result
    }
    if (result.type === 'completion' && isPlainObject(result.completion)) {
      const sid = result.completion.sessionId
      if (typeof sid === 'string' && ownershipStore.ownerOfSession(sid) === user.userId) {
        return result
      }
      return DROP_FILTERED_FRAME
    }
    if (result.type === 'prompt' && isPlainObject(result.prompt)) {
      const sid = result.prompt.sessionId
      if (typeof sid === 'string' && ownershipStore.ownerOfSession(sid) === user.userId) {
        return result
      }
      return DROP_FILTERED_FRAME
    }
    return DROP_FILTERED_FRAME
  }

  // 7. `runtime.clientEvents.subscribe` (P0-7): drop all cross-user/global host broadcasts
  if (method === 'runtime.clientEvents.subscribe') {
    if (!isPlainObject(result)) {
      return DROP_FILTERED_FRAME
    }
    if (result.type === 'end') {
      return result
    }
    if (result.type === 'ready') {
      const snap = isPlainObject(result.snapshot) ? result.snapshot : {}
      return {
        type: 'ready',
        subscriptionId: typeof result.subscriptionId === 'string' ? result.subscriptionId : '',
        snapshot: {
          sshStates: [],
          botQueueFollowUps: false,
          nativeChatQueueFollowUps: Boolean(snap.nativeChatQueueFollowUps),
          nativeChatCiResultLines:
            typeof snap.nativeChatCiResultLines === 'number' ? snap.nativeChatCiResultLines : 0
        }
      }
    }
    if (
      (result.type === 'structuredChatPromptAccepted' ||
        result.type === 'structuredChatStartObserved') &&
      typeof result.sessionId === 'string' &&
      ownershipStore.ownerOfSession(result.sessionId) === user.userId
    ) {
      return result
    }
    // Fail-closed: drop orchestrationSessionWorkersChanged, pullRequestChanged, activateWorktree,
    // workspaceMetadataSet, sshStateChanged, botsChanged, activityMarksChanged, and any unknown event.
    return DROP_FILTERED_FRAME
  }

  // Fail-closed default: NEVER pass through unknown methods or structures!
  return DROP_FILTERED_FRAME
}
