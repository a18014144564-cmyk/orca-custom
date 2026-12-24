// ============================================================================
//  设置视图「数据来源与价格」（右上角进入）：语言 → 关怀 → 设备 → Provider → 价格
// ============================================================================
import { L } from '../../shared/i18n.js'
import { dayLabel, esc, fmtTok, fmtUsd, hm, priceText, shortDate } from '../core/format.js'
import { modelLabel } from '../core/model.js'
import { errorText, feedbackLink, linkFailure, REFRESH, seg, syncRows } from './frame.js'

const FIELDS = ['in', 'out', 'cr', 'cw5', 'cw1h']

function language(S) {
  return `<section><div class="row-b"><div><b>${L.language}</b><div class="sub">${L.languageSub}</div></div>${seg([['auto', L.langAuto], ['zh', '中文'], ['en', 'English']], S.lang, 'lang')}</div></section>`
}

const careSwitch = (S) => `<section><div class="row-b"><div><b>${L.careSetting}</b><div class="sub">${L.careSettingSub}</div></div>${seg([['on', L.careOn], ['off', L.careOff]], S.care ? 'on' : 'off', 'care')}</div></section>`

// 价格来源：官网 / 公开价格表 / 内置快照 / 手动；label 是网站名或日期
const PUBLIC = ['litellm', 'modelsdev']
function source({ src, label }) {
  if (src === 'manual') return L.manual
  if (src === 'snapshot') return L.snapshot(esc(label))
  return (PUBLIC.includes(src) ? L.publicList : L.official)(esc(label))
}

function devices(R, S) {
  const syncing = S.sync.syncing
  const live = new Map((S.sync.machines || []).map((m) => [m.id, m]))
  const rows = R.machines.map((m) => {
    const x = live.get(m.id) || m
    const state = !m.included ? (m.local ? L.notCounted : L.off) : x.status === 'syncing' ? L.reading : x.status === 'error' ? L.connectFailed : x.status === 'no-workspace' ? L.noWorkspaceShort : x.syncedAt ? L.syncedShort(hm(x.syncedAt)) : L.notRead
    const warn = m.included && (x.status === 'error' || x.status === 'no-workspace')
    return `<label class="setrow"><i style="background:${m.included ? m.color : 'var(--off)'}"></i>
      <span class="grow"><span>${esc(m.name)}</span><em>${m.local ? L.thisMachine : L.remote}${m.included && x.error && x.status === 'error' ? ' · ' + errorText(x.error) : ''}</em></span>
      <span class="num ${warn ? 'warn' : 'muted'}">${state}</span><input type="checkbox" data-act="include" data-v="m:${esc(m.id)}" ${m.included ? 'checked' : ''} aria-label="${(m.local ? L.include : L.turnOn)(esc(m.name))}"></label>`
  }).join('')
  return `<section><div class="row-b"><div><b>${L.machines}</b><div class="sub">${L.machinesSub(syncing ? L.readingNow : L.lastRefresh(hm(S.sync.syncedAt || R.generatedAt)))}</div></div>
    <button class="btn" data-act="refresh"><span class="${syncing ? 'spin' : ''}">${REFRESH}</span>${syncing ? L.refreshingBtn : L.refreshUsage}</button></div>${rows}
    <div class="foot">${L.machinesFoot('<span class="mono">~/.cache/orca-usage-panel/</span>')}</div>
    <div class="foot${S.historyError ? ' warn' : ''}">${S.historyError ? L.historyFailed : L.historySince(dayLabel(R.days[0]))}</div></section>`
}

function providers(R) {
  const mach = new Map(R.machines.map((m) => [m.id, m.name]))
  const last = R.days.length - 1
  const rows = R.providers.map((p) => {
    let tok = 0
    for (const [k, c] of Object.entries(R.combos)) if (k.endsWith('|' + p.id)) for (let i = Math.max(0, last - 29); i <= last; i++) tok += c.tok[i]
    const state = p.status === 'no-reader' ? `<span class="warn">${L.noReader}</span>` : L.in30(fmtTok(tok))
    const models = p.models.map((m) => esc(modelLabel(R, m))).join(' · ') || '—'
    return `<div class="prov"><label class="row-b"><span><input type="checkbox" data-act="include" data-v="p:${esc(p.id)}" ${p.included ? 'checked' : ''}> ${esc(p.name)} <em class="mono">${esc(p.id)}</em></span><span class="num">${state}</span></label>
      <div class="sub">${p.machines.map((id) => esc(mach.get(id) || id)).join(' · ')} · ${p.last > 1 ? L.updatedOn(shortDate(p.last)) : L.orcaSessions(p.orcaSessions)}</div>${p.status === 'no-reader' ? '' : `<div class="sub">${models}</div>`}</div>`
  }).join('')
  return `<section><div class="row-b"><b>${L.providers}</b><span class="muted">${L.providersSub}</span></div>${rows}
    <div class="foot">${L.providersSetFoot}</div></section>`
}

