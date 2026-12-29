// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FengshenCollectionPage from './FengshenCollectionPage'
import { resetCollectionStatusStore } from './collection-status-store'
import {
  fetchFengshenCollectionStatus,
  performFengshenCollectionAction,
  updateFengshenCollectionSchedule
} from './fengshen-rpc-client'
import type {
  UiCollectionScheduleResult,
  UiCollectionStatus,
  UiCollectionTaskItem
} from './fengshen-rpc-client'

const { startChat } = vi.hoisted(() => ({ startChat: vi.fn() }))
vi.mock('./managed-chat-store', () => ({
  startCollectionDiagnosisChat: vi.fn(),
  startNewManagedAdvisorChat: startChat
}))
vi.mock('./RemoteLoginModal', () => ({ RemoteLoginModal: () => null }))
vi.mock('./fengshen-rpc-client', () => ({
  fetchFengshenCollectionStatus: vi.fn(),
  performFengshenCollectionAction: vi.fn(),
  updateFengshenCollectionSchedule: vi.fn()
}))

const dailyKeys = ['realtime', 'attendance', 'schedule', 'ka', 'roster', 't1']
const lowNames = [
  '商站点评价',
  '人事与保险',
  '骑手薪资',
  '骑手超时',
  '申诉与安全',
  '罗盘与月度规则'
]
const recommendations = [
  ['evaluation', '商站点评价', '09:10'],
  ['risk', '申诉与安全', '09:45'],
  ['compass', '罗盘与月度规则', '10:15'],
  ['timeouts', '骑手超时', '10:50'],
  ['hr', '人事与保险', '14:30'],
  ['salary', '骑手薪资', '15:15']
] as const
const examples = [
  '把骑手超时和申诉安全改成每天 09:30 和 16:00，薪资先关掉',
  '商站点评价和罗盘与月度规则改成每天 09:20 和 10:20 同步',
  '发薪周把骑手薪资打开，每天 15:15 同步一次'
]
const fetchMock = vi.mocked(fetchFengshenCollectionStatus)
const performMock = vi.mocked(performFengshenCollectionAction)
const scheduleMock = vi.mocked(updateFengshenCollectionSchedule)
const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name })
const applyButton = (count: number): HTMLButtonElement =>
  button(`一键套用推荐错峰（已选 ${count} 项）`)
const dialog = (): HTMLElement => screen.getByRole('dialog', { name: '定时设置' })

function task(
  taskKey: string,
  overrides: Partial<UiCollectionTaskItem> = {}
): UiCollectionTaskItem {
  return {
    taskKey,
    name: taskKey,
    status: 'success',
    lastSuccessAt: null,
    failureSummary: null,
    ...overrides
  }
}

function makeStatus(canManage = true): UiCollectionStatus {
  return {
    overallStatus: 'normal',
    mode: 'cloud',
    lastSuccessAt: null,
    canManage,
    diagnosis: { reason: null, suggestion: null, suggestedAction: 'none' },
    tasks: [
      ...dailyKeys.map((key) => task(key)),
      task('merchant_evaluation', { enabled: true, scheduledTimes: ['09:10'] }),
      task('hr', { status: 'disabled' }),
      task('salary', { enabled: false, scheduledTimes: ['15:15'] }),
      task('timeouts', { status: 'unknown' }),
      task('appeal_safety', { status: 'unknown', scheduledTimes: ['09:45', '16:00'] })
    ]
  }
}

async function openSchedule(): Promise<HTMLElement> {
  await waitFor(() => expect(button('定时设置').disabled).toBe(false))
  fireEvent.click(button('定时设置'))
  return dialog()
}

