// ============================================================================
//  设备 = 本机 + Orca 里配对的每个远程环境（`orca environment list`）
//  名字照 Orca：本机用电脑名（Orca 显示的就是它），远程环境用 Orca 里的环境名
//  这里只列名单，不连接任何远程设备
// ============================================================================
import { execFileSync } from 'node:child_process'
import { hostname } from 'node:os'
import { cliRun } from '../collect/orca-cli.mjs'

function localName(platform = process.platform) {
  if (platform === 'darwin') {
    try { return execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000 }).trim() } catch { /* 用主机名 */ }
  }
  return hostname().replace(/\.local$/, '')
}

export const localMachine = () => ({ id: 'local', name: localName(), kind: 'local' })

export async function discoverMachines(run = cliRun) {
  const { environments = [] } = await run(['environment', 'list'])
  return [localMachine(), ...environments.map((e) => ({ id: `env:${e.id}`, name: e.name, kind: 'remote', envId: e.id }))]
}
