// ============================================================================
//  面板的数据运算：筛选、时间段、时间桶、汇总。纯函数，输入是 worker 给的报表 R 和面板状态 S
//  combos 的 key 是 "<设备 id>|<provider>"；heat 每项是 [天序号, 小时, Token, 费用]
//
//  时间段由 S.range 决定：today（默认）/ day（S.day = 'YYYY-MM-DD'）/ 7 / 30 / all
//  概览、活动、分享全部读同一个 period() 和同一组 keys，筛选只有一个真相源
// ============================================================================
import { ratesOf } from '../../shared/cost.js'
import { dayLabel, weekday } from './format.js'

const WEEKLY_OVER = 60 // 「全部」超过这么多天就按周画
const DAY_MS = 86400000

export function splitKey(k) {
  const i = k.lastIndexOf('|')
  return [k.slice(0, i), k.slice(i + 1)]
}

// 计入的组合：设置里勾掉的设备/provider 永远不算；筛选区点掉的设备、来源只影响当前视图
export function comboKeys(R, S) {
  const machineOn = new Set(shownMachines(R, S).map((m) => m.id))
  const providerOn = new Set(R.providers.filter((p) => p.included && !S.offSrc[p.id]).map((p) => p.id))
  return Object.keys(R.combos).filter((k) => {
    const [mid, p] = splitKey(k)
    return machineOn.has(mid) && providerOn.has(p)
  })
}

export const shownMachines = (R, S) => R.machines.filter((m) => m.included && !S.offDev[m.id])

export function isFiltered(R, S) {
  return R.machines.some((m) => m.included && S.offDev[m.id]) || R.providers.some((p) => p.included && S.offSrc[p.id])
}

export function period(R, S) {
  const last = R.days.length - 1
  const span = (from, to, who) => ({ from: Math.max(0, from), to, who, single: who === 'today' || who === 'day', len: to - from + 1 })
  const picked = S.range === 'day' ? R.days.indexOf(S.day) : -1
  if (picked >= 0 && picked !== last) return span(picked, picked, 'day')
  if (S.range === 'today' || S.range === 'day') return span(last, last, 'today')
  if (S.range === 'all') return span(0, last, 'all')
  return span(last - Number(S.range) + 1, last, 'span')
}

// 趋势的桶：单日 24 小时；多天按日；「全部」太长就按周（从今天往回每 7 天一桶）
export function buckets(R, P) {
  if (P.single) return Array.from({ length: 24 }, (_, h) => ({ hour: h, from: P.from, to: P.from }))
  const step = P.to - P.from >= WEEKLY_OVER ? 7 : 1
  const out = []
  for (let e = P.to; e >= P.from; e -= step) out.unshift({ from: Math.max(P.from, e - step + 1), to: e })
  return out
}

export function sum(R, k, a, b, unit) {
  const arr = R.combos[k][unit === 'usd' ? 'usd' : 'tok']
  let s = 0
  for (let i = Math.max(0, a); i <= b; i++) s += arr[i] || 0
  return s
}

export const total = (R, keys, a, b, unit) => keys.reduce((s, k) => s + sum(R, k, a, b, unit), 0)
export const byMachine = (R, keys, mid, a, b, unit) => total(R, keys.filter((k) => splitKey(k)[0] === mid), a, b, unit)

// 每天的总量，下标就是天序号
export const daily = (R, keys, unit) => R.days.map((_, i) => total(R, keys, i, i, unit))

// 一个桶里每台设备的量，顺序和 machines 一致
export function bucketSplit(R, keys, machines, B, unit) {
  const col = unit === 'usd' ? 3 : 2
  const at = new Map(machines.map((m, j) => [m.id, j]))
  const out = B.map(() => machines.map(() => 0))
  for (const k of keys) {
    const j = at.get(splitKey(k)[0])
    if (B[0].hour === undefined) B.forEach((b, i) => { out[i][j] += sum(R, k, b.from, b.to, unit) })
    else for (const h of R.combos[k].heat) if (h[0] === B[0].from) out[h[1]][j] += h[col]
  }
  return out
}

// 小时 × 行：单日一行，多天按星期合并成七行（周一在前）
export function hourGrid(R, keys, P) {
  const rows = Array.from({ length: P.single ? 1 : 7 }, () => new Array(24).fill(0))
  for (const k of keys) {
    for (const [i, h, t] of R.combos[k].heat) if (i >= P.from && i <= P.to) rows[P.single ? 0 : (weekday(R.days[i]) + 6) % 7][h] += t
  }
  return rows
}

// 从 a 到 b（毫秒）这台设备这个 provider 用了多少，按小时算；报表的天和小时都是 R.tz 的
export function usedBetween(R, key, a, b) {
  const combo = R.combos[key]
  if (!combo) return { tok: 0, usd: 0 }
  const [lo, hi] = [hourIndex(R, a), hourIndex(R, b)]
  const hit = combo.heat.filter(([i, h]) => i * 24 + h >= lo && i * 24 + h < hi)
  return { tok: hit.reduce((s, x) => s + x[2], 0), usd: hit.reduce((s, x) => s + x[3], 0) }
}

