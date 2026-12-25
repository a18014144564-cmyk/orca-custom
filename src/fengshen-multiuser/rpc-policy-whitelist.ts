import type { FengshenUserContext } from './types'
import {
  MultiUserAccessError,
  PrivateResourceOwnershipStore,
  resolveCompanySharedFile,
  resolvePrivateUserFile,
  userDirectoryLayout
} from './tenant-directory-router'

export type ManagedRpcPolicyKind =
  | 'bootstrap_readonly'
  | 'session_create'
  | 'session_scoped'
  | 'list_filtered'
  | 'file_scoped'
  | 'fengshen_custom'

export type ManagedRpcPolicyRule =
  | { kind: 'bootstrap_readonly'; optionalSessionIdFields?: readonly string[] }
  | { kind: 'session_create'; optionalSourceSessionFields?: readonly string[] }
  | {
      kind: 'session_scoped'
      sessionIdFields: readonly string[]
      consumesQuota?: boolean
      allowOptionalSessionId?: boolean
    }
  | { kind: 'list_filtered' }
  | {
      kind: 'file_scoped'
      pathFields: readonly string[]
      mode: 'read' | 'write'
      allowEmptyPath?: boolean
    }
  | { kind: 'fengshen_custom' }

export const FORBIDDEN_MANAGED_METHOD_CODE = 'forbidden_method_in_managed_mode'
export const FORBIDDEN_MANAGED_METHOD_MESSAGE = '托管模式下已禁用该操作'

/**
 * Default-deny RPC whitelist for managed multi-user mode (`ORCA_MANAGED_MULTI_USER=1`).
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
 *     files.*TerminalArtifact*, session.tabs.createTerminal, session.readTerminalScrollback,
 *     automation.*, skills.*, artifacts.*, clipboard.*, clientWrite.*, window.*, desktop.*
 */
