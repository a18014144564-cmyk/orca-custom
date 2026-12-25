import type { BrowserWindow as ElectronBrowserWindow } from 'electron'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { DispatchNotebook } from '../../shared/dispatch/dispatch-model'
import type {
  GeminiHubConversationResult,
  GeminiHubMessage,
  GeminiHubScanResult,
  GeminiHubSendResult,
  GeminiHubStatusResult
} from '../../shared/dispatch/dispatch-gemini-hub'
import type { ScannedGeminiNotebook } from '../../shared/dispatch/dispatch-gemini-scripts'
import { mergeScannedNotebooks } from '../../shared/dispatch/dispatch-notebooks'
import { extractDispatchSyncPayload } from '../../shared/dispatch/dispatch-sync'
import { mergeDispatchSyncStore, readDispatchSyncStore } from './dispatch-sync-store'
import {
  buildHubReadConversationScript,
  buildHubScanNotebooksScript,
  buildHubSendMessageScript
} from './gemini-hub-dom-scripts'
import {
  enqueueHubTask,
  ensureHubWindow,
  hubSleep,
  isElectronAvailable,
  navigateHubToTarget,
  setGeminiHubPartition
} from './gemini-hub-window'

export { setGeminiHubPartition }

const POLL_INTERVAL_MS = 600
const STABLE_MS = 1800
const SEND_TIMEOUT_MS = 90_000

async function persistScannedNotebooks(
  scanned: readonly ScannedGeminiNotebook[],
  activeNotebook?: ScannedGeminiNotebook
): Promise<DispatchNotebook[]> {
  const userData = getAppEnvironment().getPath('userData')
  const existing = await readDispatchSyncStore(userData)
  const mergedNotebooks = mergeScannedNotebooks({
    existing: existing.notebooks,
    scanned,
    activeNotebook,
    deletedNotebookIds: existing.deletedNotebookIds
  })
  if (!mergedNotebooks) {
    return existing.notebooks
  }
  const next = await mergeDispatchSyncStore(userData, { ...existing, notebooks: mergedNotebooks })
  return extractDispatchSyncPayload({
    tasks: [],
    notebooks: next.notebooks,
    activeTaskId: null,
    deletedTaskIds: {},
    deletedNotebookIds: {},
    lastSyncedAt: null,
    leftCollapsed: false,
    rightCollapsed: false,
    leftWidth: 224,
    rightWidth: 288
  }).notebooks
}

export async function scanNotebooksOnWindow(
  win: ElectronBrowserWindow,
  forceOpenMenu: boolean
): Promise<DispatchNotebook[]> {
  const raw: unknown = await win.webContents
    .executeJavaScript(buildHubScanNotebooksScript(forceOpenMenu))
    .catch(() => null)
  if (!raw || typeof raw !== 'object') {
    return (await readDispatchSyncStore(getAppEnvironment().getPath('userData'))).notebooks
  }
  const rawList = 'notebooks' in raw && Array.isArray(raw.notebooks) ? raw.notebooks : []
  const scanned: ScannedGeminiNotebook[] = rawList
    .filter(
      (x): x is ScannedGeminiNotebook =>
        Boolean(x) && typeof x === 'object' && 'name' in x && typeof x.name === 'string'
    )
    .map((x) => ({ name: x.name, url: typeof x.url === 'string' ? x.url : '' }))
  const activeRaw = 'activeNotebook' in raw ? raw.activeNotebook : undefined
  const activeNotebook =
    activeRaw &&
    typeof activeRaw === 'object' &&
    'name' in activeRaw &&
    typeof activeRaw.name === 'string'
      ? {
          name: activeRaw.name,
          url: 'url' in activeRaw && typeof activeRaw.url === 'string' ? activeRaw.url : ''
        }
      : undefined
  return persistScannedNotebooks(scanned, activeNotebook)
}

function parseConversationPayload(raw: unknown, fallbackUrl: string): GeminiHubConversationResult {
  if (!raw || typeof raw !== 'object') {
    return {
      available: true,
      loggedIn: false,
      conversationUrl: fallbackUrl,
      title: 'Google Gemini',
      generating: false,
      messages: []
    }
  }
  const rawMsgs = 'messages' in raw && Array.isArray(raw.messages) ? raw.messages : []
  const messages: GeminiHubMessage[] = rawMsgs
    .filter(
      (m): m is GeminiHubMessage =>
        Boolean(m) &&
        typeof m === 'object' &&
        'role' in m &&
        (m.role === 'user' || m.role === 'model') &&
        'text' in m &&
        typeof m.text === 'string'
    )
    .map((m, idx) => ({
      id: typeof m.id === 'string' ? m.id : `${m.role}_${idx}`,
      role: m.role,
      text: m.text
    }))
  return {
    available: true,
    loggedIn: 'loggedIn' in raw && raw.loggedIn === true,
    conversationUrl:
      'conversationUrl' in raw && typeof raw.conversationUrl === 'string'
        ? raw.conversationUrl
        : fallbackUrl,
    title: 'title' in raw && typeof raw.title === 'string' ? raw.title : 'Google Gemini',
    generating: 'generating' in raw && raw.generating === true,
    messages
  }
}

