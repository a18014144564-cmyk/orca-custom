// ============================================================================
//  Antigravity：~/.gemini/antigravity{,-cli}/conversations/<id>.db，每个对话一个 SQLite
//  gen_metadata.data（protobuf）的 1.4 是一次生成的用量，1.19 是模型 id；
//  steps.metadata 的 1.1 是步骤时间（秒）。生成本身不带时间，按顺序映射到步骤时间上。
//
//  1.4 各字段（对照 contextUsage 推出来的，官方没有文档）：
//    2 = 输入（未命中缓存）  5 = 缓存读取  3 = 输出  9 = 思考（按输出计费）  10 = 工具输入
//    1 / 6 是常量（模型枚举等），不是 Token
// ============================================================================
import { basename, join } from 'node:path'
import { subdirs, walk, withDb } from '../util.mjs'

export default {
  id: 'antigravity',
  mode: 'file',
  // Orca 自己开的 Antigravity 会话在 <Orca 数据目录>/agy-sessions/<账号>/conversations，文件名就是 Orca 记的原生 id
  defaultHomes: (home, orcaDirs = []) => [
    join(home, '.gemini', 'antigravity-cli'), join(home, '.gemini', 'antigravity'),
    ...orcaDirs.flatMap((d) => subdirs(join(d, 'agy-sessions')))
  ],
  files: (root) => walk(join(root, 'conversations'), (n) => n.endsWith('.db')),
  async read(path, mtime) {
    const rows = await withDb(path, (db) => ({
      gens: db.prepare('select data from gen_metadata order by idx').all(),
      steps: safe(() => db.prepare('select metadata from steps order by idx').all(), [])
    }))
    const st = { sid: basename(path, '.db'), proj: null, title: null, entries: [] }
    if (!rows) return st
    const times = rows.steps.map((s) => seconds(s.metadata)).filter(Boolean).sort((a, b) => a - b)
    rows.gens.forEach((g, i) => {
      const one = first(fields(buf(g.data)), 1)
      if (!one) return
      const f = fields(one)
      const u = fields(first(f, 4) || Buffer.alloc(0))
      const n = (k) => Number(first(u, k) || 0)
      const model = (first(f, 19) || Buffer.from('?')).toString('utf8')
      const at = times.length ? times[Math.round((i * (times.length - 1)) / Math.max(1, rows.gens.length - 1))] * 1000 : mtime
      st.entries.push([null, at, model, n(2) + n(10), n(3) + n(9), n(5), 0, 0])
    })
    return st
  }
}

// ---- 极简 protobuf：只解析 varint 和 length-delimited ----
function buf(v) { return Buffer.isBuffer(v) ? v : Buffer.from(v || []) }
function safe(fn, dflt) { try { return fn() } catch { return dflt } }

function varint(b, i) {
  let r = 0, mul = 1
  for (;;) {
    if (i >= b.length) throw new Error('eof')
    const c = b[i++]
    r += (c & 0x7f) * mul
    mul *= 128
    if (c < 0x80) return [r, i]
  }
}

function fields(b) {
  const out = []
  let i = 0
  try {
    while (i < b.length) {
      let k, v
      ;[k, i] = varint(b, i)
      const w = k % 8
      if (w === 0) [v, i] = varint(b, i)
      else if (w === 2) { let l; [l, i] = varint(b, i); v = b.subarray(i, i + l); i += l }
      else if (w === 1) { v = null; i += 8 }
      else if (w === 5) { v = null; i += 4 }
      else break
      if (i > b.length) break
      out.push([Math.floor(k / 8), v])
    }
  } catch { /* 截断的数据：用已经解析到的部分 */ }
  return out
}

function first(list, f) { const x = list.find((e) => e[0] === f); return x ? x[1] : undefined }

function seconds(meta) {
  const one = first(fields(buf(meta)), 1)
  const s = one && first(fields(one), 1)
  return typeof s === 'number' && s > 1.5e9 && s < 2.5e9 ? s : 0
}
