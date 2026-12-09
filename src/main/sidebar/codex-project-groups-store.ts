import { watch, type FSWatcher } from 'node:fs'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import {
  CODEX_PROJECT_GROUPS_FILENAME,
  EMPTY_PROJECT_GROUPS_STATE,
  areCodexProjectGroupsStatesEqual,
  sanitizeCodexProjectGroupsState,
  serializeCodexProjectGroupsState,
  type CodexProjectGroupsDiskSnapshot,
  type CodexProjectGroupsState
} from '../../shared/sidebar/codex-project-groups'

type FileStatSignature = { mtimeMs: number; size: number }

export type CodexProjectGroupsReloadResult = {
  changed: boolean
  state: CodexProjectGroupsState
}

export type CodexProjectGroupsFileStoreOptions = {
  userDataPath: string
  debounceMs?: number
  onExternalChange?: (state: CodexProjectGroupsState) => void
}

function isEnoent(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

export class CodexProjectGroupsFileStore {
  readonly filePath: string
  private readonly targetFilename: string
  private readonly targetFilenameLower: string
  private readonly debounceMs: number
  private readonly onExternalChange?: (state: CodexProjectGroupsState) => void

  private lastKnownState: CodexProjectGroupsState = EMPTY_PROJECT_GROUPS_STATE
  private lastKnownExists = false
  private lastStat: FileStatSignature | null = null
  private initialized = false
  private initPromise: Promise<CodexProjectGroupsState> | null = null

  private pendingWriteState: CodexProjectGroupsState | null = null
  private writeChain: Promise<void> = Promise.resolve()
  private writingCount = 0
  private reloadInFlight: Promise<CodexProjectGroupsReloadResult> | null = null

  private watcher: FSWatcher | null = null
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(options: CodexProjectGroupsFileStoreOptions) {
    this.filePath = join(options.userDataPath, CODEX_PROJECT_GROUPS_FILENAME)
    this.targetFilename = basename(this.filePath)
    this.targetFilenameLower = this.targetFilename.toLowerCase()
    this.debounceMs = options.debounceMs ?? 120
    this.onExternalChange = options.onExternalChange
  }

  async ensureInitialized(): Promise<CodexProjectGroupsState> {
    if (this.initialized) {
      return this.lastKnownState
    }
    if (this.initPromise !== null) {
      return this.initPromise
    }
    const pending = this.read()
      .then((snapshot) => snapshot.state)
      .catch(() => this.lastKnownState)
      .finally(() => {
        if (this.initPromise === pending) {
          this.initPromise = null
        }
      })
    this.initPromise = pending
    return pending
  }

  async read(): Promise<CodexProjectGroupsDiskSnapshot> {
    await this.writeChain
    this.ensureWatcherAttached()
    try {
      const [raw, info] = await Promise.all([readFile(this.filePath, 'utf-8'), stat(this.filePath)])
      const signature: FileStatSignature = { mtimeMs: info.mtimeMs, size: info.size }
      let parsed: unknown = null
      try {
        parsed = JSON.parse(raw)
      } catch {
        this.lastKnownExists = true
        this.lastStat = signature
        this.lastKnownState = EMPTY_PROJECT_GROUPS_STATE
        this.initialized = true
        return { exists: true, state: EMPTY_PROJECT_GROUPS_STATE }
      }
      const state = sanitizeCodexProjectGroupsState(parsed)
      this.lastKnownExists = true
      this.lastStat = signature
      this.lastKnownState = state
      this.initialized = true
      return { exists: true, state }
    } catch (error) {
      if (isEnoent(error)) {
        this.lastKnownExists = false
        this.lastStat = null
        this.lastKnownState = EMPTY_PROJECT_GROUPS_STATE
        this.initialized = true
        return { exists: false, state: EMPTY_PROJECT_GROUPS_STATE }
      }
      throw error
    }
  }

  async write(rawState: unknown): Promise<CodexProjectGroupsState> {
    const clean = sanitizeCodexProjectGroupsState(rawState)
    this.pendingWriteState = clean
    this.writingCount += 1
    const run = this.writeChain.then(async () => {
      try {
        while (this.pendingWriteState !== null) {
          const target = this.pendingWriteState
          this.pendingWriteState = null
          const dir = dirname(this.filePath)
          await mkdir(dir, { recursive: true })
          const serialized = serializeCodexProjectGroupsState(target)
          await writeFileDurable(durableWriteTempPath(this.filePath), this.filePath, serialized)
          const info = await stat(this.filePath).catch(() => null)
          this.lastKnownExists = true
          this.lastStat = info ? { mtimeMs: info.mtimeMs, size: info.size } : null
          this.lastKnownState = target
          this.initialized = true
          this.ensureWatcherAttached()
        }
      } finally {
        this.writingCount -= 1
      }
    })
    this.writeChain = run.catch(() => {})
    await run
    return this.lastKnownState
  }

  checkReload(): Promise<CodexProjectGroupsReloadResult> {
    if (this.disposed) {
      return Promise.resolve({ changed: false, state: this.lastKnownState })
    }
    if (this.reloadInFlight !== null) {
      return this.reloadInFlight
    }
    const pending = this.performCheckReload().finally(() => {
      if (this.reloadInFlight === pending) {
        this.reloadInFlight = null
      }
    })
    this.reloadInFlight = pending
    return pending
  }

  private async performCheckReload(): Promise<CodexProjectGroupsReloadResult> {
    if (this.disposed) {
      return { changed: false, state: this.lastKnownState }
    }
    await this.writeChain
    if (this.disposed) {
      return { changed: false, state: this.lastKnownState }
    }
    this.ensureWatcherAttached()

    let info: FileStatSignature
    try {
      const fileStat = await stat(this.filePath)
      info = { mtimeMs: fileStat.mtimeMs, size: fileStat.size }
    } catch (error) {
      if (!isEnoent(error)) {
        return { changed: false, state: this.lastKnownState }
      }
      if (!this.lastKnownExists) {
        return { changed: false, state: this.lastKnownState }
      }
      this.lastKnownExists = false
      this.lastStat = null
      const changed = !areCodexProjectGroupsStatesEqual(
        this.lastKnownState,
        EMPTY_PROJECT_GROUPS_STATE
      )
      this.lastKnownState = EMPTY_PROJECT_GROUPS_STATE
      if (changed) {
        this.onExternalChange?.(this.lastKnownState)
      }
      return { changed, state: this.lastKnownState }
    }

    if (
      this.lastKnownExists &&
      this.lastStat !== null &&
      this.lastStat.mtimeMs === info.mtimeMs &&
      this.lastStat.size === info.size
    ) {
      return { changed: false, state: this.lastKnownState }
    }

    let raw: string
    try {
      raw = await readFile(this.filePath, 'utf-8')
    } catch {
      return { changed: false, state: this.lastKnownState }
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      // External writer may still be flushing; preserve last valid state and let the next event retry.
      return { changed: false, state: this.lastKnownState }
    }

    const nextState = sanitizeCodexProjectGroupsState(parsed)
    this.lastKnownExists = true
    this.lastStat = info
    const changed = !areCodexProjectGroupsStatesEqual(this.lastKnownState, nextState)
    this.lastKnownState = nextState
    if (changed) {
      this.onExternalChange?.(nextState)
    }
    return { changed, state: nextState }
  }

  startWatching(): void {
    this.ensureWatcherAttached()
  }

  dispose(): void {
    this.disposed = true
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.watcher?.close()
    this.watcher = null
  }

  private ensureWatcherAttached(): void {
    if (this.disposed || this.watcher !== null) {
      return
    }
    try {
      // Watch the parent directory so creation and atomic-rename replacement are observed cross-platform.
      const next = watch(dirname(this.filePath), { persistent: false }, (_event, filename) => {
        if (this.watcher !== next || this.disposed) {
          return
        }
        if (typeof filename === 'string' && !this.matchesTargetFilename(filename)) {
          return
        }
        this.scheduleReload()
      })
      next.unref?.()
      next.on('error', () => {
        if (this.watcher === next) {
          next.close()
          this.watcher = null
        }
      })
      this.watcher = next
    } catch {
      // Parent directory may not exist yet; retry on next read/write.
    }
  }

  private matchesTargetFilename(filename: string): boolean {
    if (process.platform === 'win32') {
      return filename.toLowerCase() === this.targetFilenameLower
    }
    return filename === this.targetFilename
  }

  private scheduleReload(): void {
    if (this.disposed) {
      return
    }
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer)
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      if (this.writingCount > 0) {
        void this.writeChain.then(() => {
          if (!this.disposed) {
            void this.checkReload()
          }
        })
        return
      }
      void this.checkReload()
    }, this.debounceMs)
    this.debounceTimer.unref?.()
  }
}

let activeStore: CodexProjectGroupsFileStore | null = null
let fallbackStore: { userDataPath: string; store: CodexProjectGroupsFileStore } | null = null

export function registerActiveCodexProjectGroupsStore(store: CodexProjectGroupsFileStore): void {
  activeStore = store
  if (fallbackStore) {
    fallbackStore.store.dispose()
    fallbackStore = null
  }
}

export function unregisterActiveCodexProjectGroupsStore(store: CodexProjectGroupsFileStore): void {
  if (activeStore === store) {
    activeStore = null
  }
}

export async function readActiveCodexProjectGroupsForRpc(
  fallbackUserDataPath: string
): Promise<CodexProjectGroupsState> {
  if (activeStore) {
    return activeStore.ensureInitialized()
  }
  if (!fallbackStore || fallbackStore.userDataPath !== fallbackUserDataPath) {
    fallbackStore?.store.dispose()
    const store = new CodexProjectGroupsFileStore({ userDataPath: fallbackUserDataPath })
    store.startWatching()
    fallbackStore = { userDataPath: fallbackUserDataPath, store }
  }
  return fallbackStore.store.ensureInitialized()
}
