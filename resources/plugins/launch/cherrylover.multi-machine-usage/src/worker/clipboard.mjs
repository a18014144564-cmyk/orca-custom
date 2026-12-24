// ============================================================================
//  把分享图放进系统剪贴板
//
//  面板自己放不了：Orca 不给插件面板任何浏览器权限，navigator.clipboard 写图片会被拒。
//  所以面板把 PNG 分片交给 worker（一次请求最多 64 KB），worker 写一个临时文件，
//  交给系统自带的命令，用完就删。没有可用命令、命令失败，一律如实返回 copied: false
//    macOS    osascript        Windows  powershell        Linux  wl-copy，没有再试 xclip
// ============================================================================
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const TIMEOUT_MS = 8000
const MAX_BYTES = 8 * 1024 * 1024
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])

const COMMANDS = {
  darwin: (file) => [['osascript', ['-e', 'on run argv', '-e', 'set the clipboard to (read (POSIX file (item 1 of argv)) as «class PNGf»)', '-e', 'end run', file]]],
  win32: (file) => [['powershell', ['-NoProfile', '-STA', '-Command', 'Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $i=[System.Drawing.Image]::FromFile($env:OUP_IMAGE); [System.Windows.Forms.Clipboard]::SetImage($i); $i.Dispose()'], { OUP_IMAGE: file }]],
  linux: (file) => [['sh', ['-c', 'wl-copy --type image/png < "$1"', 'sh', file]], ['xclip', ['-selection', 'clipboard', '-t', 'image/png', '-i', file]]]
}

// 退出码为 0 才算成功；xclip 会留在后台占着剪贴板，所以不接它的输出
function run([cmd, args, env]) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: 'ignore', timeout: TIMEOUT_MS, env: { ...process.env, ...env } })
    p.on('error', () => resolve(false))
    p.on('exit', (status) => resolve(status === 0))
  })
}

export async function copyImage(png, { platform = process.platform, exec = run } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'oup-share-'))
  const file = join(dir, 'usage.png')
  try {
    writeFileSync(file, png)
    for (const command of (COMMANDS[platform] || (() => []))(file)) if (await exec(command)) return true
    return false
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

// 面板分片送来：{ id, i, n, part }，part 是 base64；收齐最后一片才动剪贴板
export function createClipboard(copy = copyImage) {
  let job = null
  return async ({ id, i, n, part }) => {
    if (i === 0) job = { id, parts: [], size: 0 }
    if (!job || job.id !== id || i !== job.parts.length || typeof part !== 'string') throw new Error('expired')
    job.parts.push(part)
    job.size += part.length
    if (job.size > MAX_BYTES) { job = null; throw new Error('expired') }
    if (i < n - 1) return { copied: false }
    const png = Buffer.from(job.parts.join(''), 'base64')
    job = null
    return { copied: png.subarray(0, 4).equals(PNG) && (await copy(png)) }
  }
}
