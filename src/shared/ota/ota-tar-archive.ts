import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { isSafeOtaRelativePath } from './ota-manifest'

export type TarFileEntry = {
  path: string
  data: Buffer
}

const BLOCK_SIZE = 512

function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, '0')
  buf.write(str, offset, length - 1, 'ascii')
  buf[offset + length - 1] = 0
}

function writeString(buf: Buffer, offset: number, length: number, value: string): void {
  const bytes = Buffer.from(value, 'utf8')
  bytes.copy(buf, offset, 0, Math.min(bytes.length, length))
}

function readString(buf: Buffer, offset: number, length: number): string {
  const slice = buf.subarray(offset, offset + length)
  const zero = slice.indexOf(0)
  return slice.subarray(0, zero === -1 ? slice.length : zero).toString('utf8')
}

function readOctal(buf: Buffer, offset: number, length: number): number {
  const raw = readString(buf, offset, length).trim()
  if (!raw) {
    return 0
  }
  const parsed = Number.parseInt(raw, 8)
  return Number.isFinite(parsed) ? parsed : 0
}

function finalizeHeader(header: Buffer): Buffer {
  header.fill(0x20, 148, 156)
  let sum = 0
  for (let i = 0; i < BLOCK_SIZE; i += 1) {
    sum += header[i]!
  }
  const csum = sum.toString(8).padStart(6, '0')
  header.write(csum, 148, 6, 'ascii')
  header[154] = 0
  header[155] = 0x20
  return header
}

function buildHeader(name: string, size: number, typeFlag: string): Buffer {
  const header = Buffer.alloc(BLOCK_SIZE, 0)
  writeString(header, 0, 100, name)
  writeOctal(header, 100, 8, typeFlag === '5' ? 0o755 : 0o644)
  writeOctal(header, 108, 8, 0)
  writeOctal(header, 116, 8, 0)
  writeOctal(header, 124, 12, size)
  writeOctal(header, 136, 12, 0)
  header.write(typeFlag, 156, 1, 'ascii')
  writeString(header, 257, 6, 'ustar')
  writeString(header, 263, 2, '00')
  return finalizeHeader(header)
}

function padBlock(data: Buffer): Buffer {
  const rem = data.length % BLOCK_SIZE
  if (rem === 0) {
    return data
  }
  return Buffer.concat([data, Buffer.alloc(BLOCK_SIZE - rem, 0)])
}

function buildPaxPathRecord(filePath: string): Buffer {
  const bodyCore = `path=${filePath}\n`
  let length = Buffer.byteLength(bodyCore, 'utf8') + 2
  while (true) {
    const candidate = `${length} ${bodyCore}`
    const actual = Buffer.byteLength(candidate, 'utf8')
    if (actual === length) {
      return Buffer.from(candidate, 'utf8')
    }
    length = actual
  }
}

function parsePaxPath(data: Buffer): string | null {
  const text = data.toString('utf8')
  let idx = 0
  while (idx < text.length) {
    const sp = text.indexOf(' ', idx)
    if (sp === -1) {
      break
    }
    const len = Number.parseInt(text.slice(idx, sp), 10)
    if (!Number.isFinite(len) || len <= 0) {
      break
    }
    const record = text.slice(sp + 1, idx + len)
    if (record.startsWith('path=')) {
      return record.slice(5).replace(/\n$/, '')
    }
    idx += len
  }
  return null
}

export function packTarEntries(entries: readonly TarFileEntry[]): Buffer {
  const chunks: Buffer[] = []
  for (const entry of entries) {
    const cleanPath = entry.path.replace(/\\/g, '/')
    if (!isSafeOtaRelativePath(cleanPath)) {
      throw new Error(`Unsafe archive path: ${entry.path}`)
    }
    if (Buffer.byteLength(cleanPath, 'utf8') > 100) {
      const paxData = buildPaxPathRecord(cleanPath)
      const shortName = `PaxHeader/${cleanPath.slice(-80)}`
      chunks.push(buildHeader(shortName, paxData.length, 'x'))
      chunks.push(padBlock(paxData))
      chunks.push(buildHeader(cleanPath.slice(0, 100), entry.data.length, '0'))
    } else {
      chunks.push(buildHeader(cleanPath, entry.data.length, '0'))
    }
    if (entry.data.length > 0) {
      chunks.push(padBlock(entry.data))
    }
  }
  chunks.push(Buffer.alloc(BLOCK_SIZE * 2, 0))
  return Buffer.concat(chunks)
}

