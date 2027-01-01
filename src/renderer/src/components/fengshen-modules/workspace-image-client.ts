import { readFengshenWorkspaceImageChunk } from './fengshen-rpc-client'
import { sanitizeUiErrorMessage } from './types'

export const WORKSPACE_IMAGE_MAX_BYTES = 20 * 1024 * 1024
export const WORKSPACE_IMAGE_CHUNK_BYTES = 1024 * 1024
export const ALLOWED_WORKSPACE_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp'
])

const ALLOWED_EXTENSION_RE = /\.(?:png|jpe?g|webp)$/i
const CONTROL_CHAR_RE = /[\p{Cc}\p{Cf}\u2028\u2029]/u
const WORKSPACE_PREFIX_RE = /^(?:file:\/\/|sandbox:)?\/workspace\//i
const MAX_CACHE_ENTRIES = 24
const MAX_CONCURRENT_IMAGE_FETCHES = 2
const DEFAULT_IMAGE_CAPTION = '经营报表图片'
const DEFAULT_DOWNLOAD_NAME = '观澜图片.png'

export type LoadedWorkspaceImage = {
  path: string
  objectUrl: string
  mimeType: string
  fileName: string
  totalSize: number
}

type CacheEntry = {
  asset: LoadedWorkspaceImage
  refs: number
}

type QueueWaiter = {
  resolve: () => void
  reject: (reason: unknown) => void
  signal?: AbortSignal
  onAbort?: () => void
}

type InFlightEntry = {
  promise: Promise<LoadedWorkspaceImage>
  controller: AbortController
  subscribers: number
}

const imageCache = new Map<string, CacheEntry>()
const inFlightLoads = new Map<string, InFlightEntry>()
let activeFetches = 0
const fetchQueue: QueueWaiter[] = []

function createAbortError(): Error {
  const error = new Error('图片加载已取消。')
  error.name = 'AbortError'
  return error
}

function acquireFetchSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError())
  }
  if (activeFetches < MAX_CONCURRENT_IMAGE_FETCHES) {
    activeFetches += 1
    return Promise.resolve()
  }
  return new Promise<void>((resolve, reject) => {
    const waiter: QueueWaiter = { resolve, reject, signal }
    if (signal) {
      const onAbort = (): void => {
        const index = fetchQueue.indexOf(waiter)
        if (index !== -1) {
          fetchQueue.splice(index, 1)
          reject(createAbortError())
        }
      }
      waiter.onAbort = onAbort
      signal.addEventListener('abort', onAbort, { once: true })
    }
    fetchQueue.push(waiter)
  })
}

function releaseFetchSlot(): void {
  activeFetches = Math.max(0, activeFetches - 1)
  while (activeFetches < MAX_CONCURRENT_IMAGE_FETCHES && fetchQueue.length > 0) {
    const next = fetchQueue.shift()
    if (!next) {
      break
    }
    if (next.signal && next.onAbort) {
      next.signal.removeEventListener('abort', next.onAbort)
    }
    if (next.signal?.aborted) {
      next.reject(createAbortError())
      continue
    }
    activeFetches += 1
    next.resolve()
  }
}

function stripWorkspaceScheme(raw: string): string {
  const trimmed = raw.trim()
  if (/^file:\/\/\/workspace\//i.test(trimmed)) {
    return trimmed.slice('file://'.length)
  }
  if (/^sandbox:\/workspace\//i.test(trimmed)) {
    return trimmed.slice('sandbox:'.length)
  }
  return trimmed
}

export function isManagedWorkspacePathLike(raw: string | undefined): boolean {
  if (!raw) {
    return false
  }
  return WORKSPACE_PREFIX_RE.test(raw.trim())
}

export function normalizeManagedWorkspaceImagePath(raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? ''
  if (!trimmed || trimmed.length > 2048) {
    return null
  }
  if (
    trimmed.includes('\0') ||
    trimmed.includes('\\') ||
    trimmed.includes('?') ||
    trimmed.includes('#') ||
    CONTROL_CHAR_RE.test(trimmed) ||
    /\s/.test(trimmed)
  ) {
    return null
  }
  const candidate = stripWorkspaceScheme(trimmed)
  let relative: string
  if (candidate.startsWith('/workspace/')) {
    relative = candidate.slice('/workspace/'.length)
  } else {
    if (candidate.startsWith('/') || candidate.includes(':')) {
      return null
    }
    relative = candidate.startsWith('./') ? candidate.slice(2) : candidate
  }
  if (
    !relative ||
    relative.startsWith('/') ||
    relative.endsWith('/') ||
    relative.includes('//')
  ) {
    return null
  }
  const segments = relative.split('/')
  if (segments.length === 0 || segments.length > 16) {
    return null
  }
  for (const segment of segments) {
    if (
      !segment ||
      segment === '.' ||
      segment === '..' ||
      segment.startsWith('.') ||
      segment.includes(':')
    ) {
      return null
    }
  }
  const fileName = segments.at(-1)
  if (!fileName || !ALLOWED_EXTENSION_RE.test(fileName)) {
    return null
  }
  return `/workspace/${segments.join('/')}`
}

