import { app, BrowserWindow } from 'electron'
import { loadBrowserHub } from '../browser/hub/browser-hub-loader'
import { registerGeminiHubBrowserWindow } from '../dispatch/gemini-hub-window'
import { registerDesktopOtaHost } from '../ota/desktop-ota-service'
import { restartApp } from './quit/app-relaunch'

export function registerCustomHosts(): void {
  registerGeminiHubBrowserWindow(BrowserWindow, async (partition) => {
    const hub = await loadBrowserHub()
    await hub.browserSessionRegistry.ensureSessionInitialized(partition)
  })
  registerDesktopOtaHost({
    getUserDataPath: () => app.getPath('userData'),
    isPackaged: () => app.isPackaged,
    getAppVersion: () => app.getVersion(),
    relaunchApp: () => {
      void restartApp('installed-bundle-replaced')
    }
  })
}
