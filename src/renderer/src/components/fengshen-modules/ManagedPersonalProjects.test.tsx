// @vitest-environment happy-dom

import { readFileSync } from 'node:fs'
import { URL } from 'node:url'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import ts from 'typescript-api'
import type { Node } from 'typescript-api'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/workspace/identity/floating-workspace-id'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import type { UiProjectFile, UiProjectGroup, UiProjectRecord } from './fengshen-rpc-client'
import ManagedGuanlanShell from './ManagedGuanlanShell'
import { ManagedSidebarNav } from './ManagedSidebarNav'
import {
  getManagedChatStoreSnapshot,
  resetManagedChatStoreForTest,
  startNewManagedAdvisorChat
} from './managed-chat-store'
import {
  MAX_PROJECT_UPLOAD_BYTES,
  PROJECT_DOWNLOAD_CHUNK_BYTES,
  PROJECT_UPLOAD_CHUNK_BYTES,
  downloadProjectFileAsBlob,
  formatProjectActionError,
  getManagedProjectsStoreSnapshot,
  recordSessionProjectBinding,
  refreshManagedProjects,
  resetManagedProjectsStoreForTest,
  setPendingProjectId,
  uploadProjectFileInChunks
} from './managed-projects-store'

const mocks = vi.hoisted(() => ({
  call: vi.fn(),
  launch: vi.fn(),
  drawerLoaded: vi.fn(),
  user: { role: 'member' }
}))

vi.mock('@/store/use-app-store-keys', () => ({ useAppStoreKey: () => 'terminal' }))
vi.mock('@/store/actions', () => ({ appStoreActions: { setActiveView: vi.fn() } }))
vi.mock('@/app-shell/platform/managed-web-mode', () => ({ isManagedWebClient: () => false }))
vi.mock('@/web/pairing/web-runtime-environment', () => ({ readStoredWebRuntimeEnvironment: vi.fn() }))
vi.mock('@/web/runtime/client/web-runtime-session', () => ({
  DEFAULT_MANAGED_AUTH_EXPIRED_NOTICE: '请重新登录。',
  MANAGED_AUTH_NOTICE_STORAGE_KEY: 'notice',
  getClientForEnvironment: () => ({ call: mocks.call }),
  removeActiveRuntimeEnvironment: vi.fn(),
  triggerManagedAuthExpiredLogout: vi.fn(),
  webRuntimeState: { activeEnvironment: { id: 'test-environment' } }
}))
vi.mock('@/web/pwa/managed-web-pwa', () => ({ syncManagedWebDocumentTitle: vi.fn() }))
vi.mock('@/lib/agent-session/launch/structured-agent-session-launch', () => ({
  startStructuredAgentLaunch: mocks.launch
}))
vi.mock('./types', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./types')>()),
  readStoredManagedUserSummary: () => mocks.user
}))
vi.mock('./types-helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./types-helpers')>()),
  clearStoredManagedUserSummary: vi.fn(),
  subscribeManagedUserSummary: () => () => {},
  writeStoredManagedUserSummary: vi.fn()
}))
vi.mock('../error-boundaries/RecoverableRenderErrorBoundary', () => ({
  RecoverableRenderErrorBoundary: ({ children }: { children: ReactNode }) => children
}))
vi.mock('./collection-status-store', () => ({
  refreshGlobalCollectionStatus: vi.fn(),
  useCollectionStatusStore: () => null,
  resolveLiveDataSyncBadgeState: () => ({ tone: 'normal', label: '数据正常' })
}))
vi.mock('./dingtalk-status-store', () => ({
  refreshDingTalkStatus: vi.fn(),
  useDingTalkStore: () => ({ loaded: true, connection: { status: 'connected' } })
}))
vi.mock('./SidebarAccountQuotaCard', () => ({ SidebarAccountQuotaCard: () => null }))
vi.mock('./ManagedAdvisorChatSurface', () => ({ default: () => null }))
vi.mock('./ManagedProjectDrawer', async (importOriginal) => {
  mocks.drawerLoaded()
  return importOriginal<typeof import('./ManagedProjectDrawer')>()
})

