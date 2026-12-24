// ============================================================================
//  Codex：<CODEX_HOME>/sessions/**/rollout-*.jsonl，闲置一阵子后 Codex 会压成 .jsonl.zst
//  token_count 事件给的是累计值，取相邻两次的差；input 里含缓存命中，拆出来单列
// ============================================================================
import { basename, join } from 'node:path'
import { firstLine, json, num, stat, walk } from '../util.mjs'

export default {
  id: 'codex',
  mode: 'lines',
  defaultHomes: (home) => [process.env.CODEX_HOME, join(home, '.codex')],
  files: (root) => [...walk(join(root, 'sessions'), isRollout), ...walk(join(root, 'archived_sessions'), isRollout)],
  choose: oneEach,
  parse(lines, st) {
    for (const line of lines) {
      const o = json(line)
      const p = o && o.payload
      if (!p) continue
      if (o.type === 'session_meta') { st.sid = st.sid || p.id; st.proj = st.proj || p.cwd }
      else if (o.type === 'turn_context') st.model = p.model || st.model
      else if (p.type === 'user_message' && !st.title) st.title = firstLine(p.message)
      else if (p.type === 'token_count') delta(o, p, st)
    }
  }
}

function isRollout(name) { return /^rollout-.*\.jsonl(\.zst)?$/.test(name) }

// 同一个会话只读一份：文件名里有会话 id，压缩前后只差 .zst。
// 接着聊时 Codex 会解开再往 .jsonl 里写，所以两份都在时用原文件，除非压缩的那份更新（Orca 也是这么选）
function oneEach(files) {
  const kept = new Map()
  for (const f of files) {
    const name = basename(f).replace(/\.zst$/, '')
    kept.set(name, kept.has(name) ? current(kept.get(name), f) : f)
  }
  return [...kept.values()]
}

function current(a, b) {
  const [sa, sb] = [stat(a), stat(b)]
  if (!sa || !sb) return sa ? a : b
  const [za, zb] = [a, b].map((f) => f.endsWith('.zst'))
  if (za === zb) return sb.size > sa.size ? b : a
  const [plain, zst, sp, sz] = za ? [b, a, sb, sa] : [a, b, sa, sb]
  return sz.size > 0 && sz.mtime > sp.mtime ? zst : plain
}

function delta(o, p, st) {
  const t = p.info && p.info.total_token_usage
  if (!t) return
  const cached = num(t.cached_input_tokens)
  const cur = [num(t.input_tokens) - cached, num(t.output_tokens), cached]
  const last = st.last || [0, 0, 0]
  const d = cur.map((v, i) => Math.max(0, v - last[i]))
  st.last = cur
  if (d[0] + d[1] + d[2] > 0) st.entries.push([null, Date.parse(o.timestamp), st.model || '?', d[0], d[1], d[2], 0, 0])
}
