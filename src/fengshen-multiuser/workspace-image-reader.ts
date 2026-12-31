import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  read,
  readSync,
  realpathSync
} from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { assertPathInsideRoot, userDirectoryLayout } from './tenant-directory-router'

export type WorkspaceImageReadErrorCode =
  | 'invalid_params'
  | 'unsupported_image_type'
  | 'forbidden_path'
  | 'forbidden_symlink'
  | 'not_found'
  | 'file_too_large'
  | 'invalid_image'

export class WorkspaceImageReadError extends Error {
  constructor(
    readonly code: WorkspaceImageReadErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'WorkspaceImageReadError'
  }
}

export const MAX_WORKSPACE_IMAGE_BYTES = 20 * 1024 * 1024
export const MAX_WORKSPACE_IMAGE_CHUNK_BYTES = 1024 * 1024
export const DEFAULT_WORKSPACE_IMAGE_CHUNK_BYTES = 1024 * 1024
export const MAX_WORKSPACE_IMAGE_PATH_CHARS = 2048
export const MAX_WORKSPACE_IMAGE_DEPTH = 16

export const ALLOWED_WORKSPACE_IMAGE_MIME_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
})

export type WorkspaceImageReadResult = {
  path: string
  name: string
  mimeType: string
  totalSize: number
  offset: number
  bytesRead: number
  eof: boolean
  contentBase64: string
}

const WORKSPACE_PREFIX = '/workspace/'
const CONTROL_CHAR_RE = /[\p{Cc}\p{Cf}\u2028\u2029]/u
const NOFOLLOW = constants.O_NOFOLLOW ?? 0
const NONBLOCK = constants.O_NONBLOCK ?? 0
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff])
const RIFF_MAGIC = Buffer.from('RIFF', 'ascii')
const WEBP_MAGIC = Buffer.from('WEBP', 'ascii')

function safeIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function readErrnoCode(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code
  }
  return undefined
}

function lstatSafe(filePath: string) {
  return lstatSync(filePath, { throwIfNoEntry: false })
}

function withVerifiedDirectory<T>(
  dirPath: string,
  missingError: () => never,
  fn: (openedDir: string) => T
): T {
  const expected = lstatSafe(dirPath)
  if (!expected) {
    missingError()
  }
  if (expected.isSymbolicLink()) {
    throw new WorkspaceImageReadError('forbidden_symlink', '不允许访问符号链接目录中的图片。')
  }
  if (!expected.isDirectory()) {
    throw new WorkspaceImageReadError('forbidden_path', '目标图片路径无效或无权访问。')
  }
  if (process.platform !== 'linux') {
    return fn(dirPath)
  }
  let fd: number
  try {
    fd = openSync(dirPath, constants.O_RDONLY | constants.O_DIRECTORY | NOFOLLOW)
  } catch (error) {
    const code = readErrnoCode(error)
    if (code === 'ELOOP') {
      throw new WorkspaceImageReadError('forbidden_symlink', '不允许访问符号链接目录中的图片。')
    }
    if (code === 'ENOENT') {
      missingError()
    }
    throw new WorkspaceImageReadError('forbidden_path', '目标图片路径无效或无权访问。')
  }
  try {
    const actual = fstatSync(fd)
    if (!actual.isDirectory() || actual.dev !== expected.dev || actual.ino !== expected.ino) {
      throw new WorkspaceImageReadError('forbidden_path', '目标图片路径无效或无权访问。')
    }
    return fn(`/proc/self/fd/${fd}`)
  } finally {
    closeSync(fd)
  }
}

