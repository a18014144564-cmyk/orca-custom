// ============================================================================
//  画图的基本形状：返回 SVG 片段或 path 的 d。面板插画和分享图共用
// ============================================================================
export const r2 = (x) => Math.round(x * 100) / 100

const tone = (o) => (o === undefined ? '' : ` opacity="${o}"`)
export const area = (d, fill, o) => `<path d="${d}" fill="${fill}"${tone(o)}/>`
export const ink = (d, stroke, w, o) => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${tone(o)}/>`

export const oval = (x, y, a, b) => `M${r2(x - a)} ${y}a${a} ${b} 0 1 0 ${2 * a} 0a${a} ${b} 0 1 0 ${-2 * a} 0z`
export const disc = (x, y, r) => oval(x, y, r, r)

export function slab(x, y, w, h, r) {
  const arc = (dx, dy) => `a${r} ${r} 0 0 1 ${dx} ${dy}`
  return `M${r2(x + r)} ${y}h${r2(w - 2 * r)}${arc(r, r)}v${r2(h - 2 * r)}${arc(-r, r)}h${r2(2 * r - w)}${arc(-r, -r)}v${r2(2 * r - h)}${arc(r, -r)}z`
}

// n 角星
export function spark(x, y, R, r, n) {
  const at = (i) => { const q = -Math.PI / 2 + (i * Math.PI) / n, k = i % 2 ? r : R; return `${r2(x + k * Math.cos(q))} ${r2(y + k * Math.sin(q))}` }
  return `M${Array.from({ length: 2 * n }, (_, i) => at(i)).join('L')}z`
}

// 圆里 y 以下的一块，上边是 n 段波浪（amp = 0 就是平的）
export function water(cx, cy, r, y, amp, n) {
  const h = Math.sqrt(Math.max(0, r * r - (y - cy) ** 2)), x = r2(cx - h), step = (2 * h) / n
  const top = Array.from({ length: n }, (_, i) => `q${r2(step / 2)} ${i % 2 ? amp : -amp} ${r2(step)} 0`).join('')
  return `M${x} ${y}${top}A${r} ${r} 0 ${y < cy ? 1 : 0} 1 ${x} ${y}z`
}

export const picture = (viewBox, body, extra = '') => `<svg viewBox="${viewBox}" aria-hidden="true" ${extra}>${body}</svg>`