export const MANAGED_RPC_POLICY_TABLE: Readonly<Record<string, ManagedRpcPolicyRule>> =
  Object.freeze({
    // 1. bootstrap_readonly: strictly read-only host/client bootstrap without cross-user data
    'status.get': { kind: 'bootstrap_readonly' },
    'host.platform': { kind: 'bootstrap_readonly' },
    'host.declareClient': { kind: 'bootstrap_readonly' },
    'runtime.clientCapabilities.update': { kind: 'bootstrap_readonly' },
    'runtime.clientEvents.subscribe': { kind: 'bootstrap_readonly' },
    'runtime.clientEvents.unsubscribe': { kind: 'bootstrap_readonly' },
    'settings.get': { kind: 'bootstrap_readonly' },
    'ui.get': { kind: 'bootstrap_readonly' },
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

    // 2. session_create: server binds returned sessionId to caller.userId (no first-come-first-served claiming)
    'agentSession.create': {
      kind: 'session_create',
      optionalSourceSessionFields: ['forkFrom.sessionId', 'resumeFrom.sessionId']
    },

    // 3. session_scoped: strictly bound to an existing session already owned by caller.userId
    'agentSession.ensure': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.send': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId'],
      consumesQuota: true
    },
    'agentSession.sendRecorded': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId'],
      consumesQuota: true
    },
    'agentSession.cancel': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.close': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.delete': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.history': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.find': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.subscribe': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.unsubscribe': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.liveTextShown': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.options': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.commands': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.setOption': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.setTargetSelection': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.rename': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.regenerateName': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.hold': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.release': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.respondToApproval': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.respondToQuestion': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.acknowledgeAttention': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId']
    },
    'agentSession.conversationCommand': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.conversationOutline': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId']
    },
    'agentSession.item': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.earlierOperations': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.rewind': {
      kind: 'session_scoped',
      sessionIdFields: ['envelope.sessionId', 'sessionId']
    },
    'agentSession.rewindCheckpoint': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.readVisual': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.readVisualImage': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agentSession.queuedMessageDelete': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.queuedMessageEditHold': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.queuedMessageMove': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.queuedMessageSend': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId'],
      consumesQuota: true
    },
    'agentSession.queuedMessageUpdate': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.queuedMessagesResume': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId']
    },
    'agentSession.queuedMessagesSendAll': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId', 'envelope.sessionId'],
      consumesQuota: true
    },
    'nativeChat.readSession': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'nativeChat.subscribe': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'nativeChat.unsubscribe': {
      kind: 'session_scoped',
      sessionIdFields: ['sessionId'],
      allowOptionalSessionId: true
    },
    'aiVault.deleteSession': { kind: 'session_scoped', sessionIdFields: ['sessionId'] },
    'agent.show': { kind: 'session_scoped', sessionIdFields: ['id'] },
    'agent.read': { kind: 'session_scoped', sessionIdFields: ['id'] },
    'agent.send': { kind: 'session_scoped', sessionIdFields: ['id'], consumesQuota: true },
    'agent.wait': { kind: 'session_scoped', sessionIdFields: ['id'] },

    // 4. list_filtered: server filters response payloads to ONLY items owned by caller.userId
    'aiVault.listSessions': { kind: 'list_filtered' },
    'aiVault.searchSessions': { kind: 'list_filtered' },
    'aiVault.resolveSessionTitles': { kind: 'list_filtered' },
    'agent.list': { kind: 'list_filtered' },
    'session.tabs.list': { kind: 'list_filtered' },
    'session.tabs.listAll': { kind: 'list_filtered' },
    'session.tabs.subscribe': { kind: 'list_filtered' },
    'session.tabs.subscribeAll': { kind: 'list_filtered' },
    'session.tabs.unsubscribe': { kind: 'list_filtered' },
    'session.tabs.unsubscribeAll': { kind: 'list_filtered' },
    'agentSession.subscribeStatus': { kind: 'list_filtered' },
    'agentSession.subscribeTurnCompletions': { kind: 'list_filtered' },
    'agentSession.currentRequests': { kind: 'list_filtered' },

    // 5. file_scoped: realpathSync.native validation + in-place rewrite to canonical absolute path
    'files.read': { kind: 'file_scoped', pathFields: ['relativePath', 'path'], mode: 'read' },
    'files.readPreview': {
      kind: 'file_scoped',
      pathFields: ['relativePath', 'path'],
      mode: 'read'
    },
    'files.readChunk': { kind: 'file_scoped', pathFields: ['relativePath', 'path'], mode: 'read' },
    'files.readDir': {
      kind: 'file_scoped',
      pathFields: ['relativePath', 'path'],
      mode: 'read',
      allowEmptyPath: true
    },
    'files.readChatImage': { kind: 'file_scoped', pathFields: ['path'], mode: 'read' },
    'files.stat': { kind: 'file_scoped', pathFields: ['relativePath', 'path'], mode: 'read' },
    'files.write': { kind: 'file_scoped', pathFields: ['relativePath', 'path'], mode: 'write' },
    'files.writeBase64': {
      kind: 'file_scoped',
      pathFields: ['relativePath', 'path'],
      mode: 'write'
    },
    'files.writeBase64Chunk': {
      kind: 'file_scoped',
      pathFields: ['relativePath', 'path'],
      mode: 'write'
    },
    'files.createDir': {
      kind: 'file_scoped',
      pathFields: ['relativePath', 'path'],
      mode: 'write'
    },
    'files.createFile': {
      kind: 'file_scoped',
      pathFields: ['relativePath', 'path'],
      mode: 'write'
    },
    'files.delete': { kind: 'file_scoped', pathFields: ['relativePath', 'path'], mode: 'write' },
    'files.rename': {
      kind: 'file_scoped',
      pathFields: ['oldRelativePath', 'newRelativePath'],
      mode: 'write'
    },
    'files.copy': {
      kind: 'file_scoped',
      pathFields: ['sourceRelativePath', 'destinationRelativePath'],
      mode: 'write'
    },

    // 6. fengshen_custom: built-in Fengshen business RPCs (with internal role & parameter checks)
    'fengshen.modules.list': { kind: 'fengshen_custom' },
    'fengshen.modules.savePrivate': { kind: 'fengshen_custom' },
    'fengshen.modules.shareToCompany': { kind: 'fengshen_custom' },
    'fengshen.modules.bossPreviewPromote': { kind: 'fengshen_custom' },
    'fengshen.modules.bossPromote': { kind: 'fengshen_custom' },
    'fengshen.modules.runZeroToken': { kind: 'fengshen_custom' },
    'fengshen.dingtalk.quota': { kind: 'fengshen_custom' },
    'fengshen.cron.validateInterval': { kind: 'fengshen_custom' },
    'fengshen.costLedger.commit': { kind: 'fengshen_custom' }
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

/**
 * Validates and rewrites all declared path parameters of a `file_scoped` RPC request in-place
 * using `realpathSync.native` containment so downstream handlers cannot re-resolve relative paths
 * or follow symlinks outside the employee's workspace / company_shared_files.
 */
