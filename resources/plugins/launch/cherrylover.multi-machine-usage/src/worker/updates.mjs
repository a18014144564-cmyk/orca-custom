// ============================================================================
//  有没有新版本：每 6 小时问一次 GitHub，本仓库最新的正式 Release 是哪一版
//
//  - 只提醒，不下载、不安装；查不到（离线、限流、返回看不懂）就沿用上次的结果
//  - 上次查的时间存在 orca.storage 的 update 里，重启、重载都不会多查
//  - 请求里没有任何用量、设备、用户信息；地址用版本号自己拼，不用返回里的链接
// ============================================================================
export const REPO = 'CherryLover/orca-usage-panel'
export const EVERY = 6 * 3600 * 1000
const LATEST = `https://api.github.com/repos/${REPO}/releases/latest` // 这个接口本身就不含草稿和预发布

const parse = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '')); return m ? m.slice(1).map(Number) : null }
export function isNewer(a, b) {
  const [x, y] = [parse(a), parse(b)]
  if (!x || !y) return false
  const i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i] > y[i]
}

export async function latestTag(fetch = globalThis.fetch) {
  const res = await fetch(LATEST, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'orca-plugin' }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const r = await res.json()
  if (!r || r.draft || r.prerelease || !parse(r.tag_name)) throw new Error('no usable release')
  return r.tag_name
}

export function createUpdates(store, { current, latest = latestTag, now = Date.now, log = () => {} }) {
  let seen = null // { at, tag }
  let checking = false
  const load = async () => (seen ||= (await store.get('update')) || { at: 0, tag: '' })
  const due = () => Math.abs(now() - seen.at) >= EVERY // 取绝对值：电脑的时间往回调过，也不会一直等下去

  return {
    // 到点才查；返回有没有查到不一样的版本
    async check() {
      await load()
      if (checking || !due()) return false
      checking = true
      const { tag } = seen
      try {
        const got = await latest().catch((e) => { log(`Update check failed: ${e.message}`); return tag })
        seen = { at: now(), tag: got }
        await store.set('update', seen).catch((e) => log(`Couldn't save the update check: ${e.message}`))
      } finally { checking = false }
      return seen.tag !== tag
    },

    // 比正在用的新才算；升级之后自然就没有了
    async found() {
      const { tag } = await load()
      return isNewer(tag, current) ? { version: tag.replace(/^v/, ''), url: `https://github.com/${REPO}/releases/tag/${tag}` } : null
    }
  }
}
