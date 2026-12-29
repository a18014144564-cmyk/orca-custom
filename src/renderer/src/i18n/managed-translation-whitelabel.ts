export const MANAGED_RELOGIN_COPY = '登录状态已过期，请刷新页面重新登录观澜。'
export const MANAGED_INSECURE_ORIGIN_COPY = '当前页面连接不安全，请使用 HTTPS 重新打开观澜。'
export const MANAGED_SESSION_INVALID_COPY = '登录状态已失效，请刷新页面重新登录观澜。'

const PAIRING_COPY_RE =
  /配对链接|配对码|pairing\s+(?:link|url|code)|ORCA_ALLOW_INSECURE_WEB_PAIRING/i
const PROTECTED_FRAGMENT_OR_BRAND_RE =
  /(?:https?|wss?|orca):\/\/\S+|\/[A-Za-z0-9._/-]*orca[A-Za-z0-9._/-]*|[A-Za-z0-9_-]*orca[A-Za-z0-9_-]*\.[A-Za-z0-9._-]+|[A-Za-z0-9_]+[-_]orca|orca[-_][A-Za-z0-9_]+|\borcad\b|((?<![A-Za-z0-9_./:-])Orca(?![A-Za-z0-9_./:-]))/gi

export function sanitizeManagedTranslation(text: string): string {
  if (PAIRING_COPY_RE.test(text)) {
    return MANAGED_RELOGIN_COPY
  }
  if (!/orca/i.test(text)) {
    return text
  }
  return text.replace(PROTECTED_FRAGMENT_OR_BRAND_RE, (fragment, brand: string | undefined) =>
    brand === undefined ? fragment : '观澜'
  )
}
