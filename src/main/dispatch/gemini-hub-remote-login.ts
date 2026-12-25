import type { BrowserWindow as ElectronBrowserWindow } from 'electron'
import type {
  DispatchGeminiLoginInteractInput,
  GeminiLoginSnapshotResult
} from '../../shared/dispatch/dispatch-gemini-hub'
import { isAllowedGoogleUrl } from '../../shared/dispatch/dispatch-gemini-scripts'
import { buildHubCheckLoginScript } from './gemini-hub-dom-scripts'
import { scanNotebooksOnWindow } from './gemini-hub-driver'
import { enqueueHubTask, ensureHubWindow, hubSleep, isElectronAvailable } from './gemini-hub-window'

const LOGIN_WIDTH = 420
const LOGIN_HEIGHT = 700
const DESKTOP_WIDTH = 1280
const DESKTOP_HEIGHT = 900
const GOOGLE_SIGN_IN_URL =
  'https://accounts.google.com/ServiceLogin?hl=zh-CN&continue=https%3A%2F%2Fgemini.google.com%2Fapp'

const CLEAR_ACTIVE_INPUT_SCRIPT = `(() => {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    el.select?.();
    const proto = tag === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(el, '');
    } else {
      el.value = '';
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  return false;
})();`

const CHECK_PASSWORD_FOCUS_SCRIPT = `(() => {
  const el = document.activeElement;
  const isPwd = Boolean(el && el.tagName === 'INPUT' && el.type === 'password');
  return { isPwd };
})();`

function unavailableSnapshot(reason: string): GeminiLoginSnapshotResult {
  return {
    available: false,
    loggedIn: false,
    reason,
    currentUrl: '',
    width: LOGIN_WIDTH,
    height: LOGIN_HEIGHT,
    focusedIsPassword: false,
    imageDataUrl: ''
  }
}

async function captureLoginSnapshot(
  win: ElectronBrowserWindow
): Promise<GeminiLoginSnapshotResult> {
  const rawLogin: unknown = await win.webContents
    .executeJavaScript(buildHubCheckLoginScript())
    .catch(() => null)
  const loggedIn = Boolean(
    rawLogin && typeof rawLogin === 'object' && 'loggedIn' in rawLogin && rawLogin.loggedIn === true
  )
  const currentUrl = win.webContents.getURL() || ''

  if (loggedIn) {
    win.setContentSize(DESKTOP_WIDTH, DESKTOP_HEIGHT)
    await scanNotebooksOnWindow(win, false).catch(() => [])
    return {
      available: true,
      loggedIn: true,
      currentUrl,
      width: DESKTOP_WIDTH,
      height: DESKTOP_HEIGHT,
      focusedIsPassword: false,
      imageDataUrl: ''
    }
  }

  const [cw, ch] = win.getContentSize()
  if (cw !== LOGIN_WIDTH || ch !== LOGIN_HEIGHT) {
    win.setContentSize(LOGIN_WIDTH, LOGIN_HEIGHT)
    await hubSleep(150)
  }

  const focusRaw: unknown = await win.webContents
    .executeJavaScript(CHECK_PASSWORD_FOCUS_SCRIPT)
    .catch(() => null)
  const focusedIsPassword = Boolean(
    focusRaw && typeof focusRaw === 'object' && 'isPwd' in focusRaw && focusRaw.isPwd === true
  )

  const img = await win.webContents.capturePage()
  const imageDataUrl = `data:image/jpeg;base64,${img.toJPEG(68).toString('base64')}`

  return {
    available: true,
    loggedIn: false,
    currentUrl,
    width: LOGIN_WIDTH,
    height: LOGIN_HEIGHT,
    focusedIsPassword,
    imageDataUrl
  }
}

async function waitPageSettled(win: ElectronBrowserWindow, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!win.webContents.isLoading()) {
      await hubSleep(300)
      return
    }
    await hubSleep(250)
  }
}

export async function getGeminiLoginSnapshot(
  openSignIn = false
): Promise<GeminiLoginSnapshotResult> {
  if (!isElectronAvailable()) {
    return unavailableSnapshot('headless')
  }
  return enqueueHubTask(async () => {
    const win = await ensureHubWindow()
    const currentUrl = win.webContents.getURL() || ''
    if (openSignIn && !currentUrl.includes('accounts.google.com')) {
      win.setContentSize(LOGIN_WIDTH, LOGIN_HEIGHT)
      await win.loadURL(GOOGLE_SIGN_IN_URL).catch(() => undefined)
      await waitPageSettled(win)
    } else if (!currentUrl) {
      win.setContentSize(LOGIN_WIDTH, LOGIN_HEIGHT)
      await win.loadURL(GOOGLE_SIGN_IN_URL).catch(() => undefined)
      await waitPageSettled(win)
    }
    return captureLoginSnapshot(win)
  })
}

export async function interactGeminiLogin(
  params: DispatchGeminiLoginInteractInput
): Promise<GeminiLoginSnapshotResult> {
  if (!isElectronAvailable()) {
    return unavailableSnapshot('headless')
  }
  return enqueueHubTask(async () => {
    const win = await ensureHubWindow()
    const currentUrl = win.webContents.getURL() || ''
    if (!isAllowedGoogleUrl(currentUrl)) {
      return {
        available: true,
        loggedIn: false,
        reason: 'disallowed_origin',
        currentUrl,
        width: LOGIN_WIDTH,
        height: LOGIN_HEIGHT,
        focusedIsPassword: false,
        imageDataUrl: ''
      }
    }

    if (params.action === 'tap') {
      const [width, height] = win.getContentSize()
      const x = Math.round(Math.min(Math.max(params.xRatio, 0), 1) * width)
      const y = Math.round(Math.min(Math.max(params.yRatio, 0), 1) * height)
      win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
      win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
      win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
      await hubSleep(450)
    } else if (params.action === 'text') {
      // Never log or persist params.text — it may contain credentials.
      await win.webContents.executeJavaScript(CLEAR_ACTIVE_INPUT_SCRIPT).catch(() => undefined)
      await win.webContents.insertText(params.text)
      if (params.submit !== false) {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
        await hubSleep(900)
        await waitPageSettled(win, 5000)
      } else {
        await hubSleep(250)
      }
    } else if (params.action === 'key') {
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: params.key })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: params.key })
      await hubSleep(350)
    } else if (params.action === 'back' && win.webContents.navigationHistory.canGoBack()) {
      win.webContents.navigationHistory.goBack()
      await hubSleep(500)
      await waitPageSettled(win, 4000)
    }

    return captureLoginSnapshot(win)
  })
}
