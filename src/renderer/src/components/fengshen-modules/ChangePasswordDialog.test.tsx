// @vitest-environment happy-dom

import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChangePasswordDialog from './ChangePasswordDialog'
import ManagedGuanlanShell from './ManagedGuanlanShell'
import { SidebarAccountQuotaCard } from './SidebarAccountQuotaCard'
import {
  changeFengshenOwnPassword,
  fetchFengshenAuthMe,
  logoutManagedWebSession
} from './fengshen-rpc-client'
import type { ManagedUserSummary, UiChangePasswordResult } from './types'
import { readStoredManagedUserSummary, writeStoredManagedUserSummary } from './types-helpers'

const { removeActiveRuntimeEnvironment } = vi.hoisted(() => ({
  removeActiveRuntimeEnvironment: vi.fn()
}))

vi.mock('@/web/runtime/client/web-runtime-session', () => ({
  MANAGED_AUTH_NOTICE_STORAGE_KEY: 'orca.managedAuthNotice',
  removeActiveRuntimeEnvironment
}))
vi.mock('@/web/pwa/managed-web-pwa', () => ({ syncManagedWebDocumentTitle: vi.fn() }))
vi.mock('./fengshen-rpc-client', async (importOriginal) => {
  const real = await importOriginal<typeof import('./fengshen-rpc-client')>()
  return {
    ...real,
    fetchFengshenAuthMe: vi.fn(),
    changeFengshenOwnPassword: vi.fn(),
    logoutManagedWebSession: vi.fn(real.logoutManagedWebSession)
  }
})
vi.mock('@/store/use-app-store-keys', () => ({ useAppStoreKey: () => 'terminal' }))
vi.mock('@/store/actions', () => ({ appStoreActions: {} }))
vi.mock('./ManagedAdvisorChatSurface', () => ({ default: () => null }))
vi.mock('../error-boundaries/RecoverableRenderErrorBoundary', () => ({
  RecoverableRenderErrorBoundary: ({ children }: { children: React.ReactNode }) => children
}))
vi.mock('./GuanlanCompanyAvatar', () => ({ GuanlanCompanyAvatar: () => null }))
vi.mock('./collection-status-store', () => ({
  useCollectionStatusStore: (select: (state: { status: null }) => unknown) => select({ status: null }),
  resolveLiveDataSyncBadgeState: () => ({ tone: 'normal', label: '数据已更新' }),
  refreshGlobalCollectionStatus: vi.fn()
}))
vi.mock('./dingtalk-status-store', () => ({
  useDingTalkStore: () => ({ loaded: true, checking: false, connection: { status: 'disconnected' } }),
  refreshDingTalkStatus: vi.fn()
}))
vi.mock('./managed-chat-store', () => ({
  useManagedChatStore: () => ({ sessions: [], activeSessionId: null }),
  groupChatSessionsByRecency: () => [],
  resetToNewManagedChat: vi.fn(),
  refreshManagedChatHistory: vi.fn()
}))
vi.mock('./usage-quota-store', () => ({
  useUsageQuotaStore: () => ({ loaded: true, loading: false, summary: null, error: null })
}))

const summaryKey = 'orca.managedUserContext'
const noticeKey = 'orca.managedAuthNotice'
const successNotice = '密码已修改，请使用新密码重新登录。'
const succeeded: UiChangePasswordResult = { ok: true, reloginRequired: true }
const fieldNames = ['当前密码', '新密码', '确认新密码'] as const
const employee = { user_id: 7, displayName: '示例员工', role_codes: ['station'] }
let root: Root
let host: HTMLDivElement

function pendingResult<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function dialog(): HTMLDivElement | null {
  return document.querySelector('[role="dialog"][aria-modal="true"]')
}

function button(label: string, scope: ParentNode = document): HTMLButtonElement {
  const result = [...scope.querySelectorAll('button')].find(
    (node) => (node.getAttribute('aria-label') ?? node.textContent?.trim()) === label
  )
  if (!result) throw new Error(`未找到按钮：${label}`)
  return result
}

function field(label: (typeof fieldNames)[number]): HTMLInputElement {
  const result = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)
  if (!result) throw new Error(`未找到输入框：${label}`)
  return result
}

