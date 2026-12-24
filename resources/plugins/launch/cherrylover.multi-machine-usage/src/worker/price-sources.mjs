// ============================================================================
//  价格来源：把各家官方价格页和公开价格表解析成同一种形状
//    { <模型 id>: { in, out, cr, cw5, cw1h } }   单位 USD / 百万 Token
//  官方页只取标准档（Standard / 短上下文 / 小于等于 10 万 Token 的那一行）
// ============================================================================

export const SOURCES = {
  anthropic: { label: 'claude.com', url: 'https://platform.claude.com/docs/en/about-claude/pricing.md' },
  openai: { label: 'openai.com', url: 'https://platform.openai.com/docs/pricing.md' },
  google: { label: 'ai.google.dev', url: 'https://ai.google.dev/gemini-api/docs/pricing' },
  deepseek: { label: 'deepseek.com', url: 'https://api-docs.deepseek.com/quick_start/pricing.md' },
  litellm: { label: 'LiteLLM', url: 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json' },
  modelsdev: { label: 'models.dev', url: 'https://models.dev/api.json' }
}

const money = (s) => { const m = /\$\s*([\d,]*\.?\d+)/.exec(s || ''); return m ? Number(m[1].replace(/,/g, '')) : null }

// ---- markdown 表格：表头 → 列号 ----
function tables(md) {
  const out = []
  let cur = null
  for (const line of md.split('\n')) {
    if (!line.trim().startsWith('|')) { cur = null; continue }
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue
    if (!cur) out.push((cur = { head: cells.map((c) => c.toLowerCase()), rows: [] }))
    else cur.rows.push(cells)
  }
  return out
}

const col = (head, ...words) => head.findIndex((h) => words.every((w) => h.includes(w)))

// Anthropic："Claude Opus 5.5" → claude-opus-5-5；同名多行（按提示长度分档）取第一行
export function parseAnthropic(md) {
  const t = tables(md).find((x) => col(x.head, 'base input') >= 0 && col(x.head, 'output') >= 0)
  const out = {}
  if (!t) return out
  const c = { in: col(t.head, 'base input'), cw5: col(t.head, '5m'), cw1h: col(t.head, '1h'), cr: col(t.head, 'cache hits'), out: col(t.head, 'output') }
  for (const r of t.rows) {
    const id = r[0].replace(/\(.*?\)|\[.*?\]/g, '').trim().toLowerCase().replace(/[\s.]+/g, '-')
    if (!id.startsWith('claude') || out[id]) continue
    out[id] = Object.fromEntries(Object.entries(c).map(([k, i]) => [k, i >= 0 ? money(r[i]) : null]))
  }
  return out
}

// OpenAI：第一张 "Standard pricing data" 表，模型列就是 API id；"gpt-5.5 (<272K …)" 去掉括号
export function parseOpenAI(md) {
  const i = md.indexOf('Standard pricing data')
  const t = tables(i >= 0 ? md.slice(i) : md).find((x) => col(x.head, 'input') >= 0)
  const out = {}
  if (!t) return out
  const c = { in: col(t.head, 'short', 'input'), out: col(t.head, 'short', 'output'), cr: col(t.head, 'short', 'cached'), cw5: col(t.head, 'short', '30m') }
  if (c.in < 0) Object.assign(c, { in: col(t.head, 'input'), out: col(t.head, 'output'), cr: col(t.head, 'cached'), cw5: -1 })
  for (const r of t.rows) {
    const id = r[0].replace(/\(.*?\)/g, '').trim().toLowerCase()
    if (!id || out[id]) continue
    out[id] = { in: money(r[c.in]), out: money(r[c.out]), cr: c.cr >= 0 ? money(r[c.cr]) : null, cw5: c.cw5 >= 0 ? money(r[c.cw5]) : null, cw1h: null }
  }
  return out
}

// DeepSeek：竖着的表，一列一个模型。官方分高峰和空闲两档（空闲是高峰的一半），取高峰价，和 LiteLLM 一致。
// 旧名 deepseek-v4-flash 官方说明「按 Flash 价格计费」
export function parseDeepSeek(md) {
  const t = tables(md).find((x) => x.head[0] === 'model' && x.head.some((h) => h.startsWith('deepseek')))
  const out = {}
  if (!t) return out
  const row = (words) => t.rows.find((r) => r[1].includes(words) && r[2] === 'PEAK') || []
  const [hit, miss, output] = [row('CACHE HIT'), row('CACHE MISS'), row('OUTPUT TOKENS')]
  t.head.forEach((h, i) => {
    if (h.startsWith('deepseek')) out[h.replace(/\(.*?\)/g, '').trim()] = { in: money(miss[i]), out: money(output[i]), cr: money(hit[i]), cw5: null, cw1h: null }
  })
  if (out['deepseek-flash']) out['deepseek-v4-flash'] = out['deepseek-flash']
  return out
}

// Google：每个模型一节（锚点 {#gemini-x}），取 Standard 表里付费档的价格
export function parseGoogle(html) {
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, ' ').replace(/&#36;|&dollar;/g, '$').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
  const out = {}
  const re = /\{#(gemini-[\w.-]+)\}/g
  const marks = [...text.matchAll(re)]
  marks.forEach((m, k) => {
    const body = text.slice(m.index, k + 1 < marks.length ? marks[k + 1].index : undefined)
    const std = body.split(/\bBatch\b/)[0]
    const pick = (label) => { const x = new RegExp(`${label}[^$]*?(\\$\\s*[\\d.]+)`).exec(std); return x ? money(x[1]) : null }
    const p = { in: pick('Input price'), out: pick('Output price'), cr: pick('Context caching price'), cw5: null, cw1h: null }
    if (p.in !== null && !out[m[1]]) out[m[1]] = p
  })
  return out
}

// LiteLLM：每 Token 的价格 ×1e6；只留用得到的模型，免得存一大坨
export function parseLiteLLM(json, wanted) {
  const out = {}
  for (const [id, v] of Object.entries(json || {})) {
    const key = id.split('/').pop().toLowerCase()
    if (!wanted(key) || out[key] || !v || typeof v.input_cost_per_token !== 'number') continue
    const m = (x) => (typeof x === 'number' ? +(x * 1e6).toFixed(6) : null)
    out[key] = { in: m(v.input_cost_per_token), out: m(v.output_cost_per_token), cr: m(v.cache_read_input_token_cost),
      cw5: m(v.cache_creation_input_token_cost), cw1h: m(v.cache_creation_input_token_cost_above_1hr) }
  }
  return out
}

// models.dev：{ provider: { models: { id: { cost: { input, output, cache_read, cache_write } } } } }
export function parseModelsDev(json, wanted) {
  const out = {}
  for (const p of Object.values(json || {})) {
    for (const [id, v] of Object.entries((p && p.models) || {})) {
      const key = id.split('/').pop().toLowerCase()
      const c = v && v.cost
      if (!wanted(key) || out[key] || !c || typeof c.input !== 'number') continue
      out[key] = { in: c.input, out: c.output ?? null, cr: c.cache_read ?? null, cw5: c.cache_write ?? null, cw1h: null }
    }
  }
  return out
}
