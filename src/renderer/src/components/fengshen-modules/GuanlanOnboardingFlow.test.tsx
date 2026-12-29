// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appStoreActions } from '@/store/actions'
import GuanlanOnboardingFlow, {
  GuanlanPersonaEditDialog,
  type GuanlanOnboardingFlowProps
} from './GuanlanOnboardingFlow'
import {
  fetchFengshenCollectionStatus,
  performFengshenCollectionAction,
  recheckFengshenRemoteLogin,
  updateFengshenPersona,
  type UiCollectionStatus,
  type UiCollectionTaskStatus,
  type UiRemoteLoginRecheckResult
} from './fengshen-rpc-client'
import { CORE_FAST_TASK_SPECS, validateClientPersonaName } from './persona-validation'

vi.mock('@/store/actions', () => ({ appStoreActions: { setActiveView: vi.fn() } }))
vi.mock('./fengshen-rpc-client', () => ({
  fetchFengshenCollectionStatus: vi.fn(),
  performFengshenCollectionAction: vi.fn(),
  recheckFengshenRemoteLogin: vi.fn(),
  updateFengshenPersona: vi.fn()
}))

const recheckResult: UiRemoteLoginRecheckResult = {
  outcome: 'recovered',
  message: '',
  recheckTriggered: true,
  readOnlyGrace: false,
  diagnosis: { code: '', reason: null, suggestion: null, suggestedAction: 'none' }
}

vi.mock('./RemoteLoginModal', () => ({
  RemoteLoginModal: ({
    onClose,
    onRecheckFinished
  }: {
    onClose: () => void
    onRecheckFinished: (result: UiRemoteLoginRecheckResult) => void
  }) => (
    <div role="dialog" aria-label="风神远程登录">
      <button type="button" onClick={onClose}>关闭登录窗口</button>
      <button type="button" onClick={() => onRecheckFinished(recheckResult)}>我已完成登录</button>
      <button type="button" onClick={() => onRecheckFinished({ ...recheckResult, outcome: 'needs_attention' })}>
        尚未登录
      </button>
      <button type="button" onClick={() => onRecheckFinished({ ...recheckResult, outcome: 'rechecking' })}>
        正在确认登录
      </button>
    </div>
  )
}))

const persona = {
  displayName: '朱成辰',
  aiName: '',
  userCallName: '',
  onboardingCompleted: false,
  updatedAt: null
}
const namedPersona = { ...persona, aiName: '二蛋', userCallName: '大哥' }
const finishedPersona = { ...namedPersona, onboardingCompleted: true }
const boss = {
  username: 'zcc_boss',
  displayName: '朱成辰',
  is_boss: true,
  is_superadmin: false,
  role: 'owner',
  scope_mode: 'unrestricted'
} as GuanlanOnboardingFlowProps['user']

function status(states: UiCollectionTaskStatus[] = [], loginNeeded = false): UiCollectionStatus {
  return {
    overallStatus: loginNeeded ? 'paused_login_expired' : 'normal',
    mode: 'cloud',
    lastSuccessAt: null,
    canManage: false,
    diagnosis: {
      reason: null,
      suggestion: null,
      suggestedAction: loginNeeded ? 'relogin_required' : 'none'
    },
    tasks: CORE_FAST_TASK_SPECS.map(({ taskKey, label }, index) => ({
      taskKey,
      name: label,
      status: states[index] ?? 'pending',
      lastSuccessAt: null,
      failureSummary: null
    }))
  }
}

function renderFlow(overrides: Partial<GuanlanOnboardingFlowProps> = {}) {
  const props: GuanlanOnboardingFlowProps = {
    persona,
    user: boss,
    creating: false,
    onPersonaChange: vi.fn(),
    onSkip: vi.fn(),
    onStartFirstChat: vi.fn(),
    ...overrides
  }
  return { props, ...render(<GuanlanOnboardingFlow {...props} />) }
}

function answer(label: string, value: string, keyCode = 13): void {
  const input = screen.getByLabelText(label)
  fireEvent.change(input, { target: { value } })
  fireEvent.keyDown(input, { key: 'Enter', keyCode })
}

function enterNames(): void {
  answer('给参谋起个名字', '二蛋')
  answer('希望参谋怎么称呼你', '大哥')
}

async function openLogin(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: '打开风神远程登录' }))
  return screen.findByRole('dialog', { name: '风神远程登录' })
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

