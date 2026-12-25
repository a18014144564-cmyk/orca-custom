import { createHash, randomUUID } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import type { FengshenUserContext, PersistedDeviceBinding } from './types'

type AuthDevicesDiskFormat = {
  version: 1
  byDeviceId: Record<string, PersistedDeviceBinding>
}

export function hashDeviceToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/**
 * Persists deviceId / deviceTokenHash -> FengshenUserContext inside `<tenantRoot>/auth_devices.json`
 * with mode 0600 so orcad hot-updates or restarts never log employees out.
 */
export class AuthDeviceStore {
  private readonly filePath: string
  private readonly byDeviceId = new Map<string, PersistedDeviceBinding>()
  private readonly byTokenHash = new Map<string, string>()

  constructor(tenantRoot: string) {
    this.filePath = join(tenantRoot, 'auth_devices.json')
    this.loadFromDisk()
  }

  get path(): string {
    return this.filePath
  }

  private loadFromDisk(): void {
    this.byDeviceId.clear()
    this.byTokenHash.clear()
    if (!existsSync(this.filePath)) {
      return
    }
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<AuthDevicesDiskFormat>
      if (!raw || typeof raw !== 'object' || !raw.byDeviceId || typeof raw.byDeviceId !== 'object') {
        return
      }
      for (const [deviceId, entry] of Object.entries(raw.byDeviceId)) {
        if (!entry || typeof entry !== 'object' || !entry.userContext) {
          continue
        }
        this.byDeviceId.set(deviceId, entry)
        if (typeof entry.deviceTokenHash === 'string' && entry.deviceTokenHash) {
          this.byTokenHash.set(entry.deviceTokenHash, deviceId)
        }
      }
    } catch {
      // Corrupt or unreadable file starts empty rather than crashing daemon startup.
    }
  }

  private persist(): void {
    const dir = dirname(this.filePath)
    mkdirSync(dir, { recursive: true })
    const payload: AuthDevicesDiskFormat = {
      version: 1,
      byDeviceId: Object.fromEntries(this.byDeviceId.entries())
    }
    const tmp = `${this.filePath}.tmp.${process.pid}.${randomUUID()}`
    const fd = openSync(tmp, 'w', 0o600)
    try {
      writeSync(fd, JSON.stringify(payload, null, 2), undefined, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    try {
      chmodSync(tmp, 0o600)
    } catch {
      // Best-effort on Windows test hosts.
    }
    renameSync(tmp, this.filePath)
  }

  bindDevice(args: {
    deviceId: string
    userContext: FengshenUserContext
    deviceToken?: string
    seatDatabaseUrl?: string
  }): PersistedDeviceBinding {
    const now = Date.now()
    const existing = this.byDeviceId.get(args.deviceId)
    const tokenHash = args.deviceToken
      ? hashDeviceToken(args.deviceToken)
      : existing?.deviceTokenHash
    const binding: PersistedDeviceBinding = {
      deviceId: args.deviceId,
      ...(tokenHash ? { deviceTokenHash: tokenHash } : {}),
      userContext: args.userContext,
      ...(args.seatDatabaseUrl
        ? { seatDatabaseUrl: args.seatDatabaseUrl }
        : existing?.seatDatabaseUrl
          ? { seatDatabaseUrl: existing.seatDatabaseUrl }
          : {}),
      boundAt: existing?.boundAt ?? now,
      lastSeenAt: now
    }
    this.byDeviceId.set(args.deviceId, binding)
    if (tokenHash) {
      this.byTokenHash.set(tokenHash, args.deviceId)
    }
    this.persist()
    return binding
  }

  attachDeviceToken(deviceId: string, deviceToken: string): PersistedDeviceBinding | null {
    const existing = this.byDeviceId.get(deviceId)
    if (!existing) {
      return null
    }
    const tokenHash = hashDeviceToken(deviceToken)
    if (existing.deviceTokenHash && existing.deviceTokenHash !== tokenHash) {
      this.byTokenHash.delete(existing.deviceTokenHash)
    }
    existing.deviceTokenHash = tokenHash
    existing.lastSeenAt = Date.now()
    this.byTokenHash.set(tokenHash, deviceId)
    this.persist()
    return existing
  }

  resolve(deviceId: string | undefined, deviceToken?: string | null): PersistedDeviceBinding | null {
    if (deviceId) {
      const direct = this.byDeviceId.get(deviceId)
      if (direct) {
        if (deviceToken && !direct.deviceTokenHash) {
          this.attachDeviceToken(deviceId, deviceToken)
        }
        return direct
      }
    }
    if (deviceToken) {
      const mappedId = this.byTokenHash.get(hashDeviceToken(deviceToken))
      if (mappedId) {
        return this.byDeviceId.get(mappedId) ?? null
      }
    }
    return null
  }

  /**
   * Immediately revokes every persisted device binding for `userId` and returns their deviceIds
   * so the caller can close live WebSocket connections without delay.
   */
  revokeUser(userId: number): string[] {
    const revokedIds: string[] = []
    for (const [deviceId, binding] of this.byDeviceId.entries()) {
      if (binding.userContext.userId === userId) {
        revokedIds.push(deviceId)
      }
    }
    if (revokedIds.length === 0) {
      return []
    }
    for (const deviceId of revokedIds) {
      const entry = this.byDeviceId.get(deviceId)
      if (entry?.deviceTokenHash) {
        this.byTokenHash.delete(entry.deviceTokenHash)
      }
      this.byDeviceId.delete(deviceId)
    }
    this.persist()
    return revokedIds
  }

  listBindings(): PersistedDeviceBinding[] {
    return Array.from(this.byDeviceId.values())
  }

  findByUserId(userId: number): PersistedDeviceBinding | null {
    let best: PersistedDeviceBinding | null = null
    for (const binding of this.byDeviceId.values()) {
      if (binding.userContext.userId === userId) {
        if (!best || binding.lastSeenAt >= best.lastSeenAt) {
          best = binding
        }
      }
    }
    return best
  }
}
