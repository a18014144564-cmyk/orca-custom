// ============================================================================
//  采集入口：在一台机器上跑一遍，产出这台机器的用量摘要
//
//    问 Orca（用过哪些 provider、账号目录、会话名、Bot）＋ 看看还有哪些工具留下了记录但不会读（unread.mjs）
//      → 每个 provider 找读取器，按账号目录读原生记录（按文件缓存，只读新增的字节）
//      → 全局去重 → 按 Orca 主机所在时区分到 天 × 小时 × provider × 模型，和 天 × provider × 项目 × 模型
//      → 最后问 Orca 要一次额度（quota.mjs，只挑数字）
//
//  同一份代码：Orca 主机上由插件 worker 直接 import；远程机器上被打包成脚本经终端运行
// ============================================================================
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { totalOf } from '../shared/cost.js'
import { readOrca } from './orca-db.mjs'
import { readQuota } from './quota.mjs'
import { ALIAS, READERS } from './readers/index.mjs'
import { unreadTools } from './unread.mjs'
import { readNewLines, stat } from './util.mjs'
import { zstdLines } from './zstd.mjs'

const CACHE_VERSION = 1
const MIN_SESSION_TOKENS = 1000

export async function collect({ home = homedir(), tz = 'UTC', cacheFile = defaultCache(home), quota = readQuota } = {}) {
  const orca = await readOrca(home)
  for (const r of orca.records) r.provider = ALIAS[r.provider] || r.provider
  const cache = loadCache(cacheFile)
  const providers = {}
  const units = []
  const used = new Set(orca.records.map((r) => r.provider))
  const unread = unreadTools(home, READERS)

  for (const id of new Set([...used, ...Object.keys(READERS), ...Object.keys(unread)])) {
    const reader = READERS[id]
    if (!reader) { providers[id] = { status: 'no-reader', orcaSessions: count(orca.records, id), last: unread[id] || null }; continue }
    const roots = rootsFor(reader, home, orca)
    const found = [...new Set(roots.flatMap((r) => reader.files(r)))]
    const files = reader.choose ? reader.choose(found) : found
    if (!files.length && !used.has(id)) continue
    providers[id] = { status: files.length ? 'ok' : 'no-data', roots, files: files.length, orcaSessions: count(orca.records, id) }
    const read = []
    for (const f of files) read.push(await readFile(reader, f, cache))
    units.push(...read)
    providers[id].lost = lostOf(read)
  }
  saveCache(cacheFile, cache, units)
  return { ...summarize({ orca, providers, units: bySession(units), tz }), quota: await quota() }
}

// 一个文件一个会话；OpenCode 这类一个库装着很多会话的，拆成一个会话一份，再让读取器认出互相抄来的记录
function bySession(units) {
  const flat = units.flatMap(({ st, ...u }) => (Array.isArray(st) ? st : [st]).map((one) => ({ ...u, st: one === st ? st : { ...one } })))
  for (const r of Object.values(READERS)) if (r.settle) r.settle(flat.filter((u) => u.provider === r.id).map((u) => u.st))
  return flat
}

function defaultCache(home) { return join(home, '.cache', 'orca-usage-panel', `collect-v${CACHE_VERSION}.json`) }
function count(records, id) { return records.filter((r) => r.provider === id).length }

// 账号目录：读取器自己的默认目录 + Orca 记下的每个账号目录（多账号时不止一个）
function rootsFor(reader, home, orca) {
  const fromOrca = orca.records.filter((r) => r.provider === reader.id && r.home).map((r) => r.home)
  return [...new Set([...reader.defaultHomes(home, orca.dirs), ...fromOrca].filter(Boolean))]
}

