// ============================================================================
//  额度的过去几周：每次采集记下每个周期用到多少，从装上这一版起自己攒，没记到的不补
//    { 设备: { provider: { 窗口: [[重置时间, 用到的百分比, 最后读到的时间], …] } } }
//  只记一天以上的窗口；5 小时窗口太碎，不记
// ============================================================================
const DAY_MIN = 24 * 60
const KEEP = 12

export const windowKey = (w) => (w.name ? `${w.kind}:${w.name}` : w.kind)

// 重置时间会有几秒到几分钟的抖动：离得不到半个周期就是同一个周期，用到的百分比取见过的最大值
function record(list, w, at) {
  const same = list.find((x) => Math.abs(x[0] - w.resetsAt) < w.minutes * 30_000)
  const rest = list.filter((x) => x !== same)
  return [...rest, [w.resetsAt, Math.max(w.used, same ? same[1] : 0), Math.max(at, same ? same[2] : 0)]].sort((a, b) => a[0] - b[0]).slice(-KEEP)
}

export function mergeQuota(old, mid, quota) {
  const mine = { ...(old[mid] || {}) }
  for (const item of (quota && quota.items) || []) {
    if (item.status !== 'ok') continue
    for (const w of item.windows) {
      if (!(w.minutes >= DAY_MIN) || !w.resetsAt || !item.updatedAt || item.updatedAt > w.resetsAt) continue
      const p = (mine[item.provider] = { ...(mine[item.provider] || {}) })
      p[windowKey(w)] = record(p[windowKey(w)] || [], w, item.updatedAt)
    }
  }
  return { ...old, [mid]: mine }
}
