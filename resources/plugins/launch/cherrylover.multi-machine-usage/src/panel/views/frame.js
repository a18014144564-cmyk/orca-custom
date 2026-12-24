// ============================================================================
//  外壳：顶栏 → 页签 → 刷新进度，和几个到处都用的小零件
// ============================================================================
import { L } from '../../shared/i18n.js'
import { esc, hm } from '../core/format.js'
import { comboKeys, total } from '../core/model.js'

const icon = (size, body, w = 2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" aria-hidden="true">${body}</svg>`
const GEAR = icon(15, '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>')
const SHARE = icon(15, '<path d="M12 15V3M7 8l5-5 5 5M5 13v7h14v-7"/>')
const GITHUB = '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>'
export const CAL = icon(13, '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>')
export const CROSS = icon(12, '<path d="M5 5l14 14M19 5L5 19"/>', 2.5)
export const REFRESH = icon(15, '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>')

export const seg = (items, cur, act) => `<div class="seg">${items.map(([v, l]) => `<button data-act="${act}" data-v="${v}" aria-pressed="${cur === v}" class="${cur === v ? 'on' : ''}">${l}</button>`).join('')}</div>`
export const headRow = (title, note = '') => `<div class="row-b"><h2>${title}</h2><span class="mut">${note}</span></div>`

// 按设备分段的横条：颜色只代表设备
export function deviceBar(machines, dev, max, of) {
  const parts = machines.map((m) => [m, dev[m.id] ? of(dev[m.id]) : 0]).filter(([, v]) => v > 0)
  return `<div class="meter">${parts.map(([m, v]) => `<div class="grow-x" style="width:${((v / max) * 100).toFixed(2)}%;background:${m.color}"></div>`).join('')}</div>`
}

// 悬停详情里的设备明细
export const deviceTips = (machines, dev, of, fmt) => machines.filter((m) => dev[m.id] && of(dev[m.id]) > 0).map((m) => ({ c: m.color, n: m.name, v: fmt(of(dev[m.id])) }))

export function header(R, S) {
  const syncing = S.sync.syncing
  const sub = syncing ? L.refreshing : L.headline(R.machines.filter((m) => m.included).length, hm(S.sync.syncedAt || R.generatedAt))
  const last = R.days.length - 1
  const wait = S.reading && !total(R, comboKeys(R, S), last, last, 'tok') // 今天的还没读出来，先不分享 0
  return `<header class="top"><div><div class="title">${L.usage}</div><div class="sub">${sub}</div></div>
    <div class="tools"><button class="icon" data-act="github" title="${L.githubTip}" aria-label="${L.githubTip}">${GITHUB}</button>
    <button class="icon" data-act="share"${wait ? ' disabled' : ''} title="${L.share.title}" aria-label="${L.share.title}">${SHARE}</button>
    <button class="icon${syncing ? ' busy' : ''}" data-act="refresh" title="${L.refreshTip}" aria-label="${L.refreshUsage}"><span class="${syncing ? 'spin' : ''}">${REFRESH}</span></button>
    <button class="icon" data-act="view" data-v="settings" title="${L.settings}" aria-label="${L.settings}">${GEAR}</button></div></header>`
}

// ---- 反馈：在系统浏览器里打开 GitHub 的新 issue。预填的只有版本和系统，发不发、写什么都在网页上由用户决定 ----
export const REPO_URL = 'https://github.com/CherryLover/orca-usage-panel'
export const ISSUE_URL = `${REPO_URL}/issues/new`
export function issueUrl({ plugin, orca, os } = {}) {
  const env = [plugin && `Multi-Machine Usage ${plugin}`, orca && `Orca ${orca}`, os].filter(Boolean).join(' · ')
  return `${ISSUE_URL}?body=${encodeURIComponent(L.feedback.body(env))}`
}

// Orca 第一次会问要不要打开 github.com；用户点了取消不算失败
export async function openLink(host, url) {
  try { const r = await host.shell.openExternal(url); return r.opened === true || r.reason === 'cancelled' } catch { return false }
}

export const feedbackLink = () => `<button class="feedback" data-act="feedback" title="${L.feedback.tip}">${L.feedback.button} ↗</button>`
// 浏览器没打开：把地址写出来
export const linkFailure = (S) => (S.linkFailed ? `<div class="foot note warn">${L.linkFailed(`<span class="mono">${esc(S.linkFailed)}</span>`)}</div>` : '')
export const updateRow = (S) => (S.update ? `<div class="update"><span>${L.update.found(`<b>${esc(S.update.version)}</b>`)}</span><button data-act="update">${L.update.open} ↗</button></div>` : '')

export const TABS = ['overview', 'activity', 'quota']
export const tabBar = (S) => `<div class="tabs" role="tablist">${TABS.map((t) => `<button role="tab" data-act="tab" data-v="${t}" aria-selected="${S.tab === t}">${L.tabs[t]}</button>`).join('')}</div>`

// worker 报的错误是代号（no-node、timeout…），认识的翻成当前语言，其余原样显示
export const errorText = (e) => esc(L.errors[e] || e || '')

export function syncRows(R, S) {
  const live = new Map((S.sync.machines || []).map((m) => [m.id, m]))
  return R.machines.filter((m) => m.included).map((m) => {
    const x = live.get(m.id) || m
    const st = x.status
    const text = st === 'syncing' ? L.reading : st === 'ok' ? L.syncedAt(hm(x.syncedAt)) : st === 'error' ? L.offline(errorText(x.error)) : st === 'no-workspace' ? L.noWorkspace : L.queued
    const cls = st === 'error' || st === 'no-workspace' ? 'warn' : st === 'ok' ? 'good' : ''
    return `<div class="srow"><i style="background:${m.color}"></i><span>${esc(m.name)} <em>${m.local ? L.thisMachine : L.viaOrca}</em></span><span class="num ${cls}">${text}</span></div>`
  }).join('')
}

export function syncStrip(R, S) {
  if (!S.sync.syncing && !S.showStrip) return ''
  const done = !S.sync.syncing
  const on = new Set(R.machines.filter((m) => m.included).map((m) => m.id))
  const ms = (S.sync.machines || []).filter((m) => on.has(m.id))
  const bad = ms.filter((m) => m.status === 'error' || m.status === 'no-workspace').length
  const title = done ? L.syncDone(ms.length - bad, bad) : L.syncRunning
  return `<div class="strip" data-key="strip"><div class="strip-head"><b>${title}</b>${done ? `<button data-act="closeStrip">${L.close}</button>` : ''}</div>${syncRows(R, S)}</div>`
}
