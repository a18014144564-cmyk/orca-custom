// ============================================================================
//  Orca 自己的命令行：找到它、跑一条命令、拿 JSON
//  worker 用它问环境和开远程终端；采集端在每台机器上用它读额度
// ============================================================================
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const inApp = (dir) => join(dir, 'Applications', 'Orca.app', 'Contents', 'Resources', 'bin', 'orca')

export function orcaCli() {
  const candidates = [
    process.env.ORCA_CLI,
    process.resourcesPath && join(process.resourcesPath, 'bin', 'orca'),
    inApp('/'),
    inApp(homedir()),
    join(homedir(), '.orca', 'cli', 'bin', 'orca') // 只装了远程运行时的机器
  ].filter(Boolean)
  return candidates.find((p) => existsSync(p)) || 'orca'
}

export function cliRun(args, { cli = orcaCli(), timeout = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cli, [...args, '--json'], { timeout, maxBuffer: 64 * 1024 * 1024, env: process.env }, (error, stdout) => {
      let out = null
      try { out = JSON.parse(stdout) } catch { /* 不是 JSON */ }
      if (out && out.ok) return resolve(out.result)
      reject(new Error((out && out.error && out.error.message) || (error && error.message) || 'cli-failed'))
    })
  })
}
