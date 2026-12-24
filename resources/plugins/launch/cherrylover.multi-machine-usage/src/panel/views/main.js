// ============================================================================
//  主视图：外壳 + 当前页签。筛选区只在概览和活动出现，额度不受它影响
// ============================================================================
import { L } from '../../shared/i18n.js'
import { tip } from '../core/dom.js'
import { esc, shortDate } from '../core/format.js'
import { comboKeys, period } from '../core/model.js'
import { shareDialog } from '../share/dialog.js'
import { activityTab } from './activity.js'
import { filterBar } from './filters.js'
import { feedbackLink, header, linkFailure, syncStrip, tabBar, updateRow } from './frame.js'
import { overviewTab } from './overview.js'
import { quotaTab } from './quota.js'

// 有会话记录、但还不会读的工具：一台设备一行。设置里取消勾选的不再提
const MAX_NAMED = 4
function unreadNote(R, S) {
  const known = new Map(R.providers.filter((p) => p.included && p.status === 'no-reader').map((p) => [p.id, p.name]))
  const line = (m) => {
    const list = Object.entries(m.providers).filter(([id, x]) => x.status === 'no-reader' && known.has(id)).sort((a, b) => (b[1].last || 0) - (a[1].last || 0))
    if (!list.length) return ''
    const names = list.slice(0, MAX_NAMED).map(([id]) => esc(known.get(id)))
    const rows = list.map(([id, x]) => ({ n: known.get(id), v: x.last > 1 ? L.updatedOn(shortDate(x.last)) : '' }))
    return `<div ${tip(m.name, '', rows, L.unreadTip)}>${esc(m.name)} · ${L.unread(names, list.length)}</div>`
  }
  return R.machines.filter((m) => m.included && !S.offDev[m.id]).map(line).join('')
}

// 没读出来的会话或数据库：说明是哪台、哪个工具、少了几个
const LOST = { 'no-zstd': 'lostNoTool', 'bad-zstd': 'lostBroken', 'no-sqlite': 'lostNoSqlite', 'bad-db': 'lostDb' }
function lostNote(R, S) {
  const known = new Map(R.providers.filter((p) => p.included).map((p) => [p.id, p.name]))
  return R.machines.filter((m) => m.included && !S.offDev[m.id]).flatMap((m) => Object.entries(m.providers).filter(([id, x]) => x.lost && known.has(id))
    .map(([id, x]) => `<div class="warn">${esc(m.name)} · ${L[LOST[x.lost.why] || 'lostBroken'](esc(known.get(id)), x.lost.n)}</div>`)).join('')
}

export function mainView(R, S) {
  const keys = comboKeys(R, S)
  const P = period(R, S)
  const body = { overview: overviewTab, activity: activityTab, quota: quotaTab }[S.tab](R, S, keys, P)
  return `<div class="stick">${header(R, S)}${tabBar(S)}${linkFailure(S)}</div>${updateRow(S)}${syncStrip(R, S)}${S.tab === 'quota' ? '' : filterBar(R, S, P, keys)}
    <div class="rise" data-key="${S.tab}">${body}</div>
    <div class="foot pad">${S.historyError ? `<div class="warn">${L.historyFailed}</div>` : ''}${S.tab === 'quota' ? '' : lostNote(R, S) + unreadNote(R, S)}${L.mainFoot}<div>${feedbackLink()}</div></div>${S.share ? shareDialog(R, S, keys, P) : ''}`
}
