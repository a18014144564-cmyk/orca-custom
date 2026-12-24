// ============================================================================
//  插件存储：Orca 单个 key 最多 256 KB（总共 5 MB），大一点的值 gzip 后分片存
//
//    小的值   key = 原样
//    大的值   key = { __oup_chunked: 1, n, slot }，内容在 key#<slot>0 … key#<slot>(n-1)
//
//  c / d 两组分片轮流用：新分片全写完才改 key 的指向，再删旧的。中途断掉，读到的还是上一份完整数据
// ============================================================================
import { gunzipSync, gzipSync } from 'node:zlib'

const CHUNK = 150_000
const PACK_OVER = 16_000 // 超过这么多就压缩：总共只有 5 MB，历史要存好几年

const chunksOf = (key, mark) => Array.from({ length: mark.n }, (_, i) => `${key}#${mark.slot || 'c'}${i}`)
const isMark = (v) => !!v && typeof v === 'object' && v.__oup_chunked === 1 && Number.isInteger(v.n) && v.n > 0

export function storage(orca) {
  const read = async (key) => { try { return (await orca.host.call('storage.get', { key })).value } catch { return null } }
  const write = (key, value) => orca.host.call('storage.set', { key, value })
  const drop = (key) => orca.host.call('storage.delete', { key }).catch(() => {})

  return {
    async keys() {
      const { keys } = await orca.host.call('storage.keys', {})
      if (!Array.isArray(keys)) throw new Error('storage.keys unavailable')
      return keys
    },
    async get(key) {
      const v = await read(key)
      if (!isMark(v)) return v
      const parts = await Promise.all(chunksOf(key, v).map(read))
      try { return JSON.parse(gunzipSync(Buffer.from(parts.join(''), 'base64')).toString('utf8')) } catch { return null }
    },
    async set(key, value) {
      const old = await read(key)
      const raw = JSON.stringify(value)
      let next = value
      if (raw !== undefined && Buffer.byteLength(raw) > PACK_OVER) {
        const b64 = gzipSync(raw).toString('base64')
        next = { __oup_chunked: 1, n: Math.ceil(b64.length / CHUNK), slot: isMark(old) && (old.slot || 'c') === 'c' ? 'd' : 'c' }
        for (const [i, k] of chunksOf(key, next).entries()) await write(k, b64.slice(i * CHUNK, (i + 1) * CHUNK))
      }
      await write(key, next)
      if (isMark(old)) await Promise.all(chunksOf(key, old).map(drop))
    }
  }
}
