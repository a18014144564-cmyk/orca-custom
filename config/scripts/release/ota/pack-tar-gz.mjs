#!/usr/bin/env node

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const BLOCK_SIZE = 512

function writeOctal(buf, offset, length, value) {
  buf.write(value.toString(8).padStart(length - 1, '0'), offset, length - 1, 'ascii')
  buf[offset + length - 1] = 0
}

function writeString(buf, offset, length, value) {
  const bytes = Buffer.from(value, 'utf8')
  bytes.copy(buf, offset, 0, Math.min(bytes.length, length))
}

function buildHeader(name, size, typeFlag) {
  const h = Buffer.alloc(BLOCK_SIZE, 0)
  writeString(h, 0, 100, name)
  writeOctal(h, 100, 8, typeFlag === '5' ? 0o755 : 0o644)
  writeOctal(h, 108, 8, 0)
  writeOctal(h, 116, 8, 0)
  writeOctal(h, 124, 12, size)
  writeOctal(h, 136, 12, 0)
  h.write(typeFlag, 156, 1, 'ascii')
  writeString(h, 257, 6, 'ustar')
  writeString(h, 263, 2, '00')
  h.fill(0x20, 148, 156)
  let sum = 0
  for (let i = 0; i < BLOCK_SIZE; i += 1) {
    sum += h[i]
  }
  h.write(sum.toString(8).padStart(6, '0'), 148, 6, 'ascii')
  h[154] = 0
  h[155] = 0x20
  return h
}

function padBlock(data) {
  const rem = data.length % BLOCK_SIZE
  return rem === 0 ? data : Buffer.concat([data, Buffer.alloc(BLOCK_SIZE - rem, 0)])
}

function buildPaxPathRecord(filePath) {
  const core = `path=${filePath}\n`
  let len = Buffer.byteLength(core, 'utf8') + 2
  while (true) {
    const candidate = `${len} ${core}`
    const actual = Buffer.byteLength(candidate, 'utf8')
    if (actual === len) {
      return Buffer.from(candidate, 'utf8')
    }
    len = actual
  }
}

function walkFiles(rootDir, currentDir, out) {
  for (const dirent of readdirSync(currentDir, { withFileTypes: true })) {
    const abs = join(currentDir, dirent.name)
    if (dirent.isDirectory()) {
      walkFiles(rootDir, abs, out)
    } else if (dirent.isFile()) {
      if (dirent.name.endsWith('.map')) {
        continue
      }
      out.push({ path: relative(rootDir, abs).replace(/\\/g, '/'), data: readFileSync(abs) })
    }
  }
}

const [, , rootDirArg, outFileArg, ...subDirs] = process.argv
if (!rootDirArg || !outFileArg || subDirs.length === 0) {
  throw new Error('Usage: node pack-tar-gz.mjs <rootDir> <outFile> <subDir1> [subDir2...]')
}

const rootDir = resolve(rootDirArg)
const entries = []
for (const sub of subDirs) {
  const full = join(rootDir, sub)
  if (statSync(full, { throwIfNoEntry: false })?.isDirectory()) {
    walkFiles(rootDir, full, entries)
  }
}
entries.sort((a, b) => a.path.localeCompare(b.path))

const chunks = []
for (const entry of entries) {
  if (Buffer.byteLength(entry.path, 'utf8') > 100) {
    const pax = buildPaxPathRecord(entry.path)
    chunks.push(buildHeader(`PaxHeader/${entry.path.slice(-80)}`, pax.length, 'x'))
    chunks.push(padBlock(pax))
    chunks.push(buildHeader(entry.path.slice(0, 100), entry.data.length, '0'))
  } else {
    chunks.push(buildHeader(entry.path, entry.data.length, '0'))
  }
  if (entry.data.length > 0) {
    chunks.push(padBlock(entry.data))
  }
}
chunks.push(Buffer.alloc(BLOCK_SIZE * 2, 0))
const gz = gzipSync(Buffer.concat(chunks), { level: 6 })
writeFileSync(resolve(outFileArg), gz)
console.log(`Packed ${entries.length} files into ${outFileArg} (${gz.length} bytes)`)