type Input = Record<string, unknown>
type Route = (input: Input) => unknown
const timestamp = '2026-01-01T00:00:00.000Z'
const projectId = 'proj_sales'
const project = {
  projectId, name: '销售分析', groupId: null, instructions: '', createdAt: timestamp, updatedAt: timestamp,
  fileCount: 3
} satisfies UiProjectRecord
const sessions = [
  { sessionId: 'linked', title: '项目历史对话', createdAt: 3, filePath: 'linked.txt' },
  { sessionId: 'quick', title: '普通随手问', createdAt: 2 },
  { sessionId: 'orphan', title: '原项目对话', createdAt: 1 }
]
const sessionProjects = { linked: projectId, orphan: 'proj_missing' }
const projectGroup = { groupId: 'grp_sales', name: '经营分组', createdAt: timestamp, updatedAt: timestamp } satisfies UiProjectGroup
const uploaded = { relativePath: '清单.csv', name: '清单.csv', size: 5, updatedAt: timestamp, source: 'uploaded' } satisfies UiProjectFile
const generated = { relativePath: '报告.txt', name: '报告.txt', size: 12, updatedAt: timestamp, source: 'generated' } satisfies UiProjectFile
let routes: Record<string, Route>
let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('VITE_ORCA_MANAGED', '0')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  window.localStorage.clear()
  mocks.user = { role: 'member' }
  resetManagedChatStoreForTest({ sessions, historyLoaded: true })
  resetManagedProjectsStoreForTest()
  routes = {}
  mocks.call.mockImplementation(async (method: string, input: Input) => {
    const route = routes[method]
    if (!route) {
      throw new Error(`Unexpected method: ${method}`)
    }
    return { ok: true, result: await route(input) }
  })
  mocks.launch.mockReturnValue({ sessionId: 'started' })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function render(content: ReactNode): Promise<void> {
  await act(async () => root.render(content))
}

function button(name: string, container: ParentNode = host): HTMLButtonElement {
  const target = Array.from(container.querySelectorAll('button')).find(
    (item) => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === name
  )
  expect(target, `button ${name}`).toBeDefined()
  return target!
}

function find<T extends HTMLElement = HTMLElement>(selector: string): T {
  const target = host.querySelector<T>(selector)
  expect(target, selector).not.toBeNull()
  return target!
}

async function click(name: string, container?: ParentNode): Promise<void> {
  await act(async () => button(name, container).click())
}

async function change(selector: string, value: string): Promise<void> {
  const target = find<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(selector)
  const setValue = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')?.set
  await act(async () => {
    setValue?.call(target, value)
    target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  })
}

