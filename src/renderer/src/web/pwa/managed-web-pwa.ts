import icon192 from '@/assets/pwa/icon-192.png?url'
import icon512 from '@/assets/pwa/icon-512.png?url'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'

const MANAGED_WEB_TITLE = '经营参谋'

function appendMeta(name: string, content: string): void {
  const meta = document.createElement('meta')
  meta.name = name
  meta.content = content
  document.head.append(meta)
}

function appendLink(rel: string, href: string): void {
  const link = document.createElement('link')
  link.rel = rel
  link.href = href
  document.head.append(link)
}

function themeColor(): string {
  return (
    getComputedStyle(document.documentElement).getPropertyValue('--background').trim() || '#0a0a0a'
  )
}

/** Hosted customers install the console to their home screen; no service worker, so no tenant data is cached. */
export function installManagedWebPwa(): void {
  if (!isManagedWebClient()) {
    return
  }
  const color = themeColor()
  document.title = MANAGED_WEB_TITLE
  appendMeta('apple-mobile-web-app-title', MANAGED_WEB_TITLE)
  appendMeta('apple-mobile-web-app-capable', 'yes')
  appendMeta('mobile-web-app-capable', 'yes')
  appendMeta('apple-mobile-web-app-status-bar-style', 'black-translucent')
  appendMeta('theme-color', color)
  appendLink('apple-touch-icon', icon512)
  // Hashed asset names rule out a static manifest file; a blob keeps every icon URL correct under any proxy prefix.
  const manifest = {
    name: MANAGED_WEB_TITLE,
    short_name: MANAGED_WEB_TITLE,
    start_url: window.location.pathname,
    scope: window.location.pathname.replace(/[^/]*$/, ''),
    display: 'standalone',
    background_color: color,
    theme_color: color,
    icons: [
      { src: icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: icon512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: icon512, sizes: '512x512', type: 'image/png', purpose: 'maskable' }
    ]
  }
  appendLink(
    'manifest',
    URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' }))
  )
}
