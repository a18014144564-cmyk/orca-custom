// @vitest-environment happy-dom

import { randomUUID } from 'node:crypto'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createFengshenTeamMember,
  fetchFengshenTeamMembersOverview,
  resetFengshenTeamMemberPassword,
  setFengshenTeamMemberStatus,
  updateFengshenTeamMember
} from './fengshen-rpc-client'
import { ManagedSidebarNav, resolveFriendlySeatDisplay } from './ManagedSidebarNav'
import TeamMembersPage from './TeamMembersPage'
import type { ManagedUserSummary, UiTeamMember, UiTeamMembersOverview } from './types'

const state = vi.hoisted(() => ({ summary: {} as ManagedUserSummary, setView: vi.fn() }))

vi.mock('./types', () => ({
  readStoredManagedUserSummary: () => state.summary,
  sanitizeUiErrorMessage: (message: string, fallback: string) => message || fallback
}))
vi.mock('./fengshen-rpc-client', () => ({
  createFengshenTeamMember: vi.fn(), fetchFengshenTeamMembersOverview: vi.fn(),
  resetFengshenTeamMemberPassword: vi.fn(), setFengshenTeamMemberStatus: vi.fn(),
  updateFengshenTeamMember: vi.fn()
}))
vi.mock('@/store/actions', () => ({ appStoreActions: { setActiveView: state.setView } }))
vi.mock('@/store/use-app-store-keys', () => ({ useAppStoreKey: () => 'terminal' }))
vi.mock('./collection-status-store', () => ({
  useCollectionStatusStore: () => null,
  resolveLiveDataSyncBadgeState: () => ({ tone: 'normal', label: '已同步' })
}))
vi.mock('./managed-chat-store', () => ({
  useManagedChatStore: () => ({ sessions: [], activeSessionId: null }),
  groupChatSessionsByRecency: () => [],
  resetToNewManagedChat: vi.fn()
}))
vi.mock('./dingtalk-status-store', () => ({
  useDingTalkStore: () => ({ loaded: true, checking: false, connection: { status: 'not_bound' } }),
  refreshDingTalkStatus: vi.fn()
}))
vi.mock('./SidebarAccountQuotaCard', () => ({ SidebarAccountQuotaCard: () => null }))

const owner: ManagedUserSummary = { user_id: 1, role: 'owner', role_codes: ['boss'], is_boss: true }
const manager: ManagedUserSummary = { user_id: 2, role_codes: ['caopan'], can_manage_accounts: true }
const bossRow: UiTeamMember = {
  userId: 1, username: 'fixture_owner', displayName: '示例老板', isBoss: true, isActive: true,
  roleCodes: ['boss'], roleLabels: ['老板'], stationScopeMode: 'company', stations: [],
  lastLoginAt: null, mustChangePassword: false
}
const managerRow: UiTeamMember = {
  ...bossRow, userId: 2, username: 'fixture_manager', displayName: '示例操盘', isBoss: false,
  roleCodes: ['caopan'], roleLabels: ['操盘'], mustChangePassword: true
}
const workerRow: UiTeamMember = {
  ...managerRow, userId: 3, username: 'fixture_worker', displayName: '示例员工',
  roleCodes: ['op', 'hr'], roleLabels: ['运营', '人事'], mustChangePassword: false
}
const stations = [
  { sourceAccount: '1', stationId: '11', stationName: '示例甲站' },
  { sourceAccount: '1', stationId: '12', stationName: '示例乙站' }
]
const overview: UiTeamMembersOverview = {
  ok: true, members: [bossRow, managerRow, workerRow], activeSourceAccounts: ['1'],
  roles: [
    { code: 'op', label: '运营', assignableByActor: true },
    { code: 'station', label: '站长', assignableByActor: true },
    { code: 'hr', label: '人事', assignableByActor: false },
    { code: 'boss', label: '老板', assignableByActor: false }
  ],
  stationTree: [{ deliveryLine: '示例配送线', cities: [{ city: '示例城市', stations }] }]
}

let root: Root
let host: HTMLDivElement

function dialog(): HTMLElement {
  const node = document.querySelector<HTMLElement>('[role="dialog"]')
  expect(node).not.toBeNull()
  return node!
}

function button(label: string, scope: ParentNode = document): HTMLButtonElement {
  const node = Array.from(scope.querySelectorAll<HTMLButtonElement>('button'))
    .find((item) => item.textContent?.trim() === label)
  expect(node, label).toBeDefined()
  return node!
}

