import { mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CODEX_PROJECT_GROUPS_FILENAME,
  EMPTY_PROJECT_GROUPS_STATE,
  type CodexProjectGroupsState
} from '../../shared/sidebar/codex-project-groups'
import { CodexProjectGroupsFileStore } from './codex-project-groups-store'

const tempDirs: string[] = []
const activeStores: CodexProjectGroupsFileStore[] = []

async function createTempUserDataDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-codex-project-groups-'))
  tempDirs.push(dir)
  return dir
}

function trackStore(store: CodexProjectGroupsFileStore): CodexProjectGroupsFileStore {
  activeStores.push(store)
  return store
}

afterEach(async () => {
  while (activeStores.length > 0) {
    activeStores.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

describe('CodexProjectGroupsFileStore', () => {
  it('reports exists=false when codex-project-groups.json does not exist yet', async () => {
    const userDataPath = await createTempUserDataDir()
    const store = trackStore(new CodexProjectGroupsFileStore({ userDataPath }))

    const snapshot = await store.read()
    expect(snapshot).toEqual({ exists: false, state: EMPTY_PROJECT_GROUPS_STATE })
    expect(store.filePath).toBe(join(userDataPath, CODEX_PROJECT_GROUPS_FILENAME))
  })

  it('atomically writes sanitized JSON and round-trips without triggering external change', async () => {
    const userDataPath = await createTempUserDataDir()
    const onExternalChange = vi.fn()
    const store = trackStore(
      new CodexProjectGroupsFileStore({ userDataPath, debounceMs: 20, onExternalChange })
    )
    store.startWatching()

    const saved = await store.write({
      byHost: {
        local: {
          groups: [
            { id: 'grp-1', name: '  01_核心业务  ' },
            { id: 'grp-1', name: 'duplicate-ignored' },
            { id: '', name: 'empty-id-ignored' },
            { id: 'grp-empty', name: '   ' }
          ],
          projectGroupMap: {
            'repo:a:local': 'grp-1',
            'folder:f1': 'grp-1',
            'repo:orphan:local': 'grp-missing',
            '': 'grp-1'
          }
        },
        'runtime:mac-1': {
          groups: [],
          projectGroupMap: { 'repo:x:runtime:mac-1': 'grp-none' }
        }
      }
    })

    const expected: CodexProjectGroupsState = {
      byHost: {
        local: {
          groups: [{ id: 'grp-1', name: '01_核心业务' }],
          projectGroupMap: {
            'repo:a:local': 'grp-1',
            'folder:f1': 'grp-1'
          }
        }
      }
    }
    expect(saved).toEqual(expected)

    const diskRaw = await readFile(join(userDataPath, CODEX_PROJECT_GROUPS_FILENAME), 'utf-8')
    expect(JSON.parse(diskRaw)).toEqual(expected)

    const reread = await store.read()
    expect(reread).toEqual({ exists: true, state: expected })

    // Self-write must not re-fire external reload.
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(onExternalChange).not.toHaveBeenCalled()
    expect((await store.checkReload()).changed).toBe(false)
  })

  it('reloads external edits (including atomic temp-rename replacement) and ignores corrupt mid-write JSON', async () => {
    const userDataPath = await createTempUserDataDir()
    const observed: CodexProjectGroupsState[] = []
    const store = trackStore(
      new CodexProjectGroupsFileStore({
        userDataPath,
        debounceMs: 25,
        onExternalChange: (state) => observed.push(state)
      })
    )
    await store.read()
    store.startWatching()

    const targetPath = join(userDataPath, CODEX_PROJECT_GROUPS_FILENAME)
    const v1: CodexProjectGroupsState = {
      byHost: {
        local: {
          groups: [{ id: 'g-win', name: '01_Win' }],
          projectGroupMap: { 'repo:win-1:local': 'g-win' }
        },
        'runtime:mac': {
          groups: [{ id: 'g-mac', name: '01_Mac' }],
          projectGroupMap: { 'repo:mac-1:runtime:mac': 'g-mac' }
        }
      }
    }

    // Simulate external atomic temp-file rename.
    const tmpExternal = join(userDataPath, 'external-write.tmp')
    await writeFile(tmpExternal, JSON.stringify(v1, null, 2), 'utf-8')
    await rename(tmpExternal, targetPath)

    // Wait for watcher or explicitly verify reload catches the change.
    const deadline = Date.now() + 1500
    while (observed.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    if (observed.length === 0) {
      await store.checkReload()
    }
    expect(observed.at(-1)).toEqual(v1)

    // Corrupt partial write must preserve last known valid state.
    await writeFile(targetPath, '{ "byHost": ', 'utf-8')
    const future = new Date(Date.now() + 2000)
    await utimes(targetPath, future, future)
    const corruptCheck = await store.checkReload()
    expect(corruptCheck).toEqual({ changed: false, state: v1 })

    // Subsequent valid external edit updates immediately.
    const v2: CodexProjectGroupsState = {
      byHost: {
        local: {
          groups: [{ id: 'g-win', name: '01_Win_Renamed' }],
          projectGroupMap: { 'repo:win-1:local': 'g-win' }
        }
      }
    }
    await writeFile(targetPath, JSON.stringify(v2, null, 2), 'utf-8')
    const future2 = new Date(Date.now() + 4000)
    await utimes(targetPath, future2, future2)
    const validCheck = await store.checkReload()
    expect(validCheck).toEqual({ changed: true, state: v2 })

    // Deleting the file externally clears state to empty.
    await rm(targetPath)
    const deletedCheck = await store.checkReload()
    expect(deletedCheck).toEqual({ changed: true, state: EMPTY_PROJECT_GROUPS_STATE })
  })
})
