// ============================================================================
//  概览：结论 + 两个数 + 设备 + 相当于什么 + 关怀 → Token 构成 → 趋势 → 模型
//  Token 和费用总是并排；只有趋势图要选一个来画
// ============================================================================
import { L } from '../../shared/i18n.js'
import { dayLabel, dayWeek, esc, exactTok, exactUsd, fmtTok, fmtUsd, hm, pct, shortTok } from '../core/format.js'
import { tip } from '../core/dom.js'
import { baseline, care, headline, lastUse, topProject, worth } from '../core/insight.js'
import { bucketSplit, buckets, byMachine, kindTotals, modelLabel, modelRows, rangeText, shownMachines, total, unpricedModels } from '../core/model.js'
import { CARE_ART, careArt } from '../share/care.js'
import { goodArt } from '../share/goods.js'
import { picture } from '../share/shapes.js'
import { deviceBar, deviceTips, errorText, headRow, REFRESH, seg } from './frame.js'

const TOP_MODELS = 8
const PLOT_H = 120

export const spanName = (R, P) => L.spanName({ who: P.who, day: dayLabel(R.days[P.to]), n: P.len })

function periodTitle(R, P) {
  if (P.who === 'today') return L.until(hm(R.generatedAt))
  if (P.who === 'day') return dayWeek(R.days[P.to])
  if (P.who === 'all') return L.titleAll(dayLabel(R.days[0]))
  return `${spanName(R, P)} · ${rangeText(R, P.from, P.to)}`
}

const big = (v, fmt, id) => `<span class="num big" data-roll="${v}" data-fmt="${id}">${fmt(v)}</span>`

function machineRow(m, tok, usd, all, reading) {
  const note = `${m.local ? L.thisMachine : L.remote}${m.status === 'error' ? ` · ${L.stale}` : ''}`
  const text = tok ? fmtTok(tok) : reading ? L.reading : m.status === 'no-workspace' || !m.syncedAt ? L.unreadable : L.noUse
  return `<div class="drow"><i class="dot" style="background:${m.color}"></i><span class="cut">${esc(m.name)} <em>${note}</em></span><span class="num strong">${text}</span><span class="num soft">${tok ? fmtUsd(usd) : ''}</span><span class="num mut">${tok ? pct(tok, all) : ''}</span></div>`
}

const careCard = (c) => `<div class="care" data-key="care"><div class="care-art">${picture(CARE_ART[c.art].crop, careArt(c.art), 'preserveAspectRatio="xMidYMid slice"')}</div><div class="care-text"><b>${c.title}</b><span>${c.text}</span></div></div>`

function summary(R, S, keys, P, note) {
  const ms = shownMachines(R, S)
  const tok = total(R, keys, P.from, P.to, 'tok')
  const usd = total(R, keys, P.from, P.to, 'usd')
  const rows = ms.map((m) => ({ m, tok: byMachine(R, keys, m.id, P.from, P.to, 'tok'), usd: byMachine(R, keys, m.id, P.from, P.to, 'usd') }))
  const base = baseline(R, keys, P)
  const like = worth(usd)
  const top = topProject(R, keys, P)
  return `<section class="roomy-gap"><div class="lead"><div class="mut">${periodTitle(R, P)}</div><div class="say">${headline(R, keys, P)}</div>${top ? `<div class="soft">${esc(top)}</div>` : ''}</div>
    <div class="two"><div>${big(tok, fmtTok, 'tok')}<span class="mut">${L.token}</span></div><div>${big(usd, fmtUsd, 'usd')}<span class="mut">${L.listPrice}</span></div></div>
    ${base ? `<div class="mut num">${L.base({ who: P.who, n: P.len }, fmtTok(base))}</div>` : ''}
    <div class="list"><div class="split">${rows.filter((r) => r.tok).map((r) => `<div style="flex-grow:${r.tok};background:${r.m.color}"></div>`).join('')}</div>${rows.map((r) => machineRow(r.m, r.tok, r.usd, tok, S.reading)).join('')}</div>
    ${usd ? `<div class="worth">${picture('0 0 120 120', goodArt(like.i))}<div><span class="mut">${L.worthCap}</span><b>${like.text}</b></div></div>` : ''}
    ${note ? careCard(note) : ''}</section>`
}

