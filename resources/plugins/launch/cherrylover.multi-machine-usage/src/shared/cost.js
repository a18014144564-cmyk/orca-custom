// ============================================================================
//  费用公式：worker 算总数、面板拆四类构成，用的是同一条
//  五类 Token 的顺序到处一致：[输入, 输出, 缓存读, 缓存写 5m, 缓存写 1h]
// ============================================================================

// 一个模型的五个单价（USD / 百万 Token）；缓存没有单价时按输入价算，没定价是 null
export function ratesOf(p) {
  if (!p) return null
  const pin = p.in || 0
  return [pin, p.out || 0, p.cr ?? pin, p.cw5 ?? pin, p.cw1h ?? p.cw5 ?? pin]
}

export function costOf(v, p) {
  const r = ratesOf(p)
  return r ? r.reduce((s, x, i) => s + v[i] * x, 0) / 1e6 : 0
}

export const totalOf = (v) => v[0] + v[1] + v[2] + v[3] + v[4]