export function sanitizeWorkspaceImageCaption(alt: string | undefined): string {
  const trimmed = alt?.trim() ?? ''
  if (
    !trimmed ||
    trimmed.includes('/workspace/') ||
    isManagedWorkspacePathLike(trimmed) ||
    normalizeManagedWorkspaceImagePath(trimmed) !== null
  ) {
    return DEFAULT_IMAGE_CAPTION
  }
  return trimmed
}

export function describeWorkspaceImageError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : ''
  if (/20\s*MB|file_too_large/i.test(raw)) {
    return '图片体积超过 20 MB 上限，无法预览。'
  }
  if (/PNG、JPG|unsupported_image_type/i.test(raw)) {
    return '当前仅支持预览 PNG、JPG、JPEG、WEBP 格式图片。'
  }
  if (/不存在|已清理|not_found/i.test(raw)) {
    return '图片文件已过期或不存在，暂无法预览。'
  }
  if (/符号链接|forbidden_symlink|forbidden_path|无权/i.test(raw)) {
    return '当前图片无权预览。'
  }
  if (/登录|unauthorized/i.test(raw)) {
    return '登录状态已过期，请刷新页面重新登录观澜。'
  }
  if (/服务正在短暂重启|繁忙/.test(raw)) {
    return '服务正在短暂重启或繁忙，请稍后重试。'
  }
  return sanitizeUiErrorMessage(raw, '图片加载失败，请稍后重试。')
}

function evictOverflowCache(): void {
  if (imageCache.size <= MAX_CACHE_ENTRIES) {
    return
  }
  for (const [key, entry] of imageCache.entries()) {
    if (imageCache.size <= MAX_CACHE_ENTRIES) {
      break
    }
    if (entry.refs <= 0) {
      URL.revokeObjectURL(entry.asset.objectUrl)
      imageCache.delete(key)
    }
  }
}

function hasNativeFromBase64(
  ctor: Uint8ArrayConstructor
): ctor is Uint8ArrayConstructor & { fromBase64: (input: string) => Uint8Array<ArrayBuffer> } {
  return 'fromBase64' in ctor && typeof ctor.fromBase64 === 'function'
}

function decodeBase64Chunk(base64: string): Uint8Array<ArrayBuffer> {
  if (hasNativeFromBase64(Uint8Array)) {
    return Uint8Array.fromBase64(base64)
  }
  const binary = atob(base64)
  const buffer = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buffer)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function safeDownloadFileName(rawName: string | undefined): string {
  const trimmed = rawName?.trim() ?? ''
  const leaf = trimmed.split(/[\\/]/).at(-1) ?? ''
  if (!leaf || leaf.startsWith('.') || !ALLOWED_EXTENSION_RE.test(leaf)) {
    return DEFAULT_DOWNLOAD_NAME
  }
  return leaf
}

async function fetchWorkspaceImageAsset(
  workspacePath: string,
  signal?: AbortSignal
): Promise<LoadedWorkspaceImage> {
  const normalized = normalizeManagedWorkspaceImagePath(workspacePath)
  if (!normalized) {
    throw new Error('当前图片路径不受支持，无法预览。')
  }
  await acquireFetchSlot(signal)
  try {
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let offset = 0
    let mimeType = ''
    let fileName = ''
    let expectedTotalSize = -1

    while (true) {
      if (signal?.aborted) {
        throw createAbortError()
      }
      const chunk = await readFengshenWorkspaceImageChunk({
        path: normalized,
        offset,
        length: WORKSPACE_IMAGE_CHUNK_BYTES
      })
      if (!ALLOWED_WORKSPACE_IMAGE_MIME_TYPES.has(chunk.mimeType)) {
        throw new Error('当前仅支持预览 PNG、JPG、JPEG、WEBP 格式图片。')
      }
      if (
        !Number.isSafeInteger(chunk.totalSize) ||
        chunk.totalSize <= 0 ||
        chunk.totalSize > WORKSPACE_IMAGE_MAX_BYTES
      ) {
        throw new Error('图片体积超过 20 MB 上限，无法预览。')
      }
      if (expectedTotalSize === -1) {
        expectedTotalSize = chunk.totalSize
        mimeType = chunk.mimeType
        fileName = safeDownloadFileName(chunk.name)
      } else if (chunk.totalSize !== expectedTotalSize || chunk.mimeType !== mimeType) {
        throw new Error('图片内容发生变化，请重新加载。')
      }
      const bytes = decodeBase64Chunk(chunk.contentBase64)
      if (
        chunk.offset !== offset ||
        bytes.byteLength !== chunk.bytesRead ||
        offset + bytes.byteLength > expectedTotalSize ||
        (chunk.eof ? offset + bytes.byteLength !== expectedTotalSize : bytes.byteLength === 0)
      ) {
        throw new Error('图片数据不完整，请重新加载。')
      }
      chunks.push(bytes)
      offset += bytes.byteLength
      if (chunk.eof) {
        break
      }
    }

    const blob = new Blob(chunks, { type: mimeType })
    const objectUrl = URL.createObjectURL(blob)
    return {
      path: normalized,
      objectUrl,
      mimeType,
      fileName: fileName || DEFAULT_DOWNLOAD_NAME,
      totalSize: expectedTotalSize
    }
  } finally {
    releaseFetchSlot()
  }
}

