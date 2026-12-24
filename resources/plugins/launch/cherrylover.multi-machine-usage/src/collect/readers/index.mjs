// ============================================================================
//  读取器登记表：key 是 Orca 的 provider id
//  没有读取器的：Orca 用过的，或者 ../unread.mjs 发现有会话记录的，报成 no-reader（面板标「还不会读」），不会当成 0
// ============================================================================
import antigravity from './antigravity.mjs'
import claude from './claude.mjs'
import codex from './codex.mjs'
import dsh from './dsh.mjs'
import opencode from './opencode.mjs'
import pi from './pi.mjs'

export const READERS = Object.fromEntries([claude, codex, pi, antigravity, dsh, opencode].map((r) => [r.id, r]))

// 同一个工具在 Orca 里的别名 → 读取器的 id
export const ALIAS = Object.fromEntries(Object.values(READERS).flatMap((r) => (r.aliases || []).map((a) => [a, r.id])))
