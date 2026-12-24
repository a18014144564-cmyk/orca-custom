// ============================================================================
//  额度：在这台机器上跑一次 `orca account list --json`，只挑额度数字
//
//  返回里带着账号邮箱和 ID。所以这里是白名单：下面没写到的字段一律不碰，
//  出错也只给代号，不把原文带出去（test/quota.test.mjs 守着）
//  只读 Orca 已经拿到的数字，不带任何 refresh 参数，不读登录凭据
// ============================================================================
import { cliRun } from './orca-cli.mjs'

const WINDOWS = ['session', 'weekly', 'fableWeekly', 'monthly']
const TIMEOUT_MS = 10_000

const code = (v) => (typeof v === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(v) ? v : null)
const label = (v) => (typeof v === 'string' && /^[\p{L}\p{N} .:+/()_-]{1,40}$/u.test(v) ? v : null)
const finite = (v) => (Number.isFinite(v) ? v : null)

function pickWindow(kind, w) {
  if (!w || finite(w.usedPercent) === null) return null
  return { kind, name: kind === 'bucket' ? label(w.name) : null, used: w.usedPercent, minutes: finite(w.windowMinutes), resetsAt: finite(w.resetsAt) }
}

const same = (a, b) => a.used === b.used && a.minutes === b.minutes && a.resetsAt === b.resetsAt

function pickProvider(e) {
  const buckets = (Array.isArray(e.buckets) ? e.buckets : []).map((w) => pickWindow('bucket', w)).filter(Boolean)
  // 有的 provider 把某个分项再抄一份成 weekly：只留分项
  const plain = WINDOWS.map((k) => pickWindow(k, e[k])).filter((w) => w && !buckets.some((b) => same(b, w)))
  return {
    provider: code(e.provider), status: code(e.status) || 'unavailable',
    failure: code(e.usageMetadata && e.usageMetadata.failureKind), updatedAt: finite(e.updatedAt), windows: [...plain, ...buckets]
  }
}

export function pickQuota(result) {
  const all = Object.values((result && result.rateLimits) || {})
  return all.filter((e) => e && typeof e === 'object' && !Array.isArray(e) && code(e.provider) && 'status' in e).map(pickProvider)
}

// 命令跑不起来（没装、没启动、超时）不影响用量采集
export async function readQuota(run = cliRun) {
  try { return { at: Date.now(), error: null, items: pickQuota(await run(['account', 'list'], { timeout: TIMEOUT_MS })) } } catch { return { at: Date.now(), error: 'cli-failed', items: [] } }
}