// ---- 单个文件：没变就用缓存；追加写的 jsonl 只读新增部分 ----
async function readFile(reader, path, cache) {
  const s = stat(path)
  const old = cache.files[path]
  const wal = reader.stamp ? reader.stamp(path) : undefined
  if (old && s && old.size === s.size && old.mtime === s.mtime && old.wal === wal) return { provider: reader.id, path, ...old }
  try {
    if (reader.mode === 'file') return { provider: reader.id, path, size: s.size, mtime: s.mtime, wal, st: await reader.read(path, s ? s.mtime : Date.now()) }
    if (path.endsWith('.zst')) return { provider: reader.id, path, size: s.size, mtime: s.mtime, st: await readPacked(reader, path) }
    const resume = old && s && s.size > old.size
    const st = resume ? old.st : blank()
    const { lines, offset } = (reader.readNew || readNewLines)(path, resume ? old.offset : 0, s ? s.size : 0)
    reader.parse(lines, st)
    return { provider: reader.id, path, size: s.size, mtime: s.mtime, offset, st }
  } catch (e) {
    // 读不了的：这一份不算，也不进缓存（下次再试），数量报给面板；别的错照旧往外抛。
    // 数据库以前读到过的，先用上次的；缓存里仍是上次的大小和时间，所以下次还会再试
    if (!LOST.includes(e.code)) throw e
    const last = reader.mode === 'file' && old ? old : { st: blank() }
    return { provider: reader.id, path, ...last, lost: e.code, keep: last === old }
  }
}

const LOST = ['no-zstd', 'bad-zstd', 'no-sqlite', 'bad-db']
const blank = () => ({ sid: null, proj: null, title: null, entries: [] })

// 压缩过的不会再追加，每次变了就整个重读
async function readPacked(reader, path) {
  const st = blank()
  await zstdLines(path, (lines) => reader.parse(lines, st))
  return st
}

function lostOf(units) {
  const lost = units.filter((u) => u.lost)
  return lost.length ? { n: lost.length, why: lost[0].lost } : null
}

function loadCache(file) {
  try {
    const c = JSON.parse(readFileSync(file, 'utf8'))
    if (c.v === CACHE_VERSION) return c
  } catch { /* 第一次跑或缓存损坏：从头读 */ }
  return { v: CACHE_VERSION, files: {} }
}

function saveCache(file, cache, units) {
  const files = {}
  for (const u of units) if (!u.lost || u.keep) files[u.path] = { size: u.size, mtime: u.mtime, wal: u.wal, offset: u.offset, st: u.st }
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file + '.tmp', JSON.stringify({ v: CACHE_VERSION, files }))
    renameSync(file + '.tmp', file)
  } catch { /* 缓存写不了只影响下次速度 */ }
  cache.files = files
}

// ============================================================================
//  汇总：去重、分桶、会话、Bot
// ============================================================================
function summarize({ orca, providers, units, tz }) {
  const bucket = bucketer(tz)
  const seen = new Set()
  const cells = new Map()
  const bySid = new Map()
  const best = fullest(units)
  const rootOf = parents(units)
  // 会话互相抄过记录的（dsh、OpenCode 的分叉和子会话）先算早建的，归到原来那个会话；别家没有 at，顺序不变
  for (const u of [...units].sort((a, b) => (a.st.at || 0) - (b.st.at || 0))) {
    // 子代理并进父会话，会话明细按 Orca 的对话算
    const sid = rootOf(u.st.sid || basename(u.path).replace(/\.\w+$/, ''))
    const s = session(bySid, u, sid)
    for (const e of u.st.entries) {
      if (e[0]) { if (seen.has(e[0])) continue; seen.add(e[0]) }
      if (!(e[1] > 0)) continue
      const v = (e[0] ? best.get(e[0]) : e).slice(3, 8)
      const total = totalOf(v)
      if (!total) continue
      const model = e[2] || '?'
      const [day, hour] = bucket(e[1]).split('|')
      const key = `${day}|${hour}|${u.provider}|${model}`
      add(cells, key, v)
      add(s.byModel, `${day}|${model}`, v)
      const d = s.days[day] || (s.days[day] = [0, 0, 0, 0, 0])
      for (let k = 0; k < 5; k++) d[k] += v[k]
      s.models[model] = (s.models[model] || 0) + total
      s.total += total
      s.last = Math.max(s.last, e[1])
    }
  }
  const sessions = [...bySid.values()].filter((s) => s.total >= MIN_SESSION_TOKENS).map((s) => ({
    p: s.p, sid: s.sid, title: s.title, proj: s.proj, last: s.last, days: s.days,
    model: Object.keys(s.models).sort((a, b) => s.models[b] - s.models[a])[0]
  }))
  linkOrca(sessions, orca)
  return {
    v: 1,
    machine: { hostname: hostname(), platform: process.platform },
    tz,
    generatedAt: Date.now(),
    orca: { dirs: orca.dirs, catalog: orca.catalog },
    providers,
    cells: [...cells].map(([k, v]) => { const [day, hour, p, m] = k.split('|'); return [day, Number(hour), p, m, ...v] }),
    projects: projectsOf(bySid.values()),
    sessions,
    bots: orca.bots.map(({ id, name, agent, tasks }) => ({ id, name, agent, tasks }))
  }
}

