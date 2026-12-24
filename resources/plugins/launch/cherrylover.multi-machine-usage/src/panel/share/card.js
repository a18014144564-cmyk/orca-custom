// ============================================================================
//  分享图：540×675 的 SVG，预览和导出是同一张，导出时才写上名字
//    1     24 小时表盘       7     七个杯子
//    30    月历气泡          year  夜空年历
//  图上只有用量、费用和自己写的名字，没有设备、项目、会话
// ============================================================================
import { L } from '../../shared/i18n.js'
import { dayLabel, dayWeek, esc, fmtTok, fmtUsd, weekday } from '../core/format.js'
import { worth } from '../core/insight.js'
import { daily, hourGrid, level, rangeText, total, yearWeeks } from '../core/model.js'
import { area, disc, ink, r2, slab } from './shapes.js'

export const CARD = { w: 540, h: 675 }
const [LEFT, RIGHT] = [32, 508]
const HOT = '#e2574c'
const FONT = "Inter, -apple-system, 'PingFang SC', 'Segoe UI', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif"
const SKIN = {
  1: { bg: '#c9cffb', fg: '#17181b', line: 'rgba(23,24,27,.22)' }, 7: { bg: '#ffe0c2', fg: '#17181b', line: 'rgba(23,24,27,.22)' },
  30: { bg: '#cdeedd', fg: '#17181b', line: 'rgba(23,24,27,.22)' }, year: { bg: '#1d1b42', fg: '#ffffff', line: '#4a4784' }
}

function text(x, y, size, weight, body, { anchor = 'start', fill = '', spacing = 0 } = {}) {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}"${fill ? ` fill="${fill}"` : ''}${spacing ? ` letter-spacing="${spacing}"` : ''}>${esc(body)}</text>`
}

// ---- 这个周期的数字 ----
export function shareData(R, keys, P, kind) {
  const last = R.days.length - 1
  const to = kind === '1' && P.single ? P.to : last
  const year = Number(R.today.slice(0, 4))
  const jan = R.days.findIndex((d) => d >= `${year}-01-01`)
  const from = kind === 'year' ? jan : to - Number(kind) + 1
  const tok = daily(R, keys, 'tok')
  const at = (i) => tok[i] || 0
  const list = Array.from({ length: to - from + 1 }, (_, j) => from + j)
  const span = { from: Math.max(0, from), to }
  const hours = hourGrid(R, keys, { ...span, single: true })[0]
  const usd = total(R, keys, span.from, to, 'usd')
  const best = list.reduce((a, i) => (at(i) > at(a) ? i : a), to)
  const calm = list.slice(0, -1).reduce((a, i) => (at(i) < at(a) ? i : a), from) // 最后一天可能还没过完，不算最闲
  const work = list.filter((i) => at(i) > 0).length
  const first = tok.findIndex((x, i) => i >= span.from && x > 0)
  return { kind, from, to, year, tok, at, list, hours, usd, best, calm, work, first, total: total(R, keys, span.from, to, 'tok'), rest: list.length - work, peak: hours.indexOf(Math.max(...hours)), like: worth(usd), today: to === last }
}

export const dateAt = (R, i) => new Date(Date.parse(R.days[R.days.length - 1] + 'T00:00:00Z') + (i - R.days.length + 1) * 86400000).toISOString().slice(0, 10)

// ---- 四种画法 ----
function dial(d) {
  const [cx, cy, k] = [270, 262, 1.5]
  const at = (r, deg) => { const a = (deg * Math.PI) / 180; return `${r2(cx + r * k * Math.sin(a))} ${r2(cy - r * k * Math.cos(a))}` }
  const max = Math.max(1, ...d.hours)
  const wedge = (v, h) => {
    if (!v) return ''
    const R = 46 + 66 * Math.sqrt(v / max), [a, b] = [h * 15 + 1.6, h * 15 + 13.4]
    return area(`M${at(46, a)}L${at(R, a)}A${r2(R * k)} ${r2(R * k)} 0 0 1 ${at(R, b)}L${at(46, b)}A${46 * k} ${46 * k} 0 0 0 ${at(46, a)}z`, h === d.peak ? HOT : '#28306e')
  }
  const mark = (h, x, y) => text(x, y, 13.5, 400, String(h), { anchor: 'middle', fill: '#3a4180' })
  return area(disc(cx, cy, 112 * k), '#dfe3ff') + area(disc(cx, cy, 46 * k), SKIN[1].bg) + d.hours.map(wedge).join('') + mark(0, cx, 213) + mark(6, 324, 267) + mark(12, cx, 322) + mark(18, 217, 267)
}

function drawDay(R, d, money) {
  return text(LEFT, 52, 18.5, 500, dayWeek(R.days[d.to])) + (d.total ? text(RIGHT, 52, 18.5, 500, L.share.busiest(d.peak), { anchor: 'end' }) : '') + dial(d)
    + text(LEFT - 2, 494, 58, 700, fmtTok(d.total), { spacing: -2.3 }) + text(LEFT, 519, 17, 400, L.token) + text(LEFT, 553, 22.5, 600, money)
}

