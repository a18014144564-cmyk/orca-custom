// ============================================================================
//  远程机器上的入口：经 Orca 终端运行，结果按页打印回终端，由插件 worker 读回去
//
//    node collector.cjs run  <nonce> <tz>   采集 → gzip → base64 → 存文件，打印第 0 页
//    node collector.cjs page <nonce> <k>    打印第 k 页（最后一页打印完删除文件）
//
//  每页由 "@@OUP <nonce> BEGIN k n" 和 "@@OUP <nonce> END k" 包住；标记在运行时拼出来，
//  这样终端里回显的命令行永远不会被误认成标记
// ============================================================================
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { collect } from './main.mjs'

const LINE = 76
const PAGE_LINES = 900
const TAG = ['@@', 'OUP'].join('')

const dir = join(homedir(), '.cache', 'orca-usage-panel')
const outFile = (nonce) => join(dir, `out-${nonce.replace(/[^\w-]/g, '')}.txt`)

function page(nonce, k) {
  const lines = readFileSync(outFile(nonce), 'utf8').split('\n')
  const n = Math.max(1, Math.ceil(lines.length / PAGE_LINES))
  process.stdout.write(`\n${TAG} ${nonce} BEGIN ${k} ${n}\n`)
  process.stdout.write(lines.slice(k * PAGE_LINES, (k + 1) * PAGE_LINES).join('\n'))
  process.stdout.write(`\n${TAG} ${nonce} END ${k}\n`)
  if (k >= n - 1) rmSync(outFile(nonce), { force: true })
}

async function main([cmd, nonce, arg]) {
  try {
    if (cmd === 'page') return page(nonce, Number(arg) || 0)
    const summary = await collect({ tz: arg || 'UTC' })
    const b64 = gzipSync(JSON.stringify(summary)).toString('base64')
    mkdirSync(dir, { recursive: true })
    writeFileSync(outFile(nonce), b64.match(new RegExp(`.{1,${LINE}}`, 'g')).join('\n'))
    page(nonce, 0)
  } catch (error) {
    process.stdout.write(`\n${TAG} ${nonce} ERROR ${String((error && error.message) || error).replace(/\s+/g, ' ').slice(0, 300)}\n`)
  }
}

main(process.argv.slice(2))