// ---- 插件刚启动、这一轮还没读完：不说「没用」；一台都没读成的也不说 ----
const BAD = ['error', 'no-workspace']
export const readingPage = () => `<section class="blank"><span class="spin">${REFRESH}</span><span>${L.loading}</span></section>`
const failedPage = (bad) => `<section class="blank"><span>${L.nothingRead}</span>${bad.map((m) => `<span class="mut">${esc(m.name)} · ${m.status === 'error' ? errorText(m.error) : L.noWorkspace}</span>`).join('')}<button class="btn" data-act="refresh">${L.refreshUsage}</button></section>`

// ---- 整页空着：没用就不画空图表。是筛选造成的就说筛选，不说休息 ----
export function emptyPage(R, S, keys, P) {
  if (S.reading) return readingPage()
  const bad = P.to === R.days.length - 1 ? shownMachines(R, S) : []
  if (bad.length && bad.every((m) => BAD.includes(m.status))) return failedPage(bad)
  const note = care(R, S, keys, P)
  if (!note) return `<section class="blank"><span>${L.noMatch}</span><button class="btn" data-act="backAll">${L.backAll}</button></section>`
  const words = S.care ? `${picture('0 0 360 150', careArt(note.art))}<div class="blank-say"><b>${note.title}</b><span>${note.text}</span></div>` : `<div class="blank-say"><b>${note.title}</b></div>`
  return `<section class="rest">${words}<div class="row-b wrap"><span class="mut num">${esc(lastUse(R, keys, P))}</span><button class="btn" data-act="range" data-v="7">${L.see7}</button></div></section>`
}

// ---- Token 构成：同一批 Token，按数量和按费用看是两回事 ----
function mix(R, rows, tok, usd) {
  const { kinds, input, saved } = kindTotals(R, rows)
  const hover = (k) => tip(L.kinds4[k.id], `${fmtTok(k.tok)} · ${fmtUsd(k.usd)}`, [{ n: L.ofCount, v: pct(k.tok, tok) }, { n: L.ofCost, v: pct(k.usd, usd) }])
  const bar = (of) => `<div class="split tall">${kinds.filter((k) => of(k) > 0).map((k) => `<div class="kind-${k.id}" style="flex-grow:${of(k)}" ${hover(k)}></div>`).join('')}</div>`
  const line = (k) => `<div class="krow num"><i class="kind-${k.id}"></i><span>${L.kinds4[k.id]}</span><b>${fmtTok(k.tok)}</b><span class="mut">${pct(k.tok, tok)}</span><b>${fmtUsd(k.usd)}</b><span class="mut">${pct(k.usd, usd)}</span></div>`
  return `<section>${headRow(L.mix, `${L.cacheHit} <b class="num">${pct(kinds[0].tok, input)}</b>`)}
    <div class="mix"><span class="mut">${L.count}</span>${bar((k) => k.tok)}<span class="mut">${L.cost}</span>${bar((k) => k.usd)}</div>
    <div class="list">${kinds.map(line).join('')}</div>${saved >= 0.01 ? `<div class="soft small">${L.saved(`<b class="num good">${fmtUsd(saved)}</b>`)}</div>` : ''}</section>`
}

// ---- 趋势 ----
const STEPS = [1, 1.5, 2, 3, 4, 5, 6, 8, 10]
function ceiling(max) {
  const mag = 10 ** Math.floor(Math.log10(max))
  return STEPS.map((x) => x * mag).find((x) => x >= max * 0.999) || max
}

function bucketName(R, b) {
  if (b.hour !== undefined) return `${b.hour}:00–${b.hour + 1}:00`
  return b.from === b.to ? dayWeek(R.days[b.from]) : rangeText(R, b.from, b.to)
}

function bar(R, S, b, i, ctx) {
  const { ms, split, top, fmt, drill, n } = ctx
  const usd = S.unit === 'usd'
  const all = split[i].reduce((a, x) => a + x, 0)
  const rows = ms.map((m, j) => ({ c: m.color, n: m.name, v: fmt(split[i][j]), x: split[i][j] })).filter((r) => r.x > 0)
  const exact = usd ? exactUsd(all) : shortTok(all)
  const segs = ms.map((m, j) => `<span style="height:${split[i][j] ? Math.max(1, (split[i][j] / top) * PLOT_H).toFixed(1) : 0}px;background:${m.color};transition-delay:${Math.round((i * 240) / n)}ms"></span>`).join('')
  const act = drill ? `data-act="day" data-v="${R.days[b.from]}"` : ''
  return `<button class="bar" ${act} aria-label="${esc(`${bucketName(R, b)} ${fmt(all)}`)}" ${tip(bucketName(R, b), exact, usd || !all ? rows : [{ n: exactTok(all), v: '' }, ...rows], drill ? L.drill : '')}>${segs}</button>`
}

