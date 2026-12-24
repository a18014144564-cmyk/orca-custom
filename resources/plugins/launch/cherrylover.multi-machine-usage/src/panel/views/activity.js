// ============================================================================
//  活动：自然年热力图（一屏半年，可以左右滑）→ 什么时候在用 → 项目 → 会话与 Bot
//  年历总是整年的；点一天，下面三块只看那天
// ============================================================================
import { L } from '../../shared/i18n.js'
import { dayLabel, dayWeek, esc, fmtTok, fmtUsd, pct } from '../core/format.js'
import { tip } from '../core/dom.js'
import { bucketSplit, daily, hourGrid, level, liveSessions, projectRows, shownMachines, streak, total, yearWeeks } from '../core/model.js'
import { deviceBar, deviceTips, headRow } from './frame.js'
import { emptyPage, spanName } from './overview.js'
import { sessionList } from './sessions.js'

const TOP_PROJECTS = 6
const tokOf = (x) => x.tok

// ---------------------------------------------------------------- 年历 ----
function dayCell(R, c, P, ctx) {
  if (!c) return '<span class="cell gone"></span>'
  if (c.i < 0) return '<span class="cell later"></span>'
  const v = ctx.tok[c.i]
  const inside = P.who !== 'all' && c.i >= P.from && c.i <= P.to
  const picked = inside && P.single
  const rows = ctx.ms.map((m, j) => ({ c: m.color, n: m.name, v: fmtTok(ctx.split[c.i][j]), x: ctx.split[c.i][j] })).filter((r) => r.x > 0)
  const value = v ? `${fmtTok(v)} · ${fmtUsd(ctx.usd[c.i])}` : L.noUse
  return `<button class="cell heat${level(v, ctx.max)}${picked ? ' picked' : inside ? ' inside' : ''}" data-act="day" data-v="${c.day}" tabindex="-1" aria-label="${dayWeek(c.day)} ${v ? fmtTok(v) : L.noUse}" ${tip(dayWeek(c.day), value, rows, picked && P.who === 'day' ? L.clearTip : L.drill)}></button>`
}

function yearSwitch(R, year) {
  const [first, last] = [Number(R.days[0].slice(0, 4)), Number(R.today.slice(0, 4))]
  if (first === last) return `<h2>${L.year(year)}</h2>`
  const go = (y, label, text) => `<button class="icon small" data-act="year" data-v="${y}" aria-label="${label}" ${y < first || y > last ? 'disabled' : ''}>${text}</button>`
  return `<div class="years">${go(year - 1, L.prevYear, '‹')}<h2>${L.year(year)}</h2>${go(year + 1, L.nextYear, '›')}</div>`
}

function calendarYear(R, S, keys, P) {
  const year = S.year || Number(R.today.slice(0, 4))
  const weeks = yearWeeks(R, year)
  const tok = daily(R, keys, 'tok')
  const ms = shownMachines(R, S)
  const ctx = { tok, usd: daily(R, keys, 'usd'), max: Math.max(1, ...tok), ms, split: bucketSplit(R, keys, ms, R.days.map((_, i) => ({ from: i, to: i })), 'tok') }
  // 每个月的第一天落在哪一列，月份就标在哪一列上
  const month = (w) => { const d = w.find((c) => c && c.day.endsWith('-01')); return d ? L.shortMonth(Number(d.day.slice(5, 7))) : '' }
  const now = weeks.findIndex((w) => w.some((c) => c && c.day === R.today))
  const end = now < 0 ? 1 : (now + 2) / weeks.length // 打开时停在今天，左边是前半年
  const right = P.who === 'day' ? `<span class="picked-day num">${L.onlyDay(dayWeek(R.days[P.to]))}<button data-act="clearDay">${L.clearDay}</button></span>` : `<span class="mut">${L.yearHint}</span>`
  return `<section><div class="row-b wrap">${yearSwitch(R, year)}${right}</div>
    <div class="year" tabindex="0" role="group" aria-label="${L.yearAria(year)}" data-scroll="${end}" data-key="year-${year}">${weeks.map((w) => `<div class="week"><span>${month(w)}</span>${w.map((c) => dayCell(R, c, P, ctx)).join('')}</div>`).join('')}</div>
    <div class="row-b mut"><span>${L.yearFoot(dayLabel(R.days[0]))}</span><span class="legend">${L.less}${[0, 1, 2, 3, 4].map((n) => `<i class="heat${n}"></i>`).join('')}${L.more}</span></div>
    ${stats(R, tok)}</section>`
}