export function validateAndRewriteFileRpcParams(args: {
  tenantRoot: string
  user: FengshenUserContext
  params: Record<string, unknown>
  rule: Extract<ManagedRpcPolicyRule, { kind: 'file_scoped' }>
}): void {
  const layout = userDirectoryLayout(args.tenantRoot, args.user.userId)
  let matchedAnyField = false

  for (const field of args.rule.pathFields) {
    const rawVal = args.params[field]
    if (rawVal === undefined || rawVal === null) {
      continue
    }
    if (typeof rawVal !== 'string') {
      throw new MultiUserAccessError('path_escape', `Invalid path parameter: ${field}`)
    }
    const trimmed = rawVal.trim()
    if (!trimmed) {
      if (args.rule.allowEmptyPath) {
        matchedAnyField = true
        args.params[field] = resolvePrivateUserFile(args.tenantRoot, args.user, 'workspace', '.')
        continue
      }
      throw new MultiUserAccessError('path_escape', `Empty path parameter: ${field}`)
    }
    matchedAnyField = true
    const normalizedTarget = trimmed.replace(/\\/g, '/')
    const isShared =
      normalizedTarget === 'company_shared_files' ||
      normalizedTarget.startsWith('company_shared_files/') ||
      normalizedTarget.includes('/company_shared_files/') ||
      normalizedTarget.endsWith('/company_shared_files')

    let canonicalAbs: string
    if (isShared) {
      const rel = normalizedTarget
        .replace(/^.*company_shared_files\/?/, '')
        .replace(/^\/+/, '')
      canonicalAbs = resolveCompanySharedFile(
        args.tenantRoot,
        args.user,
        rel || '.',
        args.rule.mode
      )
    } else {
      const candidate = normalizedTarget.startsWith('/workspace/')
        ? normalizedTarget.slice('/workspace/'.length)
        : normalizedTarget === '/workspace'
          ? '.'
          : trimmed.startsWith(layout.workspaceDir)
            ? trimmed
            : trimmed
      canonicalAbs = resolvePrivateUserFile(args.tenantRoot, args.user, 'workspace', candidate)
    }
    // Rewrite parameter in-place to the verified canonical absolute path.
    args.params[field] = canonicalAbs
  }

  if (!matchedAnyField) {
    if (args.rule.allowEmptyPath) {
      const primaryField = args.rule.pathFields[0]
      if (primaryField) {
        args.params[primaryField] = resolvePrivateUserFile(
          args.tenantRoot,
          args.user,
          'workspace',
          '.'
        )
      }
      return
    }
    throw new MultiUserAccessError('path_escape', 'Missing required file path parameter')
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

function extractSessionIdFromRecord(rec: Record<string, unknown>): string | null {
  for (const key of ['sessionId', 'orcaSessionId', 'conversationId', 'structuredSessionId']) {
    const val = rec[key]
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim()
    }
  }
  if (typeof rec.id === 'string' && rec.id.trim().length > 0) {
    const id = rec.id.trim()
    if (id.startsWith('agent-session:')) {
      return id.slice('agent-session:'.length)
    }
    return id
  }
  return null
}

function isOwnedSessionRecord(
  item: unknown,
  ownershipStore: PrivateResourceOwnershipStore,
  user: FengshenUserContext
): boolean {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return false
  }
  const rec = item as Record<string, unknown>
  // Terminal tabs/panes are never exposed in managed mode.
  if (rec.kind === 'terminal' || rec.type === 'terminal' || typeof rec.ptyId === 'string') {
    return false
  }
  const sid = extractSessionIdFromRecord(rec)
  if (!sid) {
    return false
  }
  // Strict private ownership: EVEN boss sees ONLY boss's own chat sessions!
  return ownershipStore.ownerOfSession(sid) === user.userId
}

function filterSessionTabFrame(
  frame: Record<string, unknown>,
  ownershipStore: PrivateResourceOwnershipStore,
  user: FengshenUserContext
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...frame }
  if (Array.isArray(next.tabs)) {
    next.tabs = next.tabs.filter((tab) => isOwnedSessionRecord(tab, ownershipStore, user))
  }
  if (Array.isArray(next.panes)) {
    next.panes = next.panes.filter((pane) => isOwnedSessionRecord(pane, ownershipStore, user))
  }
  if (Array.isArray(next.worktrees)) {
    next.worktrees = next.worktrees.map((wt) =>
      wt && typeof wt === 'object' && !Array.isArray(wt)
        ? filterSessionTabFrame(wt as Record<string, unknown>, ownershipStore, user)
        : wt
    )
  }
  if (Array.isArray(next.entries)) {
    next.entries = next.entries.map((entry) =>
      entry && typeof entry === 'object' && !Array.isArray(entry)
        ? filterSessionTabFrame(entry as Record<string, unknown>, ownershipStore, user)
        : entry
    )
  }
  if (next.snapshot && typeof next.snapshot === 'object' && !Array.isArray(next.snapshot)) {
    next.snapshot = filterSessionTabFrame(
      next.snapshot as Record<string, unknown>,
      ownershipStore,
      user
    )
  }
  return next
}

