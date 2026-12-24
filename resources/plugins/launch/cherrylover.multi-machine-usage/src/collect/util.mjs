// ============================================================================
//  采集端工具：只用 Node 内置模块，因为这份代码会被打包后送到每台机器上跑
// ============================================================================
import { constants, copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

// ---- SQLite：先连同 -wal/-shm 拷到临时目录再只读打开，避免锁住正在写的库 ----
export async function withDb(path, fn) {
  if (!existsSync(path)) return null
  const DatabaseSync = await sqlite()
  const dir = mkdtempSync(join(tmpdir(), 'oup-'))
  try {
    for (const ext of ['', '-wal', '-shm']) if (existsSync(path + ext)) copyFileSync(path + ext, join(dir, basename(path) + ext))
    const db = new DatabaseSync(join(dir, basename(path)))
    try { return fn(db) } finally { db.close() }
  } catch { return null } finally { rmSync(dir, { recursive: true, force: true }) }
}

// 太旧的 Node 没有自带 SQLite：抛 no-sqlite，由调用的人决定是跳过还是报给面板
async function sqlite() {
  try { return (await import('node:sqlite')).DatabaseSync } catch { throw Object.assign(new Error('no-sqlite'), { code: 'no-sqlite' }) }
}

// ---- 和 withDb 一样只读副本，但读不出来会说（抛 bad-db），不当成空的 ----
//  直接打开原库，哪怕只读，SQLite 也会动它旁边的 -shm，所以一定先拷。拷的途中主文件变了（正在把 -wal 并回去）就重拷；
//  -shm 不拷，让 SQLite 照 -wal 重建。同一块盘上优先用写时复制，几 GB 的库也是一瞬间
export async function withSnapshot(path, fn) {
  const DatabaseSync = await sqlite()
  const dir = mkdtempSync(join(tmpdir(), 'oup-'))
  try {
    const copy = join(dir, 'copy.db')
    snapshot(path, copy)
    const db = new DatabaseSync(copy)
    try { return fn(db) } finally { db.close() }
  } catch (e) { throw Object.assign(new Error(`bad-db: ${e.message}`), { code: 'bad-db' }) } finally { rmSync(dir, { recursive: true, force: true }) }
}

function snapshot(path, copy) {
  for (let left = 3; left; left--) {
    const before = statSync(path)
    copyFileSync(path, copy, constants.COPYFILE_FICLONE)
    if (existsSync(path + '-wal')) copyFileSync(path + '-wal', copy + '-wal', constants.COPYFILE_FICLONE)
    const after = statSync(path)
    if (before.mtimeMs === after.mtimeMs && before.size === after.size) return
    rmSync(copy + '-wal', { force: true })
  }
  throw new Error('busy')
}

// -wal 的大小和时间；没有或是空的就是 ''
export function walStamp(path) {
  const s = stat(path + '-wal')
  return s && s.size ? `${s.size}:${s.mtime}` : ''
}

// ---- 递归列文件；目录不存在就是空 ----
export function walk(dir, keep, out = []) {
  let names
  try { names = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const d of names) {
    const p = join(dir, d.name)
    if (d.isDirectory()) walk(p, keep, out)
    else if (keep(d.name)) out.push(p)
  }
  return out
}

export function subdirs(dir) {
  try { return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(dir, d.name)) } catch { return [] }
}

export function stat(path) {
  try { const s = statSync(path); return { size: s.size, mtime: Math.floor(s.mtimeMs) } } catch { return null }
}

// ---- 从 offset 读到最后一个换行；返回完整的行和新的 offset（半行留到下次） ----
export function readNewLines(path, offset, size) {
  if (size <= offset) return { lines: [], offset }
  const buf = Buffer.alloc(size - offset)
  const fd = openSync(path, 'r')
  try { readSync(fd, buf, 0, buf.length, offset) } finally { closeSync(fd) }
  const end = buf.lastIndexOf(10)
  if (end < 0) return { lines: [], offset }
  return { lines: buf.subarray(0, end).toString('utf8').split('\n'), offset: offset + end + 1 }
}

export function json(line) {
  if (!line || line.charCodeAt(0) !== 123) return null
  try { return JSON.parse(line) } catch { return null }
}

export const num = (v) => (typeof v === 'number' && v > 0 ? v : 0)

// 第一句用户输入：去掉换行，跳过系统注入（< 或 [ 开头）
export function firstLine(text) {
  if (typeof text !== 'string') return null
  const t = text.replace(/\s+/g, ' ').trim()
  return !t || t[0] === '<' || t[0] === '[' ? null : t.slice(0, 80)
}

export function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return null
  return content.filter((c) => c && c.type === 'text').map((c) => c.text).join(' ')
}
