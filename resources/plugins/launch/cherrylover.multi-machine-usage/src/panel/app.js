// ============================================================================
//  面板控制器：向 worker 要报表，按状态渲染；所有交互走 data-act 委托
//  面板只做展示和筛选，读文件、联网、开终端都在 worker 里
// ============================================================================
import { L, LANGS, langOf, useLang } from '../shared/i18n.js'
import { paint, resetTips, settle, watchTips } from './core/dom.js'
import { comboKeys, period } from './core/model.js'
import { shareData } from './share/card.js'
import { saveImage, sendToX } from './share/deliver.js'
import { leftText, newShare, nextLine, xLeft } from './share/dialog.js'
import { errorText, ISSUE_URL, issueUrl, openLink, REPO_URL, TABS } from './views/frame.js'
import { mainView } from './views/main.js'
import { settingsView } from './views/settings.js'

const host = globalThis.orca
const app = document.getElementById('app')
const PREFS = 'orca-usage-panel.prefs.v1'

const S = {
  // 时间段每次打开都从「今天」开始，不记忆；day 是 'YYYY-MM-DD'，calMonth 是月历正在看的 'YYYY-MM'，year 是年历正在看的年
  view: 'main', tab: 'overview', unit: 'tok', range: 'today', day: null, calOpen: false, calMonth: null, year: null,
  offDev: {}, offSrc: {}, srcOpen: false, kind: 'all', sortBy: 'use', sortDir: -1, more: false,
  sync: { syncing: false, machines: [], syncedAt: null }, showStrip: false, historyError: false,
  editing: null, priceDiff: null, priceStatus: null,
  reading: false, about: {}, update: null, linkFailed: '', // reading：插件刚启动，这一轮还没读完
  care: true, share: null, shareName: '', // share 不为空就是分享弹层开着
  lang: 'auto' // auto 跟随 Orca；worker 存着正本（状态栏也要用），本地记一份免得打开时闪一下
}
let R = null

async function rawRequest(name, input) {
  if (host && host.plugin && host.plugin.request) return host.plugin.request(name, input || {}, { timeoutMs: 120000 })
  if (globalThis.__PREVIEW__) return globalThis.__PREVIEW__(name, input)
  return Promise.reject(new Error(L.noOrca))
}

// 应答太大时 worker 会拆开（src/worker/rpc.mjs），这里拼回去
async function request(name, input) {
  const res = await rawRequest(name, input)
  if (res && res.__oup_json) return JSON.parse(res.__oup_json)
  if (!res || !res.__oup_rpc_id) return res
  let json = ''
  for (let i = 0; i < res.__oup_rpc_n; i++) json += (await rawRequest('usage.chunk', { id: res.__oup_rpc_id, i })).part
  return JSON.parse(json)
}

function loadPrefs() {
  try { const p = JSON.parse(localStorage.getItem(PREFS) || '{}'); S.kind = p.kind || S.kind; S.sortBy = p.sortBy === 'last' ? 'last' : 'use'; S.sortDir = p.sortDir === 1 ? 1 : -1; S.srcOpen = !!p.srcOpen; if (TABS.includes(p.tab)) S.tab = p.tab; if (LANGS.includes(p.lang)) S.lang = p.lang } catch { /* 隐私模式等 */ }
}
function savePrefs() {
  try { localStorage.setItem(PREFS, JSON.stringify({ kind: S.kind, sortBy: S.sortBy, sortDir: S.sortDir, srcOpen: S.srcOpen, tab: S.tab, lang: S.lang })) } catch { /* 忽略 */ }
}

const orcaLocale = () => (host && host.locale) || navigator.language

function render() {
  const lang = langOf(S.lang, orcaLocale())
  useLang(lang)
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  resetTips()
  paint(app, !R || !R.days.length ? `<div class="empty pad">${R ? L.nothing : L.loading}</div>` : S.view === 'settings' ? settingsView(R, S) : mainView(R, S))
  settle(app)
}

async function load() {
  try {
    const res = await request('usage.get', { locale: orcaLocale() })
    R = res.report || R // 刚启动时存着的数据还没读出来，是空的
    S.reading = res.fresh === false
    S.about = res.about || {}
    S.update = res.update || null
    S.unit = res.unit || S.unit
    S.lang = res.lang || S.lang
    S.care = res.care !== false
    S.historyError = !!res.historyError
    if (!S.share) S.shareName = res.shareName || ''
    S.sync.syncing = res.syncing
    S.sync.syncedAt = res.syncedAt
    if (R && !S.sync.machines.length) S.sync.machines = R.machines
  } catch (e) {
    paint(app, `<div class="empty pad">${L.loadFailed(errorText(String(e.message || e)))}</div>`)
    return
  }
  render()
}

async function loadPriceStatus() {
  try { S.priceStatus = await request('prices.status') } catch { S.priceStatus = null }
  render()
}

