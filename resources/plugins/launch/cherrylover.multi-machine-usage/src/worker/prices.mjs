// ============================================================================
//  价格表：手动改价 > 官方价格页 > LiteLLM / models.dev > 内置快照
//
//  - 每天自动拉一次并直接生效；面板里点「刷新价格」先给出差异，勾选后才生效
//  - 找不到同名的，按「最长前缀」套用同系列价格（gemini-4-hydrogen-tiered-high → gemini-4-hydrogen），标黄
//  - 价格存在 orca.storage：prices.fetched（拉到的表）/ prices.manual（手动改的）
// ============================================================================
import { SOURCES, parseAnthropic, parseDeepSeek, parseGoogle, parseLiteLLM, parseModelsDev, parseOpenAI } from './price-sources.mjs'
import { SNAPSHOT, SNAPSHOT_DATE } from './price-snapshot.mjs'

const ORDER = ['anthropic', 'openai', 'google', 'deepseek', 'litellm', 'modelsdev']
const DAY = 24 * 3600 * 1000

// 模型 id 规整：去掉 "anthropic/" 前缀、日期后缀、[1m] 之类的标记
export function normalize(id) {
  return String(id || '').toLowerCase().split('/').pop().replace(/\[.*?\]/g, '').replace(/-\d{8}$/, '').trim()
}

// 精确命中 → 最长前缀（只在 "-" 边界上切；单个词不算系列名，公开表里有叫 auto 的，价格是 0）
function match(table, model) {
  if (!table) return null
  if (table[model]) return { id: model, p: table[model], exact: true }
  let best = null
  for (const id of Object.keys(table)) if (id.includes('-') && model.startsWith(id + '-') && (!best || id.length > best.length)) best = id
  return best ? { id: best, p: table[best], exact: false } : null
}

export function createPriceBook(store, { fetch = globalThis.fetch, now = Date.now, log = () => {} } = {}) {
  let fetched = null // { at, tables: { anthropic, openai, … } }
  let manual = null // { model: {in,out,cr,cw5,cw1h} }
  let pending = null // 刷新得到、还没应用的表

  async function load() {
    if (!fetched) fetched = (await store.get('prices.fetched')) || { at: 0, tables: {} }
    if (!manual) manual = (await store.get('prices.manual')) || {}
  }

  // 有效价格：逐级找，第一处找到的就用
  function resolveWith(tables, model) {
    const m = normalize(model)
    if (manual[m]) return { ...manual[m], src: 'manual', exact: true }
    for (const key of ORDER) {
      const hit = match(tables[key], m)
      if (hit && hit.p.in !== null) return { ...hit.p, src: key, label: SOURCES[key].label, via: hit.exact ? null : hit.id, exact: hit.exact }
    }
    const snap = match(SNAPSHOT, m)
    if (snap) return { ...snap.p, src: 'snapshot', label: SNAPSHOT_DATE, via: snap.exact ? null : snap.id, exact: snap.exact }
    return null
  }

  // 插件升级后多了一个来源、手上的表里还没有：不等满一天。拉失败过的不算，免得每轮都重试
  function newSource() {
    const { tables, errors = {} } = fetched
    return Object.keys(tables).length > 0 && ORDER.some((k) => !tables[k] && !errors[k])
  }

  async function pull(models) {
    const wanted = (k) => models.some((m) => m === k || m.startsWith(k + '-'))
    const tables = {}
    const errors = {}
    await Promise.all(ORDER.map(async (key) => {
      try {
        const res = await fetch(SOURCES[key].url, { signal: AbortSignal.timeout(30_000) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        if (key === 'anthropic') tables[key] = parseAnthropic(await res.text())
        else if (key === 'openai') tables[key] = parseOpenAI(await res.text())
        else if (key === 'google') tables[key] = parseGoogle(await res.text())
        else if (key === 'deepseek') tables[key] = parseDeepSeek(await res.text())
        else if (key === 'litellm') tables[key] = parseLiteLLM(await res.json(), wanted)
        else tables[key] = parseModelsDev(await res.json(), wanted)
      } catch (e) {
        errors[key] = e.message
        if (fetched.tables[key]) tables[key] = fetched.tables[key] // 拉不到就沿用上次的
        log(`Price source ${key} failed: ${e.message}`)
      }
    }))
    return { at: now(), tables, errors }
  }

  return {
    async resolver() {
      await load()
      const tables = fetched.tables
      return (model) => resolveWith(tables, model)
    },

    // 每天一次，直接生效
    async autoRefresh(models) {
      await load()
      if (now() - fetched.at < DAY && !newSource()) return false
      fetched = await pull(models.map(normalize))
      await store.set('prices.fetched', fetched)
      return true
    },

    // 手动刷新：返回会变的行，等面板确认
    async refresh(models) {
      await load()
      pending = await pull(models.map(normalize))
      const rows = []
      for (const model of models) {
        const a = resolveWith(fetched.tables, model)
        const b = resolveWith(pending.tables, model)
        for (const k of ['in', 'out', 'cr', 'cw5', 'cw1h']) {
          const x = a ? a[k] : null, y = b ? b[k] : null
          if (x !== y && y !== null && y !== undefined) rows.push({ model, field: k, from: x, to: y, src: b.src, label: b.label })
        }
      }
      return { rows, errors: pending.errors, at: pending.at }
    },

    async apply() {
      await load()
      if (!pending) return false
      fetched = pending
      pending = null
      await store.set('prices.fetched', fetched)
      return true
    },

    discard() { pending = null },

    async setManual(model, price) {
      await load()
      const m = normalize(model)
      if (price) manual[m] = price
      else delete manual[m]
      await store.set('prices.manual', manual)
    },

    async status() { await load(); return { fetchedAt: fetched.at, errors: fetched.errors || {} } }
  }
}
