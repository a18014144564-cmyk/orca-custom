// ============================================================================
//  Worker 组合根：唯一同时认识 Orca 和采集/报表的文件
//
//    发现设备 → 本机直接采集 / 远程经 Orca 终端采集 → 按天的数字并进历史，摘要存一份（连不上时用上次的）
//      → 按价格表算费用 → 面板请求时给数据集，状态栏显示今天的量
//
//  触发：启动时一次、之后每 15 分钟一次、面板点刷新、本机 agent 跑完一轮（只刷本机）
//
//  远程设备默认关闭：用户在设置里逐台勾选之前，不会在那台机器上开终端、写文件或运行任何东西
// ============================================================================
import { readFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { LANGS, WORDS, langOf } from '../shared/i18n.js'
import { collect } from '../collect/main.mjs'
import { cliRun } from '../collect/orca-cli.mjs'
import { cliTransport, collectRemote, firstWorktree } from './channel.mjs'
import { createClipboard } from './clipboard.mjs'
import { createHistory } from './history.mjs'
import { discoverMachines, localMachine } from './machines.mjs'
import { createPriceBook } from './prices.mjs'
import { mergeQuota } from './quota-history.mjs'
import { buildReport, providerName } from './report.mjs'
import { createPacker } from './rpc.mjs'
import { storage } from './storage.mjs'
import { createUpdates, latestTag } from './updates.mjs'

const SYNC_MS = 15 * 60 * 1000
const AGENT_SETTLE_MS = 5000
const STATUS_ID = 'today'
const NAME_MAX = 24

let worker = null

export default function activate(orca) {
  worker = start(orca)
}

// 默认依赖：本机直接采集；远程环境经 Orca CLI 开终端。测试时换成假的
const DEFAULTS = {
  discover: () => discoverMachines(),
  orcaVersion: async () => (await cliRun(['status'])).runtime.appVersion,
  latestTag: () => latestTag(),
  collectLocal: (tz) => collect({ tz }),
  async collectEnv(envId, tz) {
    const wt = await firstWorktree(envId)
    if (!wt) { const e = new Error('no-workspace'); e.code = 'no-workspace'; throw e }
    return collectRemote(cliTransport(envId, wt), { tz })
  }
}

export async function deactivate() {
  await (worker && worker.stop())
  worker = null
}

export function start(orca, deps = DEFAULTS) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const store = storage(orca)
  const prices = createPriceBook(store, { log: (m) => orca.log(m) })
  const history = createHistory(store)
  const updates = createUpdates(store, { current: ABOUT.plugin, latest: deps.latestTag, now: deps.now, log: (m) => orca.log(m) })
  const state = { machines: [], syncing: false, syncedAt: null, timer: null, agentTimer: null, stopped: false, queued: new Set(), historyError: false, ready: false, fresh: false, orcaVersion: '' } // ready：存着的数据读出来了；fresh：这次启动后各设备都读过一轮（成不成都算）

  // ---------------------------------------------------------------- 同步 ----
  async function loadMachines() {
    const saved = (await store.get('machines')) || {}
    let found
    try { found = await deps.discover() } catch (e) {
      // 问不到 Orca 的环境列表：沿用已知的设备，别把它们存下的数据丢掉
      orca.log(`Couldn't list Orca environments: ${e.message}`)
      found = state.machines.length ? state.machines : remembered(saved)
    }
    const old = new Map(state.machines.map((m) => [m.id, m]))
    state.machines = found.map((m) => ({ ...(saved[m.id] || {}), ...(old.get(m.id) || {}), ...m, status: (old.get(m.id) || {}).status || 'idle' }))
  }

  // 不计入的设备 { 'm:<id>' | 'p:<id>': true }。
  // 远程设备反过来记：只有 remotes 里明确开启过的才计入，旧版本留下的、新配对的一律是关
  async function excludedNow() {
    const excluded = { ...((await store.get('excluded')) || {}) }
    const remotes = (await store.get('remotes')) || {}
    for (const m of state.machines) {
      if (m.kind === 'local') continue
      if (remotes[m.id]) delete excluded[`m:${m.id}`]
      else excluded[`m:${m.id}`] = true
    }
    return excluded
  }

  // 按天的数字进历史（合并，只增不减），machines 里只留最近一次的摘要。历史没写成时数字先留在摘要里
  async function persist() {
    const saved = {}
    let quota = (await store.get('quota')) || {}
    for (const m of state.machines) {
      if (!m.summary) { saved[m.id] = { name: m.name }; continue } // 没读到过的也记个名字：下次启动时设备的顺序和颜色不变
      const kept = await keepHistory(m)
      saved[m.id] = { summary: kept ? { ...m.summary, cells: [], projects: [] } : m.summary, syncedAt: m.syncedAt, name: m.name }
      quota = mergeQuota(quota, m.id, m.summary.quota)
    }
    await store.set('machines', saved)
    await store.set('quota', quota)
  }

  async function keepHistory(m) {
    try { await history.save(m.id, m.summary); state.historyError = false; return true } catch (e) {
      state.historyError = true
      orca.log(`Couldn't save the history of ${m.name || m.id}: ${e.message}`)
      return false
    }
  }

  // 启动时先把存着的设备和历史摆出来，不等 Orca 的环境列表。旧版本的数字还在摘要里：第一次同步会换掉摘要，所以先搬进历史
  async function restore() {
    const saved = (await store.get('machines')) || {}
    state.machines = remembered(saved).map((m) => ({ ...saved[m.id], ...m, status: 'idle' }))
    await adoptOld()
  }

  async function adoptOld() {
    await history.load().catch((e) => orca.log(`History unavailable: ${e.message}`))
    if (state.machines.some((m) => m.summary && m.summary.cells.length)) await persist()
  }

  // 每台设备：历史 ∪ 这次读到的
  const withRows = () => state.machines.map((m) => (m.summary ? { ...m, rows: history.rows(m.id, m.summary) } : m))

  async function syncOne(m) {
    m.status = 'syncing'
    progress()
    try {
      m.summary = m.kind === 'local' ? await deps.collectLocal(tz) : await deps.collectEnv(m.envId, tz)
      m.syncedAt = Date.now()
      m.status = 'ok'
      m.error = null
    } catch (e) {
      m.status = e.code === 'no-workspace' ? 'no-workspace' : 'error'
      m.error = e.message
      orca.log(`${m.name || m.id}: sync failed: ${e.message}`)
    }
    progress()
  }

  async function sync({ only } = {}) {
    if (state.syncing) { if (only) state.queued.add(only); return false }
    state.syncing = true
    try {
      if (!only) await loadMachines()
      const excluded = await excludedNow()
      const targets = state.machines.filter((m) => (!only || m.id === only) && !excluded[`m:${m.id}`])
      await Promise.all(targets.map(syncOne))
      state.syncedAt = Date.now()
      await persist()
      if (!only) firstRound()
      await autoPrices()
      orca.panels.post('usage.changed', { at: state.syncedAt })
      await statusBar()
    } catch (e) {
      orca.log(`Sync failed: ${e.message}`)
      if (!only) firstRound()
    } finally {
      state.syncing = false
      progress()
    }
    // 同步途中新开启的设备，接着读
    const [next] = state.queued
    if (next && !state.stopped) { state.queued.delete(next); await sync({ only: next }) }
    return true
  }

  // 第一轮读完就告诉面板，不等价格表；读失败也算读完，面板才不会一直停在「正在读取」
  function firstRound() {
    if (state.fresh) return
    state.fresh = true
    try { orca.panels.post('usage.changed', { at: Date.now() }) } catch { /* 没有打开的面板 */ }
  }

  function progress() {
    try {
      orca.panels.post('sync.progress', { syncing: state.syncing, machines: state.machines.map(({ id, name, kind, status, error, syncedAt }) => ({ id, name, kind, status, error, syncedAt })) })
    } catch { /* 没有打开的面板 */ }
  }

  async function autoPrices() {
    try { if (await prices.autoRefresh(modelsInUse())) orca.log('Prices updated') } catch (e) { orca.log(`Price update failed: ${e.message}`) }
  }

  function modelsInUse() {
    const set = new Set()
    for (const m of withRows()) if (m.rows) for (const c of m.rows.cells) set.add(c[3])
    return [...set]
  }

  // ---------------------------------------------------------------- 报表 ----
  async function report() {
    return buildReport({ machines: withRows(), price: await prices.resolver(), tz, excluded: await excludedNow(), quotaPast: (await store.get('quota')) || {} })
  }

  // 界面语言：worker 自己问不到 Orca 的语言，由面板打开时报上来；还没打开过就先用系统的
  const lang = async () => langOf(await store.get('lang'), (await store.get('locale')) || Intl.DateTimeFormat().resolvedOptions().locale)

  async function statusBar() {
    try {
      const W = WORDS[await lang()]
      const r = await report()
      const unit = (await store.get('unit')) || 'tok'
      const last = r.days.length - 1
      const per = r.machines.filter((m) => m.included).map((m) => {
        let tok = 0, usd = 0
        for (const [k, c] of Object.entries(r.combos)) if (k.startsWith(m.id + '|')) { tok += c.tok[last]; usd += c.usd[last] }
        return { name: m.name, tok, usd, status: m.status }
      })
      const tok = per.reduce((a, x) => a + x.tok, 0)
      const usd = per.reduce((a, x) => a + x.usd, 0)
      if (!tok && !state.fresh) return // 还没读完，别先报一个 0
      const lines = per.sort((a, b) => b.tok - a.tok).map((x) => `${x.name}  ${short(x.tok)}${tok ? `  ${Math.round((x.tok / tok) * 100)}%` : ''}${x.status === 'error' ? `  ${W.barStale}` : ''}`)
      await orca.host.call('statusBar.update', {
        id: STATUS_ID,
        text: W.barToday(unit === 'usd' ? `≈$${Math.round(usd)}` : short(tok)),
        tone: per.some((x) => x.status === 'error') ? 'warning' : 'neutral',
        tooltip: [W.barTip(short(tok), `$${usd.toFixed(2)}`), ...lines].join('\n')
      })
    } catch (e) {
      orca.log(`Status bar update failed: ${e.message}`)
    }
  }

  // ---------------------------------------------------------------- 面板 ----
  const { pack, chunk } = createPacker()
  orca.panels.handle('usage.chunk', async (input) => chunk(input))
  orca.panels.handle('usage.get', async (input) => {
    const { locale } = input || {} // 命令行调用时是 null
    if (typeof locale === 'string' && locale !== (await store.get('locale'))) { await store.set('locale', locale); statusBar() }
    return pack({
      report: state.ready ? await report() : null, fresh: state.fresh, about: { ...ABOUT, orca: state.orcaVersion }, update: await updates.found(), syncing: state.syncing, syncedAt: state.syncedAt, historyError: state.historyError,
      unit: (await store.get('unit')) || 'tok', lang: (await store.get('lang')) || 'auto', care: (await store.get('care')) !== false, shareName: (await store.get('shareName')) ?? userName()
    })
  })
  orca.panels.handle('lang.set', async ({ lang }) => { await store.set('lang', LANGS.includes(lang) ? lang : 'auto'); statusBar(); orca.panels.post('usage.changed', { at: Date.now() }); return { ok: true } })
  orca.panels.handle('care.set', async ({ on }) => { await store.set('care', on !== false); return { ok: true } })
  // 分享图上的名字：没改过就是电脑的用户名；清空也是一种选择，存空字符串
  orca.panels.handle('shareName.set', async ({ name }) => { await store.set('shareName', String(name ?? '').slice(0, NAME_MAX)); return { ok: true } })
  orca.panels.handle('clipboard.image', deps.clipboard || createClipboard())
  orca.panels.handle('usage.refresh', async () => { sync(); return { started: true } })
  orca.panels.handle('unit.set', async ({ unit }) => { await store.set('unit', unit === 'usd' ? 'usd' : 'tok'); statusBar(); return { ok: true } })
  orca.panels.handle('filter.set', async ({ key, included }) => {
    const remote = key.startsWith('m:env:')
    const name = remote ? 'remotes' : 'excluded'
    const id = remote ? key.slice(2) : key
    const set = (await store.get(name)) || {}
    if (included === remote) set[id] = true
    else delete set[id]
    await store.set(name, set)
    // 刚开启的远程设备马上读一次，不等下一轮
    if (remote && included) sync({ only: id })
    statusBar()
    return { ok: true }
  })
  orca.panels.handle('prices.status', async () => pack({ ...(await prices.status()), rows: (await report()).prices }))
  orca.panels.handle('prices.refresh', async () => prices.refresh(modelsInUse()))
  orca.panels.handle('prices.apply', async () => { await prices.apply(); statusBar(); orca.panels.post('usage.changed', { at: Date.now() }); return { ok: true } })
  orca.panels.handle('prices.discard', async () => { prices.discard(); return { ok: true } })
  orca.panels.handle('prices.set', async ({ model, price }) => { await prices.setManual(model, price || null); statusBar(); orca.panels.post('usage.changed', { at: Date.now() }); return { ok: true } })

  // ---------------------------------------------------------------- 事件 ----
  try {
    orca.events.on('agent.status.changed', (e) => {
      if (state.stopped || !(e && (e.state === 'done' || (e.mainAgent && e.mainAgent.state === 'done')))) return
      clearTimeout(state.agentTimer)
      state.agentTimer = setTimeout(() => sync({ only: 'local' }), AGENT_SETTLE_MS)
    })
  } catch (e) { orca.log(`Agent events unavailable: ${e.message}`) }

  // 到没到 6 小时由 updates 自己看；跟着同步的节拍问，电脑睡醒后也会很快补上
  async function checkUpdate() {
    if (!deps.latestTag) return
    try { if (await updates.check()) orca.panels.post('usage.changed', { at: Date.now() }) } catch (e) { orca.log(`Update check failed: ${e.message}`) }
  }

  const tick = async () => {
    checkUpdate() // 不等它：查得慢或查不到都不影响用量
    await sync()
    if (!state.stopped) state.timer = setTimeout(tick, SYNC_MS)
  }
  ;(async () => {
    await restore().catch((e) => orca.log(`Couldn't read saved data: ${e.message}`))
    state.ready = true
    progress() // 面板收到就来取存着的数据
    await statusBar()
    tick()
    if (deps.orcaVersion) state.orcaVersion = await deps.orcaVersion().then((v) => String(v || ''), () => '')
  })()

  return {
    async stop() {
      state.stopped = true
      clearTimeout(state.timer)
      clearTimeout(state.agentTimer)
    }
  }
}

// 反馈里预填的：只有插件、Orca 的版本和系统类型
const ABOUT = { plugin: manifestVersion(), os: { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform] || process.platform }
function manifestVersion() {
  try { return JSON.parse(readFileSync(new URL('../../orca-plugin.json', import.meta.url), 'utf8')).version } catch { return '' }
}

const userName = () => { try { return userInfo().username.slice(0, NAME_MAX) } catch { return '' } }
const remembered = (saved) => [localMachine(), ...Object.entries(saved).filter(([id]) => id.startsWith('env:')).map(([id, m]) => ({ id, name: m.name, kind: 'remote', envId: id.slice(4) }))]

function short(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 1 : 2).replace(/\.?0+$/, '')}B`
  if (n >= 1e6) return `${n >= 1e8 ? Math.round(n / 1e6) : (n / 1e6).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`
  return String(Math.round(n))
}

export { providerName }
