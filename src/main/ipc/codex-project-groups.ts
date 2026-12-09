import { BrowserWindow, ipcMain } from 'electron'
import {
  CODEX_PROJECT_GROUPS_IPC_CHANNELS,
  type CodexProjectGroupsState
} from '../../shared/sidebar/codex-project-groups'
import {
  CodexProjectGroupsFileStore,
  registerActiveCodexProjectGroupsStore,
  unregisterActiveCodexProjectGroupsStore
} from '../sidebar/codex-project-groups-store'

function broadcastCodexProjectGroupsChanged(
  state: CodexProjectGroupsState,
  excludedWebContentsId?: number
): void {
  for (const window of BrowserWindow.getAllWindows()) {
    const isExcluded =
      excludedWebContentsId !== undefined && window.webContents.id === excludedWebContentsId
    if (!window.isDestroyed() && !isExcluded) {
      window.webContents.send(CODEX_PROJECT_GROUPS_IPC_CHANNELS.changed, state)
    }
  }
}

export function registerCodexProjectGroupsHandlers(
  userDataPath: string,
  options: { onStateChanged?: () => void } = {}
): () => void {
  const fileStore = new CodexProjectGroupsFileStore({
    userDataPath,
    onExternalChange: (state) => {
      broadcastCodexProjectGroupsChanged(state)
      options.onStateChanged?.()
    }
  })
  registerActiveCodexProjectGroupsStore(fileStore)
  fileStore.startWatching()

  ipcMain.removeHandler(CODEX_PROJECT_GROUPS_IPC_CHANNELS.read)
  ipcMain.removeHandler(CODEX_PROJECT_GROUPS_IPC_CHANNELS.write)
  ipcMain.removeHandler(CODEX_PROJECT_GROUPS_IPC_CHANNELS.checkReload)

  ipcMain.handle(CODEX_PROJECT_GROUPS_IPC_CHANNELS.read, () => fileStore.read())

  ipcMain.handle(CODEX_PROJECT_GROUPS_IPC_CHANNELS.write, async (event, rawState: unknown) => {
    const saved = await fileStore.write(rawState)
    broadcastCodexProjectGroupsChanged(saved, event.sender.id)
    options.onStateChanged?.()
    return saved
  })

  ipcMain.handle(CODEX_PROJECT_GROUPS_IPC_CHANNELS.checkReload, async () => {
    const { changed, state } = await fileStore.checkReload()
    return changed ? state : null
  })

  return () => {
    unregisterActiveCodexProjectGroupsStore(fileStore)
    fileStore.dispose()
  }
}
