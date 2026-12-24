// ============================================================================
//  Orca 通道：在远程环境的某个工作区里开一个后台终端，跑采集脚本，再把输出读回来
//
//  插件宿主 API 只看得到本机这一个 Orca 运行时；配对的远程环境
//  要经 Orca 自己的 CLI：`orca terminal create/read/close --environment <环境>`，走的是 Orca 的连接。
//
//  终端里敲的只有一行 `printf %s <base64> | base64 -d | sh`，所以 zsh / bash / fish 都一样。
//  sh 脚本：找 node（Orca 远程运行时自带的 ~/.orca-remote/runtimes/*/bin/node，没有再用 PATH 里的）
//         → 采集脚本按哈希缓存在 ~/.cache/orca-usage-panel → 运行，按页打印结果
// ============================================================================
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { cliRun } from '../collect/orca-cli.mjs'

// 自己抛的错误都是代号（no-node、timeout…），面板按当前语言翻译，见 shared/i18n.js 的 errors
const TAG = '@@OUP'
const POLL_MS = 1000
const TIMEOUT_MS = 180_000

// 采集脚本以明文提交（collector.cjs，由 scripts/build.mjs 打包）；要送去远程时才压缩
let collector = null
function loadCollector() {
  if (collector) return collector
  const code = readFileSync(new URL('./collector.cjs', import.meta.url))
  return (collector = { hash: createHash('sha256').update(code).digest('hex').slice(0, 12), b64: gzipSync(code, { level: 9 }).toString('base64') })
}

const prelude = () => [
  // 优先用 Orca 远程运行时自带的 Node（版本够新，有 node:sqlite 和 zstd），没有再用 PATH 里的
  'N=$(ls -d "$HOME"/.orca-remote/runtimes/*/bin/node 2>/dev/null | tail -n 1)',
  '[ -n "$N" ] || N=$(command -v node 2>/dev/null)',
  '[ -n "$N" ] || { echo "@@""OUP $NONCE ERROR no-node"; exit 0; }',
  'D="$HOME/.cache/orca-usage-panel"; F="$D/collector-' + loadCollector().hash + '.cjs"; mkdir -p "$D"'
].join('\n')

const script = (nonce, body) => `NONCE=${nonce}\n${prelude()}\n${body}\n`

function runScript(nonce, tz) {
  const install = `[ -f "$F" ] || "$N" -e 'require("fs").writeFileSync(process.argv[1], require("zlib").gunzipSync(Buffer.from(process.argv[2], "base64")))' "$F" '${loadCollector().b64}'`
  return script(nonce, `${install}\n"$N" "$F" run ${nonce} '${tz.replace(/[^\w/+-]/g, '')}'`)
}

const pageScript = (nonce, k) => script(nonce, `"$N" "$F" page ${nonce} ${k}`)
export const typed = (sh) => `printf %s ${Buffer.from(sh).toString('base64')} | base64 -d | sh`

// ---- 在终端输出里找第 k 页；没打印完返回 null ----
export function parsePage(lines, nonce, k) {
  const err = lines.find((l) => l.startsWith(`${TAG} ${nonce} ERROR`))
  if (err) throw new Error(err.slice(`${TAG} ${nonce} ERROR `.length).trim() || 'collect-failed')
  const begin = lines.findIndex((l) => l.startsWith(`${TAG} ${nonce} BEGIN ${k} `))
  const end = lines.findIndex((l) => l.startsWith(`${TAG} ${nonce} END ${k}`))
  if (begin < 0 || end < begin) return null
  const pages = Number(lines[begin].trim().split(/\s+/)[4]) || 1
  // 终端可能把长行折成几行：只留 base64 字符再拼起来
  return { pages, text: lines.slice(begin + 1, end).join('').replace(/[^A-Za-z0-9+/=]/g, '') }
}

export function decode(text) {
  return JSON.parse(gunzipSync(Buffer.from(text, 'base64')).toString('utf8'))
}

// ============================================================================
//  传输：Orca CLI（真用）/ 任意实现了 create·read·close 的对象（测试用）
// ============================================================================
export function cliTransport(envId, worktreeId) {
  const env = ['--environment', envId]
  const cursors = {}
  return {
    async create(command) {
      const r = await cliRun(['terminal', 'create', ...env, '--worktree', `id:${worktreeId}`, '--title', 'Usage collector', '--command', command])
      return r.terminal.handle
    },
    // 不带游标的读取最多给 ~500 行尾巴；从 0 开始按游标往后读，读到的行不重叠，攒起来就是全部输出
    async read(handle) {
      const seen = (cursors[handle] = cursors[handle] || { at: '0', lines: [] })
      for (let i = 0; i < 50; i++) {
        const t = (await cliRun(['terminal', 'read', ...env, '--terminal', handle, '--cursor', seen.at, '--limit', '5000'])).terminal
        seen.lines.push(...(t.tail || []))
        const moved = t.nextCursor !== seen.at
        seen.at = t.nextCursor
        if (!t.limited || !moved) break
      }
      return seen.lines
    },
    close(handle) { delete cursors[handle]; return cliRun(['terminal', 'close', ...env, '--terminal', handle]).catch(() => {}) }
  }
}

// 环境里随便挑一个工作区（终端必须开在工作区里）；一个都没有返回 null
export async function firstWorktree(envId) {
  const r = await cliRun(['worktree', 'list', '--environment', envId, '--limit', '5'])
  const ws = r.worktrees || []
  return ws.length ? ws[0].id : null
}

async function runInTerminal(t, sh, nonce, k, signal) {
  const handle = await t.create(typed(sh))
  try {
    const until = Date.now() + TIMEOUT_MS
    while (Date.now() < until) {
      if (signal && signal.aborted) throw new Error('cancelled')
      await sleep(POLL_MS)
      const page = parsePage(await t.read(handle), nonce, k)
      if (page) return page
    }
    throw new Error('timeout')
  } finally {
    t.close(handle)
  }
}

export async function collectRemote(transport, { tz, signal } = {}) {
  const nonce = randomBytes(6).toString('hex')
  const first = await runInTerminal(transport, runScript(nonce, tz), nonce, 0, signal)
  let text = first.text
  for (let k = 1; k < first.pages; k++) text += (await runInTerminal(transport, pageScript(nonce, k), nonce, k, signal)).text
  return decode(text)
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)) }
