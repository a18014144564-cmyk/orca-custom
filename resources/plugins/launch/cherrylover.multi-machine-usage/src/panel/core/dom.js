// ============================================================================
//  画到页面上：按新的 HTML 原地修补旧的节点，不整块重写
//    输入框的光标、年历的滚动位置、正在走的过渡动画都因此留得住；
//    换页签的内容 data-key 不同，会整块换掉，入场动画只在这时播一次
//  另外两件事：数字滚动（data-roll）、悬停详情（data-tip）
// ============================================================================
import { esc, fmtTok, fmtUsd } from './format.js'

const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// ---------------------------------------------------------------- 修补 ----
export function paint(root, html) {
  const next = document.createElement(root.tagName || 'main')
  next.innerHTML = html
  patchChildren(root, next)
}

const sameKind = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && (a.nodeType !== 1 || a.dataset?.key === b.dataset?.key)

function patchChildren(old, next) {
  const a = [...old.childNodes], b = [...next.childNodes]
  b.forEach((n, i) => {
    if (!a[i]) old.appendChild(n)
    else if (!sameKind(a[i], n)) a[i].replaceWith(n)
    else patchNode(a[i], n)
  })
  a.slice(b.length).forEach((n) => n.remove())
}

function patchNode(old, next) {
  if (old.nodeType !== 1) { if (old.data !== next.data) old.data = next.data; return }
  for (const { name } of [...old.attributes]) if (!next.hasAttribute(name)) old.removeAttribute(name)
  for (const { name, value } of next.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value)
  patchField(old, next)
  if (old.nodeName !== 'TEXTAREA') patchChildren(old, next)
}

// 表单控件的当前值不是属性：勾选跟着新的走，正在打字的那个不动
function patchField(old, next) {
  if (old.nodeName === 'INPUT' && old.type === 'checkbox') old.checked = next.hasAttribute('checked')
  else if ('value' in next && old !== document.activeElement && old.value !== next.value && old.nodeName !== 'BUTTON') old.value = next.value
}

// ---------------------------------------------------------------- 画完以后 ----
export function settle(root) {
  for (const el of root.querySelectorAll('[data-roll]')) roll(el, Number(el.dataset.roll), el.dataset.fmt === 'usd' ? fmtUsd : fmtTok)
  for (const el of root.querySelectorAll('[data-scroll]')) {
    if (el.scrolledTo === el.dataset.scroll) continue
    el.scrolledTo = el.dataset.scroll
    el.scrollLeft = Math.max(0, el.scrollWidth * Number(el.dataset.scroll) - el.clientWidth)
  }
}

// 数字从现在显示的值走到新值；第一次画、或系统要求减少动态时直接到位
function roll(el, goal, fmt) {
  if (el.goal === goal) { if (!el.rolling) el.shown = goal; else el.textContent = fmt(el.shown); return }
  const from = el.shown ?? goal
  const start = performance.now()
  el.goal = goal
  cancelAnimationFrame(el.rolling)
  if (from === goal || still()) { el.shown = goal; el.rolling = 0; return }
  const step = (now) => {
    const k = Math.min(1, Math.max(0, (now - start) / 450))
    el.shown = from + (goal - from) * (1 - (1 - k) ** 3)
    el.textContent = fmt(el.shown)
    el.rolling = k < 1 ? requestAnimationFrame(step) : 0
  }
  el.textContent = fmt(from)
  el.rolling = requestAnimationFrame(step)
}

// ---------------------------------------------------------------- 悬停详情 ----
//  渲染时登记内容，节点上只留序号；移上去或键盘聚焦就显示
let tips = []
export const resetTips = () => { tips = [] }
export function tip(title, value, rows = [], hint = '') {
  tips.push({ title, value, rows, hint })
  return `data-tip="${tips.length - 1}"`
}

const tipHtml = (t) => `<span class="mut">${esc(t.title)}</span><b>${esc(t.value)}</b>
  ${t.rows.map((r) => `<span class="tip-row">${r.c ? `<i class="dot" style="background:${r.c}"></i>` : ''}${esc(r.n)}<span>${esc(r.v)}</span></span>`).join('')}${t.hint ? `<span class="link">${esc(t.hint)}</span>` : ''}`

export function watchTips(root) {
  const box = document.createElement('div')
  box.className = 'tip num'
  box.hidden = true
  document.body.appendChild(box)
  const hide = () => { box.hidden = true }
  const show = (ev) => {
    const el = ev.target.closest('[data-tip]')
    const t = el && tips[el.dataset.tip]
    if (!t) return hide()
    box.innerHTML = tipHtml(t)
    box.hidden = false
    const a = el.getBoundingClientRect(), b = box.getBoundingClientRect(), w = document.documentElement.clientWidth
    const x = Math.min(w - b.width - 6, Math.max(6, a.left + a.width / 2 - b.width / 2))
    box.style.left = `${x}px`
    box.style.top = `${a.top > b.height + 8 ? a.top - b.height - 6 : a.bottom + 6}px`
  }
  root.addEventListener('mouseover', show)
  root.addEventListener('focusin', (ev) => { if (ev.target.matches(':focus-visible')) show(ev) })
  for (const e of ['mouseleave', 'focusout', 'click']) root.addEventListener(e, hide)
  addEventListener('scroll', hide, true)
}