function drawWeek(R, d, money) {
  const max = Math.max(1, ...d.list.map(d.at))
  const [w, step, top, h] = [60, 69.3, 218, 150]
  const cup = (i, j) => {
    const x = r2(LEFT + j * step), v = d.at(i), full = r2((h - 7) * (v / max))
    const fill = v ? `<clipPath id="cup${j}">${area(slab(x + 5, top - 2, w - 10, h - 3, 11), '#000')}</clipPath><g clip-path="url(#cup${j})">${area(slab(x + 5, r2(top + h - 5 - full), w - 10, full + 4, Math.min(3, full / 2)), v === max ? HOT : '#f0a04b')}</g>` : ''
    return fill + ink(`M${x + 1} ${top}v${h - 17}a16 16 0 0 0 16 16h${w - 34}a16 16 0 0 0 16 -16v${17 - h}`, '#6b3d22', 2.6)
      + text(r2(x + w / 2), 394, 17, 600, L.week[weekday(dateAt(R, i))], { anchor: 'middle' }) + text(r2(x + w / 2), 420, 13, 400, v ? fmtTok(v) : L.share.rest, { anchor: 'middle' })
  }
  return text(LEFT, 52, 18.5, 500, L.share.week(`${dayLabel(dateAt(R, d.from))} – ${dayLabel(dateAt(R, d.to))}`)) + text(LEFT - 3, 122, 69, 700, fmtTok(d.total), { spacing: -2.8 }) + text(LEFT, 154, 17, 400, L.token)
    + d.list.map(cup).join('') + text(LEFT, 505, 22.5, 600, money)
}

function drawMonth(R, d, money) {
  const max = Math.max(1, ...d.list.map(d.at))
  const lead = (weekday(dateAt(R, d.from)) + 6) % 7
  const row = lead + d.list.length > 35 ? 52 : 61 // 有时要排六行
  const bubble = (i, j) => {
    const n = j + lead, x = r2(LEFT + 47 + (n % 7) * 63.6), y = 184 + Math.floor(n / 7) * row, size = Math.sqrt(d.at(i) / max)
    return d.at(i) ? area(disc(x, y, r2(7.4 + (row / 2 - 9.5) * size)), size === 1 ? HOT : '#2d7a5c') : `<circle cx="${x}" cy="${y}" r="7.4" fill="none" stroke="#2d7a5c" stroke-width="2"/>`
  }
  return text(LEFT, 64, 31.5, 700, L.share.worked(d.work)) + text(LEFT, 106, 31.5, 700, L.share.lived(d.rest), { fill: '#1f6b4e' })
    + text(RIGHT, 80, 27, 700, fmtTok(d.total), { anchor: 'end' }) + text(RIGHT, 108, 17, 400, L.token, { anchor: 'end' }) + d.list.map(bubble).join('') + text(LEFT, 521, 22.5, 600, money)
}

// 记录从年中才开始时，只画有记录的这一段，格子大一些
const NIGHT = ['#2f2c60', '#4a4a92', '#7a6fd0', '#ffb978', '#ffe5a3']
function drawYear(R, d, money) {
  const weeks = yearWeeks(R, d.year)
  const start = weeks.findIndex((w) => w.some((c) => c && c.i === d.first))
  const shown = weeks.slice(start > 20 ? start : 0)
  const step = (RIGHT - LEFT) / shown.length, gap = Math.min(4, step * 0.18), size = step - gap
  const max = Math.max(1, ...d.list.map(d.at))
  const cell = (c, x, y) => (c ? area(slab(r2(LEFT + x * step), r2(300 - 3.5 * step + y * step), r2(size), r2(size), r2(Math.min(2.5, size / 4))), c.i < 0 ? '#262350' : NIGHT[level(d.at(c.i), max)]) : '')
  const facts = d.total ? `${L.share.worked(d.work)} · ${L.share.best(dayLabel(R.days[d.best]))}` : ''
  return text(LEFT, 52, 18.5, 500, L.share.mine(d.year)) + text(LEFT - 3, 133, 79, 700, fmtTok(d.total), { spacing: -3.2 }) + text(LEFT, 165, 17, 400, L.token)
    + shown.map((w, x) => w.map((c, y) => cell(c, x, y)).join('')).join('') + text(LEFT, 452, 18.5, 600, facts) + text(LEFT, 490, 22.5, 600, money)
}

const DRAW = { 1: drawDay, 7: drawWeek, 30: drawMonth, year: drawYear }

export function cardSvg(R, d, { cost, name = '' }) {
  const skin = SKIN[d.kind]
  const money = cost && d.usd ? L.share.money(fmtUsd(d.usd), d.like.text) : ''
  const foot = `<path d="M${LEFT} 571H${RIGHT}" stroke="${skin.line}" stroke-width="1.3"/>` + text(LEFT, 597, 14.5, 600, 'Multi-Machine Usage') + text(RIGHT, 597, 14.5, 400, L.share.plugin, { anchor: 'end' }) + (name ? text(LEFT, 630, 20, 600, name) : '')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD.w} ${CARD.h}" width="${CARD.w}" height="${CARD.h}" font-family="${FONT}" fill="${skin.fg}"><rect width="${CARD.w}" height="${CARD.h}" fill="${skin.bg}"/>${DRAW[d.kind](R, d, money)}${foot}</svg>`
}
