import { useSyncExternalStore } from 'react'
import * as rpc from './fengshen-rpc-client'
import type {
  UiProjectCreateInput,
  UiProjectFile,
  UiProjectGroup,
  UiProjectRecord,
  UiProjectUpdateInput
} from './fengshen-rpc-client'

type ManagedProjectsState = {
  groups: UiProjectGroup[]
  projects: UiProjectRecord[]
  sessionProjects: Record<string, string>
  loaded: boolean
  loading: boolean
  error: string | null
  activeDrawerProjectId: string | null
  pendingProjectId: string | null
}

function initialState(): ManagedProjectsState {
  return {
    groups: [],
    projects: [],
    sessionProjects: {},
    loaded: false,
    loading: false,
    error: null,
    activeDrawerProjectId: null,
    pendingProjectId: null
  }
}

let state = initialState()
let generation = 0
let dataRevision = 0
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function patch(next: Partial<ManagedProjectsState>): void {
  state = { ...state, ...next }
  listeners.forEach((listener) => listener())
}

function patchData(next: Partial<ManagedProjectsState>): void {
  dataRevision += 1
  patch(next)
}

export function getManagedProjectsStoreSnapshot(): ManagedProjectsState {
  return state
}

export function useManagedProjectsStore<T = ManagedProjectsState>(
  selector?: (state: ManagedProjectsState) => T
): T {
  const snapshot = () => selector ? selector(state) : (state as unknown as T)
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export function resetManagedProjectsStoreForTest(override?: Partial<ManagedProjectsState>): void {
  generation += 1
  patch({ ...initialState(), ...override })
}

export function formatProjectActionError(error: unknown, fallback: string): string {
  try {
    return rpc.describeProjectError(error, fallback)
  } catch {
    return fallback
  }
}

export async function refreshManagedProjects(force = false): Promise<void> {
  if (state.loading || (state.loaded && !force)) {
    return
  }
  const refreshGeneration = generation
  const revision = dataRevision
  patch({ loading: true, error: null })
  try {
    let fetchProjects: typeof rpc.fetchFengshenProjects | undefined
    try {
      fetchProjects = rpc.fetchFengshenProjects
    } catch {
      return
    }
    const data = await fetchProjects?.()
    if (!data || !Array.isArray(data.groups) || !Array.isArray(data.projects) ||
        generation !== refreshGeneration || dataRevision !== revision) {
      return
    }
    patch({
      groups: data.groups,
      projects: data.projects,
      sessionProjects: data.sessionProjects ?? {},
      loaded: true
    })
  } catch (error) {
    if (generation === refreshGeneration && !(error instanceof Error && /登录/.test(error.message))) {
      patch({ error: formatProjectActionError(error, '暂时无法打开项目列表，请重试。') })
    }
  } finally {
    if (generation === refreshGeneration) {
      patch({ loading: false })
    }
  }
}

export async function createProjectGroupAction(name: string): Promise<UiProjectGroup> {
  const group = await rpc.createFengshenProjectGroup(name)
  patchData({ groups: [...state.groups, group] })
  return group
}

export async function renameProjectGroupAction(groupId: string, name: string): Promise<void> {
  const updated = await rpc.renameFengshenProjectGroup(groupId, name)
  patchData({
    groups: state.groups.map((group) => group.groupId === groupId
      ? { ...group, ...updated, name: updated?.name ?? name }
      : group)
  })
}

export async function deleteProjectGroupAction(groupId: string): Promise<void> {
  await rpc.deleteFengshenProjectGroup(groupId)
  patchData({
    groups: state.groups.filter((group) => group.groupId !== groupId),
    projects: state.projects.map((project) => project.groupId === groupId ? { ...project, groupId: null } : project)
  })
}

export async function createProjectAction(input: UiProjectCreateInput): Promise<UiProjectRecord> {
  const project = await rpc.createFengshenProject(input)
  patchData({ projects: [...state.projects, project] })
  return project
}

export async function updateProjectAction(input: UiProjectUpdateInput): Promise<void> {
  const updated = await rpc.updateFengshenProject(input)
  patchData({
    projects: state.projects.map((project) => project.projectId === input.projectId
      ? { ...project, ...input, ...updated }
      : project)
  })
}

export async function deleteProjectAction(projectId: string): Promise<void> {
  await rpc.deleteFengshenProject(projectId)
  patchData({
    projects: state.projects.filter((project) => project.projectId !== projectId),
    sessionProjects: Object.fromEntries(Object.entries(state.sessionProjects).filter(([, id]) => id !== projectId)),
    activeDrawerProjectId: state.activeDrawerProjectId === projectId ? null : state.activeDrawerProjectId,
    pendingProjectId: state.pendingProjectId === projectId ? null : state.pendingProjectId
  })
}

export function recordSessionProjectBinding(sessionId: string, projectId: string | null): void {
  if (projectId === null) {
    removeSessionProjectBindingLocally(sessionId)
  } else if (state.sessionProjects[sessionId] !== projectId) {
    patchData({ sessionProjects: { ...state.sessionProjects, [sessionId]: projectId } })
  }
}

export async function bindSessionProjectAction(sessionId: string, projectId: string | null): Promise<void> {
  const previous = state.sessionProjects[sessionId]
  const started = generation
  await rpc.bindFengshenProjectSession(sessionId, projectId)
  if (started === generation && state.sessionProjects[sessionId] === previous) {
    recordSessionProjectBinding(sessionId, projectId)
  }
}

export function removeSessionProjectBindingLocally(sessionId: string): void {
  if (Object.prototype.hasOwnProperty.call(state.sessionProjects, sessionId)) {
    const sessionProjects = { ...state.sessionProjects }
    delete sessionProjects[sessionId]
    patchData({ sessionProjects })
  }
}

export function updateProjectFileCountLocally(projectId: string, count: number): void {
  if (state.projects.some((project) => project.projectId === projectId && project.fileCount !== count)) {
    patchData({
      projects: state.projects.map((project) =>
        project.projectId === projectId ? { ...project, fileCount: count } : project
      )
    })
  }
}

export function openManagedProjectDrawer(projectId: string | null): void {
  patch({ activeDrawerProjectId: projectId })
}

export function setPendingProjectId(projectId: string | null): void {
  if (state.pendingProjectId !== projectId) {
    patch({ pendingProjectId: projectId })
  }
}

export async function listProjectFiles(projectId: string): Promise<UiProjectFile[]> {
  const files = await rpc.listFengshenProjectFiles(projectId)
  updateProjectFileCountLocally(projectId, files.length)
  return files
}

export async function deleteProjectFileAction(projectId: string, relativePath: string): Promise<void> {
  await rpc.deleteFengshenProjectFile(projectId, relativePath)
}

export const MAX_PROJECT_UPLOAD_BYTES = 30 * 1024 * 1024
export const PROJECT_UPLOAD_CHUNK_BYTES = 384 * 1024
export const PROJECT_DOWNLOAD_CHUNK_BYTES = 384 * 1024
export const ALLOWED_PROJECT_UPLOAD_EXTENSIONS = new Set([
  '.xlsx', '.xls', '.csv', '.pdf', '.docx', '.doc', '.pptx', '.ppt', '.txt', '.md', '.json', '.png', '.jpg', '.jpeg', '.webp'
])

export async function uploadProjectFileInChunks(
  projectId: string,
  file: File,
  onProgress?: (percent: number) => void
): Promise<void> {
  if (file.size > MAX_PROJECT_UPLOAD_BYTES) {
    throw new Error('单个文件不能超过 30 MB，请压缩或拆分后再上传。')
  }
  const extension = /\.[^.]+$/.exec(file.name)?.[0].toLowerCase()
  if (!extension || !ALLOWED_PROJECT_UPLOAD_EXTENSIONS.has(extension)) {
    throw new Error('暂不支持该文件格式，请上传表格、文档、文本或图片文件。')
  }
  let offset = 0
  onProgress?.(0)
  do {
    const bytes = new Uint8Array(await file.slice(offset, offset + PROJECT_UPLOAD_CHUNK_BYTES).arrayBuffer())
    let binary = ''
    for (let index = 0; index < bytes.length; index += 8192) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 8192))
    }
    await rpc.uploadFengshenProjectFileChunk({
      projectId, fileName: file.name, contentBase64: btoa(binary), offset, totalSize: file.size
    })
    offset += bytes.length
    onProgress?.(file.size ? Math.floor(offset / file.size * 100) : 100)
  } while (offset < file.size)
}

export async function downloadProjectFileAsBlob(
  projectId: string,
  relativePath: string
): Promise<{ blob: Blob; fileName: string }> {
  const chunks: ArrayBuffer[] = []
  let offset = 0
  while (true) {
    const chunk = await rpc.downloadFengshenProjectFileChunk({
      projectId, relativePath, offset, length: PROJECT_DOWNLOAD_CHUNK_BYTES
    })
    const binary = atob(chunk.contentBase64)
    if (chunk.offset !== offset || binary.length !== chunk.bytesRead ||
        offset + binary.length > chunk.totalSize ||
        (chunk.eof ? offset + binary.length !== chunk.totalSize : binary.length === 0)) {
      throw new Error('资料内容不完整，请重新下载。')
    }
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index)
    }
    chunks.push(bytes.buffer)
    if (chunk.eof) {
      return { blob: new Blob(chunks), fileName: chunk.name }
    }
    offset += bytes.length
  }
}
