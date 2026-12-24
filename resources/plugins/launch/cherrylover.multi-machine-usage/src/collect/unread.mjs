// ============================================================================
//  漏统计提示：哪些工具在这台机器上留下过会话记录，而插件还不会读
//
//  只列目录、看文件在不在和最近修改时间，不打开任何文件。
//  工具 id 和路径照 Orca「会话历史」的扫描规则（src/main/ai-vault）；Orca 没写明路径的工具不猜。
//  只装了没用过的不算：规则匹配的是会话文件，不是配置目录
// ============================================================================
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { stat } from './util.mjs'

// id → [目录, 往下几层, 相对路径要匹配的样子]
const JSONL = /\.jsonl$/
const RULES = {
  hermes: [['.hermes', 0, /^state\.db$/], ['.hermes/profiles', 1, /\/state\.db$/]],
  grok: [['.grok/sessions', 2, /\/summary\.json$/], ['.grok/agent-host/projects', 3, /\/agent-transcripts\/.+\.jsonl$/], ['.grok/agent-host-daemon/projects', 3, /\/agent-transcripts\/.+\.jsonl$/]],
  kiro: [['.kiro/sessions/cli', 0, /\.json$/], ['.kiro/sessions', 2, /\/sess_[^/]+\/session\.json$/]],
  gemini: [['.gemini/tmp', 2, /\/chats\/[^/]+\.jsonl?$/]],
  copilot: [['.copilot/session-state', 3, JSONL]],
  cursor: [['.cursor/projects', 4, /\/agent-transcripts\/.+\.jsonl$/]],
  qoder: [['.qoder/projects', 2, JSONL]],
  codebuddy: [['.codebuddy/projects', 2, JSONL]],
  omp: [['.omp/agent/sessions', 2, JSONL]],
  'prime-agent': [['.prime/agent/sessions', 2, JSONL]],
  openclaw: [['.openclaw/agents', 2, /\/sessions\/[^/]+\.jsonl$/], ['.clawdbot/agents', 2, /\/sessions\/[^/]+\.jsonl$/]],
  devin: [['.local/share/devin/cli/transcripts', 2, /\.json$/], ['.local/share/devin/cli/agent_logs', 2, /\.json$/]],
  droid: [['.factory/sessions', 2, JSONL], ['.factory/projects', 2, JSONL]],
  cline: [['.cline/data/sessions', 1, /^([^/]+)\/\1\.json$/]],
  kimi: [['.kimi-code/sessions', 3, /(^|\/)session_[^/]+\/state\.json$/]],
  muse: [['.local/share/muse/sessions', 4, /(^|\/)session\.jsonl$/]],
  zcode: [['.zcode/cli/db', 0, /^db\.sqlite$/]],
  jcode: [['.jcode/sessions', 0, /^session_.+\.json$/]],
  rovo: [['.rovodev/sessions', 2, /\/metadata\.json$/]]
}

// 有记录但读不了的工具：{ id: 最近修改时间 }；known 是已经有读取器的
export function unreadTools(home, known) {
  const out = {}
  for (const [id, rules] of Object.entries(RULES)) {
    if (known[id]) continue
    const last = Math.max(0, ...rules.map(([dir, depth, like]) => newest(join(home, dir), depth, like, '')))
    if (last) out[id] = last
  }
  return out
}

function newest(dir, depth, like, prefix) {
  let list
  try { list = readdirSync(dir, { withFileTypes: true }) } catch { return 0 }
  let last = 0
  for (const d of list) {
    const rel = prefix + d.name
    if (d.isDirectory()) { if (depth > 0) last = Math.max(last, newest(join(dir, d.name), depth - 1, like, `${rel}/`)) }
    else if (like.test(rel)) last = Math.max(last, touched(join(dir, d.name)))
  }
  return last
}

// 有的文件带着将来的修改时间，不能当成最近用过；但文件在，仍然算有记录
function touched(path) {
  const s = stat(path)
  return !s ? 0 : s.mtime > Date.now() ? 1 : s.mtime
}
