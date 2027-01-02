export const GUANLAN_AUTO_MODEL_ID = 'guanlan-auto'
export const DEFAULT_MANAGED_MODEL_ID = GUANLAN_AUTO_MODEL_ID
export const GUANLAN_AUTO_MODEL_LABEL = '\u89c2\u6f9c\u00b7\u81ea\u52a8'
export const GUANLAN_RESOLVED_TIER_HEADER = 'x-guanlan-resolved-tier'

export type GuanlanResolvedTier = 'simple' | 'pro' | 'ultra'
export type GuanlanTierModelKey = 'guanlan-simple' | 'guanlan-pro' | 'guanlan-ultra'

export const GUANLAN_TIER_DEGRADATION_ORDER: Readonly<
  Record<GuanlanResolvedTier, readonly GuanlanResolvedTier[]>
> = {
  ultra: ['ultra', 'pro', 'simple'],
  pro: ['pro', 'simple'],
  simple: ['simple']
}

export type AutoModelRouteDecision = {
  tier: GuanlanResolvedTier
  targetModelKey: GuanlanTierModelKey
  reason: string
  hasMultimodal: boolean
}

const VISUAL_INTENT =
  /\u770b\u56fe|\u8bc6\u56fe|\u89c6\u89c9\u9a8c\u6536|\u770b\u4e0b\u8fd9\u5f20\u56fe|\u622a\u56fe\u5206\u6790|\u56fe\u7247\u5185\u5bb9|\u8bc6\u522b\u56fe\u4e2d|\u89e3\u8bfb\u56fe\u8868|\u6838\u5bf9\u622a\u56fe|\u770b\u622a\u56fe|\u5206\u6790\u56fe\u7247/
const IMAGE_DATA_URL = /data:image\//i
const ULTRA_RULES = [
  /\u5168\u76d8\u7ecf\u8425\u4f53\u68c0|\u5168\u9762\u4f53\u68c0|\u7ecf\u8425\u4f53\u68c0|\u5168\u9762\u8bca\u65ad|\u5168\u76d8\u8bca\u65ad|\u5168\u5c40\u7ecf\u8425\u8bca\u65ad/,
  /\u8de8\u6708\u6df1\u5ea6\u76c8\u4e8f|\u8de8\u6708\u76c8\u4e8f|\u6df1\u5ea6\u76c8\u4e8f|(?:\u6df1\u5ea6|\u6708\u5ea6|\u5b63\u5ea6|\u5e74\u5ea6|\u5168\u6708|\u7ecf\u8425)\u590d\u76d8/,
  /\u56fe\u6587\u62a5\u544a|\u7ecf\u8425\u5206\u6790\u62a5\u544a|\u6df1\u5ea6\u62a5\u544a|\u5b8c\u6574\u62a5\u544a|\u8001\u677f\u6c47\u62a5\u62a5\u544a|\u7ecf\u8425\u767d\u76ae\u4e66/,
  /\u6218\u7565\u51b3\u7b56|\u6218\u7565\u89c4\u5212|\u6269\u5e97\u6d4b\u7b97|\u7ecf\u8425\u63a8\u6f14|\u65b9\u6848\u63a8\u6f14|\u957f\u671f\u6218\u7565|\u67b6\u6784\u51b3\u7b56|\u7ec4\u7ec7\u91cd\u6784/
]
const DEEP_ANALYSIS =
  /\u6df1\u5ea6\u5206\u6790|\u7cfb\u7edf\u62c6\u89e3|\u591a\u7ef4\u5ea6\u7efc\u5408\u8bc4\u4f30/
const PRO_RULES = [
  /\u5bf9\u6bd4\u5206\u6790|\u540c\u6bd4\u73af\u6bd4|(?:\u8de8\u7ad9|\u76c8\u4e8f|\u591a\u7ef4\u5ea6|\u8d8b\u52bf|\u6392\u540d)\u5bf9\u6bd4/,
  /\u5f02\u5e38\u5f52\u56e0\u6392\u67e5|(?:\u5f52\u56e0|\u539f\u56e0)\u5206\u6790|(?:\u6839\u56e0|\u5f02\u5e38)\u6392\u67e5|\u4e3a\u4ec0\u4e48(?:\u4e0b\u6ed1|\u4e0b\u964d|\u6389\u5355|\u4e8f\u635f)|\u6ce2\u52a8\u539f\u56e0|\u5f02\u5e38\u8bca\u65ad/,
  /\u6b63\u5f0f\u6c47\u62a5|\u64b0\u7a3f|[\u5468\u6708]\u62a5|\u6c47\u62a5(?:\u6750\u6599|\u7a3f)|(?:\u6574\u6539|\u8fd0\u8425|\u6fc0\u52b1|\u5b9e\u65bd)\u65b9\u6848|\u603b\u7ed3\u6c47\u62a5|\u90ae\u4ef6\u8d77\u8349/,
  /\u5199(?:\u4ee3\u7801|\u4e2a?\u811a\u672c)|\u811a\u672c\u7f16\u5199|\bsql\s*\u4f18\u5316|\u4ee3\u7801\u91cd\u6784|\u6392\u67e5\s*bug\b|\u8c03\u8bd5\u4ee3\u7801|\u5199(?:\u4e00?\u4e2a)?\s*(?:python|typescript|sql)\b/i
]

