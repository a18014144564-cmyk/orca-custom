// ============================================================================
//  合并：各机器的摘要 + 价格 → 面板要的数据集
//  天数组从最早有数据的一天到今天；按 (设备|provider) 组合存每天的 Token 和费用，
//  模型（带五类 Token）、项目、会话按天稀疏存，面板按选中的范围和筛选自己求和
// ============================================================================
import { costOf, totalOf } from '../shared/cost.js'
import { normalize } from './prices.mjs'

const COLORS = ['#5b9cf5', '#f0a04b', '#b892f5', '#5ec4b6', '#e8b339', '#ef7d95', '#8fd16a', '#c4c7cd']
// provider 显示名：Orca 界面里的叫法；不认识的照 id 显示
const PROVIDER_NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', pi: 'Pi', gemini: 'Gemini', opencode: 'OpenCode', grok: 'Grok', dsh: 'DeepSeek Harness', hermes: 'Hermes', kiro: 'Kiro', openclaw: 'OpenClaw', devin: 'Devin', cline: 'Cline', muse: 'Muse', zcode: 'ZCode', jcode: 'Jcode', rovo: 'Rovo Dev', qoder: 'Qoder CLI', codebuddy: 'CodeBuddy', omp: 'OMP', 'prime-agent': 'Prime Agent', copilot: 'Copilot', cursor: 'Cursor', kimi: 'Kimi', droid: 'Droid', 'qwen-code': 'Qwen Code' }
const MAX_DAYS = 400
// 同一个工具的两个 id：Orca 的会话记录里叫 opencode2，会话历史（漏统计提示）里叫 opencode
const SAME_TOOL = { opencode2: 'opencode' }

export const providerName = (id) => PROVIDER_NAMES[id] || id

export function dayKey(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}

function dayList(first, last) {
  const out = []
  for (let t = Date.parse(first + 'T00:00:00Z'); out.length < MAX_DAYS + 1; t += 86400000) {
    const d = new Date(t).toISOString().slice(0, 10)
    out.push(d)
    if (d >= last) break
  }
  return out.slice(-MAX_DAYS)
}

// 一台设备上同一个工具的几个 id 并成一项
function byTool(providers = {}) {
  const out = {}
  for (const [id, info] of Object.entries(providers)) {
    const key = SAME_TOOL[id] || id
    const old = out[key]
    out[key] = !old ? info : {
      ...old, ...info, status: [old, info].some((x) => x.status === 'ok') ? 'ok' : info.status,
      orcaSessions: (old.orcaSessions || 0) + (info.orcaSessions || 0), last: Math.max(old.last || 0, info.last || 0) || null
    }
  }
  return out
}