function axis(R, P, B) {
  if (P.single) return `<div class="xaxis even num">${[0, 6, 12, 18].map((h) => `<span>${h}</span>`).join('')}</div>`
  const at = [...new Set([0, Math.floor((B.length - 1) / 2), B.length - 1])]
  return `<div class="xaxis num">${at.map((i) => `<span>${dayLabel(R.days[B[i].from])}</span>`).join('')}</div>`
}

function trend(R, S, keys, P) {
  const usd = S.unit === 'usd'
  const ms = shownMachines(R, S)
  const B = buckets(R, P)
  const split = bucketSplit(R, keys, ms, B, S.unit)
  const top = ceiling(Math.max(...split.map((s) => s.reduce((a, x) => a + x, 0)), usd ? 0.01 : 1000))
  const drill = !P.single && B.every((b) => b.from === b.to)
  const fmt = usd ? fmtUsd : fmtTok
  const ctx = { ms, split, top, fmt, drill, n: B.length }
  return `<section><div class="row-b"><div><h2>${L.trend}</h2><div class="mut">${P.single ? L.byHour : drill ? L.byDay : L.byWeek}</div></div>${seg([['tok', L.token], ['usd', L.cost]], S.unit, 'unit')}</div>
    <div class="chart" data-key="chart-${P.single ? 'h' : S.range}"><div class="yaxis num"><span>${fmt(top)}</span><span>${fmt(top / 2)}</span><span>0</span></div>
      <div class="plot" style="gap:${B.length > 26 ? 2 : 3}px"><div class="grid g0"></div><div class="grid g1"></div>${B.map((b, i) => bar(R, S, b, i, ctx)).join('')}</div>
      <span></span>${axis(R, P, B)}</div></section>`
}

// ---- 模型 ----
function modelLine(R, S, m, ms, max, unpriced) {
  const usd = S.unit === 'usd'
  const of = (x) => (usd ? x.usd : x.tok)
  const money = unpriced.has(m.id) ? L.unpriced : fmtUsd(m.usd)
  const info = R.prices.find((x) => x.model === m.id)
  const prov = (R.providers.find((x) => x.id === (info && info.provider)) || {}).name || ''
  const source = R.labels[m.id] ? esc(prov) : `${esc(prov)} <em class="warn">${L.notInOrca}</em>`
  return `<div class="mrow" ${tip(modelLabel(R, m.id), `${fmtTok(m.tok)} · ${money}`, deviceTips(ms, m.dev, of, usd ? fmtUsd : fmtTok))}>
    <div class="row-b"><span class="cut strong">${esc(modelLabel(R, m.id))}</span><span class="num pair"><b>${usd ? money : fmtTok(m.tok)}</b><span class="soft">${usd ? fmtTok(m.tok) : money}</span></span></div>
    ${deviceBar(ms, m.dev, max, of)}<div class="row-b mut"><span>${source}</span><span class="num">${L.cacheHit} ${pct(m.v[2], m.v[0] + m.v[2] + m.v[3] + m.v[4])}</span></div></div>`
}

function models(R, S, rows) {
  const of = (x) => (S.unit === 'usd' ? x.usd : x.tok)
  const list = rows.filter((m) => m.tok > 0).sort((a, b) => of(b) - of(a) || b.tok - a.tok)
  const unpriced = unpricedModels(R)
  const missing = list.filter((m) => unpriced.has(m.id)).length
  const rest = list.slice(TOP_MODELS)
  const fmt = S.unit === 'usd' ? fmtUsd : fmtTok
  const max = list.length ? of(list[0]) || 1 : 1
  return `<section class="roomy-gap">${headRow(L.models, L.colorNote)}${list.slice(0, TOP_MODELS).map((m) => modelLine(R, S, m, shownMachines(R, S), max, unpriced)).join('')}
    ${rest.length ? `<div class="mut">${L.moreModels(rest.length, fmt(rest.reduce((s, m) => s + of(m), 0)))}</div>` : ''}${missing ? `<div class="mut warn">${L.unpricedNote(missing)}</div>` : ''}</section>`
}

export function overviewTab(R, S, keys, P) {
  const tok = total(R, keys, P.from, P.to, 'tok')
  if (!tok) return emptyPage(R, S, keys, P)
  const rows = modelRows(R, keys, P)
  return `${summary(R, S, keys, P, S.care ? care(R, S, keys, P) : null)}${mix(R, rows, tok, total(R, keys, P.from, P.to, 'usd'))}${trend(R, S, keys, P)}${models(R, S, rows)}`
}
