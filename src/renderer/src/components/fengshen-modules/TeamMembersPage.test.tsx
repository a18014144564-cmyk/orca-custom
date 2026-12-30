// @vitest-environment happy-dom

import { randomUUID } from 'node:crypto'
import { act } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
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

vi.mock('./types', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readStoredManagedUserSummary: () => state.summary
}))
vi.mock('./fengshen-rpc-client', () => ({
  createFengshenTeamMember: vi.fn(),
  fetchFengshenTeamMembersOverview: vi.fn(),
  resetFengshenTeamMemberPassword: vi.fn(),
  setFengshenTeamMemberStatus: vi.fn(),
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
const manager: ManagedUserSummary = {
  user_id: 2,
  role_codes: ['caopan'],
  can_manage_accounts: true
}
const bossRow: UiTeamMember = {
  userId: 1,
  username: 'fixture_owner',
  displayName: '示例老板',
  isBoss: true,
  isActive: true,
  roleCodes: ['boss'],
  roleLabels: ['老板'],
  stationScopeMode: 'company',
  stations: [],
  lastLoginAt: null,
  mustChangePassword: false
}
const managerRow: UiTeamMember = {
  ...bossRow,
  userId: 2,
  username: 'fixture_manager',
  displayName: '示例操盘',
  isBoss: false,
  roleCodes: ['caopan'],
  roleLabels: ['操盘'],
  mustChangePassword: true
}
const workerRow: UiTeamMember = {
  ...managerRow,
  userId: 3,
  username: 'fixture_worker',
  displayName: '示例员工',
  roleCodes: ['op', 'hr'],
  roleLabels: ['运营', '人事'],
  mustChangePassword: false
}
const stations = [
  { sourceAccount: '1', stationId: '11', stationName: '示例甲站' },
  { sourceAccount: '1', stationId: '12', stationName: '示例乙站' }
]
const disabledRow: UiTeamMember = {
  ...workerRow,
  userId: 4,
  username: 'fixture_disabled',
  displayName: '示例停用员工',
  isActive: false,
  roleCodes: ['station_scope_mode'],
  roleLabels: ['station_scope_mode'],
  mustChangePassword: true
}
const overview: UiTeamMembersOverview = {
  ok: true,
  members: [bossRow, managerRow, workerRow, disabledRow],
  activeSourceAccounts: ['1'],
  roles: [
    { code: 'station', label: '站长', assignableByActor: true },
    { code: 'hr', label: '人事', assignableByActor: true },
    { code: 'finance', label: '财务', assignableByActor: true },
    { code: 'op', label: '运营', assignableByActor: true },
    { code: 'caopan', label: '操盘', assignableByActor: true },
    { code: 'boss', label: '老板', assignableByActor: true }
  ],
  stationTree: [{ deliveryLine: '示例配送线', cities: [{ city: '示例城市', stations }] }]
}
const scopedOverview: UiTeamMembersOverview = {
  ...overview,
  members: [
    bossRow,
    managerRow,
    { ...workerRow, stationScopeMode: 'stations', stations },
    disabledRow
  ]
}
const whitelabelPattern =
  /Orca|orcad|OpenCode|Codex|Claude|SQL|\bboss\b|\bcaopan\b|source_account|station_id|role_codes|station_scope_mode|mustChangePassword|\u914d\u5bf9\u94fe\u63a5|\u98ce\u795e\u8d26\u53f7/

let root: Root
let host: HTMLDivElement

function dialog(): HTMLElement {
  const node = document.querySelector<HTMLElement>('[role="dialog"]')
  expect(node).not.toBeNull()
  return node!
}

function button(label: string, scope: ParentNode = document): HTMLButtonElement {
  const node = Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(
    (item) => item.textContent?.trim() === label
  )
  expect(node, label).toBeDefined()
  return node!
}

function adminGroupToggle(): HTMLButtonElement {
  const node = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((item) =>
    item.textContent?.startsWith('管理与配置')
  )
  expect(node, '管理与配置').toBeDefined()
  return node!
}

function field(label: string): HTMLInputElement {
  const panel = dialog()
  const node =
    panel.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`) ??
    Array.from(panel.querySelectorAll('label'))
      .find((item) => item.textContent?.trim() === label)
      ?.querySelector('input')
  expect(node, label).toBeDefined()
  return node!
}

function rows(): HTMLElement[] {
  return Array.from(host.querySelectorAll<HTMLElement>('tbody tr'))
}

function row(name: string): HTMLElement {
  const node = rows().find((item) => item.textContent?.includes(name))
  expect(node, name).toBeDefined()
  return node!
}

function control<T extends HTMLElement>(label: string, scope: ParentNode = host): T {
  const node = scope.querySelector<T>(`[aria-label="${label}"]`)
  expect(node, label).not.toBeNull()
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
  window.localStorage.clear()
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
    expect(host.textContent).not.toContain('团队账号')
    await click(adminGroupToggle())
    await click(button('团队账号'))
    expect(state.setView).toHaveBeenCalledWith('space')
  })

  it.each([
    { role_codes: ['op'] },
    { ...owner, role_codes: ['boss', 'ops_readonly'] },
    { ...manager, role: 'ops_readonly' }
  ])('普通员工与只读运维看不到入口', async (user) => {
    state.summary = user
    await mount(<ManagedSidebarNav />)
    await click(adminGroupToggle())
    expect(host.textContent).not.toContain('团队账号')
  })

  it.each([
    ['boss', '老板'],
    ['caopan', '操盘'],
    ['finance', '财务'],
    ['op', '运营'],
    ['hr', '人事'],
    ['station', '站长']
  ])('展示 %s 的中文岗位', (code, label) => {
    expect(resolveFriendlySeatDisplay({ role_codes: [code.toUpperCase()] })).toEqual({
      label,
      roleTag: label,
      avatarChar: label.at(0)
    })
  })
})

describe('团队账号页面', () => {
  it('统一概览展示成员、改密状态、在职主岗位与管辖范围，且不泄漏内部键名', async () => {
    vi.mocked(fetchFengshenTeamMembersOverview).mockResolvedValue(scopedOverview)
    await mount(<TeamMembersPage />)
    const card = control<HTMLElement>('团队概览')
    expect(card.querySelector('h2')?.textContent).toBe('成员总数')
    expect(card.querySelector('h2 + div p')?.textContent).toBe('4')
    expect(card.textContent).toContain('权限隔离生效中')
    expect(Array.from(card.querySelectorAll('dt, dd'), (item) => item.textContent)).toEqual([
      '在职可用',
      '3',
      '待首次改密',
      '1',
      '已停用',
      '1'
    ])
    expect(card.textContent).toContain('在职岗位结构分布')
    expect(card.textContent).toContain('全公司 2 人 · 按城市/站点隔离 1 人')
    expect(Array.from(card.querySelectorAll('li'), (item) => item.textContent)).toEqual([
      '老板 1 人',
      '操盘 1 人',
      '运营 1 人'
    ])
    expect(row('示例操盘').textContent).toContain('待改密')
    expect(row('示例老板').textContent).toContain('当前账号')
    expect(row('示例员工').querySelector('[title="示例甲站、示例乙站"]')?.textContent).toBe(
      '示例甲站、示例乙站'
    )
    const mobile = host.querySelector('ul[aria-label="团队成员"]')
    expect(mobile?.textContent).toContain('@fixture_worker')
    expect(mobile?.textContent).toContain('示例甲站、示例乙站')
    expect(mobile?.textContent).toContain('重置密码')
    expect(host.textContent).toContain('其他岗位')
    expect(host.textContent).not.toMatch(whitelabelPattern)
  })

  it('支持状态、岗位、姓名、账号、站点及城市筛选，并可重置组合筛选', async () => {
    vi.mocked(fetchFengshenTeamMembersOverview).mockResolvedValue(scopedOverview)
    await mount(<TeamMembersPage />)
    const segment = control<HTMLElement>('成员状态筛选')
    const role = control<HTMLSelectElement>('按岗位筛选')
    const search = control<HTMLInputElement>('搜索成员')
    await click(button('在职 3', segment))
    expect(rows()).toHaveLength(3)
    await click(button('已停用 1', segment))
    expect(rows()).toEqual([row('示例停用员工')])
    await click(button('全部 4', segment))
    expect(rows()).toHaveLength(4)
    async function chooseRole(code: string): Promise<void> {
      await act(async () => {
        role.value = code
        role.dispatchEvent(new Event('change', { bubbles: true }))
      })
    }
    await chooseRole('hr')
    expect(rows()).toEqual([row('示例员工')])
    await chooseRole('all')
    for (const query of ['示例员工', 'FIXTURE_WORKER', '运营', '示例甲站', '示例城市']) {
      await type(search, query)
      expect(rows()).toEqual([row('示例员工')])
    }
    await chooseRole('hr')
    await click(button('已停用 1', segment))
    expect(host.textContent).toContain('未找到符合条件的成员')
    await click(button('重置筛选'))
    expect(button('全部 4', segment).getAttribute('aria-pressed')).toBe('true')
    expect(search.value).toBe('')
    expect(role.value).toBe('all')
    expect(rows()).toHaveLength(4)
  })

  it('暂无团队成员时提示新增，而非提示重置筛选', async () => {
    vi.mocked(fetchFengshenTeamMembersOverview).mockResolvedValue({ ...overview, members: [] })
    await mount(<TeamMembersPage />)
    expect(host.textContent).toContain('暂无团队成员，点击右上角「新增员工」开始开通。')
    expect(host.textContent).not.toContain('重置筛选')
    expect(host.textContent).not.toContain('在职岗位结构分布')
  })

  it('岗位按预设顺序单选，站长锁定范围且支持按城市全选，切回运营恢复默认范围', async () => {
    await mount(<TeamMembersPage />)
    const trigger = button('新增员工')
    await click(trigger)
    expect(dialog().getAttribute('aria-modal')).toBe('true')
    expect(
      Array.from(dialog().querySelectorAll('input[type="radio"]'), (item) =>
        item.getAttribute('aria-label')
      )
    ).toEqual(['老板', '操盘', '运营', '财务', '人事', '站长', '全公司数据', '仅指定站点'])
    for (const description of [
      '全公司经营、账务与账号最高管理权限',
      '统筹区域经营、协助开通与管理日常员工账号',
      '查看所辖区域完单、考勤、排班与日常调度数据',
      '核对线上账单、维护线下成本与经营盈亏台账',
      '管理骑手花名册、入离职记录与保险台账',
      '查看所管辖站点实时运营、考勤与排班明细'
    ]) {
      expect(dialog().textContent).toContain(description)
    }
    expect(dialog().textContent).not.toMatch(whitelabelPattern)
    await click(field('站长'))
    expect(field('仅指定站点').checked).toBe(true)
    expect(field('仅指定站点').disabled).toBe(true)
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
    await click(field('运营'))
    expect(field('运营').checked).toBe(true)
    expect(field('站长').checked).toBe(false)
    expect(field('全公司数据').disabled).toBe(false)
    expect(field('全公司数据').checked).toBe(true)
    expect(dialog().textContent).not.toContain('示例城市')
    await escape()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('空站点清单仍可创建账号，复制交付文案后关闭并清除密码', async () => {
    const tempPassword = randomUUID()
    vi.mocked(fetchFengshenTeamMembersOverview).mockResolvedValue({ ...overview, stationTree: [] })
    vi.mocked(createFengshenTeamMember).mockResolvedValue({ ok: true, userId: 5, tempPassword })
    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new Error('clipboard unavailable'))
      .mockResolvedValue(undefined)
    const oldClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    try {
      await mount(<TeamMembersPage />)
      await click(button('新增员工'))
      await type(field('员工姓名'), '示例新人')
      await type(field('登录账号'), 'fixture_new')
      await click(field('站长'))
      expect(dialog().textContent).toContain('当前暂无已同步的站点清单')
      const drawer = dialog()
      await click(button('创建账号', drawer))
      expect(createFengshenTeamMember).toHaveBeenCalledWith({
        displayName: '示例新人',
        username: 'fixture_new',
        roleCodes: ['station'],
        stationScopeMode: 'stations',
        stations: []
      })
      expect(dialog()).toBe(drawer)
      expect(drawer.textContent).toContain('初始密码已生成')
      expect(drawer.textContent).toContain(`${window.location.origin}/orca/`)
      expect(drawer.textContent).toContain('fixture_new')
      expect(drawer.textContent).toContain(tempPassword)
      expect(drawer.textContent).toContain(
        '初始密码仅显示这一次，关闭后无法再次查看，请立即复制发给员工'
      )
      const copy = button('一键复制登录信息发给员工', drawer)
      await click(copy)
      expect(drawer.textContent).toContain('未能自动复制，请选中上方文字手动复制。')
      await click(copy)
      expect(writeText).toHaveBeenLastCalledWith(
        `员工姓名：示例新人\n登录网址：${window.location.origin}/orca/\n登录账号：fixture_new\n初始密码：${tempPassword}\n请在首次登录后更改密码。`
      )
      expect(drawer.textContent).toContain('已复制，可直接发送给员工')
      await click(button('我已保存并关闭', dialog()))
      expect(document.querySelector('[role="dialog"]')).toBeNull()
      expect(document.body.textContent).not.toContain(tempPassword)
      expect(fetchFengshenTeamMembersOverview).toHaveBeenCalledTimes(2)
    } finally {
      if (oldClipboard) {
        Object.defineProperty(navigator, 'clipboard', oldClipboard)
      } else {
        Reflect.deleteProperty(navigator, 'clipboard')
      }
    }
  })

  it.each([false, true])('编辑时保留锁定岗位且登录账号只读（变更岗位：%s）', async (changeRole) => {
    state.summary = manager
    vi.mocked(fetchFengshenTeamMembersOverview).mockResolvedValue({
      ...overview,
      roles: overview.roles.map((role) => ({
        ...role,
        assignableByActor: !['boss', 'hr'].includes(role.code)
      }))
    })
    vi.mocked(updateFengshenTeamMember).mockResolvedValue({ ok: true, userId: 3 })
    await mount(<TeamMembersPage />)
    await click(button('编辑', row('示例员工')))
    expect(dialog().textContent).toContain('编辑员工')
    expect(field('登录账号').readOnly).toBe(true)
    expect(dialog().textContent).toContain('人事已绑定 · 不可更改')
    expect(dialog().querySelector('input[aria-label="人事"]')).toBeNull()
    if (changeRole) {
      await click(field('财务'))
    }
    await type(field('员工姓名'), '示例改名')
    await click(button('保存修改', dialog()))
    expect(updateFengshenTeamMember).toHaveBeenCalledWith(3, {
      displayName: '示例改名',
      stationScopeMode: 'company',
      stations: [],
      ...(changeRole ? { roleCodes: ['hr', 'finance'] } : {})
    })
  })

  it('重置先确认，新的密码可用 Escape 或点遮罩立即清除', async () => {
    const tempPassword = randomUUID()
    vi.mocked(resetFengshenTeamMemberPassword).mockResolvedValue({
      ok: true,
      userId: 3,
      tempPassword
    })
    await mount(<TeamMembersPage />)
    for (const dismiss of [escape, () => click(dialog().parentElement!)]) {
      await click(button('重置密码', row('示例员工')))
      expect(dialog().textContent).toContain('确定要重置「示例员工」的登录密码吗？')
      expect(dialog().textContent).toContain('旧密码与当前登录会话立即失效，历史数据完整保留')
      expect(resetFengshenTeamMemberPassword).toHaveBeenCalledTimes(dismiss === escape ? 0 : 1)
      await click(button('确认重置密码', dialog()))
      expect(resetFengshenTeamMemberPassword).toHaveBeenLastCalledWith(3)
      expect(dialog().textContent).toContain(tempPassword)
      await dismiss()
      expect(document.body.textContent).not.toContain(tempPassword)
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    }
  })

  it('确认停用再刷新，并可确认恢复员工账号，成功提示按时消失', async () => {
    const status = vi.mocked(setFengshenTeamMemberStatus)
    status.mockResolvedValue({ ok: true, userId: 3 })
    vi.mocked(fetchFengshenTeamMembersOverview)
      .mockResolvedValueOnce(overview)
      .mockResolvedValueOnce({
        ...overview,
        members: [bossRow, managerRow, { ...workerRow, isActive: false }, disabledRow]
      })
    vi.useFakeTimers()
    try {
      await mount(<TeamMembersPage />)
      await click(button('停用', row('示例员工')))
      expect(dialog().textContent).toContain('确定要停用「示例员工」吗？')
      expect(dialog().textContent).toContain(
        '停用后当前登录会话立即失效，该员工将无法登录，历史数据完整保留。'
      )
      expect(status).not.toHaveBeenCalled()
      await click(button('确认停用账号', dialog()))
      expect(status).toHaveBeenLastCalledWith(3, false)
      expect(row('示例员工').textContent).toContain('已停用')
      expect(host.querySelector('[role="status"]')?.textContent).toBe('员工账号已停用。')
      await click(button('启用', row('示例员工')))
      expect(dialog().textContent).toContain('启用后该员工可使用原账号与密码恢复登录。')
      await click(button('确认启用账号', dialog()))
      expect(status).toHaveBeenLastCalledWith(3, true)
      expect(row('示例员工').textContent).toContain('在职')
      const toast = host.querySelector('[role="status"]')
      expect(toast?.textContent).toBe('员工账号已启用。')
      expect(toast?.classList.contains('right-4')).toBe(true)
      await act(async () => {
        vi.advanceTimersByTime(3499)
      })
      expect(toast?.isConnected).toBe(true)
      await act(async () => {
        vi.advanceTimersByTime(1)
      })
      expect(toast?.isConnected).toBe(false)
      expect(fetchFengshenTeamMembersOverview).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('确认弹窗限制焦点，取消后回到触发按钮', async () => {
    await mount(<TeamMembersPage />)
    const trigger = button('重置密码', row('示例员工'))
    await click(trigger)
    const panel = dialog()
    expect(document.activeElement).toBe(panel)
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Tab',
          shiftKey: true,
          bubbles: true,
          cancelable: true
        })
      )
    })
    expect(document.activeElement).toBe(button('确认重置密码', panel))
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
      )
    })
    expect(document.activeElement).toBe(button('取消', panel))
    await escape()
    expect(document.activeElement).toBe(trigger)
    expect(resetFengshenTeamMemberPassword).not.toHaveBeenCalled()
  })

  it('接口报错只显示中文提示，不暴露内部信息', async () => {
    vi.mocked(fetchFengshenTeamMembersOverview).mockRejectedValueOnce(
      new Error('station_scope_mode')
    )
    vi.mocked(resetFengshenTeamMemberPassword).mockRejectedValueOnce(
      new Error('mustChangePassword')
    )
    await mount(<TeamMembersPage />)
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      '暂时无法读取团队账号，请刷新后重试。'
    )
    expect(host.textContent).not.toMatch(whitelabelPattern)
    await click(button('刷新'))
    await click(button('重置密码', row('示例员工')))
    await click(button('确认重置密码', dialog()))
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBe('操作未完成，请稍后重试。')
    expect(dialog().textContent).not.toMatch(whitelabelPattern)
  })

  it('展示合规的读取和创建账号业务提示，刷新后清除读取报错', async () => {
    const loadMessage = '当前账号无权查看团队成员。'
    const createMessage = '登录账号已存在。'
    vi.mocked(fetchFengshenTeamMembersOverview).mockRejectedValueOnce(new Error(loadMessage))
    vi.mocked(createFengshenTeamMember).mockRejectedValueOnce(new Error(createMessage))
    await mount(<TeamMembersPage />)
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(loadMessage)
    await click(button('刷新'))
    expect(host.querySelector('[role="alert"]')).toBeNull()
    await click(button('新增员工'))
    await type(field('员工姓名'), '示例新人')
    await type(field('登录账号'), 'fixture_new')
    await click(field('运营'))
    await click(button('创建账号', dialog()))
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBe(createMessage)
  })

  it('不允许停用自己，操盘手不能操作老板', async () => {
    state.summary = manager
    await mount(<TeamMembersPage />)
    const selfStatus = button('停用', row('示例操盘'))
    expect(selfStatus.disabled).toBe(true)
    expect(selfStatus.title).toBe('不能停用当前账号。')
    for (const label of ['编辑', '重置密码', '停用']) {
      const action = button(label, row('示例老板'))
      expect(action.disabled).toBe(true)
      expect(action.title).toBe('仅老板可操作老板账号。')
    }
    expect(button('编辑', row('示例员工')).disabled).toBe(false)
  })

  it('即使是老板，也不能停用最后一位在职老板', async () => {
    state.summary = { ...owner, user_id: 4 }
    vi.mocked(fetchFengshenTeamMembersOverview).mockResolvedValue({
      ...overview,
      members: [
        bossRow,
        {
          ...bossRow,
          userId: 4,
          username: 'fixture_other',
          displayName: '示例停用老板',
          isActive: false
        }
      ]
    })
    await mount(<TeamMembersPage />)
    expect(button('停用', row('示例老板')).title).toContain('至少保留一位在职老板')
    expect(button('停用', row('示例老板')).disabled).toBe(true)
  })
})
