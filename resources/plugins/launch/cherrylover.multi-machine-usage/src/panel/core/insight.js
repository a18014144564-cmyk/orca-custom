// ============================================================================
//  读数背后的一句话：结论、相当于什么、关怀。纯函数，只决定说哪一句，字都在 i18n.js
// ============================================================================
import { L } from '../../shared/i18n.js'
import { dayLabel, fmtTok, pct } from './format.js'
import { daily, hourGrid, isFiltered, period, projectRows, streak, total } from './model.js'

// 等价物的参考价（USD），由低到高；名字在 i18n 的 goods，图在 share/goods.js，三处顺序一致
export const GOODS_PRICE = [5, 12, 30, 60, 120, 200, 350, 500, 800, 1500, 2500, 4000, 7000, 12000, 30000, 60000, 120000, 250000, 600000, 1200000, 5000000]

// 费用落在哪一档就用哪一样；不到第一档只说「还不到」
export function worth(usd) {
  const i = Math.max(0, GOODS_PRICE.findLastIndex((p) => usd >= p))
  const n = usd / GOODS_PRICE[i]
  const count = n < 10 ? n.toFixed(1).replace('.0', '') : Math.round(n).toLocaleString('en-US')
  const under = usd < GOODS_PRICE[0]
  return { i, under, count, text: under ? L.underGoods : L.about(L.goods(count, i)) }
}

// 对比的基准：单日看前 7 日日均，一段时间看上一段；「全部」没有可比的
// 记录还没有那么长时不比：拿半截的数据当基准，只会说出「多了 300%」这种假话
export function baseline(R, keys, P) {
  if (P.who === 'all') return 0
  const n = P.single ? 7 : P.len
  if (P.to - P.len + 1 < n) return 0
  return total(R, keys, P.from - n, P.from - 1, 'tok') / (P.single ? 7 : 1)
}

export function headline(R, keys, P) {
  const tok = total(R, keys, P.from, P.to, 'tok')
  const base = baseline(R, keys, P)
  const d = base ? Math.round(((tok - base) / base) * 100) : 0
  const say = !tok ? 'none' : !base ? 'total' : Math.abs(d) < 8 ? 'same' : d >= 100 ? 'times' : d > 0 ? 'more' : 'less'
  return L.head[say]({ who: P.who, day: dayLabel(R.days[P.to]), n: P.len, v: fmtTok(tok), pct: Math.abs(d), x: base ? (tok / base).toFixed(1).replace('.0', '') : '' })
}

// 用得最多的项目在哪台机器上；记录里没有项目信息的不参与
export function topProject(R, keys, P) {
  const tok = total(R, keys, P.from, P.to, 'tok')
  const best = projectRows(R, keys, P).filter((p) => p.id).sort((a, b) => b.tok - a.tok)[0]
  if (!best || !tok) return ''
  const mid = Object.keys(best.dev).sort((a, b) => best.dev[b].tok - best.dev[a].tok)[0]
  return L.topProject(R.machines.find((m) => m.id === mid).name, best.id, pct(best.tok, tok))
}

// ---------------------------------------------------------------- 关怀 ----
//  只在看某一天时说，一天最多一句；从上往下第一条成立的说。没有一条成立就不说
const EVENING = 20 // 今天还没过完，晚上以后才谈得上「用得不多」
const RULES = [
  ['late', (c) => c.early > c.tok * 0.15],
  ['heavy', (c) => c.base && c.tok >= c.base * 1.8],
  ['back', (c) => c.today && c.gap >= 3],
  ['streak', (c) => c.today && c.streak >= 14],
  ['light', (c) => c.base && c.tok <= c.base * 0.4 && (!c.today || c.hour >= EVENING)]
]
const ART = { rest: 'rest', late: 'late', heavy: 'heavy', back: 'back', streak: 'back', light: 'light' }

function phrase(R, P, rule, n) {
  const id = rule + (P.who === 'today' ? 'Today' : P.single ? 'Day' : 'Span')
  const lines = L.careText[id]
  return { art: ART[rule], title: L.careTitle[id]({ day: dayLabel(R.days[P.to]), n }), text: lines[P.to % lines.length] }
}

export function care(R, S, keys, P) {
  const tok = daily(R, keys, 'tok')
  const used = total(R, keys, P.from, P.to, 'tok')
  if (!used) return isFiltered(R, S) ? null : phrase(R, P, 'rest', 0)
  if (!P.single || S.reading) return null // 还没读完，不急着评价
  const before = tok.slice(0, P.to)
  const lastUsed = before.findLastIndex((x) => x > 0)
  const c = {
    tok: used, base: baseline(R, keys, P), early: hourGrid(R, keys, P)[0].slice(0, 5).reduce((a, b) => a + b, 0),
    today: P.who === 'today', gap: lastUsed < 0 ? 0 : P.to - lastUsed - 1, streak: streak(tok).days, hour: new Date(R.generatedAt).getHours()
  }
  const hit = RULES.find(([, ok]) => ok(c))
  return hit ? phrase(R, P, hit[0], hit[0] === 'back' ? c.gap : c.streak) : null
}

// 空的那天：上一次用是哪天、在忙什么
export function lastUse(R, keys, P) {
  const i = daily(R, keys, 'tok').slice(0, P.from).findLastIndex((x) => x > 0)
  if (i < 0) return ''
  const top = projectRows(R, keys, { from: i, to: i }).filter((p) => p.id).sort((a, b) => b.tok - a.tok)[0]
  return L.lastUse(dayLabel(R.days[i]), top ? top.id : '')
}

export const todayPeriod = (R) => period(R, { range: 'today' })
