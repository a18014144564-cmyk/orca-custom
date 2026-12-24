// ============================================================================
//  OpenCode：<数据目录>/opencode.db、opencode-<渠道>.db，一个 SQLite 里放着全部会话
//
//  - 新表 session_v2 + session_message，旧表 session + message。升级时旧表原样留着，消息 id 不变：
//    同一个 id 以新表为准，新表里没有的才用旧表补
//  - output 和 reasoning 分开记，都按输出计费，所以输出 = output + reasoning；input 不含缓存。
//    缓存写没有 5m / 1h 之分，记在 5m。新表里压缩上下文（compaction）也是一次请求，一样算
//  - 分叉会把消息连用量一起抄进新会话、换新的 id，靠 settle 认出来
//
//  读取器主体和「一个库返回多个会话」来自 Hansen1018 的 PR #4
// ============================================================================
import { readdirSync, statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { num, subdirs, walStamp, withSnapshot } from '../util.mjs'

const DB = /^opencode(-[\w.-]*)?\.db$/
const DEFAULT_TITLE = /^(New|Child) session - \d{4}-/ // OpenCode 还没起好名字时的占位标题

export default {
  id: 'opencode',
  aliases: ['opencode2'], // Orca 的会话记录里，OpenCode 2 是另一个 id，数据在同一个库
  mode: 'file',
  // OPENCODE_DB 可以把库指到别处；Orca 里加的 OpenCode 账号各有一份数据目录
  defaultHomes: (home, orcaDirs = []) => {
    const data = [process.env.XDG_DATA_HOME, join(home, '.local', 'share')].filter(Boolean).map((d) => join(d, 'opencode'))
    const accounts = orcaDirs.flatMap((d) => subdirs(join(d, 'managed-data-accounts', 'opencode'))).map((d) => join(d, 'data', 'opencode'))
    return [...data, ...accounts, customDb(data[0])]
  },
  files: databases,
  stamp: walStamp, // 新写的先进 -wal，主文件的大小和时间都不变
  read: (path) => withSnapshot(path, readAll),
  settle
}

function customDb(data) {
  const file = (process.env.OPENCODE_DB || '').trim()
  if (!file || file === ':memory:') return null
  return isAbsolute(file) ? file : resolve(data, file)
}

// root 是数据目录，或者 OPENCODE_DB 直接指的那个文件
function databases(root) {
  try {
    if (statSync(root).isFile()) return [root]
    return readdirSync(root).filter((n) => DB.test(n)).sort().map((n) => join(root, n))
  } catch { return [] }
}

// ---- 一个库 → 多个会话 ----
function readAll(db) {
  const columns = (table) => new Set(db.prepare(`pragma table_info(${table})`).all().map((c) => c.name))
  const has = Object.fromEntries(['session_v2', 'session', 'session_message', 'message'].map((t) => [t, columns(t)]))
  if (!has.session_message.size && !has.message.size) {
    if (!db.prepare('select count(*) as n from sqlite_master').get().n) return [] // 刚建好的空库
    throw new Error('unknown schema')
  }
  const sessions = new Map()
  for (const table of ['session_v2', 'session']) for (const s of sessionRows(db, table, has[table])) if (!sessions.has(s.id)) sessions.set(s.id, blank(s))
  const seen = new Set()
  for (const table of ['session_message', 'message']) {
    for (const row of has[table].size ? messageRows(db, table) : []) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      if (!sessions.has(row.sid)) sessions.set(row.sid, blank({ id: row.sid }))
      const st = sessions.get(row.sid)
      const entry = entryOf(row, st)
      if (entry) st.entries.push(entry)
    }
  }
  return [...sessions.values()].filter((st) => st.entries.length).map(({ model, ...st }) => st)
}

const FIELDS = ['id', 'parent_id', 'title', 'directory', 'time_created', 'model']
function sessionRows(db, table, has) {
  if (!has.has('id')) return []
  return db.prepare(`select ${FIELDS.map((f) => (has.has(f) ? f : `null as ${f}`)).join(', ')} from ${table}`).all()
}

function blank(s) {
  return {
    sid: s.id, at: num(s.time_created), proj: s.directory || null, title: DEFAULT_TITLE.test(s.title || '') ? null : s.title || null,
    main: !s.parent_id, parent: s.parent_id || null, model: parse(s.model), entries: []
  }
}

// 只取用得到的几项：消息正文可能有几 MB，不搬出数据库
const PARTS = ['$.tokens', '$.time.created', '$.model', '$.providerID', '$.modelID'].map((p) => `'${p}'`).join(', ')
function messageRows(db, table) {
  const which = table === 'message' ? "json_extract(data, '$.role') = 'assistant'" : "type in ('assistant', 'compaction')"
  return db.prepare(`select id, session_id as sid, time_created as at, case when json_valid(data) then json_extract(data, ${PARTS}) end as parts
    from ${table} where case when json_valid(data) then ${which} end order by time_created, id`).all()
}

function entryOf(row, st) {
  const [tokens, created, model, providerID, modelID] = parse(row.parts) || []
  if (!tokens) return null
  const cache = tokens.cache || {}
  const v = [num(tokens.input), num(tokens.output) + num(tokens.reasoning), num(cache.read), num(cache.write), 0]
  return v.some(Boolean) ? [row.id, num(created) || num(row.at), modelOf(modelID ? { providerID, modelID } : model || st.model), ...v] : null
}

function parse(value) {
  try { return JSON.parse(value) } catch { return null }
}

// Orca 的模型目录用 "<providerID>/<id>"，保留大小写才能对上显示名
function modelOf(m) {
  const id = m && (m.id || m.modelID)
  return !id ? '?' : m.providerID ? `${m.providerID}/${id}` : id
}

// ---- 分叉抄来的消息：改用原消息的 id，之后按 id 去重时就只算一次 ----
//  抄来的那份，创建时间（毫秒）、模型、每类 Token 都和原来的一模一样，只有 id 和会话不同。
//  两次真实的请求数字可以相同，但不会在同一毫秒创建；唯一可能同时开始的是并行的子会话，
//  而分叉出来的会话没有父会话，所以只改没有父会话的，子会话一律照算
function settle(sessions) {
  const first = new Map()
  for (const st of [...sessions].sort((a, b) => a.at - b.at)) {
    st.entries = st.entries.map((e) => {
      const print = e.slice(1).join('|')
      const old = first.get(print)
      if (!old) first.set(print, { id: e[0], sid: st.sid })
      return old && old.sid !== st.sid && !st.parent ? [old.id, ...e.slice(1)] : e
    })
  }
}