async function clickAndFlush(button: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(button)
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(updateFengshenPersona).mockImplementation(async (input) =>
    input.onboardingCompleted ? finishedPersona : namedPersona
  )
  vi.mocked(fetchFengshenCollectionStatus).mockResolvedValue(status())
  vi.mocked(performFengshenCollectionAction).mockResolvedValue({ ok: true })
  vi.mocked(recheckFengshenRemoteLogin).mockResolvedValue(recheckResult)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('首次见面的对话引导', () => {
  it('新老板定下称呼，登录后自动采集，按 4 秒播报并开启首问', async () => {
    vi.mocked(fetchFengshenCollectionStatus)
      .mockResolvedValueOnce(status([], true))
      .mockResolvedValueOnce(status())
      .mockResolvedValueOnce(status(['running', 'success']))
      .mockResolvedValueOnce(status(['success', 'success', 'success', 'success']))
    const { container, props } = renderFlow()
    expect(container.textContent).toContain('你好，朱成辰！')
    expect(container.textContent).not.toContain('zcc_boss')

    answer('给参谋起个名字', '甲'.repeat(17))
    expect(screen.getByRole('alert').textContent).toContain('最多 16 个字')
    for (const invalid of ['小#澜', 'ｓｙｓｔｅｍ', '小密码']) {
      answer('给参谋起个名字', invalid)
      expect(screen.getByRole('alert').textContent).toContain('特殊符号或敏感词')
    }
    answer('给参谋起个名字', '二蛋', 229)
    expect(screen.queryByLabelText('希望参谋怎么称呼你')).toBeNull()
    expect(updateFengshenPersona).not.toHaveBeenCalled()
    answer('给参谋起个名字', '二蛋')
    expect(container.textContent).toContain('太好了，我以后就叫「二蛋」啦')
    answer('希望参谋怎么称呼你', '大哥')
    expect(updateFengshenPersona).toHaveBeenCalledWith({ aiName: '二蛋', userCallName: '大哥' })

    const dialog = await openLogin()
    expect(container.textContent).toContain('记住了，大哥！以后我就是你的专属参谋「二蛋」')
    expect(props.onPersonaChange).toHaveBeenCalledWith(namedPersona)
    vi.useFakeTimers()
    const clearInterval = vi.spyOn(window, 'clearInterval')
    await clickAndFlush(within(dialog).getByRole('button', { name: '我已完成登录' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(performFengshenCollectionAction).toHaveBeenCalledOnce()
    expect(performFengshenCollectionAction).toHaveBeenCalledWith({ action: 'trigger', taskKey: 'core_fast' })
    expect(screen.getAllByText('排队中')).toHaveLength(4)
    expect(container.textContent).toContain('其余低频大表留给后台定时慢慢跑')
    await advance(3999)
    expect(fetchFengshenCollectionStatus).toHaveBeenCalledTimes(2)
    await advance(1)
    expect(fetchFengshenCollectionStatus).toHaveBeenCalledTimes(3)
    expect(screen.getByText('采集中')).toBeTruthy()
    expect(screen.getByText('已入库')).toBeTruthy()
    await advance(4000)
    expect(updateFengshenPersona).toHaveBeenLastCalledWith({ onboardingCompleted: true })
    expect(props.onPersonaChange).toHaveBeenLastCalledWith(finishedPersona)
    expect(container.textContent).toContain('4 项核心数据已经同步到位啦')
    expect(clearInterval).toHaveBeenCalled()
    await advance(4000)
    expect(fetchFengshenCollectionStatus).toHaveBeenCalledTimes(4)

    fireEvent.click(screen.getByRole('button', { name: '打开数据采集检查定时时间' }))
    expect(appStoreActions.setActiveView).toHaveBeenCalledWith('artifacts')
    const questions = within(screen.getByRole('group', { name: '第一次提问' })).getAllByRole('button')
    expect(questions).toHaveLength(3)
    for (const question of questions) {
      fireEvent.click(question)
    }
    expect(props.onStartFirstChat).toHaveBeenCalledTimes(3)
    expect(props.onStartFirstChat).toHaveBeenCalledWith({
      title: '今日实时单量与准时率',
      prompt: '二蛋，帮我看看今天实时单量和准时率怎么样？'
    })
    expect(vi.mocked(props.onStartFirstChat).mock.calls.every(([question]) => question.prompt.startsWith('二蛋，'))).toBe(true)
    for (const word of ['Orca', 'orcad', 'OpenCode', 'Codex', 'Claude', '配对链接', '风神账号', 'core_fast', 'SQL', 'RPC', 'AGENTS.md']) {
      expect(container.textContent).not.toContain(word)
    }
  })

  it('直接关窗会主动复检并刷新，确认登录后自动启动采集', async () => {
    vi.mocked(fetchFengshenCollectionStatus).mockResolvedValueOnce(status([], true))
    renderFlow()
    enterNames()
    const dialog = await openLogin()
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭登录窗口' }))
    expect(await screen.findByText('首次核心数据拉取进度')).toBeTruthy()
    expect(recheckFengshenRemoteLogin).toHaveBeenCalledOnce()
    expect(fetchFengshenCollectionStatus).toHaveBeenCalledTimes(2)
    expect(performFengshenCollectionAction).toHaveBeenCalledWith({ action: 'trigger', taskKey: 'core_fast' })
  })

  it('未登录保留再次登录入口，后台正在复检时允许触发采集', async () => {
    vi.mocked(fetchFengshenCollectionStatus).mockResolvedValue(status([], true))
    renderFlow()
    enterNames()
    const first = await openLogin()
    fireEvent.click(within(first).getByRole('button', { name: '尚未登录' }))
    expect(screen.getByRole('alert').textContent).toContain('可以重新扫码试一次')
    expect(performFengshenCollectionAction).not.toHaveBeenCalled()
    const second = await openLogin()
    fireEvent.click(within(second).getByRole('button', { name: '正在确认登录' }))
    expect(await screen.findByText('首次核心数据拉取进度')).toBeTruthy()
    expect(fetchFengshenCollectionStatus).toHaveBeenCalledTimes(2)
    expect(performFengshenCollectionAction).toHaveBeenCalledOnce()
  })

  it.each(['', ' ZCC_BOSS '])('姓名为空或等于账号时不展示账号（%s）', (displayName) => {
    const { container } = renderFlow({ persona: { ...persona, displayName }, user: { ...boss, displayName } })
    expect(container.textContent).toContain('你好！我是你的观澜经营参谋')
    expect(container.textContent?.toLowerCase()).not.toContain('zcc_boss')
  })

  it('站长直接进入贴合岗位的首问，不显示定时采集入口', async () => {
    vi.mocked(fetchFengshenCollectionStatus).mockResolvedValueOnce(status([], true))
    const { props } = renderFlow({
      user: { ...boss, is_boss: false, role: 'member', scope_mode: 'station' } as typeof boss
    })
    enterNames()
    const group = await screen.findByRole('group', { name: '第一次提问' })
    const questions = within(group).getAllByRole('button')
    expect(questions.map((question) => question.textContent)).toEqual([
      '今日实时单量与准时率', '今日出勤与排班缺口', '近期站点异常单排查'
    ])
    fireEvent.click(questions[0])
    expect(props.onStartFirstChat).toHaveBeenCalledWith({
      title: '今日实时单量与准时率',
      prompt: '二蛋，帮我看看我负责站点今天的实时单量和准时率怎么样？'
    })
    expect(screen.queryByRole('button', { name: '打开数据采集检查定时时间' })).toBeNull()
    expect(screen.queryByRole('button', { name: '打开风神远程登录' })).toBeNull()
    expect(updateFengshenPersona).toHaveBeenLastCalledWith({ onboardingCompleted: true })
    expect(performFengshenCollectionAction).not.toHaveBeenCalled()
  })

  it('已有采集数据的公司无需重新采集', async () => {
    vi.mocked(fetchFengshenCollectionStatus).mockResolvedValueOnce(status(['success']))
    renderFlow()
    enterNames()
    expect(await screen.findByRole('group', { name: '第一次提问' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '打开数据采集检查定时时间' })).toBeTruthy()
    expect(updateFengshenPersona).toHaveBeenLastCalledWith({ onboardingCompleted: true })
    expect(performFengshenCollectionAction).not.toHaveBeenCalled()
  })

  it('保存称呼失败保留输入，可重试；查询采集状态失败也能继续', async () => {
    vi.mocked(updateFengshenPersona).mockRejectedValueOnce(new Error('保存失败'))
    vi.mocked(fetchFengshenCollectionStatus).mockRejectedValueOnce(new Error('查询失败'))
    renderFlow()
    enterNames()
    expect((await screen.findByRole('alert')).textContent).toContain('没能保存称呼')
    expect(screen.getByDisplayValue('大哥')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(await screen.findByRole('group', { name: '第一次提问' })).toBeTruthy()
    expect(performFengshenCollectionAction).not.toHaveBeenCalled()
  })

  it('首次触发失败和单项失败时可重试，累计 75 次后可先提问', async () => {
    vi.useFakeTimers()
    vi.mocked(performFengshenCollectionAction).mockRejectedValueOnce(new Error('启动失败'))
    vi.mocked(fetchFengshenCollectionStatus).mockResolvedValueOnce(status()).mockResolvedValueOnce(status(['failed']))
    renderFlow()
    enterNames()
    await advance(0)
    expect(screen.getByRole('alert').textContent).toContain('没能启动采集')
    await clickAndFlush(screen.getByRole('button', { name: '开始首次核心采集' }))
    await advance(4000)
    expect(screen.getByText('需重试')).toBeTruthy()
    await clickAndFlush(screen.getByRole('button', { name: '重新拉取未完成项' }))
    expect(performFengshenCollectionAction).toHaveBeenCalledTimes(3)
    await advance(75 * 4000)
    expect(fetchFengshenCollectionStatus).toHaveBeenCalledTimes(77)
    expect(screen.getByText('后台仍在继续拉取，你可以先直接开始提问')).toBeTruthy()
    await advance(4000)
    expect(fetchFengshenCollectionStatus).toHaveBeenCalledTimes(77)
    await clickAndFlush(screen.getByRole('button', { name: '先直接开始提问' }))
    expect(screen.getByRole('group', { name: '第一次提问' })).toBeTruthy()
    expect(updateFengshenPersona).toHaveBeenLastCalledWith({ onboardingCompleted: true })
  })

  it('卸载清理轮询并忽略未返回的采集结果', async () => {
    vi.useFakeTimers()
    const clearInterval = vi.spyOn(window, 'clearInterval')
    let deliverStatus!: (next: UiCollectionStatus) => void
    vi.mocked(fetchFengshenCollectionStatus).mockResolvedValueOnce(status()).mockReturnValueOnce(
      new Promise((resolve) => { deliverStatus = resolve })
    )
    const { unmount } = renderFlow()
    enterNames()
    await advance(0)
    await advance(4000)
    expect(fetchFengshenCollectionStatus).toHaveBeenCalledTimes(2)
    unmount()
    expect(clearInterval).toHaveBeenCalled()
    await act(async () => deliverStatus(status(['success', 'success', 'success', 'success'])))
    await advance(8000)
    expect(fetchFengshenCollectionStatus).toHaveBeenCalledTimes(2)
    expect(updateFengshenPersona).toHaveBeenCalledTimes(1)
  })

  it('跳过先标记完成，不等待保存请求', () => {
    vi.mocked(updateFengshenPersona).mockReturnValueOnce(new Promise(() => undefined))
    const { props } = renderFlow()
    fireEvent.click(screen.getByRole('button', { name: '跳过引导' }))
    expect(updateFengshenPersona).toHaveBeenCalledWith({ onboardingCompleted: true })
    expect(props.onSkip).toHaveBeenCalledOnce()
  })
})

describe('专属称呼编辑', () => {
  it('支持清空称呼，拦截控制字符和全角特殊符号', async () => {
    expect(validateClientPersonaName('小\u200B澜').ok).toBe(false)
    expect(validateClientPersonaName('小＃澜').ok).toBe(false)
    expect(validateClientPersonaName('澜'.repeat(15) + '𠮷').ok).toBe(true)
    const onSaved = vi.fn()
    const onClose = vi.fn()
    const cleared = { ...finishedPersona, aiName: '', userCallName: '' }
    vi.mocked(updateFengshenPersona).mockResolvedValueOnce(cleared)
    render(<GuanlanPersonaEditDialog persona={finishedPersona} onClose={onClose} onSaved={onSaved} />)
    const aiName = screen.getByLabelText('给参谋起个名字')
    fireEvent.change(aiName, { target: { value: '小＃澜' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(screen.getByRole('alert').textContent).toContain('特殊符号或敏感词')
    expect(updateFengshenPersona).not.toHaveBeenCalled()
    fireEvent.change(aiName, { target: { value: '  ' } })
    fireEvent.change(screen.getByLabelText('希望参谋怎么称呼我'), { target: { value: '' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '保存' })))
    expect(updateFengshenPersona).toHaveBeenCalledWith({ aiName: '', userCallName: '' })
    expect(onSaved).toHaveBeenCalledWith(cleared)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('可用退出键或点击遮罩关闭，不保存修改', () => {
    const onClose = vi.fn()
    render(<GuanlanPersonaEditDialog persona={persona} onClose={onClose} onSaved={vi.fn()} />)
    fireEvent.keyDown(screen.getByLabelText('给参谋起个名字'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: '关闭称呼编辑' }))
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(updateFengshenPersona).not.toHaveBeenCalled()
  })
})
