import {
  isLegacyUnresolvedHostId,
  LEGACY_UNRESOLVED_PREFIX,
  type DispatchWindowRef
} from './dispatch-model'

export type DispatchPeerIdentity = {
  id: string
  name: string
  installationId?: string | null
  runtimeId?: string | null
}

export type ResolvedDesktopHost =
  | { kind: 'local'; hostId: 'local'; hostLabel: string }
  | { kind: 'environment'; environmentId: string; hostId: string; hostLabel: string }
  | { kind: 'unresolved'; reason: 'legacy' | 'disconnected'; hostLabel: string }

export type ResolvedMobileHost =
  | { kind: 'peer'; hostId: string; hostLabel: string }
  | { kind: 'unresolved'; reason: 'legacy' | 'disconnected'; hostLabel: string }

/** Resolves a synced hostRuntimeId to local Orca or a paired desktop environment. */
export function resolveDesktopDispatchHost(
  hostRuntimeId: string | undefined,
  localRuntimeId: string | null | undefined,
  peers: readonly DispatchPeerIdentity[],
  fallbackLabel = '远程主机'
): ResolvedDesktopHost {
  if (isLegacyUnresolvedHostId(hostRuntimeId)) {
    return { kind: 'unresolved', reason: 'legacy', hostLabel: fallbackLabel || '旧窗口' }
  }
  if (localRuntimeId && hostRuntimeId === localRuntimeId) {
    return { kind: 'local', hostId: 'local', hostLabel: '本机' }
  }
  const peer = peers.find(
    (entry) =>
      (entry.installationId && entry.installationId === hostRuntimeId) ||
      (entry.runtimeId && entry.runtimeId === hostRuntimeId)
  )
  if (peer) {
    return {
      kind: 'environment',
      environmentId: peer.id,
      hostId: `runtime:${peer.id}`,
      hostLabel: peer.name
    }
  }
  return { kind: 'unresolved', reason: 'disconnected', hostLabel: fallbackLabel || '该主机' }
}

/** Resolves a synced hostRuntimeId to a paired host profile on mobile. */
export function resolveMobileDispatchHost(
  hostRuntimeId: string | undefined,
  peers: readonly DispatchPeerIdentity[],
  fallbackLabel = '远程主机'
): ResolvedMobileHost {
  if (isLegacyUnresolvedHostId(hostRuntimeId)) {
    return { kind: 'unresolved', reason: 'legacy', hostLabel: fallbackLabel || '旧窗口' }
  }
  const peer = peers.find(
    (entry) =>
      (entry.installationId && entry.installationId === hostRuntimeId) ||
      (entry.runtimeId && entry.runtimeId === hostRuntimeId)
  )
  if (peer) {
    return { kind: 'peer', hostId: peer.id, hostLabel: peer.name }
  }
  return { kind: 'unresolved', reason: 'disconnected', hostLabel: fallbackLabel || '该主机' }
}

/** Formats a user-facing host label resolved on the current device (never trusts peer's "本机"). */
export function formatResolvedHostLabel(
  resolved: ResolvedDesktopHost | ResolvedMobileHost
): string {
  return resolved.hostLabel
}

/** Migrates a legacy window missing hostRuntimeId using the current device's host mapping. */
export function migrateLegacyWindowHostRuntimeId(
  win: DispatchWindowRef,
  localRuntimeId: string | null | undefined,
  peers: readonly DispatchPeerIdentity[]
): { window: DispatchWindowRef; changed: boolean } {
  if (win.hostRuntimeId && !isLegacyUnresolvedHostId(win.hostRuntimeId)) {
    return { window: win, changed: false }
  }
  const legacyHostId =
    win.hostId ||
    (win.hostRuntimeId?.startsWith(LEGACY_UNRESOLVED_PREFIX)
      ? win.hostRuntimeId.slice(LEGACY_UNRESOLVED_PREFIX.length)
      : '')
  if (legacyHostId === 'local' && localRuntimeId) {
    return {
      window: { ...win, hostRuntimeId: localRuntimeId, crossDeviceUnavailable: undefined },
      changed: true
    }
  }
  if (legacyHostId.startsWith('runtime:')) {
    const envId = legacyHostId.slice('runtime:'.length)
    const peer = peers.find((p) => p.id === envId)
    const resolvedId = peer?.installationId || peer?.runtimeId
    if (resolvedId) {
      return {
        window: { ...win, hostRuntimeId: resolvedId, crossDeviceUnavailable: undefined },
        changed: true
      }
    }
  }
  const peer = peers.find((p) => p.id === legacyHostId)
  const resolvedId = peer?.installationId || peer?.runtimeId
  if (resolvedId) {
    return {
      window: { ...win, hostRuntimeId: resolvedId, crossDeviceUnavailable: undefined },
      changed: true
    }
  }
  const nextSentinel = legacyHostId
    ? `${LEGACY_UNRESOLVED_PREFIX}${legacyHostId}`
    : `${LEGACY_UNRESOLVED_PREFIX}unknown`
  const changed = win.hostRuntimeId !== nextSentinel || win.crossDeviceUnavailable !== true
  return {
    window: { ...win, hostRuntimeId: nextSentinel, crossDeviceUnavailable: true },
    changed
  }
}

export function formatDispatchUnresolvedMessage(
  resolved: Extract<ResolvedDesktopHost | ResolvedMobileHost, { kind: 'unresolved' }>
): string {
  if (resolved.reason === 'legacy') {
    return `「${resolved.hostLabel}」是旧版绑定，无法跨设备使用，请重新绑定`
  }
  return `这台设备没有连到「${resolved.hostLabel}」`
}
