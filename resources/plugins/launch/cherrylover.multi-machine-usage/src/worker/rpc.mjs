// ============================================================================
//  面板应答：Orca 限制一次最多 1 万个对象（含数组）、1 MB。会话多了会超
//    够小       原样返回
//    对象太多   { __oup_json }                     一整段 JSON
//    体积太大   { __oup_rpc_id, __oup_rpc_n }      面板再用 usage.chunk 逐片取
//  面板那头的拼接在 src/panel/app.js 的 request()
// ============================================================================
const CHUNK = 180_000
const MAX_OBJECTS = 8_000
const KEEP_MS = 120_000

// 数对象，超过上限就停
function tooMany(value) {
  let n = 0
  const stack = [value]
  while (stack.length) {
    const x = stack.pop()
    if (!x || typeof x !== 'object') continue
    if (++n > MAX_OBJECTS) return true
    for (const v of Object.values(x)) stack.push(v)
  }
  return false
}

export function createPacker() {
  const waiting = new Map() // id → 还没取完的分片
  let seq = 0
  return {
    pack(data) {
      const json = JSON.stringify(data)
      if (json.length <= CHUNK) return tooMany(data) ? { __oup_json: json } : data
      const id = String(++seq)
      const parts = Array.from({ length: Math.ceil(json.length / CHUNK) }, (_, i) => json.slice(i * CHUNK, (i + 1) * CHUNK))
      waiting.set(id, parts)
      setTimeout(() => waiting.delete(id), KEEP_MS).unref()
      return { __oup_rpc_id: id, __oup_rpc_n: parts.length }
    },
    chunk(input) {
      const { id, i } = input || {}
      const parts = waiting.get(id)
      if (!parts || !Number.isInteger(i) || i < 0 || i >= parts.length) throw new Error('expired')
      if (i === parts.length - 1) waiting.delete(id)
      return { part: parts[i] }
    }
  }
}
