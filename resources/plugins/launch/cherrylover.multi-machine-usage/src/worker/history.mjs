// ============================================================================
//  历史：把每天的用量留在插件自己的存储里，原始记录被清掉以后还查得到
//
//    key    history.<设备 id>.<YYYY-MM>            一台设备一个月一份，只重写变了的月份
//    value  { 'YYYY-MM-DD|provider': { c, j } }    c = [小时, 模型, 五类 Token…]，j = [项目, 模型, 五类 Token…]
//
//  合并的单位是「一天 × 一个 provider」，新旧两份里留总量大的那一整份：
//    重复采集同一天      一样大，换成新的，结果不变
//    今天越用越多        新的大，换成新的
//    原始记录被清掉      新的小或者没有，旧的留着
//  整份取舍而不是逐格取大：换时区以后同一批 Token 会落到别的小时，逐格取大就算重了
//
//  读不出来的月份不写，宁可少记一轮，也不拿半份盖掉完整的
// ============================================================================
import { totalOf } from '../shared/cost.js'

const PREFIX = 'history.'
const keyOf = (mid, month) => `${PREFIX}${mid}.${month}`
const sumOf = (g) => g.c.reduce((s, x) => s + totalOf(x.slice(2)), 0)

// v0.2 的摘要没有 projects：用会话凑出来（会话里只有主模型，够用）
function projectRows(summary) {
  if (summary.projects) return summary.projects
  return (summary.sessions || []).flatMap((s) => Object.entries(s.days).map(([day, v]) => [day, s.p, s.proj || null, s.model, ...v]))
}

// 摘要 → { 月份: { 'day|provider': { c, j } } }
export function groupsOf(summary) {
  const months = {}
  const group = (day, p) => {
    const month = (months[day.slice(0, 7)] ||= {})
    return (month[`${day}|${p}`] ||= { c: [], j: [] })
  }
  for (const [day, hour, p, model, ...v] of summary.cells || []) group(day, p).c.push([hour, model, ...v])
  for (const [day, p, proj, model, ...v] of projectRows(summary)) if (months[day.slice(0, 7)]?.[`${day}|${p}`]) group(day, p).j.push([proj, model, ...v])
  return months
}

// 合并一个月，返回新的一份；没有变化时返回原来那份
export function mergeMonth(old, fresh) {
  const next = { ...old }
  let changed = false
  for (const [k, g] of Object.entries(fresh)) {
    if (old[k] && (sumOf(old[k]) > sumOf(g) || JSON.stringify(old[k]) === JSON.stringify(g))) continue
    next[k] = g
    changed = true
  }
  return changed ? next : old
}

// 月份们 → 报表要的行：cells 和 projects，格式和采集结果一样
export function rowsOf(months) {
  const cells = [], projects = []
  for (const month of Object.values(months)) {
    for (const [k, g] of Object.entries(month)) {
      const [day, p] = [k.slice(0, 10), k.slice(11)]
      for (const [hour, ...rest] of g.c) cells.push([day, hour, p, ...rest])
      for (const [proj, ...rest] of g.j) projects.push([day, p, proj, ...rest])
    }
  }
  return { cells, projects }
}

export function createHistory(store) {
  const months = {} // 设备 → 月份 → 已经确认落盘的那一份
  const broken = new Set() // key 在、内容读不出来
  let ready = false

  async function open(key) {
    const [mid, month] = [key.slice(PREFIX.length, -8), key.slice(-7)]
    const value = await store.get(key)
    if (!value) return void broken.add(key)
    broken.delete(key)
    ;(months[mid] ||= {})[month] = value
  }

  // 问不到 key 列表就当历史不可用：不读也不写
  async function load() {
    const keys = ready ? [...broken] : (await store.keys()).filter((k) => /\.\d{4}-\d{2}$/.test(k) && k.startsWith(PREFIX))
    await Promise.all(keys.map(open))
    ready = true
  }

  return {
    load,
    // 合并一台设备的新摘要并落盘；写失败会抛出来，内存里仍是上一份
    async save(mid, summary) {
      await load()
      for (const [month, fresh] of Object.entries(groupsOf(summary))) {
        const key = keyOf(mid, month)
        if (broken.has(key)) throw new Error(`history unreadable: ${month}`)
        const mine = (months[mid] ||= {})
        const next = mergeMonth(mine[month] || {}, fresh)
        if (next === mine[month]) continue
        await store.set(key, next)
        mine[month] = next
      }
    },
    // 历史 ∪ 眼前这份摘要（刚读到、还没落盘的也算）
    rows(mid, summary) {
      const all = { ...months[mid] }
      for (const [month, fresh] of Object.entries(groupsOf(summary))) all[month] = mergeMonth(all[month] || {}, fresh)
      return rowsOf(all)
    }
  }
}