beforeEach(() => {
  resetCollectionStatusStore()
  fetchMock.mockReset().mockResolvedValue(makeStatus())
  performMock.mockReset().mockResolvedValue({ ok: true })
  scheduleMock.mockReset().mockImplementation(async ({ taskKey, enabled, scheduledTimes }) => ({
    ok: true,
    action: 'update_schedule',
    taskKey,
    accountId: null,
    schedule: { scheduleMode: 'times', enabled, scheduledTimes }
  }))
  startChat.mockReset().mockResolvedValue({ sessionId: 'schedule-chat' })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('数据采集定时', () => {
  it('区分六项日常和六项低频，低频默认折叠，展开后可按后端别名刷新', async () => {
    render(<FengshenCollectionPage />)
    const daily = within(await screen.findByRole('region', { name: '日常采集进度' }))
    expect(daily.getAllByRole('listitem')).toHaveLength(6)
    expect(daily.getByText('6 项 · 全部最新')).toBeTruthy()
    const low = within(screen.getByRole('region', { name: '低频整表同步' }))
    const toggle = low.getByRole('button', { name: '低频整表同步' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(low.getByText('6 项 · 已开启 2 项')).toBeTruthy()
    expect(low.getByText('按固定错峰时间点同步，避免午晚高峰限流')).toBeTruthy()
    expect(low.queryByRole('listitem')).toBeNull()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const cards = low.getAllByRole('listitem')
    expect(cards.map((card) => within(card).getByRole('heading').textContent)).toEqual(lowNames)
    expect(within(cards[0]).getByText('已开启')).toBeTruthy()
    expect(within(cards[0]).getByText('固定同步：每日 09:10')).toBeTruthy()
    expect(within(cards[0]).getByText('最近成功：暂无记录')).toBeTruthy()
    expect(within(cards[2]).getAllByText('未启用')).toHaveLength(2)
    expect(within(cards[4]).getByText('固定同步：每日 09:45、16:00')).toBeTruthy()
    expect(within(cards[5]).getAllByText('未启用')).toHaveLength(2)
    await waitFor(() => expect(button('立即刷新商站点评价').disabled).toBe(false))
    await act(async () => void fireEvent.click(button('立即刷新商站点评价')))
    expect(performMock).toHaveBeenCalledWith({ action: 'trigger', taskKey: 'merchant_evaluation' })
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(low.queryByRole('listitem')).toBeNull()
  })

  it('普通站长可看低频进度，但不能刷新单项或打开定时设置', async () => {
    fetchMock.mockResolvedValue(makeStatus(false))
    render(<FengshenCollectionPage />)
    fireEvent.click(await screen.findByRole('button', { name: '低频整表同步' }))
    expect(screen.getByRole('heading', { name: '商站点评价' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '定时设置' })).toBeNull()
    expect(screen.queryByRole('button', { name: '全部立即更新' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^立即刷新/ })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('可通过关闭按钮、遮罩和退出键关闭定时抽屉', async () => {
    render(<FengshenCollectionPage />)
    await openSchedule()
    expect(button('定时设置').className).toContain('bg-[#FFF8F4]')
    fireEvent.click(button('关闭定时设置'))
    expect(screen.queryByRole('dialog')).toBeNull()
    await openSchedule()
    fireEvent.click(button('关闭定时设置遮罩'))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(button('定时设置'))
    fireEvent.keyDown(dialog(), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('预览错峰计划，按修改后的顺序逐项保存并回刷，成功提示四秒消失', async () => {
    render(<FengshenCollectionPage />)
    const panel = within(await openSchedule())
    const rows = panel.getAllByRole('listitem')
    const checks = panel.getAllByRole<HTMLInputElement>('checkbox')
    expect(checks.map((check) => check.getAttribute('aria-label'))).toEqual(
      recommendations.map(([, name]) => name)
    )
    expect(checks.map((check) => check.checked)).toEqual([true, true, true, true, true, false])
    recommendations.forEach(([, , time], index) => {
      expect(within(rows[index]).getByText(`每日 ${time}`)).toBeTruthy()
    })
    expect(within(rows[3]).getByText('含商户卡餐与异常运单')).toBeTruthy()
    expect(within(rows[5]).getByText('发薪周按需开启')).toBeTruthy()
    for (const check of checks.slice(0, 5)) {
      fireEvent.click(check)
    }
    expect(applyButton(0).disabled).toBe(true)
    for (const check of checks.slice(0, 4)) {
      fireEvent.click(check)
    }
    expect(applyButton(4).disabled).toBe(false)
    fireEvent.click(panel.getByRole('checkbox', { name: '骑手薪资' }))

    let finishFirst: (result: UiCollectionScheduleResult) => void = () => undefined
    scheduleMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirst = resolve
        })
    )
    vi.useFakeTimers()
    fireEvent.click(applyButton(5))
    expect(scheduleMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(panel.getByText('正在保存（1 / 5）：商站点评价…')).toBeTruthy()
    expect(within(rows[0]).getByText('保存中…')).toBeTruthy()
    expect(within(rows[1]).getByText('排队中')).toBeTruthy()
    expect(applyButton(5).disabled).toBe(true)
    expect(button('关闭定时设置').disabled).toBe(true)
    expect(button('关闭定时设置遮罩').disabled).toBe(true)
    fireEvent.keyDown(dialog(), { key: 'Escape' })
    expect(dialog()).toBeTruthy()
    await act(async () =>
      finishFirst({
        ok: true,
        action: 'update_schedule',
        taskKey: 'evaluation',
        accountId: null,
        schedule: { scheduleMode: 'times' }
      })
    )
    expect(scheduleMock.mock.calls).toEqual(
      recommendations
        .filter(([key]) => key !== 'hr')
        .map(([taskKey, , time]) => [{ taskKey, enabled: true, scheduledTimes: [time] }])
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(panel.getAllByText('已保存')).toHaveLength(5)
    const toast = screen.getByRole('status')
    expect(toast.textContent).toBe('已套用 5 项推荐错峰定时，采集计划已更新。')
    expect(toast.className).toContain('fixed')
    act(() => vi.advanceTimersByTime(3999))
    expect(screen.getByRole('status')).toBe(toast)
    act(() => vi.advanceTimersByTime(1))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('某项失败继续保存其余选项，逐项保留结果且不暴露后台报错', async () => {
    render(<FengshenCollectionPage />)
    const panel = within(await openSchedule())
    const save = scheduleMock.getMockImplementation()
    scheduleMock.mockImplementation(async (input) => {
      if (input.taskKey === 'risk') {
        throw new Error('RPC_ERROR 429 risk scheduledTimes')
      }
      if (!save) {
        throw new Error('测试缺少保存实现')
      }
      return save(input)
    })
    fireEvent.click(applyButton(5))
    const toast = await screen.findByRole('alert')
    expect(toast.textContent).toBe('已生效 4 项，1 项未能保存，请在列表查看详情。')
    expect(panel.getAllByText('已保存')).toHaveLength(4)
    expect(panel.getByText('保存未成功，请稍后重试').closest('li')?.textContent).toContain(
      '申诉与安全'
    )
    expect(scheduleMock).toHaveBeenCalledTimes(5)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(document.body.textContent).not.toMatch(/RPC_ERROR|429|scheduledTimes/)
  })

  it.each([
    [false, true, '未能保存推荐错峰定时，请稍后重试。'],
    [true, false, '已套用 5 项推荐错峰定时，状态刷新请稍后重试。']
  ] as const)('保存成功：%s；状态刷新成功：%s', async (saved, refreshed, message) => {
    render(<FengshenCollectionPage />)
    await openSchedule()
    if (!saved) {
      scheduleMock.mockRejectedValue(new Error('RPC_ERROR'))
    }
    if (!refreshed) {
      fetchMock.mockRejectedValueOnce(new Error('RPC_ERROR'))
    }
    fireEvent.click(applyButton(5))
    expect(await screen.findByText(message)).toBeTruthy()
    expect(scheduleMock).toHaveBeenCalledTimes(5)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('快捷示例可填入，一句话只发往采集总管并关闭抽屉', async () => {
    render(<FengshenCollectionPage />)
    const panel = within(await openSchedule())
    const input = panel.getByRole<HTMLTextAreaElement>('textbox', { name: '一句话调整采集定时' })
    expect(panel.getByPlaceholderText(`例如：${examples[0]}`)).toBe(input)
    expect(button('交给 AI 执行').disabled).toBe(true)
    for (const example of examples) {
      fireEvent.click(panel.getByRole('button', { name: example }))
      expect(input.value).toBe(example)
    }
    fireEvent.change(input, { target: { value: `  ${examples[0]}  ` } })
    await act(async () => void fireEvent.click(button('交给 AI 执行')))
    expect(startChat).toHaveBeenCalledOnce()
    expect(startChat).toHaveBeenCalledWith({
      title: '采集定时调整',
      prompt: `请作为数据采集总管，帮我按以下要求调整采集定时，并通过受控通道核验后告诉我最终结果：\n${examples[0]}`
    })
    expect(scheduleMock).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('登录会话断开时保留指令和抽屉，提醒重新登录', async () => {
    startChat.mockResolvedValueOnce(null)
    render(<FengshenCollectionPage />)
    const panel = within(await openSchedule())
    fireEvent.click(panel.getByRole('button', { name: examples[0] }))
    fireEvent.click(button('交给 AI 执行'))
    expect((await screen.findByRole('alert')).textContent).toBe(
      '当前登录会话已断开，请重新登录后再试。'
    )
    expect(panel.getByRole<HTMLTextAreaElement>('textbox').value).toBe(examples[0])
    expect(dialog()).toBeTruthy()
    expect(scheduleMock).not.toHaveBeenCalled()
  })

  it('低频卡片和定时抽屉同时展示也不泄露英文键名或品牌名', async () => {
    const { container } = render(<FengshenCollectionPage />)
    fireEvent.click(await screen.findByRole('button', { name: '低频整表同步' }))
    await openSchedule()
    expect(container.textContent).toContain('低频整表同步')
    expect(container.textContent).toContain('一句话让 AI 调定时')
    expect(container.textContent).not.toMatch(
      /evaluation|hr|salary|timeouts|risk|compass|scheduledTimes|intervalMinutes|taskKey|Orca|OpenCode|Codex|Claude/i
    )
  })
})