function parseWorkspaceImagePath(rawPath: unknown): {
  segments: string[]
  normalizedPath: string
  fileName: string
  mimeType: string
} {
  if (typeof rawPath !== 'string' || rawPath.length === 0 || rawPath.length > MAX_WORKSPACE_IMAGE_PATH_CHARS) {
    throw new WorkspaceImageReadError('invalid_params', '图片路径格式无效。')
  }
  if (rawPath.includes('\0') || rawPath.includes('\\') || CONTROL_CHAR_RE.test(rawPath)) {
    throw new WorkspaceImageReadError('forbidden_path', '图片路径包含非法字符，拒绝访问。')
  }
  if (!rawPath.startsWith(WORKSPACE_PREFIX)) {
    throw new WorkspaceImageReadError('forbidden_path', '仅允许读取当前工作区内的图片文件。')
  }
  const relativePath = rawPath.slice(WORKSPACE_PREFIX.length)
  if (!relativePath || relativePath.startsWith('/') || relativePath.endsWith('/')) {
    throw new WorkspaceImageReadError('forbidden_path', '图片路径格式无效或不允许访问。')
  }
  const segments = relativePath.split('/')
  if (segments.length > MAX_WORKSPACE_IMAGE_DEPTH) {
    throw new WorkspaceImageReadError('forbidden_path', '图片目录层级过深，拒绝访问。')
  }
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.startsWith('.')) {
      throw new WorkspaceImageReadError('forbidden_path', '图片路径不安全，拒绝访问。')
    }
  }
  const fileName = segments.at(-1)
  if (!fileName) {
    throw new WorkspaceImageReadError('forbidden_path', '图片路径格式无效或不允许访问。')
  }
  const extension = extname(fileName).toLowerCase()
  const mimeType = ALLOWED_WORKSPACE_IMAGE_MIME_TYPES[extension]
  if (!mimeType) {
    throw new WorkspaceImageReadError(
      'unsupported_image_type',
      '仅支持预览 PNG、JPG、JPEG、WEBP 格式图片。'
    )
  }
  return {
    segments,
    normalizedPath: `${WORKSPACE_PREFIX}${segments.join('/')}`,
    fileName,
    mimeType
  }
}

function matchesImageMagic(header: Buffer, bytesRead: number, mimeType: string): boolean {
  if (mimeType === 'image/png') {
    return bytesRead >= PNG_MAGIC.length && header.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)
  }
  if (mimeType === 'image/jpeg') {
    return bytesRead >= JPEG_MAGIC.length && header.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)
  }
  if (mimeType === 'image/webp') {
    return (
      bytesRead >= 12 &&
      header.subarray(0, 4).equals(RIFF_MAGIC) &&
      header.subarray(8, 12).equals(WEBP_MAGIC)
    )
  }
  return false
}

function readFdAsync(
  fd: number,
  buffer: Buffer,
  bufferOffset: number,
  length: number,
  position: number
): Promise<number> {
  return new Promise<number>((resolveRead, rejectRead) => {
    read(fd, buffer, bufferOffset, length, position, (error, bytesRead) => {
      if (error) {
        rejectRead(error)
      } else {
        resolveRead(bytesRead)
      }
    })
  })
}

function openVerifiedRegularImageFd(
  filePath: string,
  canonicalWorkspaceDir: string,
  offset: number
): { fd: number; totalSize: number } {
  const expected = lstatSafe(filePath)
  if (!expected) {
    throw new WorkspaceImageReadError('not_found', '图片文件不存在或已被清理。')
  }
  if (expected.isSymbolicLink()) {
    throw new WorkspaceImageReadError('forbidden_symlink', '不允许访问符号链接图片文件。')
  }
  if (!expected.isFile() || expected.nlink !== 1) {
    throw new WorkspaceImageReadError('forbidden_path', '仅允许读取普通图片文件。')
  }

  let canonicalTarget: string
  try {
    canonicalTarget = realpathSync.native(filePath)
  } catch {
    throw new WorkspaceImageReadError('not_found', '图片文件不存在或已被清理。')
  }
  assertPathInsideRoot(canonicalWorkspaceDir, canonicalTarget)

  let fd: number
  try {
    fd = openSync(filePath, constants.O_RDONLY | NOFOLLOW | NONBLOCK)
  } catch (error) {
    const code = readErrnoCode(error)
    if (code === 'ELOOP') {
      throw new WorkspaceImageReadError('forbidden_symlink', '不允许访问符号链接图片文件。')
    }
    if (code === 'ENOENT') {
      throw new WorkspaceImageReadError('not_found', '图片文件不存在或已被清理。')
    }
    throw new WorkspaceImageReadError('forbidden_path', '无法读取目标图片文件。')
  }

  try {
    const actual = fstatSync(fd)
    if (
      !actual.isFile() ||
      actual.nlink !== 1 ||
      actual.dev !== expected.dev ||
      actual.ino !== expected.ino
    ) {
      throw new WorkspaceImageReadError('forbidden_path', '仅允许读取普通图片文件。')
    }
    const totalSize = actual.size
    if (totalSize <= 0) {
      throw new WorkspaceImageReadError('invalid_image', '图片文件内容为空，无法预览。')
    }
    if (totalSize > MAX_WORKSPACE_IMAGE_BYTES) {
      throw new WorkspaceImageReadError('file_too_large', '图片体积超过 20 MB 上限，无法预览。')
    }
    if (offset > totalSize) {
      throw new WorkspaceImageReadError('invalid_params', '图片读取范围无效。')
    }
    return { fd, totalSize }
  } catch (error) {
    closeSync(fd)
    throw error
  }
}