async function submit(): Promise<void> {
  await act(async () => { find('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
}

async function settleImports(): Promise<void> {
  await act(async () => { await vi.dynamicImportSettled() })
}

describe('我的项目', () => {
  it('管理分组与项目，归组对话，且不隐藏随手问或已失去项目的历史', async () => {
    resetManagedProjectsStoreForTest({ projects: [project], sessionProjects, loaded: true })
    routes = {
      'fengshen.projects.createGroup': ({ name }) => ({ group: { ...projectGroup, name } }),
      'fengshen.projects.renameGroup': ({ name }) => ({ ...projectGroup, name }),
      'fengshen.projects.deleteGroup': () => ({ ok: true }),
      'fengshen.projects.create': ({ name }) => ({ project: { ...project, projectId: 'proj_new', name } }),
      'fengshen.projects.update': (input) => ({
        project: { ...getManagedProjectsStoreSnapshot().projects.find((item) => item.projectId === input.projectId), ...input }
      }),
      'fengshen.projects.delete': () => ({ ok: true }),
      'aiVault.deleteSession': () => ({ outcome: 'deleted' })
    }
    await render(<ManagedSidebarNav />)
    const tree = find('[aria-label="我的项目"]')
    const recent = find('[aria-label="近期参谋记录"]')
    expect(recent.textContent).toContain('普通随手问')
    expect(recent.textContent).toContain('原项目对话')
    expect(recent.textContent).not.toContain('项目历史对话')
    await click('销售分析', tree)
    await click('项目历史对话', tree)
    expect(getManagedChatStoreSnapshot().activeSessionId).toBe('linked')
    await click('删除对话', tree)
    await click('删除', tree)
    expect(getManagedProjectsStoreSnapshot().sessionProjects).toEqual({ orphan: 'proj_missing' })

    await click('新建分组', tree)
    await change('[aria-label="分组名称"]', '经营分组')
    await submit()
    await click('重命名分组', tree)
    await change('[aria-label="分组名称"]', '经营资料')
    await click('保存', tree)
    expect(button('经营资料', tree)).toBeDefined()

    await click('更多项目管理', tree)
    await click('重命名项目', tree)
    await change('[aria-label="项目名称"]', '销售复盘')
    await click('保存', tree)
    await click('更多项目管理', tree)
    await click('移动项目', tree)
    await change('[aria-label="移到分组"]', projectGroup.groupId)
    await click('保存', tree)
    expect(getManagedProjectsStoreSnapshot().projects[0]).toMatchObject({ name: '销售复盘', groupId: projectGroup.groupId })
    await click('经营资料', tree)
    expect(tree.textContent).not.toContain('销售复盘')
    await click('删除分组', tree)
    expect(tree.textContent).toContain('仅移出分组，不删项目与资料')
    await click('确认删除', tree)
    expect(getManagedProjectsStoreSnapshot().projects[0]).toMatchObject({ name: '销售复盘', groupId: null })
    expect(button('销售复盘', tree)).toBeDefined()

    await act(async () => recordSessionProjectBinding('quick', projectId))
    expect(recent.textContent).not.toContain('普通随手问')
    await click('更多项目管理', tree)
    await click('删除项目', tree)
    mocks.call.mockResolvedValueOnce({ ok: false, error: { code: 'project_has_active_session' } })
    await click('确认删除', tree)
    expect(tree.textContent).toContain('该项目有正在进行的对话，请先停止对话后再删除。')
    await click('确认删除', tree)
    expect(tree.textContent).not.toContain('销售复盘')
    expect(recent.textContent).toContain('普通随手问')
    expect(getManagedProjectsStoreSnapshot().sessionProjects.quick).toBeUndefined()
    await click('新建项目', tree)
    await change('[aria-label="项目名称"]', '下月计划')
    await click('保存', tree)
    expect(getManagedProjectsStoreSnapshot().projects).toMatchObject([{ name: '下月计划' }])
  })

  it('项目列表空返回时保留本地数据且不提示失败', async () => {
    resetManagedProjectsStoreForTest({ projects: [project], sessionProjects })
    routes['fengshen.projects.list'] = () => undefined
    await refreshManagedProjects()
    expect(getManagedProjectsStoreSnapshot()).toMatchObject({
      projects: [project], sessionProjects, error: null, loading: false
    })
  })

  it('空态显示轻引导卡，点击打开新建项目输入框', async () => {
    resetManagedProjectsStoreForTest({ loaded: true })
    routes['fengshen.projects.list'] = () => ({ groups: [], projects: [], sessionProjects: {} })
    await render(<ManagedSidebarNav />)
    const tree = find('[aria-label="我的项目"]')
    expect(tree.textContent).toContain('新建项目，沉淀资料与对话')
    await click('新建项目，沉淀资料与对话', tree)
    expect(find('[aria-label="项目名称"]')).toBeDefined()
    expect(tree.textContent).not.toContain('新建项目，沉淀资料与对话')
  })

  it('只读运维不显示个人项目，也不拉取项目列表', async () => {
    mocks.user.role = 'ops_readonly'
    await render(<ManagedGuanlanShell />)
    await settleImports()
    expect(host.querySelector('[aria-label="我的项目"]')).toBeNull()
    expect(mocks.call.mock.calls.map(([method]) => method)).not.toContain('fengshen.projects.list')
  })

  it('项目内新开对话切换目录并保存归属，随后普通新对话不沿用项目', async () => {
    resetManagedProjectsStoreForTest({ projects: [project], loaded: true })
    routes['fengshen.projects.bindSession'] = () => ({ ok: true })
    const onNavigate = vi.fn()
    await render(<ManagedSidebarNav onNavigate={onNavigate} />)
    await click('项目内新对话')
    await settleImports()
    expect(onNavigate).toHaveBeenCalledOnce()
    const selector = 'path:projects/proj_sales'
    expect(toRuntimeWorktreeSelector(selector)).toBe(selector)
    expect(toRuntimeWorktreeSelector('id:other')).toBe('id:other')
    expect(mocks.launch).toHaveBeenCalledWith(selector, 'opencode', expect.any(Object))
    expect(mocks.call).toHaveBeenCalledWith('fengshen.projects.bindSession', { sessionId: 'started', projectId }, expect.any(Object))
    expect(getManagedProjectsStoreSnapshot().sessionProjects.started).toBe(projectId)
    await act(async () => setPendingProjectId(projectId))
    await click('新对话')
    expect(getManagedProjectsStoreSnapshot().pendingProjectId).toBeNull()
    expect(getManagedChatStoreSnapshot().activeSessionId).toBeNull()
    mocks.launch.mockReturnValueOnce({ sessionId: 'ordinary' })
    await act(async () => { await startNewManagedAdvisorChat() })
    expect(mocks.launch).toHaveBeenLastCalledWith(FLOATING_TERMINAL_WORKTREE_ID, 'opencode', expect.any(Object))
    expect(getManagedProjectsStoreSnapshot().sessionProjects.ordinary).toBeUndefined()
  })

  it('恢复项目状态条，按需加载抽屉，删除资料后同步计数并保存要求', async () => {
    resetManagedChatStoreForTest({ sessions, activeSessionId: 'linked', historyLoaded: true })
    let files: UiProjectFile[] = [uploaded, generated]
    routes = {
      'fengshen.projects.list': () => ({ groups: [], projects: [project], sessionProjects }),
      'fengshen.projects.files.list': () => ({ files }),
      'fengshen.projects.files.delete': ({ relativePath }) => {
        files = files.filter((file) => file.relativePath !== relativePath)
        return { ok: true }
      },
      'fengshen.projects.update': (input) => ({ ...project, ...input, fileCount: files.length })
    }
    await render(<ManagedGuanlanShell />)
    await settleImports()
    const bar = find('[aria-label="当前项目"]')
    expect(bar.textContent).toContain('销售分析')
    expect(bar.textContent).toContain('3 份资料')
    expect(mocks.drawerLoaded).not.toHaveBeenCalled()
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(mocks.call.mock.calls.map(([method]) => method)).not.toContain('fengshen.projects.files.list')
    button('项目资料与要求', bar).focus()
    await click('项目资料与要求', bar)
    await settleImports()
    const drawer = find('[role="dialog"]')
    expect(mocks.drawerLoaded).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(button('关闭抽屉', drawer))
    expect(button('项目资料', drawer)).toBeDefined()
    expect(drawer.textContent).toContain('上传资料')
    expect(drawer.textContent).toContain('参谋产出')
    expect(bar.textContent).toContain('2 份资料')

    const picker = find<HTMLInputElement>('input[type="file"]')
    Object.defineProperty(picker, 'files', { value: [new File(['a'], '程序.exe')] })
    await act(async () => { picker.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(drawer.textContent).toContain('暂不支持该文件格式')
    await click('删除 清单.csv', drawer)
    await click('确认删除', drawer)
    expect(mocks.call).toHaveBeenCalledWith('fengshen.projects.files.delete', { projectId, relativePath: uploaded.relativePath }, expect.any(Object))
    expect(drawer.textContent).not.toContain('清单.csv')
    expect(bar.textContent).toContain('1 份资料')
    await click('项目要求', drawer)
    await change('textarea', '先核对销售额')
    expect(drawer.textContent).toContain('6/2000')
    await click('保存项目要求', drawer)
    expect(mocks.call).toHaveBeenCalledWith('fengshen.projects.update', { projectId, instructions: '先核对销售额' }, expect.any(Object))
    expect(drawer.textContent).toContain('已保存')
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(button('项目资料与要求', bar))
  })

  it('按 384 KiB 顺序无损上传并推进进度，提前拦截超限及不支持的资料', async () => {
    routes['fengshen.projects.files.uploadChunk'] = ({ offset, fileName, totalSize, contentBase64 }) => ({
      relativePath: fileName, name: fileName, writtenBytes: atob(String(contentBase64)).length,
      completed: Number(offset) + atob(String(contentBase64)).length === totalSize
    })
    const size = PROJECT_UPLOAD_CHUNK_BYTES
    expect(size).toBe(384 * 1024)
    const bytes = new Uint8Array(size + 3).fill(231)
    bytes.set([0, 128, 255], size)
    const progress: number[] = []
    await uploadProjectFileInChunks(projectId, new File([bytes], '明细.csv'), (value) => progress.push(value))
    const calls = mocks.call.mock.calls
    expect(calls.map(([method, input, options]) => [method, input.offset, input.totalSize, options.timeoutMs])).toEqual([
      ['fengshen.projects.files.uploadChunk', 0, bytes.length, 30_000],
      ['fengshen.projects.files.uploadChunk', size, bytes.length, 30_000]
    ])
    expect(atob(calls[0][1].contentBase64)).toBe(String.fromCharCode(231).repeat(size))
    expect(atob(calls[1][1].contentBase64)).toBe(String.fromCharCode(0, 128, 255))
    expect(progress).toEqual([0, 99, 100])
    const oversized = new File([], '大文件.csv')
    Object.defineProperty(oversized, 'size', { value: MAX_PROJECT_UPLOAD_BYTES + 1 })
    await expect(uploadProjectFileInChunks(projectId, oversized)).rejects.toThrow('单个文件不能超过 30 MB')
    for (const name of ['程序.exe', '脚本.sh']) {
      await expect(uploadProjectFileInChunks(projectId, new File(['a'], name))).rejects.toThrow('暂不支持该文件格式')
    }
    expect(mocks.call).toHaveBeenCalledTimes(2)
    mocks.call.mockResolvedValueOnce({ ok: false, error: { code: 'quota_exceeded', message: 'internal details' } })
    await expect(uploadProjectFileInChunks(projectId, new File(['a'], '新表.csv'))).rejects.toThrow('个人工作区空间已满，请先清理旧文件后再上传。')
    expect(formatProjectActionError(new Error('internal details'), '请稍后重试。')).toBe('请稍后重试。')
  })

  it('分片下载以实际读取字节数前进并完整拼回二进制', async () => {
    const parts = [[0, 128, 255], [1, 2]]
    routes['fengshen.projects.files.downloadChunk'] = ({ offset }) => {
      const first = offset === 0
      const bytes = parts[first ? 0 : 1]
      return { name: '明细.csv', totalSize: 5, offset, bytesRead: bytes.length, eof: !first, contentBase64: btoa(String.fromCharCode(...bytes)) }
    }
    const { blob, fileName } = await downloadProjectFileAsBlob(projectId, '明细.csv')
    expect(fileName).toBe('明细.csv')
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual(parts.flat())
    expect(PROJECT_DOWNLOAD_CHUNK_BYTES).toBe(384 * 1024)
    expect(mocks.call.mock.calls).toEqual([0, 3].map((offset) => [
      'fengshen.projects.files.downloadChunk', { projectId, relativePath: '明细.csv', offset, length: PROJECT_DOWNLOAD_CHUNK_BYTES }, { timeoutMs: 30_000 }
    ]))
  })

  it('新增可见文案不暴露技术名词，抽屉入口保持动态导入', () => {
    const forbidden = /\b(?:cwd|worktree|workspace|projects\.json|rpc|orca|orcad|opencode|codex|claude|token|uuid|slug)\b|配对链接|风神账号/i
    const visibleAttributes = new Set(['aria-label', 'title', 'placeholder', 'description', 'alt'])
    const paths = [
      '../../runtime/rpc/targets/runtime-worktree-selector.ts',
      './fengshen-rpc-client.ts',
      './managed-chat-store.ts',
      './managed-projects-store.ts',
      './ManagedSidebarNav.tsx',
      './ManagedGuanlanShell.tsx',
      './ManagedProjectDrawer.tsx'
    ] as const
    const readSource = (name: string): string => readFileSync(new URL(name, import.meta.url), 'utf8')
    for (const name of paths) {
      const file = ts.createSourceFile(name, readSource(name), ts.ScriptTarget.Latest, true)
      function visit(node: Node): void {
        if (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
          const attribute = ts.isJsxAttribute(node.parent) ? node.parent :
            ts.isJsxExpression(node.parent) && ts.isJsxAttribute(node.parent.parent) ? node.parent.parent : null
          const errorLiteral = ts.isNewExpression(node.parent) && node.parent.expression.getText(file) === 'Error'
          if (ts.isJsxText(node) || /[一-龥]/.test(node.text) || errorLiteral || (attribute && visibleAttributes.has(attribute.name.getText(file)))) {
            expect(node.text, name).not.toMatch(forbidden)
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(file)
    }
    const shellSource = readSource('./ManagedGuanlanShell.tsx')
    expect(shellSource).toContain("lazy(() => import('./ManagedProjectDrawer'))")
    expect(`${shellSource}\n${readSource('./ManagedSidebarNav.tsx')}`).not.toMatch(/from\s+['"]\.\/ManagedProjectDrawer['"]/)
  })
})
