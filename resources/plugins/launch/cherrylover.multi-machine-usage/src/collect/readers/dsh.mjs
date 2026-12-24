// ============================================================================
//  DeepSeek Harness（dsh）：<DSH_HOME>/sessions/<目录>/<会话 id>/session.vN.jsonl.zstd
//
//  - 文件是一段段独立的 zstd 帧接起来的，追加写；只读新增的帧，写了一半的留到下次
//  - 用量在 assistant/message 和 compaction/summary（压缩上下文也是一次请求）里：
//    totalTokens = 输入 + 输出 + 缓存读 + 缓存写，四项互不包含；推理 Token 已经算在输出里
//  - 子会话、分叉会话会把父会话的记录整段抄过来，消息 id 不变：按 id 去重
//  - 升级格式时同一个会话目录可能留下 v3、v4 两份，内容重复，同样靠 id 去重
// ============================================================================
import { closeSync, openSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { firstLine, json, num, readNewLines, textOf, walk } from '../util.mjs'
import { unzstd } from '../zstd.mjs'

const isLog = (name) => /^session(\.v\d+)?\.jsonl(\.zstd)?$/.test(name)
// 一行可能有几 MB（工具输出），先看开头的 type，只解析用得到的
const WANTED = /^\{"type":\s?"(session|session\/title|user\/message|assistant\/message|compaction\/summary)"/

export default {
  id: 'dsh',
  mode: 'lines',
  defaultHomes: (home) => [process.env.DSH_HOME, join(home, '.dsh')],
  files: (root) => walk(join(root, 'sessions'), isLog),
  readNew: (path, offset, size) => (path.endsWith('.zstd') ? readNewFrames(path, offset, size) : readNewLines(path, offset, size)),
  parse(lines, st) { for (const line of lines) if (WANTED.test(line)) take(json(line), st) }
}

// ---- 从 offset 起读完整的帧，返回里面的行和新的 offset（写了一半的帧留到下次） ----
function readNewFrames(path, offset, size) {
  const buf = Buffer.alloc(Math.max(0, size - offset))
  const fd = openSync(path, 'r')
  try { readSync(fd, buf, 0, buf.length, offset) } finally { closeSync(fd) }
  // 接不上（文件整个重写过）就从头读
  if (offset && buf.length > 4 && !isFrame(buf, 0)) return readNewFrames(path, 0, size)
  let at = 0
  for (let end; (end = frameEnd(buf, at)); at = end);
  return { lines: unzstd(buf.subarray(0, at), frames).split('\n').filter(Boolean), offset: offset + at }
}

function frames(buf) {
  const out = []
  for (let at = 0, end; (end = frameEnd(buf, at)); at = end) if (buf.readUInt32LE(at) === ZSTD) out.push(buf.subarray(at, end))
  return out
}

// ---- zstd 帧边界（RFC 8878）：Node 一次只解一帧，所以自己量每帧多长 ----
const ZSTD = 0xfd2fb528
const isSkip = (magic) => magic >= 0x184d2a50 && magic <= 0x184d2a5f
const isFrame = (b, at) => b.readUInt32LE(at) === ZSTD || isSkip(b.readUInt32LE(at))

// 这一帧结束的位置；不完整或者不是 zstd 就是 0
function frameEnd(b, at) {
  if (at + 8 > b.length || !isFrame(b, at)) return 0
  if (isSkip(b.readUInt32LE(at))) return within(b, at + 8 + b.readUInt32LE(at + 4))
  const flags = b[at + 4]
  const single = (flags >> 5) & 1
  let p = at + 5 + (single ? 0 : 1) + [0, 1, 2, 4][flags & 3] + [single, 2, 4, 8][flags >> 6]
  for (let last = 0; !last;) {
    if (p + 3 > b.length) return 0
    const head = b.readUIntLE(p, 3)
    last = head & 1
    p += 3 + (((head >> 1) & 3) === 1 ? 1 : head >> 3) // 类型 1 是重复同一个字节，只存 1 个
  }
  return within(b, p + ((flags >> 2) & 1) * 4)
}

const within = (b, end) => (end <= b.length ? end : 0)

function take(o, st) {
  if (!o) return
  if (o.type === 'session') return st.main === undefined ? header(o, st) : undefined
  const d = o.data || {}
  if (o.type === 'session/title') st.title = firstLine(d.title) || st.title
  else if (o.type === 'user/message') st.title = st.title || (fromUser(d) ? firstLine(textOf(d.content)) : null)
  else if (d.usage) usage(o, d, st)
}

// 子代理并进父会话；自己分叉出来的会话也有 parentSession，但那是另一个对话
function header(o, st) {
  const sub = o.origin === 'subagent' || o.delegationDepth > 0
  Object.assign(st, { sid: o.id, at: num(o.createdAt), proj: o.cwd, main: !sub, parent: sub ? o.parentSession : null })
}

const fromUser = (d) => !d.source || !d.source.kind || d.source.kind === 'user'

function usage(o, d, st) {
  const u = d.usage
  const id = d.compactionId || (d.message && d.message.id)
  const model = d.model || (d.message && d.message.source && d.message.source.model)
  st.entries.push([id ? `dsh:${id}` : null, o.time, model || '?', num(u.inputTokens), num(u.outputTokens), num(u.cacheReadTokens), num(u.cacheWriteTokens), 0])
}