function readRegularImageChunk(
  filePath: string,
  canonicalWorkspaceDir: string,
  parsed: { normalizedPath: string; fileName: string; mimeType: string },
  offset: number,
  length: number
): WorkspaceImageReadResult {
  const { fd, totalSize } = openVerifiedRegularImageFd(filePath, canonicalWorkspaceDir, offset)
  try {
    const header = Buffer.alloc(12)
    const headerBytes = readSync(fd, header, 0, header.length, 0)
    if (!matchesImageMagic(header, headerBytes, parsed.mimeType)) {
      throw new WorkspaceImageReadError('invalid_image', '文件内容与图片格式不匹配，无法预览。')
    }

    const toRead = Math.min(length, totalSize - offset)
    const data = Buffer.alloc(toRead)
    let bytesRead = 0
    while (bytesRead < toRead) {
      const count = readSync(fd, data, bytesRead, toRead - bytesRead, offset + bytesRead)
      if (count <= 0) {
        break
      }
      bytesRead += count
    }

    return {
      path: parsed.normalizedPath,
      name: parsed.fileName,
      mimeType: parsed.mimeType,
      totalSize,
      offset,
      bytesRead,
      eof: offset + bytesRead >= totalSize,
      contentBase64: data.subarray(0, bytesRead).toString('base64')
    }
  } finally {
    closeSync(fd)
  }
}

async function readOpenedImageChunkAsync(
  fd: number,
  totalSize: number,
  parsed: { normalizedPath: string; fileName: string; mimeType: string },
  offset: number,
  length: number
): Promise<WorkspaceImageReadResult> {
  try {
    const header = Buffer.alloc(12)
    const headerBytes = await readFdAsync(fd, header, 0, header.length, 0)
    if (!matchesImageMagic(header, headerBytes, parsed.mimeType)) {
      throw new WorkspaceImageReadError('invalid_image', '文件内容与图片格式不匹配，无法预览。')
    }

    const toRead = Math.min(length, totalSize - offset)
    const data = Buffer.alloc(toRead)
    let bytesRead = 0
    while (bytesRead < toRead) {
      const count = await readFdAsync(fd, data, bytesRead, toRead - bytesRead, offset + bytesRead)
      if (count <= 0) {
        break
      }
      bytesRead += count
    }

    return {
      path: parsed.normalizedPath,
      name: parsed.fileName,
      mimeType: parsed.mimeType,
      totalSize,
      offset,
      bytesRead,
      eof: offset + bytesRead >= totalSize,
      contentBase64: data.subarray(0, bytesRead).toString('base64')
    }
  } finally {
    closeSync(fd)
  }
}