/**
 * Server-side response filter for `list_filtered` RPCs.
 * Removes every session / tab / status record not strictly owned by `user.userId`
 * (including hiding employee chats from the company boss).
 * Returns `DROP_FILTERED_FRAME` when an entire single-session streaming event belongs to another user.
 */
export function filterManagedRpcResult(args: {
  method: string
  result: unknown
  user: FengshenUserContext
  ownershipStore: PrivateResourceOwnershipStore
}): unknown | typeof DROP_FILTERED_FRAME {
  const { method, result, user, ownershipStore } = args
  if (result === null || result === undefined || typeof result !== 'object') {
    return result
  }

  // Handle top-level arrays (e.g. session lists, title lists)
  if (Array.isArray(result)) {
    return result.filter((item) => isOwnedSessionRecord(item, ownershipStore, user))
  }

  const rec = result as Record<string, unknown>

  // Session tab snapshots / lists / streams
  if (method.startsWith('session.tabs.')) {
    return filterSessionTabFrame(rec, ownershipStore, user)
  }

  // Title resolution maps (`aiVault.resolveSessionTitles`)
  if (method === 'aiVault.resolveSessionTitles') {
    if (rec.titles && typeof rec.titles === 'object' && !Array.isArray(rec.titles)) {
      const filteredTitles: Record<string, unknown> = {}
      for (const [sid, title] of Object.entries(rec.titles as Record<string, unknown>)) {
        if (ownershipStore.ownerOfSession(sid) === user.userId) {
          filteredTitles[sid] = title
        }
      }
      return { ...rec, titles: filteredTitles }
    }
    const filteredDirect: Record<string, unknown> = {}
    for (const [sid, title] of Object.entries(rec)) {
      if (ownershipStore.ownerOfSession(sid) === user.userId) {
        filteredDirect[sid] = title
      }
    }
    return filteredDirect
  }

  // Streaming status / turn completion / currentRequests events
  if (
    method === 'agentSession.subscribeStatus' ||
    method === 'agentSession.subscribeTurnCompletions' ||
    method === 'agentSession.currentRequests'
  ) {
    if (typeof rec.sessionId === 'string' && rec.sessionId.trim().length > 0) {
      return ownershipStore.ownerOfSession(rec.sessionId.trim()) === user.userId
        ? rec
        : DROP_FILTERED_FRAME
    }
    const next: Record<string, unknown> = { ...rec }
    for (const arrayKey of ['sessions', 'items', 'requests', 'statuses', 'events']) {
      if (Array.isArray(next[arrayKey])) {
        next[arrayKey] = (next[arrayKey] as unknown[]).filter((item) =>
          isOwnedSessionRecord(item, ownershipStore, user)
        )
      }
    }
    if (next.bySessionId && typeof next.bySessionId === 'object' && !Array.isArray(next.bySessionId)) {
      const filteredMap: Record<string, unknown> = {}
      for (const [sid, val] of Object.entries(next.bySessionId as Record<string, unknown>)) {
        if (ownershipStore.ownerOfSession(sid) === user.userId) {
          filteredMap[sid] = val
        }
      }
      next.bySessionId = filteredMap
    }
    return next
  }

  // Standard session list/search containers (`aiVault.listSessions`, `aiVault.searchSessions`, `agent.list`)
  const next: Record<string, unknown> = { ...rec }
  let filteredCount: number | null = null
  for (const listKey of ['sessions', 'agents', 'items', 'hits', 'results', 'conversations']) {
    if (Array.isArray(next[listKey])) {
      const kept = (next[listKey] as unknown[]).filter((item) =>
        isOwnedSessionRecord(item, ownershipStore, user)
      )
      next[listKey] = kept
      filteredCount = kept.length
    }
  }
  if (filteredCount !== null) {
    if (typeof next.total === 'number') {
      next.total = filteredCount
    }
    if (typeof next.count === 'number') {
      next.count = filteredCount
    }
  }
  return next
}
