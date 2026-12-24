// ============================================================================
//  解 zstd：优先用 Node 自带的（22.15 以上），没有就用系统的 zstd 命令，都没有抛 no-zstd
//  整个文件边解边切行，不把解开的内容全放进内存；读坏了抛 bad-zstd，由 main.mjs 记成「没算进来」
// ============================================================================
import { spawn, spawnSync } from 'node:child_process'
import { createReadStream, existsSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import * as zlib from 'node:zlib'

const COMMANDS = ['/opt/homebrew/bin/zstd', '/usr/local/bin/zstd', '/usr/bin/zstd', '/bin/zstd']
const MAX_LINE = 16 * 1024 * 1024 // 比这还长的行是工具输出或图片，不会是用量，跳过

const failed = (code) => Object.assign(new Error(code), { code })
const command = () => COMMANDS.find((p) => existsSync(p)) || 'zstd' // 界面程序的 PATH 里常常没有 homebrew

// 一小段（可以是接在一起的几帧）；each 是把它切成单帧的函数，Node 自带的一次只解一帧
export function unzstd(buf, each, native = zlib.zstdDecompressSync) {
  if (!buf.length) return ''
  if (native) { try { return each(buf).map((b) => native(b).toString('utf8')).join('') } catch { throw failed('bad-zstd') } }
  const r = spawnSync(command(), ['-dcq'], { input: buf, maxBuffer: 1024 * 1024 * 1024 })
  if (r.error) throw failed(r.error.code === 'ENOENT' ? 'no-zstd' : 'bad-zstd')
  if (r.status) throw failed('bad-zstd')
  return r.stdout.toString('utf8')
}

// 整个文件：每解出一块就把其中完整的行交给 onLines
export async function zstdLines(path, onLines, { native = zlib.createZstdDecompress, cli = command() } = {}) {
  const lines = splitter(onLines)
  for await (const chunk of native ? viaNode(path, native) : viaCommand(path, cli)) lines.push(chunk)
  lines.end()
}

async function* viaNode(path, create) {
  const file = createReadStream(path)
  const out = create()
  file.on('error', (e) => out.destroy(e))
  try { yield* file.pipe(out) } catch { throw failed('bad-zstd') } finally { file.destroy() }
}

async function* viaCommand(path, cli) {
  const p = spawn(cli, ['-dcq', '--', path], { stdio: ['ignore', 'pipe', 'ignore'] })
  const done = new Promise((resolve) => { p.on('error', (e) => resolve(e.code === 'ENOENT' ? 'no-zstd' : 'bad-zstd')); p.on('close', (code) => resolve(code ? 'bad-zstd' : null)) })
  try { yield* p.stdout } finally { p.kill() }
  const why = await done
  if (why) throw failed(why)
}

function splitter(onLines) {
  const text = new StringDecoder('utf8')
  let rest = ''
  let skipping = false // 正在跳过一条超长的行
  return {
    push(chunk) {
      const parts = (rest + text.write(chunk)).split('\n')
      rest = parts.pop()
      if (skipping && parts.length) { parts.shift(); skipping = false }
      if (skipping || rest.length > MAX_LINE) { rest = ''; skipping = true }
      if (parts.length) onLines(parts)
    },
    end() { if (rest && !skipping) onLines([rest]) }
  }
}