export function getCachedWorkspaceImageAsset(workspacePath: string): LoadedWorkspaceImage | null {
  const normalized = normalizeManagedWorkspaceImagePath(workspacePath)
  if (!normalized) {
    return null
  }
  const entry = imageCache.get(normalized)
  if (!entry) {
    return null
  }
  // Refresh LRU order.
  imageCache.delete(normalized)
  imageCache.set(normalized, entry)
  return entry.asset
}

export function retainWorkspaceImageAsset(workspacePath: string): void {
  const normalized = normalizeManagedWorkspaceImagePath(workspacePath)
  if (!normalized) {
    return
  }
  const entry = imageCache.get(normalized)
  if (entry) {
    entry.refs += 1
  }
}

export function releaseWorkspaceImageAsset(workspacePath: string): void {
  const normalized = normalizeManagedWorkspaceImagePath(workspacePath)
  if (!normalized) {
    return
  }
  const entry = imageCache.get(normalized)
  if (entry && entry.refs > 0) {
    entry.refs -= 1
    evictOverflowCache()
  }
}

function subscribeInFlightEntry(
  entry: InFlightEntry,
  signal?: AbortSignal
): Promise<LoadedWorkspaceImage> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError())
  }
  entry.subscribers += 1
  return new Promise<LoadedWorkspaceImage>((resolve, reject) => {
    let settled = false
    const detach = (): void => {
      if (settled) {
        return
      }
      settled = true
      if (signal) {
        signal.removeEventListener('abort', onAbort)
      }
      entry.subscribers = Math.max(0, entry.subscribers - 1)
    }
    const onAbort = (): void => {
      detach()
      if (entry.subscribers === 0) {
        entry.controller.abort()
      }
      reject(createAbortError())
    }
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true })
    }
    entry.promise.then(
      (asset) => {
        if (!settled) {
          detach()
          resolve(asset)
        }
      },
      (error: unknown) => {
        if (!settled) {
          detach()
          reject(error)
        }
      }
    )
  })
}

export async function loadWorkspaceImageAsset(
  workspacePath: string,
  options?: { forceRefresh?: boolean; signal?: AbortSignal }
): Promise<LoadedWorkspaceImage> {
  const normalized = normalizeManagedWorkspaceImagePath(workspacePath)
  if (!normalized) {
    throw new Error('当前图片路径不受支持，无法预览。')
  }
  if (options?.signal?.aborted) {
    throw createAbortError()
  }
  if (options?.forceRefresh) {
    const existing = imageCache.get(normalized)
    if (existing && existing.refs <= 0) {
      URL.revokeObjectURL(existing.asset.objectUrl)
      imageCache.delete(normalized)
    }
  } else {
    const cached = getCachedWorkspaceImageAsset(normalized)
    if (cached) {
      return cached
    }
  }

  const existingInFlight = inFlightLoads.get(normalized)
  if (existingInFlight && !existingInFlight.controller.signal.aborted) {
    return subscribeInFlightEntry(existingInFlight, options?.signal)
  }

  const controller = new AbortController()
  const entry: InFlightEntry = {
    controller,
    subscribers: 0,
    promise: Promise.resolve({
      path: normalized,
      objectUrl: '',
      mimeType: '',
      fileName: DEFAULT_DOWNLOAD_NAME,
      totalSize: 0
    })
  }
  entry.promise = fetchWorkspaceImageAsset(normalized, controller.signal)
    .then((asset) => {
      const previous = imageCache.get(normalized)
      if (previous && previous.refs <= 0) {
        URL.revokeObjectURL(previous.asset.objectUrl)
      }
      imageCache.set(normalized, { asset, refs: previous?.refs ?? 0 })
      evictOverflowCache()
      return asset
    })
    .finally(() => {
      if (inFlightLoads.get(normalized) === entry) {
        inFlightLoads.delete(normalized)
      }
    })
  // Prevent unhandled rejection if all subscribers abort and cancel the shared fetch.
  entry.promise.catch(() => {})

  inFlightLoads.set(normalized, entry)
  return subscribeInFlightEntry(entry, options?.signal)
}

export function downloadWorkspaceImageFile(objectUrl: string, fileName: string): void {
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = safeDownloadFileName(fileName)
  anchor.rel = 'noopener noreferrer'
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  try {
    anchor.click()
  } finally {
    anchor.remove()
  }
}

export function clearWorkspaceImageCacheForTest(): void {
  for (const entry of imageCache.values()) {
    URL.revokeObjectURL(entry.asset.objectUrl)
  }
  imageCache.clear()
  for (const entry of inFlightLoads.values()) {
    entry.controller.abort()
  }
  inFlightLoads.clear()
  activeFetches = 0
  while (fetchQueue.length > 0) {
    const waiter = fetchQueue.shift()
    if (waiter?.signal && waiter.onAbort) {
      waiter.signal.removeEventListener('abort', waiter.onAbort)
    }
  }
}