// ---------------------------------------------------------------- 交互 ----
const ACTIONS = {
  unit: (v) => { S.unit = v; request('unit.set', { unit: v }) },
  lang: (v) => { S.lang = v; request('lang.set', { lang: v }) },
  care: (v) => { S.care = v === 'on'; request('care.set', { on: S.care }) },
  tab: (v) => { S.tab = v; window.scrollTo(0, 0) },
  range: (v) => { S.range = v; S.day = null; S.more = false; S.calOpen = false },
  // 选某一天：月历、年历、趋势的柱子都走这里；点今天，或者再点一下已经选中的那天，就回到今天
  day: (v) => {
    if (v === R.today || (S.range === 'day' && S.day === v)) return ACTIONS.range('today')
    Object.assign(S, { range: 'day', day: v, calMonth: v.slice(0, 7), more: false, calOpen: false })
  },
  clearDay: () => ACTIONS.range('today'),
  year: (v) => { S.year = Number(v) },
  cal: () => { S.calOpen = !S.calOpen; if (!S.calMonth && R) S.calMonth = (S.day || R.days[R.days.length - 1]).slice(0, 7) },
  calMonth: (v) => {
    const [y, m] = S.calMonth.split('-').map(Number)
    const d = new Date(y, m - 1 + Number(v), 1)
    S.calMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  },
  kind: (v) => { S.kind = v; S.more = false },
  // 点当前这项反向；换一项从倒序开始（最多 / 最新在前）
  sort: (v) => { S.sortDir = S.sortBy === v ? -S.sortDir : -1; S.sortBy = v },
  dev: (v) => { S.offDev = { ...S.offDev, [v]: !S.offDev[v] } },
  src: (v) => { S.offSrc = { ...S.offSrc, [v]: !S.offSrc[v] } },
  backAll: () => { S.offDev = {}; S.offSrc = {} },
  srcOpen: () => { S.srcOpen = !S.srcOpen },
  more: () => { S.more = !S.more },
  view: (v) => { S.view = v; S.editing = null; if (v === 'settings') loadPriceStatus(); window.scrollTo(0, 0) },
  // ---- 分享 ----
  share: () => { S.share = newShare(S) },
  shareClose: () => { S.share = null },
  shareVeil: (v, el, ev) => { if (ev.target === el) S.share = null }, // 点到弹层外面
  shareKind: (v) => { S.share = newShare(S, v) },
  shareCost: () => { S.share = { ...S.share, cost: !S.share.cost, text: null, sent: null } },
  shareLine: () => { S.share = nextLine(R, shareData(R, comboKeys(R, S), period(R, S), S.share.kind), S.share) },
  shareX: () => deliver(sendToX),
  shareSave: () => deliver(saveImage),
  refresh: () => { if (S.sync.syncing) return; S.sync.syncing = true; S.showStrip = true; request('usage.refresh') },
  // 打不开时写出来的是 shown：反馈的地址不带预填的那一长串
  github: () => visit(REPO_URL),
  update: () => visit(S.update.url),
  feedback: () => visit(issueUrl(S.about), ISSUE_URL),
  closeStrip: () => { S.showStrip = false },
  include: async (v, el) => { await request('filter.set', { key: v, included: el.checked }); await load() },
  edit: (v) => { S.editing = v },
  closeEdit: () => { S.editing = null },
  saveEdit: async () => {
    const price = {}
    for (const input of app.querySelectorAll('.edit input[data-field]')) {
      const x = input.value.trim()
      price[input.dataset.field] = x === '' ? null : Number(x)
    }
    if (price.in === null || Number.isNaN(price.in)) return
    await request('prices.set', { model: S.editing, price })
    S.editing = null
    await load()
  },
  clearEdit: async () => { await request('prices.set', { model: S.editing, price: null }); S.editing = null; await load() },
  priceRefresh: async () => {
    S.priceDiff = { loading: true }
    render()
    try { S.priceDiff = await request('prices.refresh') } catch (e) { S.priceDiff = { rows: [], errors: { all: e.message } } }
    render()
  },
  priceApply: async () => { await request('prices.apply'); S.priceDiff = { applied: true }; await load(); loadPriceStatus() },
  priceDiscard: () => { request('prices.discard'); S.priceDiff = null }
}

async function visit(url, shown = url) { S.linkFailed = (await openLink(host, url)) ? '' : shown }

async function deliver(send) {
  const mine = (S.share = { ...S.share, busy: true, sent: null })
  render()
  const sent = await send({ R, S, keys: comboKeys(R, S), P: period(R, S), host, request })
  if (S.share && S.share.kind === mine.kind) S.share = { ...S.share, busy: false, sent }
}

// 边打字边记，不重画；名字停下来才存
let nameTimer = null
const INPUTS = {
  shareName: (v) => { S.shareName = v; clearTimeout(nameTimer); nameTimer = setTimeout(() => request('shareName.set', { name: v }), 400) },
  shareText: (v) => {
    S.share.text = v
    const left = document.getElementById('xleft')
    left.textContent = leftText(v)
    left.classList.toggle('warn', xLeft(v) < 0)
    app.querySelector('[data-act=shareX]').disabled = xLeft(v) < 0
  }
}
app.addEventListener('input', (ev) => { const fn = INPUTS[ev.target.dataset.input]; if (fn) fn(ev.target.value) })
app.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && S.share) { S.share = null; render() } })

app.addEventListener('click', async (ev) => {
  const el = ev.target.closest('[data-act]')
  if (!el || el.tagName === 'INPUT') return
  const fn = ACTIONS[el.dataset.act]
  if (!fn) return
  await fn(el.dataset.v, el, ev)
  savePrefs()
  render()
})

app.addEventListener('change', async (ev) => {
  const el = ev.target
  if (el.tagName !== 'INPUT' || !el.dataset.act) return
  await ACTIONS[el.dataset.act](el.dataset.v, el)
  render()
})

// ---------------------------------------------------------------- 推送 ----
if (host && host.plugin && host.plugin.on) {
  host.plugin.on('sync.progress', (p) => {
    S.sync.syncing = p.syncing
    S.sync.machines = p.machines
    if (!p.syncing) S.sync.syncedAt = Date.now()
    if (!R) load()
    render()
  })
  host.plugin.on('usage.changed', () => load())
}

loadPrefs()
watchTips(app)
render()
load()
