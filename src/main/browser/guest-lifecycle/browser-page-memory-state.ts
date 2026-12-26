import { rendererPublicationThrottle } from '../../window/visibility/renderer-publication-throttle'

export type History = {
  entries: { url: string; title: string; pageState?: string }[]
  index: number
}
export type Claim = { held: boolean; operations: number; pendingRendererId?: number }
export type Page = {
  generation: number
  rendererId: number
  partition: string
  guest: Electron.WebContents | null
  claim: Claim
  releaseThrottle: (() => void) | null
  history: History | null
  restoring: Promise<void> | null
  discardAbort?: AbortController | null
  retired: Map<number, { guest: Electron.WebContents; rendererId: number }>
  token: string | null
  invalidation?: { guest: Electron.WebContents; notify: () => void }
}
export const claims = new Map<string, Claim>()
export const pages = new Map<string, Page>()
export const retiredGuests = new Map<
  number,
  { pageId: string; rendererId: number; guest: Electron.WebContents }
>()

export const browserMemoryGeneration = (pageId: string) => pages.get(pageId)?.generation

export function renewHeldThrottle(page: Page, pageId?: string): void {
  const keepLive = page.claim.held || Boolean(pageId?.startsWith('dispatch-gemini-'))
  if (keepLive && page.guest && !page.guest.isDestroyed() && !page.releaseThrottle) {
    page.releaseThrottle = rendererPublicationThrottle.acquire(page.guest)
  }
}
