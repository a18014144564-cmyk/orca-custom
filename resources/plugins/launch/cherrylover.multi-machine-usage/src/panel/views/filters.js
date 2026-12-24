// ============================================================================
//  筛选区：时间段 / 选日期 / 设备 / 来源。概览、活动、分享都按这里的条件算
// ============================================================================
import { L } from '../../shared/i18n.js'
import { dayLabel, dayWeek, esc, fmtTok, fmtUsd } from '../core/format.js'
import { daily, level, total } from '../core/model.js'
import { CAL, CROSS, seg } from './frame.js'

function dayPicker(R, S, P) {
  const on = P.who === 'day'
  const clear = on ? `<button class="clear" data-act="clearDay" title="${L.clearDay}" aria-label="${L.clearDay}">${CROSS}</button>` : ''
  return `<div class="daychip${on ? ' on' : ''}"><button data-act="cal" aria-expanded="${!!S.calOpen}" aria-label="${L.pickDay}">${CAL}<span class="num${on ? '' : ' roomy'}">${on ? dayLabel(R.days[P.to]) : L.pickDay}</span></button>${clear}</div>`
}

function machineChips(R, S) {
  return R.machines.filter((m) => m.included).map((m) => {
    const off = !!S.offDev[m.id]
    return `<button class="chip${off ? ' off' : ''}" data-act="dev" data-v="${esc(m.id)}" aria-pressed="${!off}" title="${L.chipTip}"><i style="background:${off ? 'var(--off)' : m.color}"></i>${esc(m.name)}</button>`
  }).join('')
}

function sourceChips(R, S, P) {
  const rows = R.providers.filter((p) => p.included && p.status !== 'no-reader').map((p) => {
    const keys = Object.keys(R.combos).filter((k) => k.endsWith('|' + p.id) && R.machines.some((m) => m.included && !S.offDev[m.id] && k === `${m.id}|${p.id}`))
    const off = !!S.offSrc[p.id]
    return `<button class="chip${off ? ' off' : ''}" data-act="src" data-v="${esc(p.id)}" aria-pressed="${!off}" title="${L.chipTip}">${esc(p.name)}<span class="num mut">${fmtTok(total(R, keys, P.from, P.to, 'tok'))}</span></button>`
  }).join('')
  return `<div class="chips">${rows}</div><div class="foot">${L.providersFoot}</div>`
}

export function filterBar(R, S, P, keys) {
  const offSrc = R.providers.filter((p) => p.included && S.offSrc[p.id]).length
  const closed = R.machines.filter((m) => !m.local && !m.included).length
  const cur = P.who === 'day' ? null : P.who === 'today' ? 'today' : S.range
  return `<div class="filters"><div class="row-b">${seg([['today', L.today], ['7', L.ranges[7]], ['30', L.ranges[30]], ['all', L.ranges.all]], cur, 'range')}${dayPicker(R, S, P)}</div>
    ${S.calOpen ? calendar(R, S, P, keys) : ''}
    <div class="chips">${machineChips(R, S)}<button class="chip ghost" data-act="srcOpen" aria-expanded="${!!S.srcOpen}">${L.providersCap(offSrc)} <b class="turn">›</b></button></div>
    ${S.srcOpen ? sourceChips(R, S, P) : ''}
    ${closed ? `<button class="more" data-act="view" data-v="settings">${L.invite(closed)}</button>` : ''}</div>`
}

// ---- 选日期：月历，有用量的日子按当天总量深浅，带数字 ----
function calendar(R, S, P, keys) {
  const fmt = S.unit === 'usd' ? fmtUsd : fmtTok
  const last = R.days.length - 1
  const index = new Map(R.days.map((d, i) => [d, i]))
  const month = S.calMonth || R.days[last].slice(0, 7)
  const [y, m] = month.split('-').map(Number)
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const totals = daily(R, keys, S.unit)
  const max = Math.max(1e-9, ...totals)
  const day = (d) => {
    const id = `${month}-${String(d).padStart(2, '0')}`
    const i = index.get(id)
    if (i === undefined) return `<span class="cal-day none num">${d}</span>`
    const lv = level(totals[i], max)
    const cls = `${P.single && i === P.to ? ' sel' : ''}${i === last ? ' today' : ''}${lv >= 3 ? ' deep' : ''}`
    return `<button class="cal-day num heat${lv}${cls}" data-act="day" data-v="${id}" title="${dayWeek(id)} · ${fmt(totals[i])}"><span>${d}</span><em>${totals[i] > 0 ? fmt(totals[i]) : ''}</em></button>`
  }
  const cells = Array.from({ length: lead }, () => '<span></span>').concat(Array.from({ length: dim }, (_, i) => day(i + 1)))
  return `<div class="cal"><div class="row-b"><button class="icon small" data-act="calMonth" data-v="-1" ${month <= R.days[0].slice(0, 7) ? 'disabled' : ''} aria-label="${L.prevMonth}">‹</button>
    <b>${L.month(y, m)}</b><button class="icon small" data-act="calMonth" data-v="1" ${month >= R.days[last].slice(0, 7) ? 'disabled' : ''} aria-label="${L.nextMonth}">›</button></div>
    <div class="cal-grid cal-head">${L.calHead.map((w) => `<span>${w}</span>`).join('')}</div>
    <div class="cal-grid">${cells.join('')}</div><div class="foot">${L.calFoot}</div></div>`
}
