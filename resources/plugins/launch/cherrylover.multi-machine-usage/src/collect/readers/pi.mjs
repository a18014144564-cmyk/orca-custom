// ============================================================================
//  Pi：~/.pi/**/*.jsonl，message.usage = { input, output, cacheRead, cacheWrite }
// ============================================================================
import { join } from 'node:path'
import { firstLine, json, num, textOf, walk } from '../util.mjs'

export default {
  id: 'pi',
  mode: 'lines',
  defaultHomes: (home) => [join(home, '.pi')],
  files: (root) => walk(root, (n) => n.endsWith('.jsonl')),
  parse(lines, st) {
    for (const line of lines) {
      const o = json(line)
      if (!o) continue
      if (o.type === 'session' && o.cwd) st.proj = st.proj || o.cwd
      if (o.type === 'session' && o.id) st.sid = st.sid || o.id
      const m = o.message
      if (!m) continue
      if (m.role === 'user' && !st.title) st.title = firstLine(textOf(m.content))
      const u = m.usage
      if (!u) continue
      st.entries.push([null, Date.parse(o.timestamp), m.model || '?', num(u.input), num(u.output), num(u.cacheRead), num(u.cacheWrite), 0])
    }
  }
}