function priceRow(R, r) {
  const p = r.price
  const label = esc(r.label || r.model)
  const src = !p ? `<span class="warn">${L.noPrice}</span>`
    : p.src === 'manual' ? `<span class="manual">${L.manual}</span>`
      : p.via ? `<span class="warn">${L.borrowed(source(p), esc(p.via))}</span>` : `<span class="muted">${source(p)}</span>`
  const cw = p ? (p.cw5 !== null && p.cw5 !== undefined ? `${priceText(p.cw5)} / ${priceText(p.cw1h)}` : '—') : '—'
  return `<tr><td><div>${label}</div><div class="sub">${src}</div></td><td class="num">${p ? priceText(p.in) : '—'}</td><td class="num">${p ? priceText(p.out) : '—'}</td>
    <td class="num">${p ? priceText(p.cr) : '—'}</td><td class="num">${cw}</td><td><button class="pen" data-act="edit" data-v="${esc(r.model)}" aria-label="${L.editPrice(label)}">✎</button></td></tr>`
}

function editForm(R, S) {
  const r = R.prices.find((x) => x.model === S.editing)
  if (!r) return ''
  const p = r.price || {}
  const input = (k) => `<label><span>${L.kinds5[k]}</span><input class="num" data-field="${k}" inputmode="decimal" value="${p[k] ?? ''}"></label>`
  return `<div class="edit"><b>${L.editTitle(esc(r.label || r.model))}</b><div class="sub">${L.editSub}</div>
    <div class="fields">${FIELDS.map(input).join('')}</div>
    <div class="actions"><button class="btn primary" data-act="saveEdit">${L.save}</button>${p.src === 'manual' ? `<button class="btn" data-act="clearEdit">${L.resetPrice}</button>` : ''}<button class="btn" data-act="closeEdit">${L.cancel}</button></div></div>`
}

function diff(S) {
  const d = S.priceDiff
  if (!d) return ''
  if (d.loading) return `<div class="diff">${L.pulling}</div>`
  if (d.applied) return `<div class="diff good">${L.applied}</div>`
  const errs = Object.entries(d.errors || {}).map(([k, e]) => `${k}: ${esc(e)}`).join(', ')
  if (!d.rows.length) return `<div class="diff">${L.noChange}${errs ? `<div class="sub warn">${L.pullErrors(errs)}</div>` : ''}<button class="btn" data-act="priceDiscard">${L.ok}</button></div>`
  return `<div class="diff"><b>${L.changes(d.rows.length)}</b>${d.rows.map((r) => `<div class="row-b"><span>${esc(r.model)} ${L.kinds5[r.field]}</span><span class="num">${priceText(r.from)} → ${priceText(r.to)} <em>${source(r)}</em></span></div>`).join('')}
    ${errs ? `<div class="sub warn">${L.pullErrors(errs)}</div>` : ''}<div class="actions"><button class="btn primary" data-act="priceApply">${L.apply}</button><button class="btn" data-act="priceDiscard">${L.ignore}</button></div></div>`
}

function prices(R, S) {
  const last = R.days.length - 1
  let usd = 0
  for (const c of Object.values(R.combos)) for (let i = Math.max(0, last - 29); i <= last; i++) usd += c.usd[i]
  const unpriced = R.prices.filter((r) => !r.price).length
  return `<section><div class="row-b"><div><b>${L.prices}</b><div class="sub">${S.priceStatus ? L.fetched(S.priceStatus.fetchedAt && hm(S.priceStatus.fetchedAt)) : ''}</div></div>
    <button class="btn" data-act="priceRefresh">${REFRESH}${L.refreshPrices}</button></div>
    <div class="big small"><span class="num">≈ ${fmtUsd(usd)}</span><span class="muted">${L.estimate30(unpriced)}</span></div>
    ${diff(S)}${editForm(R, S)}
    <table class="prices"><thead><tr><th>${L.model}</th><th>${L.kinds5.in}</th><th>${L.kinds5.out}</th><th>${L.kinds5.cr}</th><th>${L.cacheWrite}</th><th></th></tr></thead><tbody>${R.prices.map((r) => priceRow(R, r)).join('')}</tbody></table>
    <div class="foot">${L.pricesFoot}</div></section>`
}

export function settingsView(R, S) {
  return `<header class="top"><div class="back"><button class="icon" data-act="view" data-v="main" aria-label="${L.back}">‹</button><div><div class="title">${L.settings}</div><div class="sub">${L.settingsSub}</div></div></div><div class="tools">${feedbackLink()}</div></header>
    ${linkFailure(S)}
    ${S.sync.syncing ? `<div class="strip">${syncRows(R, S)}</div>` : ''}${language(S)}${careSwitch(S)}${devices(R, S)}${providers(R)}${prices(R, S)}`
}
