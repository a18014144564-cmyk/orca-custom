// ============================================================================
//  分享弹层：周期 → 图 → 费用开关 → 发到 X 的文字 → 分享 / 保存
//  文字按 X 的算法数长度：中文算 2，链接固定 23，上限 280
// ============================================================================
import { L } from '../../shared/i18n.js'
import { dayLabel, esc, fmtTok, fmtUsd, weekday } from '../core/format.js'
import { CROSS, seg } from '../views/frame.js'
import { cardSvg, dateAt, shareData } from './card.js'

export const LINK = 'https://orca.dev/plugins/cherrylover/orca-usage-panel'
export const NAME_MAX = 24
const X_MAX = 280
const KINDS = ['1', '7', '30', 'year']

export function xLen(text) {
  const plain = text.replace(/https?:\/\/\S+/g, 'x'.repeat(23))
  return [...plain].reduce((n, c) => n + (c.codePointAt(0) > 0x10ff ? 2 : 1), 0)
}
export const xLeft = (text) => X_MAX - xLen(text)

// 打开时按当前看的范围选周期：看着「全部」就给今年
export const kindFor = (S) => ({ 7: '7', 30: '30', all: 'year' })[S.range] || '1'
// 每次打开、每次换周期，都随机从一句开始
const LINES = 6
export const newShare = (S, kind = kindFor(S)) => ({ cost: true, ...S.share, kind, line: Math.floor(Math.random() * LINES), text: null, sent: null, busy: false })

// ---- 挑哪一句 ----
// 一个 Token 都没用的时候，只有这几句还说得通
const QUIET = { 1: 5, 7: 2, 30: 0, year: 3 }

// 这个周期的 6 句，现在不合适的那几句是空字符串；位置不变，开关费用时不会跳到别的句子
function linesOf(R, d, { cost }) {
  const priced = cost && d.usd > 0
  const goods = priced && !d.like.under ? L.goods(d.like.count, d.like.i) : ''
  const week = (i) => weekday(dateAt(R, i))
  const p = {
    day: d.today ? '' : dayLabel(R.days[d.to]), tok: fmtTok(d.total), usd: priced ? fmtUsd(d.usd) : '', worth: goods ? L.share.worth(goods) : L.underGoods, goods,
    peak: d.peak, hot: week(d.best), calm: d.at(d.calm) < d.at(d.best) ? week(d.calm) : -1, work: d.work, rest: d.rest, best: dayLabel(R.days[d.best]), year: d.year
  }
  return L.share.lines[d.kind].map((say, i) => (d.total || i === QUIET[d.kind] ? say(p) : ''))
}

// 从 line 往后数，第一句合适的
function lineAt(lines, line) {
  const n = lines.length
  return lines.map((_, i) => (line + i) % n).find((i) => lines[i])
}

export function shareText(R, d, share) {
  const lines = linesOf(R, d, share)
  return `${lines[lineAt(lines, share.line)]}\n\n${LINK}`
}

// 「换一句」：从正显示的这句往后走一句，跳过的不会让人连着看到同一句
export const nextLine = (R, d, share) => ({ ...share, line: lineAt(linesOf(R, d, share), share.line) + 1, text: null, sent: null })

export const leftText = (text) => L.share.left(xLeft(text))

export function shareDialog(R, S, keys, P) {
  const h = S.share
  const d = shareData(R, keys, P, h.kind)
  const text = h.text ?? shareText(R, d, h)
  const names = KINDS.map((k) => [k, k === '1' && !d.today && h.kind === '1' ? dayLabel(R.days[d.to]) : L.share.kinds[k]])
  return `<div class="veil" data-key="share" data-act="shareVeil"><div class="sheet rise" role="dialog" aria-modal="true" aria-label="${L.share.title}">
    <div class="row-b"><span class="title">${L.share.title}</span><button class="icon" data-act="shareClose" aria-label="${L.close}">${CROSS}</button></div>
    ${seg(names, h.kind, 'shareKind')}
    <div class="card${h.kind === 'year' ? ' night' : ''}" data-key="card-${h.kind}">${cardSvg(R, d, { cost: h.cost })}<input id="sharename" data-input="shareName" value="${esc(S.shareName)}" maxlength="${NAME_MAX}" placeholder="${L.share.namePlaceholder}" aria-label="${L.share.name}" title="${L.share.name}" spellcheck="false" autocomplete="off"></div>
    <div class="show"><span class="mut">${L.share.show}</span><label><input type="checkbox" data-act="shareCost" ${h.cost ? 'checked' : ''}> ${L.cost}</label></div>
    <div class="group"><div class="row-b"><label class="mut" for="xtext">${L.share.text}</label>${d.total ? `<button class="more" data-act="shareLine">${L.share.another}</button>` : ''}</div>
      <textarea id="xtext" data-input="shareText" rows="6">${esc(text)}</textarea><span id="xleft" class="num mut${xLeft(text) < 0 ? ' warn' : ''}">${leftText(text)}</span></div>
    <div class="send"><button class="x" data-act="shareX" ${h.busy || xLeft(text) < 0 ? 'disabled' : ''}>${h.busy ? L.share.busy : L.share.toX}</button><button class="save" data-act="shareSave" ${h.busy ? 'disabled' : ''}>${L.share.save}</button></div>
    ${h.sent ? `<div role="status" class="small ${h.sent.ok ? 'good' : 'warn'}">${h.sent.text}</div>` : ''}
  </div></div>`
}