function field(label: string): HTMLInputElement {
  const node = Array.from(dialog().querySelectorAll('label'))
    .find((item) => item.textContent?.trim() === label)?.querySelector('input')
  expect(node, label).toBeDefined()
  return node!
}

function row(name: string): HTMLElement {
  const node = Array.from(host.querySelectorAll<HTMLElement>('tbody tr')).find((item) => item.textContent?.includes(name))
  expect(node, name).toBeDefined()
  return node!
}

async function mount(node: ReactNode): Promise<void> {
  await act(async () => root.render(node))
}

async function click(node: HTMLElement): Promise<void> {
  await act(async () => node.click())
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function escape(): Promise<void> {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  state.summary = owner
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  vi.mocked(fetchFengshenTeamMembersOverview).mockResolvedValue(overview)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe('团队账号入口', () => {
  it.each([owner, manager])('授权席位可以切换到团队账号', async (user) => {
    state.summary = user
    await mount(<ManagedSidebarNav />)
    await click(button('团队账号'))
    expect(state.setView).toHaveBeenCalledWith('space')
  })

  it.each([{ role_codes: ['op'] }, { ...owner, role_codes: ['boss', 'ops_readonly'] }, { ...manager, role: 'ops_readonly' }])(
    '普通员工与只读运维看不到入口', async (user) => {
      state.summary = user
      await mount(<ManagedSidebarNav />)
      expect(host.textContent).not.toContain('团队账号')
    }
  )

  it.each([['boss', '老板'], ['caopan', '操盘'], ['finance', '财务'], ['op', '运营'], ['hr', '人事'], ['station', '站长']])(
    '展示 %s 的中文岗位', (code, label) => {
      expect(resolveFriendlySeatDisplay({ role_codes: [code.toUpperCase()] })).toEqual({ label, roleTag: label, avatarChar: label[0] })
    }
  )
})

describe('团队账号页面', () => {
  it('显示团队概览，选站长后锁定范围，并能按城市勾选和取消', async () => {
    await mount(<TeamMembersPage />)
    expect(host.textContent).toContain('成员总数')
    expect(host.textContent).toContain('在职人数')
    expect(row('示例操盘').textContent).toContain('待改密')
    expect(row('示例老板').textContent).toContain('当前账号')
    expect(host.textContent).not.toMatch(/Orca|orcad|OpenCode|Codex|Claude|SQL|source_account|station_id|role_codes|\u914d\u5bf9\u94fe\u63a5|\u98ce\u795e\u8d26\u53f7/)
    await click(button('新增员工'))
    expect(dialog().getAttribute('aria-modal')).toBe('true')
    expect(dialog().textContent).not.toContain('人事')
    await click(field('站长'))
    expect(field('仅指定站点').checked).toBe(true)
    expect(field('全公司数据').disabled).toBe(true)
    expect(dialog().textContent).toContain('站长岗位默认仅可查看所管辖站点的数据')
    expect(dialog().textContent).toContain('示例配送线')
    expect(dialog().textContent).toContain('示例城市')
    await click(button('全选', dialog()))
    expect(field('示例甲站').checked).toBe(true)
    expect(field('示例乙站').checked).toBe(true)
    expect(dialog().textContent).toContain('已选 2 个站点')
    await click(button('取消全选', dialog()))
    expect(dialog().textContent).toContain('已选 0 个站点')
    await escape()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it('空站点清单仍可创建账号，复制交付文案后关闭并清除密码', async () => {
    const tempPassword = randomUUID()
    vi.mocked(fetchFengshenTeamMembersOverview).mockResolvedValue({ ...overview, stationTree: [] })
    vi.mocked(createFengshenTeamMember).mockResolvedValue({ ok: true, userId: 4, tempPassword })
    const writeText = vi.fn().mockResolvedValue(undefined)
    const oldClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      await mount(<TeamMembersPage />)
      await click(button('新增员工'))
      await type(field('员工姓名'), '示例新人')
      await type(field('登录账号'), 'fixture_new')
      await click(field('站长'))
      expect(dialog().textContent).toContain('当前暂无已同步的站点清单')
      await click(button('创建账号', dialog()))
      expect(createFengshenTeamMember).toHaveBeenCalledWith({ displayName: '示例新人', username: 'fixture_new', roleCodes: ['station'], stationScopeMode: 'stations', stations: [] })
      expect(dialog().textContent).toContain(`${window.location.origin}/orca/`)
      expect(dialog().textContent).toContain('fixture_new')
      expect(dialog().textContent).toContain(tempPassword)
      expect(dialog().textContent).toContain('初始密码仅显示这一次，关闭后无法再次查看，请立即复制发给员工')
      await click(button('一键复制交付文案', dialog()))
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`员工姓名：示例新人\n登录网址：${window.location.origin}/orca/\n登录账号：fixture_new\n初始密码：${tempPassword}`))
      expect(dialog().textContent).toContain('已复制')
      await click(button('我已保存并关闭', dialog()))
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      expect(document.body.textContent).not.toContain(tempPassword)
      expect(fetchFengshenTeamMembersOverview).toHaveBeenCalledTimes(2)
    } finally {
      if (oldClipboard) Object.defineProperty(navigator, 'clipboard', oldClipboard)
      else Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it('编辑时保留不可更改的岗位且登录账号只读', async () => {
    vi.mocked(updateFengshenTeamMember).mockResolvedValue({ ok: true, userId: 3 })
    await mount(<TeamMembersPage />)
    await click(button('编辑', row('示例员工')))
    expect(dialog().textContent).toContain('编辑员工')
    expect(field('登录账号').readOnly).toBe(true)
    expect(field('人事不可更改').disabled).toBe(true)
    await type(field('员工姓名'), '示例改名')
    await click(button('保存修改', dialog()))
    expect(updateFengshenTeamMember).toHaveBeenCalledWith(3, { displayName: '示例改名', stationScopeMode: 'company', stations: [] })
  })

  it('重置先确认，新的密码可用 Escape 或点遮罩立即清除', async () => {
    const tempPassword = randomUUID()
    vi.mocked(resetFengshenTeamMemberPassword).mockResolvedValue({ ok: true, userId: 3, tempPassword })
    await mount(<TeamMembersPage />)
    for (const dismiss of [escape, () => click(dialog().parentElement!)]) {
      await click(button('重置密码', row('示例员工')))
      expect(dialog().textContent).toContain('旧密码将失效')
      await click(button('确认重置密码', dialog()))
      expect(resetFengshenTeamMemberPassword).toHaveBeenLastCalledWith(3)
      expect(dialog().textContent).toContain(tempPassword)
      await dismiss()
      expect(document.body.textContent).not.toContain(tempPassword)
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    }
  })

  it('确认停用再刷新，并可确认恢复员工账号', async () => {
    const status = vi.mocked(setFengshenTeamMemberStatus)
    status.mockResolvedValue({ ok: true, userId: 3 })
    vi.mocked(fetchFengshenTeamMembersOverview)
      .mockResolvedValueOnce(overview)
      .mockResolvedValueOnce({ ...overview, members: [bossRow, managerRow, { ...workerRow, isActive: false }] })
    await mount(<TeamMembersPage />)
    await click(button('停用', row('示例员工')))
    expect(status).not.toHaveBeenCalled()
    await click(button('确认停用', dialog()))
    expect(status).toHaveBeenLastCalledWith(3, false)
    expect(row('示例员工').textContent).toContain('已停用')
    await click(button('启用', row('示例员工')))
    await click(button('确认启用', dialog()))
    expect(status).toHaveBeenLastCalledWith(3, true)
    expect(fetchFengshenTeamMembersOverview).toHaveBeenCalledTimes(3)
  })

  it('不允许停用自己，操盘手不能操作老板', async () => {
    state.summary = manager
    await mount(<TeamMembersPage />)
    expect(button('停用', row('示例操盘')).disabled).toBe(true)
    for (const label of ['编辑', '重置密码', '停用']) {
      expect(button(label, row('示例老板')).disabled).toBe(true)
    }
    expect(button('编辑', row('示例员工')).disabled).toBe(false)
  })

  it('即使是老板，也不能停用最后一位在职老板', async () => {
    state.summary = { ...owner, user_id: 4 }
    vi.mocked(fetchFengshenTeamMembersOverview).mockResolvedValue({ ...overview,
      members: [bossRow, { ...bossRow, userId: 4, username: 'fixture_other', displayName: '示例停用老板', isActive: false }]
    })
    await mount(<TeamMembersPage />)
    expect(button('停用', row('示例老板')).title).toContain('至少保留一位在职老板')
    expect(button('停用', row('示例老板')).disabled).toBe(true)
  })
})