export function extractTarEntries(tar: Buffer): TarFileEntry[] {
  const entries: TarFileEntry[] = []
  let offset = 0
  let paxPath: string | null = null

  while (offset + BLOCK_SIZE <= tar.length) {
    const header = tar.subarray(offset, offset + BLOCK_SIZE)
    offset += BLOCK_SIZE
    let allZero = true
    for (let i = 0; i < BLOCK_SIZE; i += 1) {
      if (header[i] !== 0) {
        allZero = false
        break
      }
    }
    if (allZero) {
      break
    }

    const typeFlag = header[156] === 0 ? '0' : String.fromCharCode(header[156]!)
    const size = readOctal(header, 124, 12)
    if (size < 0 || offset + size > tar.length) {
      throw new Error('Truncated tar archive entry')
    }
    const payload = tar.subarray(offset, offset + size)
    offset += Math.ceil(size / BLOCK_SIZE) * BLOCK_SIZE

    if (typeFlag === 'x') {
      paxPath = parsePaxPath(payload)
      continue
    }

    const prefix = readString(header, 345, 155)
    const rawName = readString(header, 0, 100)
    const combined = paxPath ?? (prefix ? `${prefix}/${rawName}` : rawName)
    paxPath = null

    if (typeFlag === '5') {
      continue
    }
    if (
      typeFlag === '1' ||
      typeFlag === '2' ||
      typeFlag === '3' ||
      typeFlag === '4' ||
      typeFlag === '6'
    ) {
      throw new Error(`Disallowed tar entry type "${typeFlag}" for ${combined}`)
    }
    if (typeFlag !== '0' && typeFlag !== 'g') {
      continue
    }
    if (typeFlag === 'g') {
      continue
    }
    const clean = combined.replace(/\\/g, '/').replace(/^\.\//, '')
    if (!isSafeOtaRelativePath(clean)) {
      throw new Error(`Unsafe tar entry path: ${combined}`)
    }
    entries.push({ path: clean, data: Buffer.from(payload) })
  }

  return entries
}

function walkFiles(rootDir: string, currentDir: string, out: TarFileEntry[]): void {
  const dirEntries = readdirSync(currentDir, { withFileTypes: true })
  for (const dirent of dirEntries) {
    const abs = join(currentDir, dirent.name)
    if (dirent.isDirectory()) {
      walkFiles(rootDir, abs, out)
    } else if (dirent.isFile()) {
      const rel = relative(rootDir, abs).replace(/\\/g, '/')
      out.push({ path: rel, data: readFileSync(abs) })
    }
  }
}

export function packTarGzFromDirectory(rootDir: string, subDirs: readonly string[]): Buffer {
  const entries: TarFileEntry[] = []
  for (const sub of subDirs) {
    const full = join(rootDir, sub)
    if (statSync(full, { throwIfNoEntry: false })?.isDirectory()) {
      walkFiles(rootDir, full, entries)
    }
  }
  entries.sort((a, b) => a.path.localeCompare(b.path))
  return gzipSync(packTarEntries(entries), { level: 6 })
}

export function extractTarGzToDirectory(archive: Buffer, targetDir: string): string[] {
  const tar = gunzipSync(archive)
  const entries = extractTarEntries(tar)
  const resolvedRoot = resolve(targetDir)
  mkdirSync(resolvedRoot, { recursive: true })
  const written: string[] = []
  for (const entry of entries) {
    const dest = resolve(resolvedRoot, entry.path)
    const rel = relative(resolvedRoot, dest)
    if (rel.startsWith('..') || isAbsolute(rel) || !dest.startsWith(`${resolvedRoot}${sep}`)) {
      throw new Error(`Archive entry escaped target directory: ${entry.path}`)
    }
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, entry.data)
    written.push(entry.path)
  }
  return written
}
