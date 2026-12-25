import guanlanSealSvg from '@/assets/guanlan/guanlan-seal.svg?url'
import icon192 from '@/assets/guanlan/icon-192.png?url'
import icon512 from '@/assets/guanlan/icon-512.png?url'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import {
  GUANLAN_NAME,
  GUANLAN_PRODUCT_TITLE,
  resolveGuanlanCoBranding
} from '@/components/fengshen-modules/GuanlanBrand'
import { readStoredManagedUserSummary } from '@/components/fengshen-modules/types'

function appendMeta(name: string, content: string): void {
  const meta = document.createElement('meta')
  meta.name = name
  meta.content = content
  document.head.append(meta)
}

function appendLink(rel: string, href: string, type?: string): void {
  const link = document.createElement('link')
  link.rel = rel
  link.href = href
  if (type) {
    link.type = type
  }
  document.head.append(link)
}

function replaceManagedFavicon(): void {
  for (const existing of document.head.querySelectorAll('link[rel~="icon"]')) {
    existing.remove()
  }
  appendLink('icon', guanlanSealSvg, 'image/svg+xml')
  appendLink('alternate icon', icon192, 'image/png')
}

export function syncManagedWebDocumentTitle(tenantName?: string | null): void {
  if (!isManagedWebClient()) {
    return
  }
  document.title = resolveGuanlanCoBranding(tenantName).documentTitle
}

function themeColor(): string {
  return (
    getComputedStyle(document.documentElement).getPropertyValue('--background').trim() || '#141416'
  )
}

/** Hosted customers install the console to their home screen; no service worker, so no tenant data is cached. */
export function installManagedWebPwa(): void {
  if (!isManagedWebClient()) {
    return
  }
  const color = themeColor()
  const storedUser = readStoredManagedUserSummary()
  const branding = resolveGuanlanCoBranding(storedUser.tenantName)
  document.title = branding.documentTitle
  replaceManagedFavicon()
  appendMeta('apple-mobile-web-app-title', GUANLAN_NAME)
  appendMeta('apple-mobile-web-app-capable', 'yes')
  appendMeta('mobile-web-app-capable', 'yes')
  appendMeta('apple-mobile-web-app-status-bar-style', 'black-translucent')
  appendMeta('theme-color', color)
  appendLink('apple-touch-icon', icon512)
  // Hashed asset names rule out a static manifest file; a blob keeps every icon URL correct under any proxy prefix.
  const manifest = {
    name: branding.documentTitle || GUANLAN_PRODUCT_TITLE,
    short_name: GUANLAN_NAME,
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
