// ============================================================================
//  问 Orca：这台机器上 Orca 用过哪些 provider / 模型、会话叫什么、Bot 派了哪些会话
//  桌面版数据在 userData（mac: ~/Library/Application Support/orca），远程运行时在 ~/.orca
// ============================================================================
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { withDb } from './util.mjs'

// Node 太旧、没有 SQLite 时当作问不到 Orca，别的来源照读
const ask = (path, fn) => withDb(path, fn).catch((e) => { if (e.code === 'no-sqlite') return null; throw e })

export function orcaDirs(home) {
  const dirs = [
    join(home, 'Library', 'Application Support', 'orca'),
    join(home, '.config', 'orca'),
    process.env.APPDATA && join(process.env.APPDATA, 'orca'),
    join(home, '.orca')
  ]
  return dirs.filter((d) => d && existsSync(join(d, 'agent-session-domain.db')))
}

// ---- 会话记录：provider、模型、Orca 会话名、账号目录、原生会话 id ----
async function sessionRecords(dir) {
  const rows = await ask(join(dir, 'agent-session-domain.db'), (db) =>
    db.prepare('select session_id, adopted_native_id as native, record_json from agent_session_records').all())
  return (rows || []).map((r) => {
    let o
    try { o = JSON.parse(r.record_json) } catch { return null }
    const chain = Array.isArray(o.providerHandleChain) ? o.providerHandleChain : []
    // 原生会话 id：handle 里各家叫法不同（sessionId / nativeId / threadId…），除 provider 和 leafUuid 外的字符串都收
    const natives = new Set([r.native].filter(Boolean))
    for (const c of chain) for (const [k, v] of Object.entries((c && c.handle) || {})) if (typeof v === 'string' && k !== 'provider' && k !== 'leafUuid') natives.add(v)
    return {
      orcaId: r.session_id,
      provider: o.provider,
      model: o.options && o.options.model,
      name: o.conversationName || o.providerConversationTitle || null,
      home: o.accountHome && o.accountHome.path,
      natives: [...natives]
    }
  }).filter((r) => r && r.provider)
}

// ---- 模型目录：值是 "z1:" + base64(zstd(JSON)) ----
async function modelCatalog(dir) {
  const rows = await ask(join(dir, 'agent-model-catalog.db'), (db) => db.prepare('select key, value from rows').all())
  const out = {}
  const zlib = await import('node:zlib')
  for (const r of rows || []) {
    try {
      const raw = String(r.value)
      const text = raw.startsWith('z1:') ? zlib.zstdDecompressSync(Buffer.from(raw.slice(3), 'base64')).toString('utf8') : raw
      const models = (JSON.parse(text).discovered || {}).models || []
      // key 形如 "claude\0<账号哈希>"：多个账号各一份目录，合并到 provider 名下
      const id = String(r.key).split('\0')[0]
      const list = (out[id] = out[id] || [])
      for (const [mid, label] of models.map((m) => [modelId(m.id), m.label])) if (!list.some((x) => x[0] === mid)) list.push([mid, label || mid])
    } catch { /* 解不开就当这个 provider 没有目录 */ }
  }
  return out
}

// dsh 的目录把模型写成 '["来源","模型"]'，会话记录里只有模型名
function modelId(id) {
  try { const pair = JSON.parse(id); return Array.isArray(pair) ? String(pair.at(-1)) : id } catch { return id }
}

// ---- Bot：bot.json → bot_work.dispatch_id → dispatch_contexts.assignee_orca_session_id ----
async function bots(dir, home) {
  const botDir = [join(home, '.orca', 'bots'), join(dir, 'bots')].find((d) => existsSync(d))
  if (!botDir) return []
  const list = []
  for (const name of readdirSync(botDir)) {
    try { list.push(JSON.parse(readFileSync(join(botDir, name, 'bot.json'), 'utf8'))) } catch { /* 不是 bot 目录 */ }
  }
  if (!list.length) return []
  const work = (await ask(join(dir, 'bot-work.sqlite'), (db) => db.prepare('select bot_id, task_id, dispatch_id from bot_work').all())) || []
  const assign = (await ask(join(dir, 'orchestration.db'), (db) =>
    db.prepare('select id, assignee_orca_session_id as s from dispatch_contexts where assignee_orca_session_id is not null').all())) || []
  const byDispatch = new Map(assign.map((a) => [a.id, a.s]))
  return list.map((b) => {
    const mine = work.filter((w) => w.bot_id === b.id)
    return {
      id: b.id, name: b.name, agent: b.agent,
      tasks: new Set(mine.map((w) => w.task_id)).size,
      orcaSessions: [...new Set(mine.map((w) => byDispatch.get(w.dispatch_id)).filter(Boolean))]
    }
  })
}

export async function readOrca(home) {
  const out = { dirs: [], records: [], catalog: {}, bots: [] }
  for (const dir of orcaDirs(home)) {
    out.dirs.push(dir)
    out.records.push(...(await sessionRecords(dir)))
    Object.assign(out.catalog, await modelCatalog(dir))
    out.bots.push(...(await bots(dir, home)))
  }
  return out
}