function stats(R, tok) {
  const run = streak(tok)
  const best = tok.indexOf(Math.max(...tok))
  const one = (v, k) => `<div><b class="num">${v}</b><span class="mut">${k}</span></div>`
  return `<div class="stats">${one(L.nDays(tok.filter((x) => x > 0).length), L.statUsed)}${one(L.nDays(run.days), L.statStreak(run.today))}${one(fmtTok(tok[best]), L.statMost(dayLabel(R.days[best])))}</div>`
}

// ---------------------------------------------------------------- 时段 ----
function busiest(rows) {
  const h = Array.from({ length: 24 }, (_, i) => rows.reduce((s, r) => s + r[i], 0))
  const at = Array.from({ length: 22 }, (_, i) => h[i] + h[i + 1] + h[i + 2])
  const best = at.indexOf(Math.max(...at))
  return { best, sum: at[best], night: h.slice(0, 6).reduce((a, b) => a + b, 0) }
}

function hours(R, keys, P) {
  const rows = hourGrid(R, keys, P)
  const max = Math.max(1, ...rows.flat())
  const all = rows.flat().reduce((a, b) => a + b, 0)
  const names = P.single ? [dayLabel(R.days[P.to])] : L.weekdays
  const cell = (name, v, h) => `<span class="heat${level(v, max)}" ${tip(`${name} ${h}:00–${h + 1}:00`, v ? fmtTok(v) : L.noUse, [], v ? L.ofSpan(pct(v, all)) : '')}></span>`
  const top = busiest(rows)
  const span = spanName(R, P)
  return `<section>${headRow(L.hours, P.single ? span : L.byWeekday(span))}
    <div class="hours">${rows.map((r, y) => `<div class="hrow"><span class="mut num">${names[y]}</span>${r.map((v, h) => cell(names[y], v, h)).join('')}</div>`).join('')}<div class="hscale mut num"><span></span><span>0</span><span>6</span><span>12</span><span>18</span></div></div>
    <div class="row-b soft small num wrap"><span>${L.busiest(top.best, top.best + 3, Math.round((top.sum / all) * 100))}</span><span>${top.night ? L.night(pct(top.night, all)) : ''}</span></div></section>`
}

// ---------------------------------------------------------------- 项目 ----
//  没有项目信息的归一行，永远放最后，不假装是一个项目
function projects(R, S, keys, P) {
  const rows = projectRows(R, keys, P).filter((p) => p.tok > 0).sort((a, b) => !a.id - !b.id || b.tok - a.tok)
  if (!rows.length) return ''
  const named = rows.filter((p) => p.id)
  const none = rows.filter((p) => !p.id)
  const shown = [...named.slice(0, TOP_PROJECTS - none.length), ...none]
  const all = total(R, keys, P.from, P.to, 'tok')
  const max = Math.max(...shown.map(tokOf))
  const ms = shownMachines(R, S)
  const count = new Map()
  for (const s of liveSessions(R, keys, P)) count.set(s.proj || null, (count.get(s.proj || null) || 0) + 1)
  const line = (p) => {
    const name = p.id || L.noProject
    const n = count.get(p.id || null)
    return `<div class="mrow" ${tip(name, `${fmtTok(p.tok)} · ${fmtUsd(p.usd)}`, deviceTips(ms, p.dev, tokOf, fmtTok), p.id ? '' : L.noProjectTip)}>
      <div class="row-b"><span class="cut ${p.id ? 'strong' : 'mut'}">${esc(name)}</span><span class="num pair"><b>${fmtTok(p.tok)}</b><span class="soft">${fmtUsd(p.usd)}</span></span></div>
      ${deviceBar(ms, p.dev, max, tokOf)}<div class="row-b mut num"><span>${n ? L.nSessions(n) : ''}</span><span>${pct(p.tok, all)}</span></div></div>`
  }
  return `<section class="roomy-gap">${headRow(L.projects, L.nProjects(named.length))}${shown.map(line).join('')}</section>`
}

export function activityTab(R, S, keys, P) {
  const used = total(R, keys, P.from, P.to, 'tok')
  const below = used ? `${hours(R, keys, P)}${projects(R, S, keys, P)}${sessionList(R, S, keys, P)}` : emptyPage(R, S, keys, P)
  return calendarYear(R, S, keys, P) + below
}
