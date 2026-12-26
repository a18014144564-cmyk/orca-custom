import type { BrowserWindow as ElectronBrowserWindow } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { ORCA_BROWSER_PARTITION } from '../../shared/browser/browser-session-partition'
import { getOrcaProfileBrowserDefaultPartition } from '../../shared/orca-profiles/orca-profiles'
import { DEFAULT_GEMINI_URL } from '../../shared/dispatch/dispatch-model'
import {
  sanitizeGeminiHubPartition,
  validateGeminiHubUrl,
  type GeminiHubPartitionResult
} from '../../shared/dispatch/dispatch-gemini-hub'
import { isChromeShapedSiteHost } from '../../shared/browser/identity/browser-site-hosts'
import {
  buildActivateGeminiNotebookScript,
  isAllowedGoogleUrl
} from '../../shared/dispatch/dispatch-gemini-scripts'
import { buildHubCheckLoginScript } from './gemini-hub-dom-scripts'

const GOOGLE_AUTH_HOSTS = new Set(['accounts.google.com', 'accounts.youtube.com'])
const hubBaseUserAgents = new WeakMap<ElectronBrowserWindow, string>()

function applyHubUserAgentForUrl(win: ElectronBrowserWindow, rawUrl: string): void {
  try {
    const baseUa = hubBaseUserAgents.get(win) ?? win.webContents.getUserAgent()
    hubBaseUserAgents.set(win, baseUa)
    const stripped = baseUa.includes('(KHTML, like Gecko)')
      ? baseUa.replace(/(\)\s+)(?:[^)\s]+\s+)*?(Chrome\/)/, '$1$2')
      : baseUa
    const host = new URL(rawUrl).hostname.toLowerCase()
    if (GOOGLE_AUTH_HOSTS.has(host)) {
      win.webContents.setUserAgent(stripped)
    } else if (isChromeShapedSiteHost(host)) {
      win.webContents.setUserAgent(stripped.replace(/\s+Electron\/\S+/, ''))
    }
  } catch {
    // Keep existing UA when URL parsing or test mocks omit getUserAgent/setUserAgent.
  }
}

const IDLE_DESTROY_MS = 15 * 60 * 1000
const LOAD_READY_TIMEOUT_MS = 12_000

let hubWindow: ElectronBrowserWindow | null = null
let hubPartition: string | null = null
let configuredPartition: string | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null
let taskQueue: Promise<void> = Promise.resolve()
let busyCount = 0
let registeredBrowserWindow: typeof ElectronBrowserWindow | null = null
let registeredPreparePartition: ((partition: string) => Promise<void>) | null = null
let preparedPartition: string | null = null

export function registerGeminiHubBrowserWindow(
  ctor: typeof ElectronBrowserWindow,
  preparePartition?: (partition: string) => Promise<void>
): void {
  registeredBrowserWindow = ctor
  if (preparePartition) {
    registeredPreparePartition = preparePartition
  }
}

export function isElectronAvailable(): boolean {
  return Boolean(process.versions.electron && registeredBrowserWindow)
}

export function hubSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const PARTITION_FILENAME = 'dispatch-gemini-partition.json'

function partitionFilePath(): string | null {
  try {
    return join(getAppEnvironment().getPath('userData'), PARTITION_FILENAME)
  } catch {
    return null
  }
}

function readPersistedPartition(): string | null {
  const file = partitionFilePath()
  if (!file) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf-8'))
    if (
      parsed &&
      typeof parsed === 'object' &&
      'partition' in parsed &&
      typeof parsed.partition === 'string'
    ) {
      return sanitizeGeminiHubPartition(parsed.partition)
    }
  } catch {
    // Missing or unreadable file falls back cleanly.
  }
  return null
}

function writePersistedPartition(partition: string): void {
  const file = partitionFilePath()
  if (!file) {
    return
  }
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ partition }), 'utf-8')
  } catch {
    // Ignore persistence failures on read-only environments.
  }
}

function readActiveProfilePartition(): string | null {
  try {
    const file = join(getAppEnvironment().getPath('userData'), 'orca-profile-index.json')
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf-8'))
    if (
      parsed &&
      typeof parsed === 'object' &&
      'activeProfileId' in parsed &&
      typeof parsed.activeProfileId === 'string' &&
      parsed.activeProfileId.trim().length > 0
    ) {
      return sanitizeGeminiHubPartition(
        getOrcaProfileBrowserDefaultPartition(parsed.activeProfileId.trim())
      )
    }
  } catch {
    // Missing or unreadable profile index falls back to ORCA_BROWSER_PARTITION.
  }
  return null
}

function effectivePartition(): string {
  if (configuredPartition) {
    return configuredPartition
  }
  const persisted = readPersistedPartition()
  if (persisted) {
    configuredPartition = persisted
    return persisted
  }
  return readActiveProfilePartition() ?? ORCA_BROWSER_PARTITION
}

