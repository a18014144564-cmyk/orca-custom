// ============================================================================
//  格式化：Token 走 K/M/B，费用走 $；悬停用精确值（Token 到个位、费用到分）；日期写法跟着语言
// ============================================================================
import { L } from '../../shared/i18n.js'

export function fmtTok(n) {
  if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 1 : 2).replace(/\.?0+$/, '') + 'B'
  if (n >= 1e6) return (n >= 1e8 ? Math.round(n / 1e6) : (n / 1e6).toFixed(1).replace(/\.0$/, '')) + 'M'
  if (n >= 1e3) return Math.round(n / 1e3) + 'K'
  return n > 0 ? String(Math.round(n)) : '0'
}

export function fmtUsd(v) {
  if (v >= 100) return '$' + Math.round(v).toLocaleString('en-US')
  return v > 0 ? '$' + v.toFixed(2) : '$0'
}

// 有一点点也要看得出来，不能四舍五入成 0%
export function pct(a, b) {
  const p = b ? (a / b) * 100 : 0
  return p > 0 && p < 1 ? '<1%' : Math.round(p) + '%'
}

export const exactTok = (n) => Math.round(n).toLocaleString('en-US') + ' tokens'
export const exactUsd = (v) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

export function hm(ms) {
  if (!ms) return '—'
  const d = new Date(ms)
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}

export function md(ms) {
  const d = new Date(ms)
  return L.dateTime(d.getMonth() + 1, d.getDate(), hm(ms))
}

export const dayLabel = (day) => L.date(Number(day.slice(5, 7)), Number(day.slice(8)))

// 时间戳 → 日期；不是今年的带上年份
export function shortDate(ms) {
  const d = new Date(ms)
  const [y, m, n] = [d.getFullYear(), d.getMonth() + 1, d.getDate()]
  return y === new Date().getFullYear() ? L.date(m, n) : `${y}-${String(m).padStart(2, '0')}-${String(n).padStart(2, '0')}`
}

export function priceText(v) {
  if (v === null || v === undefined) return '—'
  return '$' + (v >= 1 ? +v.toFixed(2) : +v.toFixed(4))
}

// 悬停详情用：保留两位小数，一眼看清量级（212.22M、1.65B）
export function shortTok(n) {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B'
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(2) + 'K'
  return n > 0 ? String(Math.round(n)) : '0'
}

// 0 = 周日
export const weekday = (day) => new Date(day + 'T00:00:00Z').getUTCDay()
export const dayWeek = (day) => L.dateWeek(dayLabel(day), L.week[weekday(day)])
