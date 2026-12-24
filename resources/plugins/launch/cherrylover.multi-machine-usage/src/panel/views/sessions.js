// ============================================================================
//  会话与 Bot：按用量或最近使用排序，点当前这项反向。Bot 名下的会话并成一行
// ============================================================================
import { L } from '../../shared/i18n.js'
import { esc, fmtTok, fmtUsd, md } from '../core/format.js'
import { liveSessions, modelLabel } from '../core/model.js'
import { seg } from './frame.js'
import { spanName } from './overview.js'

const FEW = 6
const MANY = 60

// 排序依据；L.orders 里是 [正序, 倒序] 的说法。用量跟着趋势图选的单位走
const SORTS = {
  use: { label: (S) => (S.unit === 'usd' ? L.sorts.cost : L.sorts.use), of: (r, S) => (S.unit === 'usd' ? r.usd : r.tok) },
  last: { label: () => L.sorts.last, of: (r) => r.last }
}
const sortWord = (S, id) => L.orders[id][S.sortDir < 0 ? 1 : 0]

function sortBar(S) {
  const btns = Object.keys(SORTS).map((id) => {
    const on = S.sortBy === id
    const name = SORTS[id].label(S)
    const title = on ? L.sortOn(sortWord(S, id)) : L.sortBy(name)
    return `<button class="${on ? 'on' : ''}" data-act="sort" data-v="${id}" aria-pressed="${on}" title="${title}">${name}${on ? (S.sortDir < 0 ? ' ↓' : ' ↑') : ''}</button>`
  }).join('')
  return `<div class="sorts"><span>${L.sort}</span>${btns}</div>`
}

function rowsOf(R, S, live) {
  const own = S.kind === 'bot' ? [] : live.filter((s) => !s.bot).map((s) => ({ s, tok: s.tok, usd: s.usd, last: s.last }))
  const bots = S.kind === 'sess' ? [] : R.bots.map((bot) => {
    const mine = live.filter((s) => s.bot === bot.id && s.mid === bot.mid)
    return { bot, n: mine.length, s: mine[0], tok: mine.reduce((a, s) => a + s.tok, 0), usd: mine.reduce((a, s) => a + s.usd, 0), last: Math.max(...mine.map((s) => s.last)) }
  }).filter((r) => r.n)
  // 先排全部再截取；相同时按用量从多到少
  const { of } = SORTS[S.sortBy]
  return [...own, ...bots].sort((a, b) => (of(a, S) - of(b, S)) * S.sortDir || b.tok - a.tok)
}

function line(R, r) {
  const m = R.machines.find((x) => x.id === r.s.mid)
  const name = r.bot ? r.bot.name : r.s.name || r.s.title || L.untitled
  const badge = r.bot ? '<b class="badge bot">BOT</b>' : r.s.name ? '' : `<b class="badge" title="${L.firstMsgTip}">${L.firstMsg}</b>`
  const about = r.bot ? L.botMeta(r.bot.tasks, r.n) : r.s.proj || ''
  const meta = [m.name, about, modelLabel(R, r.s.model)].filter(Boolean).map(esc).join(' · ')
  return `<div class="sess"><span class="stitle">${badge}<span>${esc(name)}</span></span><span class="num pair"><b>${fmtTok(r.tok)}</b><span class="soft">${fmtUsd(r.usd)}</span></span>
    <span class="smeta mut"><i class="dot" style="background:${m.color}"></i><span class="cut">${meta}</span></span><span class="num mut last">${md(r.last)}</span></div>`
}

export function sessionList(R, S, keys, P) {
  const live = liveSessions(R, keys, P)
  const rows = rowsOf(R, S, live)
  const kinds = seg([['all', L.kinds.all], ['sess', L.kinds.sess], ['bot', L.kinds.bot]], S.kind, 'kind')
  return `<section class="tight"><div class="row-b"><div><h2>${L.sessions}</h2><div class="mut">${L.total(spanName(R, P), rows.length, sortWord(S, S.sortBy))}</div></div>${kinds}</div>
    ${sortBar(S)}${rows.slice(0, S.more ? MANY : FEW).map((r) => line(R, r)).join('') || `<div class="empty">${live.length ? L.noSessions : L.sessionsGone}</div>`}
    ${rows.length > FEW ? `<button class="more" data-act="more">${S.more ? L.close : L.showMore(rows.length)}</button>` : ''}</section>`
}