export function destroyHubWindow(): void {
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  const win = hubWindow
  hubWindow = null
  hubPartition = null
  if (win && !win.isDestroyed()) {
    win.destroy()
  }
}

function touchIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer)
  }
  idleTimer = setTimeout(() => {
    destroyHubWindow()
  }, IDLE_DESTROY_MS)
  idleTimer.unref?.()
}

export function isHubBusy(): boolean {
  return busyCount > 0
}

export function hasLiveHubWindow(): boolean {
  return Boolean(hubWindow && !hubWindow.isDestroyed())
}

export function enqueueHubTask<T>(fn: () => Promise<T>): Promise<T> {
  busyCount += 1
  const run = taskQueue.then(() => {
    touchIdleTimer()
    return fn()
  })
  const release = () => {
    busyCount = Math.max(0, busyCount - 1)
  }
  taskQueue = run.then(release, release)
  return run
}

export function setGeminiHubPartition(partition: string): GeminiHubPartitionResult {
  const clean = sanitizeGeminiHubPartition(partition)
  if (!clean) {
    return { ok: false, partition: effectivePartition() }
  }
  if (configuredPartition !== clean) {
    configuredPartition = clean
    writePersistedPartition(clean)
    if (hubPartition && hubPartition !== clean) {
      destroyHubWindow()
    }
  }
  return { ok: true, partition: clean }
}

export async function ensureHubWindow(): Promise<ElectronBrowserWindow> {
  let desired = effectivePartition()
  if (registeredPreparePartition && preparedPartition !== desired) {
    const initial = desired
    await registeredPreparePartition(initial).catch(() => undefined)
    desired = effectivePartition()
    if (desired !== initial) {
      await registeredPreparePartition(desired).catch(() => undefined)
    }
    preparedPartition = desired
  }
  if (hubWindow && !hubWindow.isDestroyed() && hubPartition === desired) {
    return hubWindow
  }
  destroyHubWindow()
  const BrowserWindowCtor = registeredBrowserWindow
  if (!BrowserWindowCtor) {
    throw new Error('gemini_hub_unavailable')
  }
  const win = new BrowserWindowCtor({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      partition: desired,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  applyHubUserAgentForUrl(win, DEFAULT_GEMINI_URL)
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedGoogleUrl(url)) {
      event.preventDefault()
      return
    }
    applyHubUserAgentForUrl(win, url)
  })
  win.on('closed', () => {
    if (hubWindow === win) {
      hubWindow = null
      hubPartition = null
    }
  })
  hubWindow = win
  hubPartition = desired
  return win
}

export async function waitForGeminiReady(win: ElectronBrowserWindow): Promise<{
  loggedIn: boolean
  currentUrl: string
  title: string
}> {
  const deadline = Date.now() + LOAD_READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    const raw: unknown = await win.webContents
      .executeJavaScript(buildHubCheckLoginScript())
      .catch(() => null)
    if (raw && typeof raw === 'object') {
      const loggedIn = 'loggedIn' in raw && raw.loggedIn === true
      const hasSignInCta = 'hasSignInCta' in raw && raw.hasSignInCta === true
      const currentUrl =
        'currentUrl' in raw && typeof raw.currentUrl === 'string' ? raw.currentUrl : ''
      const title = 'title' in raw && typeof raw.title === 'string' ? raw.title : 'Google Gemini'
      if (
        loggedIn ||
        hasSignInCta ||
        currentUrl.includes('accounts.google.com') ||
        currentUrl.includes('consent.google.com')
      ) {
        return { loggedIn, currentUrl, title }
      }
    }
    await hubSleep(400)
  }
  return { loggedIn: false, currentUrl: win.webContents.getURL(), title: 'Google Gemini' }
}

export async function navigateHubToTarget(
  win: ElectronBrowserWindow,
  conversationUrl?: string,
  notebookName?: string
): Promise<{ ok: boolean; loggedIn: boolean; currentUrl: string; title: string; reason?: string }> {
  let targetUrl = DEFAULT_GEMINI_URL
  if (conversationUrl) {
    const valid = validateGeminiHubUrl(conversationUrl)
    if (!valid) {
      return { ok: false, loggedIn: false, currentUrl: '', title: '', reason: 'invalid_url' }
    }
    targetUrl = valid
  }
  const current = win.webContents.getURL()
  if (
    !current ||
    (conversationUrl && current !== targetUrl) ||
    !current.includes('gemini.google.com')
  ) {
    applyHubUserAgentForUrl(win, targetUrl)
    await win.loadURL(targetUrl).catch(() => undefined)
  }
  const ready = await waitForGeminiReady(win)
  if (!ready.loggedIn) {
    return { ok: true, ...ready }
  }
  if (!conversationUrl && notebookName) {
    await win.webContents
      .executeJavaScript(buildActivateGeminiNotebookScript(notebookName))
      .catch(() => undefined)
    await hubSleep(900)
  }
  return { ok: true, ...ready }
}