function enter(label: (typeof fieldNames)[number], value: string): void {
  const input = field(label)
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

async function fill(current: string, next: string, confirmation: string): Promise<void> {
  for (const [label, value] of [[fieldNames[0], current], [fieldNames[1], next], [fieldNames[2], confirmation]] as const) {
    await act(() => enter(label, value))
  }
}

function submit(): void {
  dialog()?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

function escape(): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubEnv('VITE_ORCA_MANAGED', '0')
  vi.clearAllMocks()
  sessionStorage.clear()
  localStorage.clear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('restores the sidebar name, seat and admin menus in a new tab with no cached summary', async () => {
  const fresh = pendingResult<ManagedUserSummary>()
  vi.mocked(fetchFengshenAuthMe).mockReturnValueOnce(fresh.promise)
  vi.spyOn(window, 'matchMedia').mockImplementation((media) => ({
    media, matches: true, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: () => true
  }))
  expect(readStoredManagedUserSummary()).toEqual({})
  await act(() => root.render(<ManagedGuanlanShell />))
  expect(host.textContent).not.toContain('团队账号')
  expect(host.textContent).not.toContain('平台运维')
  await act(() => fresh.resolve({
    ...employee, role_codes: ['boss'], is_boss: true, is_superadmin: true
  }))
  expect(fetchFengshenAuthMe).toHaveBeenCalledOnce()
  expect(host.textContent).toContain(employee.displayName)
  expect(host.textContent).toContain('老板')
  expect(button('团队账号', host)).toBeTruthy()
  expect(button('平台运维', host)).toBeTruthy()

  await act(() => {
    const newValue = JSON.stringify({ ...employee, displayName: '示例站长' })
    localStorage.setItem(summaryKey, newValue)
    window.dispatchEvent(new StorageEvent('storage', { key: summaryKey, newValue, storageArea: localStorage }))
  })
  expect(host.textContent).toContain('示例站长')
  expect(host.textContent).not.toContain('团队账号')
  expect(host.textContent).not.toContain('平台运维')
  expect(readStoredManagedUserSummary().role_codes).toEqual(['station'])
  expect(fetchFengshenAuthMe).toHaveBeenCalledOnce()
})

it('syncs both stores, restores a new session and clears both stores on logout', () => {
  const navigate = vi.spyOn(window.location, 'replace').mockImplementation(() => {})
  writeStoredManagedUserSummary({ ...employee, tenantName: '示例企业' })
  writeStoredManagedUserSummary({ ...employee, mustChangePassword: true })
  expect(sessionStorage.getItem(summaryKey)).toBe(localStorage.getItem(summaryKey))
  expect(readStoredManagedUserSummary()).toMatchObject({ ...employee, tenantName: '示例企业' })
  sessionStorage.removeItem(summaryKey)
  expect(readStoredManagedUserSummary().displayName).toBe(employee.displayName)
  expect(sessionStorage.getItem(summaryKey)).toBe(localStorage.getItem(summaryKey))

  logoutManagedWebSession()
  expect(sessionStorage.getItem(summaryKey)).toBeNull()
  expect(localStorage.getItem(summaryKey)).toBeNull()
  expect(sessionStorage.getItem(noticeKey)).toBeNull()
  writeStoredManagedUserSummary(employee)
  sessionStorage.setItem(noticeKey, '旧提示')
  logoutManagedWebSession(successNotice)
  expect(sessionStorage.getItem(summaryKey)).toBeNull()
  expect(localStorage.getItem(summaryKey)).toBeNull()
  expect(sessionStorage.getItem(noticeKey)).toBe(successNotice)
  expect(removeActiveRuntimeEnvironment).toHaveBeenCalledTimes(2)
  expect(navigate).toHaveBeenCalledTimes(2)
})

it('offers every employee the action and opens the lazy dialog from the initial-password hint', async () => {
  const seat = { label: employee.displayName, roleTag: '站长' }
  const props = { seat, showQuota: false, onOpenQuota: vi.fn() }
  await act(() => root.render(<SidebarAccountQuotaCard {...props} userSummary={employee} />))
  expect(button('修改密码', host).title).toBe('修改密码')
  expect(host.textContent).not.toContain('建议修改初始密码')
  expect(dialog()).toBeNull()
  await act(() => root.render(
    <SidebarAccountQuotaCard {...props} userSummary={{ ...employee, mustChangePassword: true }} />
  ))
  await act(async () => {
    button('建议修改初始密码', host).click()
    await import('./ChangePasswordDialog')
  })
  expect(dialog()?.textContent).toContain('修改密码')
  expect(changeFengshenOwnPassword).not.toHaveBeenCalled()
})

describe('password dialog', () => {
  it.each([
    ['empty', '请输入当前密码。'],
    ['short', '新密码长度须为 6～128 位，且不能包含换行或控制字符。'],
    ['control', '新密码长度须为 6～128 位，且不能包含换行或控制字符。'],
    ['mismatch', '两次输入的新密码不一致。'],
    ['same', '新密码不能与当前密码相同。']
  ] as const)('validates %s without making a request', async (scenario, message) => {
    const current = crypto.randomUUID()
    const valid = crypto.randomUUID()
    const next = scenario === 'short' ? valid.slice(0, 5) : scenario === 'same' ? current :
      scenario === 'control' ? `${valid}\u2028` : valid
    await act(() => root.render(<ChangePasswordDialog onClose={vi.fn()} />))
    await fill(scenario === 'empty' ? '' : current, next, scenario === 'mismatch' ? current : next)
    await act(submit)
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(message)
    expect(changeFengshenOwnPassword).not.toHaveBeenCalled()
  })

  it('blocks repeat submission and Escape while pending, then clears the fields and sends the login notice', async () => {
    const currentPassword = ` ${crypto.randomUUID()} `
    const newPassword = crypto.randomUUID()
    const result = pendingResult<UiChangePasswordResult>()
    const onClose = vi.fn()
    vi.mocked(changeFengshenOwnPassword).mockReturnValueOnce(result.promise)
    vi.mocked(logoutManagedWebSession).mockImplementationOnce(() => {})
    await act(() => root.render(<ChangePasswordDialog onClose={onClose} />))
    await fill(currentPassword, newPassword, newPassword)
    await act(() => { submit(); submit(); escape() })
    expect(changeFengshenOwnPassword).toHaveBeenCalledTimes(1)
    expect(changeFengshenOwnPassword).toHaveBeenCalledWith({ currentPassword, newPassword })
    expect(onClose).not.toHaveBeenCalled()
    expect(field('当前密码').disabled).toBe(true)
    await act(() => result.resolve(succeeded))
    expect(dialog()?.querySelectorAll('input')).toHaveLength(0)
    expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe(successNotice)
    await act(() => button('前往重新登录').click())
    expect(logoutManagedWebSession).toHaveBeenCalledTimes(1)
    expect(logoutManagedWebSession).toHaveBeenCalledWith(successNotice)
  })

  it('shows a safe error and discards values and errors on Escape and reopening', async () => {
    function Harness(): React.JSX.Element {
      const [open, setOpen] = useState(true)
      return open ? <ChangePasswordDialog onClose={() => setOpen(false)} /> :
        <button onClick={() => setOpen(true)}>重新打开</button>
    }
    const current = crypto.randomUUID()
    const next = crypto.randomUUID()
    vi.mocked(changeFengshenOwnPassword).mockRejectedValueOnce(new Error(`SELECT ${current}`))
    await act(() => root.render(<Harness />))
    await fill(current, next, next)
    await act(submit)
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe('修改密码失败，请稍后重试。')
    const copy = dialog()?.textContent ?? ''
    expect(copy).not.toMatch(/\b(?:Orca|orcad|OpenCode|Codex|Claude|SELECT|token|HMAC|RPC)\b|\u914d\u5bf9\u94fe\u63a5|\u98ce\u795e\u8d26\u53f7/i)
    await act(escape)
    expect(dialog()).toBeNull()
    await act(() => button('重新打开').click())
    for (const name of fieldNames) expect(field(name).value).toBe('')
    expect(dialog()?.querySelector('[role="alert"]')).toBeNull()
  })
})
