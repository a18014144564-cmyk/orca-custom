// ============================================================================
//  Claude Code：<CLAUDE_CONFIG_DIR>/projects/**/*.jsonl
//  每条 assistant 消息带 usage；同一条消息会按内容块写多行，按 message.id+requestId 去重，
//  数字取输出最大的那行（main.mjs 的 fullest）
// ============================================================================
import { join } from 'node:path'
import { firstLine, json, num, textOf, walk } from '../util.mjs'

export default {
  id: 'claude',
  mode: 'lines',
  defaultHomes: (home) => [process.env.CLAUDE_CONFIG_DIR, join(home, '.claude')],
  files: (root) => walk(join(root, 'projects'), (n) => n.endsWith('.jsonl')),
  parse(lines, st) {
    for (const line of lines) {
      if (!line.includes('"usage"') && st.title) { if (!st.proj && line.includes('"cwd"')) meta(json(line), st); continue }
      const o = json(line)
      if (!o) continue
      meta(o, st)
      const m = o.message
      const u = o.type === 'assistant' && m && m.usage
      if (!u) continue
      const cc = u.cache_creation || {}
      const cw1h = num(cc.ephemeral_1h_input_tokens)
      const cw5 = cc.ephemeral_5m_input_tokens !== undefined ? num(cc.ephemeral_5m_input_tokens) : num(u.cache_creation_input_tokens) - cw1h
      st.entries.push([`${m.id}:${o.requestId}`, Date.parse(o.timestamp), m.model, num(u.input_tokens), num(u.output_tokens), num(u.cache_read_input_tokens), cw5, cw1h])
    }
  }
}

function meta(o, st) {
  if (!o) return
  if (!st.sid && o.sessionId) st.sid = o.sessionId
  if (!st.proj && o.cwd) st.proj = o.cwd
  if (!st.title && o.type === 'user' && o.message) st.title = firstLine(textOf(o.message.content))
}