export function buildReport({ machines: found, price, tz, now = Date.now(), excluded = {}, quotaPast = {} }) {
  const today = dayKey(now, tz)
  const machines = found.map((m) => (m.summary ? { ...m, summary: { ...m.summary, providers: byTool(m.summary.providers) } } : m))
  // rows 是合并过历史的行；没有历史时就用这次采到的
  const withData = machines.filter((m) => m.summary).map((m) => ({ ...m, rows: m.rows || { cells: m.summary.cells, projects: m.summary.projects || [] } }))
  let first = today
  for (const m of withData) for (const c of m.rows.cells) if (c[0] < first) first = c[0]
  const days = dayList(first, today)
  const DI = new Map(days.map((d, i) => [d, i]))

  const labels = {}
  for (const m of withData) for (const [p, list] of Object.entries(m.summary.orca.catalog || {})) for (const [id, label] of list) labels[id] = { label, provider: p }

  const combos = {}
  const modelDays = {}
  const used = new Map() // model → { provider, tok }
  const priceOf = new Map()
  const priced = (model) => { if (!priceOf.has(model)) priceOf.set(model, price(model)); return priceOf.get(model) }

  for (const m of withData) {
    for (const [day, hour, p, model, ...v] of m.rows.cells) {
      const i = DI.get(day)
      if (i === undefined) continue
      const tok = totalOf(v)
      const usd = costOf(v, priced(model))
      const k = `${m.id}|${p}`
      const c = combos[k] || (combos[k] = { tok: new Array(days.length).fill(0), usd: new Array(days.length).fill(0), heat: {} })
      c.tok[i] += tok
      c.usd[i] += usd
      const hk = `${i}|${hour}`
      const hc = c.heat[hk] || (c.heat[hk] = [0, 0])
      hc[0] += tok; hc[1] += usd
      const mk = `${k}|${model}`
      const md = modelDays[mk] || (modelDays[mk] = {})
      const cell = md[i] || (md[i] = [0, 0, 0, 0, 0, 0, 0])
      ;[tok, usd, ...v].forEach((x, j) => { cell[j] += x })
      const u = used.get(model) || { provider: p, tok: 0 }
      u.tok += tok
      used.set(model, u)
    }
  }

  return {
    generatedAt: now, tz, today, days,
    machines: machines.map((m, i) => ({
      id: m.id, name: m.name || (m.summary && m.summary.machine.hostname) || m.id, local: m.kind === 'local',
      color: COLORS[i % COLORS.length], status: m.status, error: m.error || null, syncedAt: m.syncedAt || null,
      included: !excluded[`m:${m.id}`], providers: m.summary ? m.summary.providers : {}
    })),
    providers: providerList(withData, excluded),
    combos: Object.fromEntries(Object.entries(combos).map(([k, c]) => [k, { tok: c.tok.map(r6), usd: c.usd.map(r4), heat: Object.entries(c.heat).map(([ih, [t, u]]) => [...ih.split('|').map(Number), t, r4(u)]) }])),
    models: Object.entries(modelDays).map(([mk, d]) => {
      const [mid, p, ...rest] = mk.split('|')
      const model = rest.join('|')
      return { mid, p, model, days: Object.entries(d).map(([i, [t, u, ...kinds]]) => [Number(i), t, r4(u), ...kinds]) }
    }),
    projects: projectsOf(withData, DI, priced),
    quota: machines.filter((m) => m.summary && !excluded[`m:${m.id}`]).map((m) => ({ mid: m.id, ...(m.summary.quota || { at: null, error: 'not-read', items: [] }), past: quotaPast[m.id] || {} })),
    labels: Object.fromEntries([...used.keys()].map((id) => [id, labels[id] ? labels[id].label : null])),
    prices: [...used].sort((a, b) => b[1].tok - a[1].tok).map(([model, u]) => ({ model, provider: u.provider, label: labels[model] ? labels[model].label : null, tok: u.tok, price: priced(model) })),
    sessions: sessionsOf(withData, DI, priced),
    bots: withData.flatMap((m) => (m.summary.bots || []).map((b) => ({ ...b, mid: m.id })))
  }
}

function providerList(withData, excluded) {
  const map = {}
  for (const m of withData) {
    for (const [id, info] of Object.entries(m.summary.providers || {})) {
      const p = map[id] || (map[id] = { id, name: providerName(id), machines: [], orcaSessions: 0, last: null, status: info.status, models: new Set(), included: !excluded[`p:${id}`] })
      p.machines.push(m.id)
      p.orcaSessions += info.orcaSessions || 0
      p.last = Math.max(p.last || 0, info.last || 0) || null
      if (info.status === 'ok') p.status = 'ok'
    }
    for (const c of m.rows.cells) if (map[c[2]]) map[c[2]].models.add(c[3])
  }
  return Object.values(map).map((p) => ({ ...p, models: [...p.models] }))
}

// 项目：设备 × provider × 项目，按天稀疏存；proj 为 null 就是记录里没有项目信息
function projectsOf(withData, DI, priced) {
  const map = new Map()
  for (const m of withData) {
    for (const [day, p, proj, model, ...v] of m.rows.projects) {
      const i = DI.get(day)
      if (i === undefined) continue
      const k = JSON.stringify([m.id, p, proj])
      const o = map.get(k) || { mid: m.id, p, proj, days: {} }
      const d = (o.days[i] ||= [0, 0])
      d[0] += totalOf(v); d[1] += costOf(v, priced(model))
      map.set(k, o)
    }
  }
  return [...map.values()].map((o) => ({ ...o, days: Object.entries(o.days).map(([i, [t, u]]) => [Number(i), t, r4(u)]) }))
}

function sessionsOf(withData, DI, priced) {
  const out = []
  for (const m of withData) {
    for (const s of m.summary.sessions) {
      const p = priced(s.model)
      const days = Object.entries(s.days).map(([d, v]) => [DI.get(d), totalOf(v), r4(costOf(v, p))]).filter((x) => x[0] !== undefined)
      if (!days.length) continue
      out.push({ mid: m.id, p: s.p, sid: s.sid, name: s.name || null, title: s.title || null, proj: s.proj, model: s.orcaModel || s.model, bot: s.bot || null, last: s.last, days })
    }
  }
  return out
}

const r6 = (x) => Math.round(x)
const r4 = (x) => Math.round(x * 10000) / 10000

export { costOf, normalize }
