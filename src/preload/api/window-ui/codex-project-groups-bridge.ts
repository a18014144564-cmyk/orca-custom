import { ipcRenderer } from 'electron'
import {
  CODEX_PROJECT_GROUPS_IPC_CHANNELS,
  type CodexProjectGroupsApi,
  type CodexProjectGroupsState
} from '../../../shared/sidebar/codex-project-groups'

export const codexProjectGroupsApi = {
  read: () => ipcRenderer.invoke(CODEX_PROJECT_GROUPS_IPC_CHANNELS.read),
  write: (state) => ipcRenderer.invoke(CODEX_PROJECT_GROUPS_IPC_CHANNELS.write, state),
  checkReload: () => ipcRenderer.invoke(CODEX_PROJECT_GROUPS_IPC_CHANNELS.checkReload),
  onChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: CodexProjectGroupsState): void =>
      callback(state)
    ipcRenderer.on(CODEX_PROJECT_GROUPS_IPC_CHANNELS.changed, listener)
    return () => ipcRenderer.removeListener(CODEX_PROJECT_GROUPS_IPC_CHANNELS.changed, listener)
  }
} satisfies CodexProjectGroupsApi