export async function getGeminiHubStatus(): Promise<GeminiHubStatusResult> {
  if (!isElectronAvailable()) {
    return {
      available: false,
      platform: process.platform,
      loggedIn: false,
      reason: 'headless',
      currentUrl: '',
      notebooks: []
    }
  }
  return enqueueHubTask(async () => {
    const win = await ensureHubWindow()
    const nav = await navigateHubToTarget(win)
    const notebooks = nav.loggedIn
      ? await scanNotebooksOnWindow(win, false)
      : (await readDispatchSyncStore(getAppEnvironment().getPath('userData'))).notebooks
    return {
      available: true,
      platform: process.platform,
      loggedIn: nav.loggedIn,
      currentUrl: nav.currentUrl,
      notebooks
    }
  })
}

export async function scanGeminiHubNotebooks(forceOpenMenu = true): Promise<GeminiHubScanResult> {
  if (!isElectronAvailable()) {
    return { available: false, loggedIn: false, reason: 'headless', notebooks: [] }
  }
  return enqueueHubTask(async () => {
    const win = await ensureHubWindow()
    const nav = await navigateHubToTarget(win)
    if (!nav.loggedIn) {
      return { available: true, loggedIn: false, notebooks: [] }
    }
    const notebooks = await scanNotebooksOnWindow(win, forceOpenMenu)
    return { available: true, loggedIn: true, notebooks }
  })
}

export async function readGeminiHubConversation(args: {
  conversationUrl?: string
  notebookName?: string
}): Promise<GeminiHubConversationResult> {
  if (!isElectronAvailable()) {
    return {
      available: false,
      loggedIn: false,
      reason: 'headless',
      conversationUrl: '',
      title: '',
      generating: false,
      messages: []
    }
  }
  return enqueueHubTask(async () => {
    const win = await ensureHubWindow()
    const nav = await navigateHubToTarget(win, args.conversationUrl, args.notebookName)
    if (!nav.ok || !nav.loggedIn) {
      return {
        available: true,
        loggedIn: false,
        reason: nav.reason,
        conversationUrl: nav.currentUrl,
        title: nav.title,
        generating: false,
        messages: []
      }
    }
    const raw: unknown = await win.webContents
      .executeJavaScript(buildHubReadConversationScript())
      .catch(() => null)
    return parseConversationPayload(raw, nav.currentUrl)
  })
}

export async function sendGeminiHubMessage(args: {
  text: string
  conversationUrl?: string
  notebookName?: string
}): Promise<GeminiHubSendResult> {
  if (!isElectronAvailable()) {
    return {
      ok: false,
      available: false,
      loggedIn: false,
      reason: 'headless',
      conversationUrl: '',
      title: '',
      generating: false,
      messages: []
    }
  }
  return enqueueHubTask(async () => {
    const win = await ensureHubWindow()
    const nav = await navigateHubToTarget(win, args.conversationUrl, args.notebookName)
    if (!nav.ok || !nav.loggedIn) {
      return {
        ok: false,
        available: true,
        loggedIn: false,
        reason: nav.reason,
        conversationUrl: nav.currentUrl,
        title: nav.title,
        generating: false,
        messages: []
      }
    }
    const sentRaw: unknown = await win.webContents
      .executeJavaScript(buildHubSendMessageScript(args.text))
      .catch(() => null)
    const sent = Boolean(
      sentRaw && typeof sentRaw === 'object' && 'sent' in sentRaw && sentRaw.sent === true
    )
    const prevCount =
      sentRaw &&
      typeof sentRaw === 'object' &&
      'prevCount' in sentRaw &&
      typeof sentRaw.prevCount === 'number'
        ? sentRaw.prevCount
        : 0
    const prevLast =
      sentRaw &&
      typeof sentRaw === 'object' &&
      'prevLast' in sentRaw &&
      typeof sentRaw.prevLast === 'string'
        ? sentRaw.prevLast
        : ''
    if (!sent) {
      const snap = parseConversationPayload(
        await win.webContents.executeJavaScript(buildHubReadConversationScript()).catch(() => null),
        nav.currentUrl
      )
      return { ok: false, ...snap, reason: 'send_failed' }
    }
    const deadline = Date.now() + SEND_TIMEOUT_MS
    let lastText = ''
    let stableSince = 0
    let latest = parseConversationPayload(null, nav.currentUrl)
    while (Date.now() < deadline) {
      await hubSleep(POLL_INTERVAL_MS)
      latest = parseConversationPayload(
        await win.webContents.executeJavaScript(buildHubReadConversationScript()).catch(() => null),
        win.webContents.getURL()
      )
      const modelMsgs = latest.messages.filter((m) => m.role === 'model')
      const curText = modelMsgs.at(-1)?.text ?? ''
      const hasNewReply = modelMsgs.length > prevCount || (curText !== '' && curText !== prevLast)
      if (hasNewReply && curText === lastText && !latest.generating) {
        if (stableSince === 0) {
          stableSince = Date.now()
        } else if (Date.now() - stableSince >= STABLE_MS) {
          return { ok: true, ...latest, generating: false }
        }
      } else {
        lastText = curText
        stableSince = 0
      }
    }
    return { ok: true, ...latest, generating: true }
  })
}