export function isGuanlanAutoModel(model: string | undefined): boolean {
  const normalized = model?.trim().toLowerCase()
  return normalized === GUANLAN_AUTO_MODEL_ID || normalized === `tenant/${GUANLAN_AUTO_MODEL_ID}`
}

export function tierToModelKey(tier: GuanlanResolvedTier): GuanlanTierModelKey {
  return `guanlan-${tier}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function contentText(content: unknown): string {
  if (typeof content === 'string') {
    return content
  }
  const blocks: unknown[] = Array.isArray(content) ? content : [content]
  return blocks
    .map((block) => {
      if (typeof block === 'string') {
        return block
      }
      return isRecord(block) &&
        (block.type === undefined || block.type === 'text' || block.type === 'input_text') &&
        typeof block.text === 'string'
        ? block.text
        : ''
    })
    .join('')
}

function isToolResultItem(item: unknown): item is Record<string, unknown> {
  return isRecord(item) && (item.role === 'tool' || item.type === 'function_call_output')
}

function latestUserEntry(items: readonly unknown[]): { index: number; message: unknown } | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]
    if (isRecord(item) && item.role === 'user') {
      return { index: i, message: item }
    }
  }
  return null
}

function latestUserText(latestUser: { message: unknown } | null, input: unknown): string {
  if (typeof input === 'string') {
    return input
  }
  if (latestUser && isRecord(latestUser.message)) {
    return contentText(latestUser.message.content)
  }
  return ''
}

function hasImageValue(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.trim().length > 0
  }
  if (Array.isArray(value)) {
    return value.length > 0
  }
  return isRecord(value) && Object.keys(value).length > 0
}

function hasImageContent(value: unknown): boolean {
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const block = pending.pop()
    if (typeof block === 'string') {
      if (IMAGE_DATA_URL.test(block)) {
        return true
      }
    } else if (Array.isArray(block)) {
      for (const item of block) {
        pending.push(item)
      }
    } else if (isRecord(block)) {
      if (
        block.type === 'image_url' ||
        block.type === 'input_image' ||
        block.type === 'image' ||
        hasImageValue(block.image_url) ||
        hasImageValue(block.image)
      ) {
        return true
      }
      for (const child of Object.values(block)) {
        pending.push(child)
      }
    }
  }
  return false
}

export function resolveGuanlanAutoModel(parsedBody: Record<string, unknown>): AutoModelRouteDecision {
  const messages: unknown[] = Array.isArray(parsedBody.messages) ? parsedBody.messages : []
  const input: unknown[] = Array.isArray(parsedBody.input) ? parsedBody.input : []
  const items = messages.concat(input)
  const latestUser = latestUserEntry(items)
  const text = latestUserText(latestUser, parsedBody.input)
  const turnStartIdx = latestUser ? latestUser.index + 1 : 0
  const recentToolResults = items.slice(turnStartIdx).filter(isToolResultItem).slice(-2)
  const hasMultimodal =
    VISUAL_INTENT.test(text) ||
    (latestUser !== null && hasImageContent(latestUser.message)) ||
    hasImageContent(recentToolResults)

  const route = (tier: GuanlanResolvedTier, reason: string): AutoModelRouteDecision => ({
    tier,
    targetModelKey: tierToModelKey(tier),
    reason,
    hasMultimodal
  })

  if (
    text.length >= 600 ||
    (text.length >= 260 && DEEP_ANALYSIS.test(text)) ||
    ULTRA_RULES.some((rule) => rule.test(text))
  ) {
    return route('ultra', hasMultimodal ? 'multimodal_ultra_deep_analysis' : 'ultra_deep_analysis')
  }
  if (hasMultimodal) {
    return route('pro', 'multimodal_requires_pro')
  }
  if (PRO_RULES.some((rule) => rule.test(text))) {
    return route('pro', 'pro_analysis_or_authoring')
  }
  const toolResultCount = items.filter(isToolResultItem).length
  return toolResultCount >= 3
    ? route('pro', 'pro_tool_chain')
    : route('simple', 'default_simple')
}