export function readUserWorkspaceImageChunk(
  tenantRoot: string,
  userId: number,
  input: { path?: unknown; offset?: unknown; length?: unknown }
): WorkspaceImageReadResult {
  const parsed = parseWorkspaceImagePath(input.path)
  const offset = input.offset === undefined ? 0 : input.offset
  const length = input.length === undefined ? DEFAULT_WORKSPACE_IMAGE_CHUNK_BYTES : input.length
  if (
    !safeIntegerInRange(offset, 0, MAX_WORKSPACE_IMAGE_BYTES) ||
    !safeIntegerInRange(length, 1, MAX_WORKSPACE_IMAGE_CHUNK_BYTES)
  ) {
    throw new WorkspaceImageReadError('invalid_params', '图片读取偏移量或分片大小无效。')
  }

  const layout = userDirectoryLayout(tenantRoot, userId)
  const resolvedRoot = resolve(tenantRoot)
  const missing = (): never => {
    throw new WorkspaceImageReadError('not_found', '图片文件不存在或已被清理。')
  }

  return withVerifiedDirectory(resolvedRoot, missing, (tenantDir) =>
    withVerifiedDirectory(join(tenantDir, 'users'), missing, (usersDir) =>
      withVerifiedDirectory(join(usersDir, `u_${userId}`), missing, (userDir) =>
        withVerifiedDirectory(join(userDir, 'workspace'), missing, (workspaceDir) => {
          const canonicalWorkspaceDir = realpathSync.native(layout.workspaceDir)
          const walk = (currentDir: string, index: number): WorkspaceImageReadResult => {
            const segment = parsed.segments[index]
            if (!segment) {
              throw new WorkspaceImageReadError('forbidden_path', '图片路径格式无效或不允许访问。')
            }
            const nextPath = join(currentDir, segment)
            if (index + 1 < parsed.segments.length) {
              return withVerifiedDirectory(nextPath, missing, (childDir) => walk(childDir, index + 1))
            }
            return readRegularImageChunk(nextPath, canonicalWorkspaceDir, parsed, offset, length)
          }
          return walk(workspaceDir, 0)
        })
      )
    )
  )
}

export async function readUserWorkspaceImageChunkAsync(
  tenantRoot: string,
  userId: number,
  input: { path?: unknown; offset?: unknown; length?: unknown }
): Promise<WorkspaceImageReadResult> {
  const parsed = parseWorkspaceImagePath(input.path)
  const offset = input.offset === undefined ? 0 : input.offset
  const length = input.length === undefined ? DEFAULT_WORKSPACE_IMAGE_CHUNK_BYTES : input.length
  if (
    !safeIntegerInRange(offset, 0, MAX_WORKSPACE_IMAGE_BYTES) ||
    !safeIntegerInRange(length, 1, MAX_WORKSPACE_IMAGE_CHUNK_BYTES)
  ) {
    throw new WorkspaceImageReadError('invalid_params', '图片读取偏移量或分片大小无效。')
  }

  const layout = userDirectoryLayout(tenantRoot, userId)
  const resolvedRoot = resolve(tenantRoot)
  const missing = (): never => {
    throw new WorkspaceImageReadError('not_found', '图片文件不存在或已被清理。')
  }

  const opened = withVerifiedDirectory(resolvedRoot, missing, (tenantDir) =>
    withVerifiedDirectory(join(tenantDir, 'users'), missing, (usersDir) =>
      withVerifiedDirectory(join(usersDir, `u_${userId}`), missing, (userDir) =>
        withVerifiedDirectory(join(userDir, 'workspace'), missing, (workspaceDir) => {
          const canonicalWorkspaceDir = realpathSync.native(layout.workspaceDir)
          const walk = (currentDir: string, index: number): { fd: number; totalSize: number } => {
            const segment = parsed.segments[index]
            if (!segment) {
              throw new WorkspaceImageReadError('forbidden_path', '图片路径格式无效或不允许访问。')
            }
            const nextPath = join(currentDir, segment)
            if (index + 1 < parsed.segments.length) {
              return withVerifiedDirectory(nextPath, missing, (childDir) => walk(childDir, index + 1))
            }
            return openVerifiedRegularImageFd(nextPath, canonicalWorkspaceDir, offset)
          }
          return walk(workspaceDir, 0)
        })
      )
    )
  )

  return await readOpenedImageChunkAsync(opened.fd, opened.totalSize, parsed, offset, length)
}