// 同一条消息写了多行时，前面几行的输出还没写完：数字取输出最大的那行。
// 时间仍用第一次出现的那行，跨零点的消息不会换一天，历史里也就不会两天各算一次
function fullest(units) {
  const best = new Map()
  for (const u of units) for (const e of u.st.entries) {
    const old = e[0] && best.get(e[0])
    if (e[0] && (!old || e[4] > old[4])) best.set(e[0], e)
  }
  return best
}

// 子会话 id → 最上层的会话 id（子代理还能再派子代理）
function parents(units) {
  const up = new Map(units.filter((u) => u.st.parent).map((u) => [u.st.sid, u.st.parent]))
  return (sid) => {
    for (const seen = new Set(); up.has(sid) && !seen.has(sid); sid = up.get(sid)) seen.add(sid)
    return sid
  }
}

function add(map, key, v) {
  const c = map.get(key) || [0, 0, 0, 0, 0]
  for (let k = 0; k < 5; k++) c[k] += v[k]
  map.set(key, c)
}

// 天 × provider × 项目 × 模型。项目要等会话的主记录读完才定得下来，所以最后才汇总；没有项目信息就是 null
function projectsOf(sessions) {
  const map = new Map()
  for (const s of sessions) for (const [k, v] of s.byModel) add(map, JSON.stringify([k.slice(0, 10), s.p, s.proj, k.slice(11)]), v)
  return [...map].map(([k, v]) => [...JSON.parse(k), ...v])
}

function session(map, u, sid) {
  const key = `${u.provider}|${sid}`
  let s = map.get(key)
  if (!s) map.set(key, (s = { p: u.provider, sid, title: null, proj: null, days: {}, models: {}, byModel: new Map(), total: 0, last: 0 }))
  // 标题、项目优先取主记录（读取器说了算，没说就看文件名是不是会话 id），子代理的第一句话不算
  const main = u.st.main ?? basename(u.path).startsWith(sid)
  if (u.st.title && (main || !s.title)) s.title = u.st.title
  if (u.st.proj && (main || !s.proj)) s.proj = basename(u.st.proj)
  return s
}

// 会话名、Orca 记的模型、所属 Bot：按原生会话 id 对上 Orca 的会话记录
function linkOrca(sessions, orca) {
  const byNative = new Map()
  for (const r of orca.records) for (const n of r.natives) byNative.set(n, r)
  const botOf = new Map()
  for (const b of orca.bots) for (const s of b.orcaSessions) botOf.set(s, b.id)
  for (const s of sessions) {
    const r = byNative.get(s.sid)
    if (!r) continue
    s.name = r.name || null
    s.orcaModel = r.model || null
    if (botOf.has(r.orcaId)) s.bot = botOf.get(r.orcaId)
  }
}

// 时间戳 → "YYYY-MM-DD|H"（Orca 主机的时区）。同一刻钟只算一次（兼容半小时时区）
function bucketer(tz) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
  const memo = new Map()
  return (ms) => {
    const h = Math.floor(ms / 900000)
    let v = memo.get(h)
    if (!v) {
      const p = Object.fromEntries(fmt.formatToParts(new Date(h * 900000)).map((x) => [x.type, x.value]))
      v = `${p.year}-${p.month}-${p.day}|${Number(p.hour)}`
      memo.set(h, v)
    }
    return v
  }
}