function hourIndex(R, ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: R.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return ((Date.parse(`${p.year}-${p.month}-${p.day}T00:00:00Z`) - Date.parse(R.days[0] + 'T00:00:00Z')) / DAY_MS) * 24 + Number(p.hour)
}

// ---------------------------------------------------------------- 模型、项目 ----
const inSpan = (days, P) => days.filter((d) => d[0] >= P.from && d[0] <= P.to)
const blank = () => ({ tok: 0, usd: 0, dev: {} })

function addUp(o, mid, t, u) {
  o.tok += t
  o.usd += u
  const d = (o.dev[mid] ||= { tok: 0, usd: 0 })
  d.tok += t
  d.usd += u
}

function groupBy(list, R, keys, P, idOf, each = () => {}) {
  const on = new Set(keys)
  const map = new Map()
  for (const x of list) {
    if (!on.has(`${x.mid}|${x.p}`)) continue
    for (const d of inSpan(x.days, P)) {
      const o = map.get(idOf(x)) || blank()
      addUp(o, x.mid, d[1], d[2])
      each(o, d)
      map.set(idOf(x), o)
    }
  }
  return [...map].map(([id, o]) => ({ id, ...o }))
}

// 每个模型：总量、费用、按设备、五类 Token
export function modelRows(R, keys, P) {
  return groupBy(R.models, R, keys, P, (m) => m.model, (o, d) => { o.v = (o.v || [0, 0, 0, 0, 0]).map((x, i) => x + d[3 + i]) })
}

export const projectRows = (R, keys, P) => groupBy(R.projects, R, keys, P, (x) => x.proj)

// Token 四类构成。缓存命中 = 缓存读 / 所有输入；省下 = 缓存读按原价的差额 - 缓存写多付的
export function kindTotals(R, rows) {
  const price = new Map(R.prices.map((p) => [p.model, ratesOf(p.price)]))
  const t = [0, 0, 0, 0, 0], u = [0, 0, 0, 0, 0]
  let full = 0
  for (const m of rows) {
    const r = price.get(m.id) || [0, 0, 0, 0, 0]
    m.v.forEach((x, i) => { t[i] += x; u[i] += (x * r[i]) / 1e6 })
    full += ((m.v[2] + m.v[3] + m.v[4]) * r[0]) / 1e6
  }
  const kinds = [['cr', t[2], u[2]], ['cw', t[3] + t[4], u[3] + u[4]], ['in', t[0], u[0]], ['out', t[1], u[1]]].map(([id, tok, usd]) => ({ id, tok, usd }))
  return { kinds, input: t[0] + t[2] + t[3] + t[4], saved: Math.max(0, full - u[2] - u[3] - u[4]) }
}

// ---------------------------------------------------------------- 会话 ----
export function liveSessions(R, keys, P) {
  const on = new Set(keys)
  return R.sessions.filter((s) => on.has(`${s.mid}|${s.p}`)).map((s) => {
    const d = inSpan(s.days, P)
    return { ...s, tok: d.reduce((a, x) => a + x[1], 0), usd: d.reduce((a, x) => a + x[2], 0) }
  }).filter((s) => s.tok > 0)
}

// ---------------------------------------------------------------- 年历 ----
// 一年排成 53～54 列，每列从周一到周日；不在这一年的格子是 null。i 是天序号，没有数据的日子是 -1
export function yearWeeks(R, year) {
  const index = new Map(R.days.map((d, i) => [d, i]))
  const first = Date.UTC(year, 0, 1)
  const lead = (new Date(first).getUTCDay() + 6) % 7
  const days = (Date.UTC(year + 1, 0, 1) - first) / DAY_MS
  return Array.from({ length: Math.ceil((lead + days) / 7) }, (_, w) => Array.from({ length: 7 }, (_, r) => {
    const n = w * 7 + r - lead
    if (n < 0 || n >= days) return null
    const day = new Date(first + n * DAY_MS).toISOString().slice(0, 10)
    return { day, i: index.get(day) ?? -1 }
  }))
}

// 连着用了几天：今天还没开始用就从昨天数起
export function streak(tok) {
  const end = tok[tok.length - 1] > 0 ? tok.length - 1 : tok.length - 2
  let i = end
  while (i >= 0 && tok[i] > 0) i--
  return { days: end - i, today: end === tok.length - 1 }
}

export const level = (v, max) => (v <= 0 ? 0 : Math.min(4, 1 + Math.floor(Math.sqrt(v / max) * 3.999)))

export const unpricedModels = (R) => new Set(R.prices.filter((p) => !p.price).map((p) => p.model))
export const modelLabel = (R, id) => (R.labels && R.labels[id]) || id
export const rangeText = (R, a, b) => `${dayLabel(R.days[Math.max(0, a)])} – ${dayLabel(R.days[b])}`
