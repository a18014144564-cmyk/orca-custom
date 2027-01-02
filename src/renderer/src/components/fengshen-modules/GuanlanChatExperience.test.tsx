// @vitest-environment happy-dom
import { useState, type ComponentProps } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type {
  NativeChatMessage,
  NativeChatToolCallBlock
} from '../../../../shared/native-chat/native-chat-types'
import { NativeChatSessionOptionPickers } from '../native-chat/session/options/controls/NativeChatSessionOptionPickers'
import { NativeChatTranscriptRow } from '../native-chat/messages/rows/NativeChatTranscriptRow'
import { NativeChatAssistantMessageRow } from '../native-chat/messages/rows/NativeChatAssistantMessageRow'
import { deriveNativeChatRowContent } from '../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import {
  recordGuanlanAutoResolvedTier,
  resetGuanlanAutoResolvedTierForTest,
  resolveGuanlanTierFromOption,
  setActiveGuanlanModelTier
} from './GuanlanModelTierPicker'
import { matchTier } from './GuanlanModelTierSelect'
import { callFengshenRpc, getActiveManagedRuntimeBinding } from './fengshen-rpc-client'
import {
  GuanlanAnalysisStopProvider,
  GuanlanTurnAnalysisContext,
  useGuanlanTurnAnalysis
} from './GuanlanAnalysisProgressCard'
import {
  buildManagedAnalysisSteps,
  containsAnalysisTechLeak,
  formatAnalysisDuration,
  normalizeAnalysisStepLabel,
  sanitizePlanStepLabel,
  translateToolCallToBusinessStep
} from './guanlan-analysis-steps'

vi.mock('../native-chat/pane/ownership/native-chat-view-memory', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useNativeChatViewGuard: (_key: string, initial: unknown) => useState(initial)
}))
vi.mock('../native-chat/pane/ownership/use-native-chat-shown-chat', () => ({
  useNativeChatShownChat: () => 'test-chat'
}))
vi.mock('../native-chat/conversation/turns/NativeChatWorkingStatus', () => ({
  NativeChatWorkingStatus: () => <div data-testid="native-working-status" />
}))
vi.mock('../native-chat/messages/rows/NativeChatMessageRow', async () => {
  const { NativeChatAssistantMessageRow } =
    await import('../native-chat/messages/rows/NativeChatAssistantMessageRow')
  const { TooltipProvider } = await import('@/components/ui/tooltip')
  const { deriveNativeChatRowContent } =
    await import('../../../../shared/native-chat/transcript/row-content/native-chat-row-content')
  return {
    MessageRow: ({ message }: { message: NativeChatMessage }) => {
      const content = deriveNativeChatRowContent(message.blocks)
      if (message.role === 'assistant' && content.hasText) {
        return (
          <div data-testid={`msg-${message.id}`}>
            <TooltipProvider>
              <NativeChatAssistantMessageRow
                props={{ message, expandSignal: false, onScrollMessageToTop: () => {} }}
                content={content}
                run={undefined}
                rowRef={{ current: null }}
                scrollToTop={() => {}}
              />
            </TooltipProvider>
          </div>
        )
      }
      const text = message.blocks
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('')
      return text ? <div data-testid={`msg-${message.id}`}>{text}</div> : null
    }
  }
})
vi.mock('../native-chat/tools/runs/NativeChatToolRun', () => ({
  NativeChatToolRun: () => <div data-testid="native-tool-run" />
}))
vi.mock('../native-chat/chat-display-prefs', () => ({
  useDesktopChatDisplayPrefs: () => ({ showToolDetails: true })
}))

vi.mock('./fengshen-rpc-client', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  callFengshenRpc: vi.fn(),
  getActiveManagedRuntimeBinding: vi.fn()
}))

afterEach(() => {
  cleanup()
  resetGuanlanAutoResolvedTierForTest()
  vi.mocked(callFengshenRpc).mockReset()
  vi.mocked(getActiveManagedRuntimeBinding).mockReset()
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

const choices = [
  { value: 'tenant/guanlan-auto', label: '观澜/自动' },
  { value: 'tenant/guanlan-simple', label: '观澜/简单' },
  { value: 'tenant/guanlan-pro', label: '观澜/高级' },
  { value: 'tenant/guanlan-ultra', label: '观澜/旗舰' }
]

type PickerProps = ComponentProps<typeof NativeChatSessionOptionPickers>
function modelPicker(currentValue = choices[0].value, models = choices) {
  const setOption = vi.fn(async () => ({ status: 'accepted' as const, snapshot: [] }))
  const demandModelCatalog = vi.fn()
  const surface: NonNullable<PickerProps['surface']> = {
    setOption,
    demandModelCatalog,
    invokeAction: vi.fn(),
    getSnapshot: () => [],
    subscribe: () => () => {}
  }
  const snapshot = [
    {
      id: 'model',
      label: 'Model',
      category: 'model',
      settable: true,
      valueSource: 'default',
      transport: 'agent-session',
      kind: { type: 'select', choices: models, currentValue }
    }
  ] as PickerProps['snapshot']
  return { props: { surface, snapshot, isWorking: false }, setOption, demandModelCatalog }
}

describe('观澜参谋模式', () => {
  it.each(['tenant/guanlan-auto', 'guanlan-auto', '自动', '观澜/自动', '观澜 · 自动', '观澜·自动'])(
    '归一化自动档 %s',
    (current) => {
      expect(matchTier(current)?.value).toBe('tenant/guanlan-auto')
      expect(resolveGuanlanTierFromOption(current, choices)).toBe('tenant/guanlan-auto')
    }
  )

  it('未识别档位时回退到自动档', () => {
    expect(resolveGuanlanTierFromOption('unknown', choices)).toBe('tenant/guanlan-auto')
  })

  it.each(['tenant/guanlan-simple', 'guanlan-simple', '观澜/简单', '简单'])(
    '归一化 %s',
    (current) => {
      expect(resolveGuanlanTierFromOption(current, choices)).toBe('tenant/guanlan-simple')
    }
  )

  it.each([
    'tenant/guanlan-ultra',
    'guanlan-ultra',
    '旗舰',
    '观澜/旗舰',
    '观澜 · 旗舰',
    '超级',
    '观澜/超级',
    '观澜 · 超级'
  ])('归一化旗舰档 %s', (current) => {
    expect(resolveGuanlanTierFromOption(current, choices)).toBe('tenant/guanlan-ultra')
  })

  it('托管端默认选中自动，菜单按顺序展示四档并提交原始路由', async () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    const { props, setOption, demandModelCatalog } = modelPicker()
    const view = render(<NativeChatSessionOptionPickers {...props} />)
    const trigger = screen.getByRole('button', { name: '选择参谋模式' })
    expect(trigger.textContent).toContain('观澜 · 自动')
    expect(screen.queryByText('观澜/自动')).toBeNull()
    fireEvent.click(trigger)
    const menuElement = screen.getByRole('menu', { name: '选择参谋模式' })
    const menu = within(menuElement)
    expect(demandModelCatalog).toHaveBeenCalledTimes(1)
    expect(menu.getByText('选择参谋模式')).toBeTruthy()
    const items = menu.getAllByRole('menuitemradio')
    expect(items).toEqual(
      [/^自动/, /^简单/, /^高级/, /^旗舰/].map((name) => menu.getByRole('menuitemradio', { name }))
    )
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
      'false'
    ])
    expect(menu.getByText('按问题难易自动匹配简单、高级或旗舰')).toBeTruthy()
    expect(menu.getByText('日常查数、快速汇总与简单问答')).toBeTruthy()
    expect(menu.getByText('盈亏归因、多表对比与常规经营分析')).toBeTruthy()
    expect(menu.getByText('复杂经营诊断、策略推演与深度方案')).toBeTruthy()
    expect(menuElement.textContent).not.toMatch(/[a-z]/i)
    expect(menu.queryByRole('textbox')).toBeNull()
    expect(menu.queryByRole('combobox')).toBeNull()
    expect(menu.queryByRole('searchbox')).toBeNull()
    expect(menu.queryByRole('slider')).toBeNull()
    expect(menu.queryByText(/智能体/)).toBeNull()

    for (const [index, choice] of choices.slice(1).entries()) {
      const name = choice.label.split('/')[1]
      if (index > 0) {
        fireEvent.click(trigger)
      }
      await act(async () =>
        fireEvent.click(screen.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }))
      )
      expect(setOption).toHaveBeenNthCalledWith(index + 1, 'model', choice.value)
      expect(screen.queryByRole('menu')).toBeNull()
      view.rerender(
        <NativeChatSessionOptionPickers
          {...props}
          snapshot={modelPicker(choice.value).props.snapshot}
        />
      )
      expect(trigger.textContent).toContain(`观澜 · ${name}`)
    }
  })

  it('选择时优先回传目录原值，无对应目录项时回退到标准路由', async () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    const { props, setOption } = modelPicker('alias-simple', [
      { value: 'alias-simple', label: '观澜/简单' },
      { value: 'alias-pro', label: '高级' }
    ])
    render(<NativeChatSessionOptionPickers {...props} defaultOpen />)
    const trigger = screen.getByRole('button', { name: '选择参谋模式' })
    expect(trigger.textContent).toContain('观澜 · 简单')
    await act(async () => fireEvent.click(screen.getByRole('menuitemradio', { name: /^高级/ })))
    expect(setOption).toHaveBeenNthCalledWith(1, 'model', 'alias-pro')
    fireEvent.click(trigger)
    await act(async () => fireEvent.click(screen.getByRole('menuitemradio', { name: /^旗舰/ })))
    expect(setOption).toHaveBeenNthCalledWith(2, 'model', 'tenant/guanlan-ultra')
  })

  it('仅在浮层和触发按钮之外按下时立即关闭', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    const { props } = modelPicker()
    render(<NativeChatSessionOptionPickers {...props} defaultOpen />)
    fireEvent.pointerDown(screen.getByRole('button', { name: '选择参谋模式' }))
    fireEvent.pointerDown(screen.getByRole('menuitemradio', { name: /^高级/ }))
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('桌面端保留原生模型按钮和选择浮层', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '0')
    const { props, demandModelCatalog } = modelPicker(choices[1].value, choices.slice(1))
    render(
      <TooltipProvider>
        <NativeChatSessionOptionPickers {...props} />
      </TooltipProvider>
    )
    expect(screen.queryByRole('button', { name: '选择参谋模式' })).toBeNull()
    const trigger = screen.getByRole('button', { expanded: false })
    expect(trigger.textContent).toContain('简单')
    fireEvent.click(trigger)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.queryByRole('menu', { name: '选择参谋模式' })).toBeNull()
    expect(demandModelCatalog).toHaveBeenCalledTimes(1)
  })
})

function tool(
  name: string,
  input: NativeChatToolCallBlock['input'],
  state: 'running' | 'completed' = 'running',
  callId = `toolu_${name}`
): NativeChatToolCallBlock {
  return { type: 'tool-call', callId, name, input, state }
}

function message(id: string, blocks: NativeChatMessage['blocks']): NativeChatMessage {
  return { id, role: 'assistant', timestamp: 0, blocks } as NativeChatMessage
}

const sql = 'SELECT * FROM tenant_ai_views.fee_daily_bill'
const script = 'python /opt/fengshen/scripts/calc.py'
const messages = [
  message('plan', [
    tool('todowrite', {
      todos: [
        { content: '确认统计口径', status: 'completed' },
        { content: `核对 ${sql}`, status: 'in_progress' },
        { content: '整理经营建议', status: 'pending' }
      ]
    })
  ]),
  message('tools', [
    tool('bash', { command: script }, 'completed'),
    tool('bash', { command: script }, 'completed', 'toolu_bash_2')
  ])
]

describe('分析步骤脱敏', () => {
  it.each([
    [sql, '核对账单与费用明细'],
    [script, '分析指标与波动原因'],
    ['toolu_123', '核对关键经营数据'],
    ['mcp__pg__query', '核对关键经营数据'],
    ['Orca / OpenCode', '核对关键经营数据'],
    ['Claude 调用 D:\\data\\file.json', '核对关键经营数据']
  ])('不会回显 %s', (raw, expected) => {
    expect(containsAnalysisTechLeak(raw)).toBe(true)
    const label = sanitizePlanStepLabel(raw)
    expect(label).toBe(expected)
    expect(containsAnalysisTechLeak(label)).toBe(false)
    expect(containsAnalysisTechLeak(translateToolCallToBusinessStep(tool(raw, raw)))).toBe(false)
  })

  it('保留短中文、合并重复工具、仅在正常结算后完成已执行步骤', () => {
    expect(sanitizePlanStepLabel('  先比较本周与上周盈亏  ')).toBe('先比较本周与上周盈亏')
    expect(sanitizePlanStepLabel('核'.repeat(40))).toHaveLength(28)
    expect(
      buildManagedAnalysisSteps(messages, { isWorking: true }).map((step) => step.status)
    ).toEqual(['completed', 'running', 'pending', 'completed'])
    expect(
      buildManagedAnalysisSteps(messages, { isWorking: false }).map((step) => step.status)
    ).toEqual(['completed', 'completed', 'pending', 'completed'])
    for (const verdict of ['interruption', 'cancellation'] as const) {
      expect(
        buildManagedAnalysisSteps(messages, { isWorking: false, verdict }).map(
          (step) => step.status
        )
      ).toEqual(['completed', 'pending', 'pending', 'completed'])
    }
    expect(buildManagedAnalysisSteps([], { isWorking: true })[0]?.label).toBe(
      '正在梳理问题并定位所需经营数据'
    )
    expect(formatAnalysisDuration(0)).toBe('0s')
    expect(formatAnalysisDuration(65)).toBe('1m 05s')
  })

  it('仅正在执行的步骤保留「正在」前缀', () => {
    const calls = [message('sync', [tool('sync', {})]), message('compute', [tool('calc', {})])]
    expect(buildManagedAnalysisSteps(calls, { isWorking: true })).toMatchObject([
      { label: '正在核对最新经营同步状态', status: 'running' },
      { label: '正在计算并核对指标波动原因', status: 'running' }
    ])
    expect(buildManagedAnalysisSteps(calls, { isWorking: false })).toMatchObject([
      { label: '核对最新经营同步状态', status: 'completed' },
      { label: '计算并核对指标波动原因', status: 'completed' }
    ])
    const [warmup] = buildManagedAnalysisSteps([], { isWorking: true })
    expect(normalizeAnalysisStepLabel(warmup.label, warmup.status)).toBe(
      '正在梳理问题并定位所需经营数据'
    )
    expect(normalizeAnalysisStepLabel(warmup.label, 'completed')).toBe('梳理问题并定位所需经营数据')
    expect(normalizeAnalysisStepLabel(warmup.label, 'pending')).toBe('梳理问题并定位所需经营数据')
    expect(normalizeAnalysisStepLabel('正在', 'completed')).toBe('正在')
  })

  it('使用最新的计划快照，并将纯推理转译为固定文案', () => {
    const updated = [
      message('one', [tool('update_plan', { plan: [{ step: '过时步骤', status: 'pending' }] })]),
      message('two', [
        tool('update_plan', JSON.stringify({ plan: [{ step: '核对成本', status: 'completed' }] }))
      ])
    ]
    expect(
      buildManagedAnalysisSteps(updated, { isWorking: true }).map((step) => step.label)
    ).toEqual(['核对成本'])
    expect(
      buildManagedAnalysisSteps(
        [
          {
            id: 'think',
            role: 'reasoning',
            timestamp: 1000,
            source: 'transcript',
            blocks: [{ type: 'text', text: sql }]
          }
        ],
        { isWorking: true }
      )[0]?.label
    ).toBe('梳理分析思路与排查方向')
  })
})

type TranscriptProps = ComponentProps<typeof NativeChatTranscriptRow>
type RowSlot = Extract<TranscriptProps['slot'], { kind: 'message' }>
type Status = NonNullable<RowSlot['status']>

function turnStatus(startedAt: number, workedSeconds?: number): Status {
  return { thinking: workedSeconds == null, startedAt, workedSeconds: workedSeconds ?? null }
}

const rowContext: TranscriptProps['context'] = {
  expandSignal: false,
  revealedDiff: null,
  taskListPredecessors: new Map(),
  expandedTurnIds: new Set(),
  onScrollMessageToTop: vi.fn(),
  onToggleExpandedTurn: vi.fn(),
  onRevealDiff: vi.fn()
}
function TranscriptFixture({
  slots,
  turnMessages = messages,
  stopping = false
}: {
  slots: RowSlot[]
  turnMessages?: NativeChatMessage[]
  stopping?: boolean
}) {
  const turn = useGuanlanTurnAnalysis(
    turnMessages,
    turnMessages.map(() => 'turn'),
    stopping,
    slots
  )
  return (
    <GuanlanTurnAnalysisContext value={turn}>
      {slots.map((slot) => (
        <NativeChatTranscriptRow key={slot.message.id} slot={slot} context={rowContext} />
      ))}
    </GuanlanTurnAnalysisContext>
  )
}

function transcriptRow(
  startedAt: number,
  onStop = vi.fn(),
  workedSeconds?: number,
  verdict?: Status['verdict'],
  stopping = false
) {
  const slot = {
    kind: 'message',
    message: messages[0],
    turnKey: 'turn',
    status: { startedAt, workedSeconds, verdict },
    drawsMessage: true
  } as RowSlot
  return (
    <GuanlanAnalysisStopProvider onStop={onStop}>
      <TranscriptFixture slots={[slot]} stopping={stopping} />
    </GuanlanAnalysisStopProvider>
  )
}

const prompt = {
  ...message('user', [{ type: 'text', text: '请检查最新采集状态。' }]),
  role: 'user' as const
}
const opening = message('opening', [
  { type: 'text', text: '我先加载采集管家技能，然后核查采集状态。' }
])
const syncCall = message('sync', [tool('sync', {})])
const conclusion = message('final', [{ type: 'text', text: '最新经营数据已同步。' }])
const progressCardId = 'guanlan-analysis-progress-card'
const avatarId = 'guanlan-agent-avatar'

function assistantReply(isLatest = true): React.JSX.Element {
  return (
    <TooltipProvider>
      <NativeChatAssistantMessageRow
        props={{
          message: conclusion,
          expandSignal: false,
          onScrollMessageToTop: vi.fn(),
          latestResponse: isLatest
        }}
        content={deriveNativeChatRowContent(conclusion.blocks)}
        run={undefined}
        rowRef={{ current: null }}
        scrollToTop={vi.fn()}
      />
    </TooltipProvider>
  )
}

describe('自动分档回复提示', () => {
  const badgeId = 'guanlan-auto-resolved-tier'

  function bindManagedRuntime(): void {
    vi.mocked(getActiveManagedRuntimeBinding).mockReturnValue({
      executionHostId: 'host-1',
      target: { kind: 'remote' }
    } as unknown as NonNullable<ReturnType<typeof getActiveManagedRuntimeBinding>>)
  }

  it.each([
    ['simple', '自动 · 简单'],
    ['pro', '自动 · 高级'],
    ['ultra', '自动 · 旗舰']
  ])('托管端自动回复解析到 %s 时显示对应提示', async (tier, label) => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    setActiveGuanlanModelTier('tenant/guanlan-auto')
    bindManagedRuntime()
    vi.mocked(callFengshenRpc).mockResolvedValue({ tier, updatedAt: Date.now() })

    const view = render(assistantReply())
    expect((await screen.findByTestId(badgeId)).textContent).toBe(label)
    expect(callFengshenRpc).toHaveBeenCalledWith('fengshen.model.lastAutoRoute')
    view.unmount()

    setActiveGuanlanModelTier('tenant/guanlan-pro')
    render(assistantReply(false))
    expect(screen.getByTestId(badgeId).textContent).toBe(label)
    expect(callFengshenRpc).toHaveBeenCalledTimes(1)
  })

  it('托管端手动档回复和无记录的历史回复不查询自动分档', async () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    bindManagedRuntime()
    setActiveGuanlanModelTier('tenant/guanlan-simple')
    const view = render(assistantReply())
    await act(async () => {})
    expect(screen.queryByTestId(badgeId)).toBeNull()
    expect(callFengshenRpc).not.toHaveBeenCalled()
    view.unmount()

    setActiveGuanlanModelTier('tenant/guanlan-auto')
    render(assistantReply(false))
    await act(async () => {})
    expect(screen.queryByTestId(badgeId)).toBeNull()
    expect(callFengshenRpc).not.toHaveBeenCalled()
  })

  it('桌面端不查询自动分档，也不展示已记录的徽标', async () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '0')
    bindManagedRuntime()
    recordGuanlanAutoResolvedTier(conclusion.id, 'pro')
    render(assistantReply())
    await act(async () => {})
    expect(screen.queryByTestId(badgeId)).toBeNull()
    expect(callFengshenRpc).not.toHaveBeenCalled()
  })
})

function rowSlot(message: NativeChatMessage, overrides: Partial<RowSlot> = {}): RowSlot {
  return { kind: 'message', message, turnKey: 'turn', drawsMessage: true, ...overrides } as RowSlot
}

function expectOrder(...ids: string[]): void {
  const nodes = ids.map((id) => screen.getByTestId(id))
  for (const [index, node] of nodes.slice(1).entries()) {
    expect(nodes[index].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
  }
}

describe('对话分析进度卡片', () => {
  it.each([true, false])('运行中有用户气泡=%s 时，卡片位于开场白之后', (hasPrompt) => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    const status = turnStatus(Date.now())
    const slots = [rowSlot(opening), rowSlot(syncCall)]
    if (hasPrompt) {
      slots.unshift(rowSlot(prompt, { status }))
    } else {
      slots[0] = rowSlot(opening, { status, statusAbove: true })
    }
    render(<TranscriptFixture slots={slots} turnMessages={slots.map((slot) => slot.message)} />)
    expect(screen.getAllByTestId(progressCardId)).toHaveLength(1)
    expect(screen.getByRole('button', { name: /正在分析/, expanded: false })).toBeTruthy()
    expect(screen.getByText(/正在分析 · 核对最新经营同步状态/)).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
    expectOrder(...(hasPrompt ? ['msg-user'] : []), 'msg-opening', progressCardId)
  })

  it('首个工具尚未出现时卡片跟在开场白后；无工具结算时卡片先于结论', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    const startedAt = Date.now()
    const view = render(
      <TranscriptFixture
        slots={[rowSlot(prompt, { status: turnStatus(startedAt) }), rowSlot(opening)]}
        turnMessages={[prompt, opening]}
      />
    )
    expectOrder('msg-user', 'msg-opening', progressCardId)
    view.rerender(
      <TranscriptFixture
        slots={[rowSlot(prompt, { status: turnStatus(startedAt, 1) }), rowSlot(conclusion)]}
        turnMessages={[prompt, conclusion]}
      />
    )
    expectOrder('msg-user', progressCardId, 'msg-final')
  })

  it.each([true, false])('结算时开场白可见=%s，折叠卡片先于最终结论', (showsOpening) => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    const slots = [
      rowSlot(prompt, { status: turnStatus(1000, 20) }),
      rowSlot(opening, { drawsMessage: showsOpening }),
      rowSlot(conclusion)
    ]
    render(
      <TranscriptFixture slots={slots} turnMessages={[prompt, opening, syncCall, conclusion]} />
    )
    const settled = screen.getByRole('button', { name: /已完成分析 · 共 1 步/, expanded: false })
    expect(screen.queryByRole('list')).toBeNull()
    if (showsOpening) {
      expectOrder('msg-user', 'msg-opening', progressCardId, 'msg-final')
    } else {
      expect(screen.queryByTestId('msg-opening')).toBeNull()
      expectOrder('msg-user', progressCardId, 'msg-final')
    }
    fireEvent.click(settled)
    expect(screen.getByText('核对最新经营同步状态')).toBeTruthy()
    expect(screen.queryByText('正在核对最新经营同步状态')).toBeNull()
  })

  it('没有回合上下文时，运行中的卡片也位于同一行开场白下方', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    const slot = rowSlot(opening, { status: turnStatus(Date.now()), statusAbove: true })
    render(<NativeChatTranscriptRow slot={slot} context={rowContext} />)
    expectOrder('msg-opening', progressCardId)
  })

  it('桌面端原生状态栏仍位于用户气泡和开场白之间', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '0')
    const slots = [rowSlot(prompt, { status: turnStatus(1000) }), rowSlot(opening)]
    render(<TranscriptFixture slots={slots} turnMessages={[prompt, opening]} />)
    expect(screen.queryByTestId(progressCardId)).toBeNull()
    expectOrder('msg-user', 'native-working-status', 'msg-opening')
  })

  it('运行中默认折叠、实时计时并支持停止，展开后二次折叠核查明细，结算后保持收起', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    vi.useFakeTimers()
    const startedAt = Date.now() - 16_000
    const onStop = vi.fn()
    const view = render(transcriptRow(startedAt, onStop))
    const card = screen.getByTestId('guanlan-analysis-progress-card')
    const head = within(card).getByRole('button', { name: /正在分析/, expanded: false })
    expect(head.querySelector('.animate-spin')).toBeTruthy()
    expect(within(head).getByText('16s')).toBeTruthy()
    expect(within(card).queryByRole('list')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(within(head).getByText('17s')).toBeTruthy()
    expect(within(card).getByText('已完成 1 步（共 3 步）· 已核查 2 项')).toBeTruthy()
    expect(containsAnalysisTechLeak(card.textContent ?? '')).toBe(false)
    fireEvent.click(within(card).getByRole('button', { name: '停止分析' }))
    expect(onStop).toHaveBeenCalledTimes(1)
    view.rerender(transcriptRow(startedAt, onStop, undefined, undefined, true))
    expect(within(card).getByRole('button', { name: '正在停止…' }).hasAttribute('disabled')).toBe(
      true
    )

    fireEvent.click(head)
    expect(within(card).getAllByRole('listitem')).toHaveLength(3)
    expect(within(card).getByText('正在执行')).toBeTruthy()
    expect(within(card).getByText('待执行')).toBeTruthy()
    expect(within(card).getByText('已完成')).toBeTruthy()
    const detailToggle = within(card).getByRole('button', {
      name: '核查明细（1 类 · 2 次）',
      expanded: false
    })
    fireEvent.click(detailToggle)
    expect(within(card).getAllByRole('listitem')).toHaveLength(4)
    expect(within(card).getByText('×2')).toBeTruthy()

    fireEvent.click(head)
    expect(within(card).queryByRole('list')).toBeNull()

    view.rerender(transcriptRow(startedAt, onStop, 20))
    const settled = within(card).getByRole('button', {
      name: /已完成分析 · 共 2 步 · 2 项核查/,
      expanded: false
    })
    expect(within(settled).getByText('20s')).toBeTruthy()
    expect(within(card).queryByRole('list')).toBeNull()
    expect(within(card).queryByRole('button', { name: '停止分析' })).toBeNull()
    fireEvent.click(settled)
    expect(within(card).getAllByRole('listitem')).toHaveLength(3)
    expect(within(card).getByText('核对账单与费用明细')).toBeTruthy()
    fireEvent.click(
      within(card).getByRole('button', { name: '核查明细（1 类 · 2 次）', expanded: false })
    )
    expect(within(card).getAllByRole('listitem')).toHaveLength(4)
    expect(containsAnalysisTechLeak(card.textContent ?? '')).toBe(false)
  })

  it('跨步骤交错的重复工具调用会全局归并并展示次数', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    const interleaved = [
      message('plan', [
        tool('todowrite', {
          todos: [
            { content: '确认授权范围和各板块数据日期', status: 'completed' },
            { content: '核对运营、运力、财务和人事', status: 'in_progress' },
            { content: '汇总现状与优先动作', status: 'pending' }
          ]
        })
      ]),
      message('calls', [
        tool('query', {}, 'completed', 'call_1'),
        tool('calc', {}, 'completed', 'call_2'),
        tool('bill', {}, 'completed', 'call_3'),
        tool('query', {}, 'completed', 'call_4'),
        tool('bill', {}, 'completed', 'call_5'),
        tool('sync', {}, 'completed', 'call_6'),
        tool('bill', {}, 'running', 'call_7')
      ])
    ]
    const steps = buildManagedAnalysisSteps(interleaved, { isWorking: true })
    expect(steps.filter((s) => s.kind === 'plan')).toHaveLength(3)
    expect(steps.filter((s) => s.kind === 'tool')).toMatchObject([
      { label: '查询相关经营数据', status: 'completed', count: 2, completedCount: 2 },
      { label: '计算并核对指标波动原因', status: 'completed', count: 1, completedCount: 1 },
      { label: '正在核对账单与费用明细', status: 'running', count: 3, completedCount: 2 },
      { label: '核对最新经营同步状态', status: 'completed', count: 1, completedCount: 1 }
    ])
    const doneSteps = buildManagedAnalysisSteps(
      [
        interleaved[0],
        message('calls-done', [
          tool('bill', {}, 'running', 'call_a'),
          tool('bill', {}, 'completed', 'call_b')
        ])
      ],
      { isWorking: true }
    )
    expect(doneSteps.filter((s) => s.kind === 'tool')).toMatchObject([
      { label: '正在核对账单与费用明细', status: 'running', count: 2, completedCount: 1 }
    ])
    const mixedMessages = [
      interleaved[0],
      message('mixed-calls', [
        tool('bill', {}, 'completed', 'call_1'),
        tool('bill', {}, 'completed', 'call_2'),
        tool('bill', {}, 'running', 'call_3')
      ])
    ]
    const mixedSlot = rowSlot(mixedMessages[0], { status: turnStatus(Date.now()) })
    render(<TranscriptFixture slots={[mixedSlot]} turnMessages={mixedMessages} />)
    const card = screen.getByTestId(progressCardId)
    expect(within(card).getByText('已完成 1 步（共 3 步）· 已核查 2 项')).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: /正在分析/, expanded: false }))
    expect(
      within(card).getByRole('button', { name: '核查明细（1 类 · 3 次）', expanded: false })
    ).toBeTruthy()
  })

  it.each(['interruption', 'cancellation'] as const)('%s 时收起并标明已停止', (verdict) => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    render(transcriptRow(1000, vi.fn(), 20, verdict))
    expect(screen.getByRole('button', { name: /已停止分析/, expanded: false })).toBeTruthy()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('桌面端保留原生状态栏，工具行只对托管端隐藏', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '0')
    type AssistantProps = ComponentProps<typeof NativeChatAssistantMessageRow>
    const assistantProps: AssistantProps = {
      props: { message: messages[1], expandSignal: false, onScrollMessageToTop: vi.fn() },
      content: {
        tools: messages[1].blocks.filter((block) => block.type === 'tool-call'),
        subagentGroups: [],
        backgroundTasks: [],
        markdown: '',
        prose: [],
        hasImages: false,
        hasText: false
      },
      run: undefined,
      rowRef: { current: null },
      scrollToTop: vi.fn()
    }
    const renderRows = () => (
      <>
        {transcriptRow(1000)}
        <NativeChatAssistantMessageRow {...assistantProps} />
      </>
    )
    const view = render(renderRows())
    expect(screen.getByTestId('native-working-status')).toBeTruthy()
    expect(screen.getByTestId('native-tool-run')).toBeTruthy()
    expect(screen.queryByTestId('guanlan-analysis-progress-card')).toBeNull()
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    view.rerender(<div>{renderRows()}</div>)
    expect(screen.queryByTestId('native-working-status')).toBeNull()
    expect(screen.queryByTestId('native-tool-run')).toBeNull()
    expect(screen.getByTestId('guanlan-analysis-progress-card')).toBeTruthy()
  })

  it.each([true, false])(
    '无开场白直接调工具（用户气泡=%s）时整轮仅一个头像且位于最上方',
    (hasPrompt) => {
      vi.stubEnv('VITE_ORCA_MANAGED', '1')
      const status = turnStatus(Date.now(), 20)
      const slots = hasPrompt
        ? [rowSlot(prompt, { status }), rowSlot(syncCall), rowSlot(conclusion)]
        : [rowSlot(syncCall, { status, statusAbove: true }), rowSlot(conclusion)]
      render(<TranscriptFixture slots={slots} turnMessages={slots.map((slot) => slot.message)} />)
      expect(screen.getAllByTestId(avatarId)).toHaveLength(1)
      expectOrder(avatarId, progressCardId, 'msg-final')
      const wrap = screen.getByTestId(progressCardId).parentElement
      expect(wrap?.getAttribute('data-guanlan-progress-wrap')).toBe('true')
      expect(wrap?.querySelector(`[data-testid="${avatarId}"]`)).toBeTruthy()
      expect(within(screen.getByTestId('msg-final')).queryByTestId(avatarId)).toBeNull()
    }
  )

  it('流式分析尚未产出正文时头像先于进度卡片且仅一个', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    const slots = [rowSlot(prompt, { status: turnStatus(Date.now()) }), rowSlot(syncCall)]
    render(<TranscriptFixture slots={slots} turnMessages={[prompt, syncCall]} />)
    expect(screen.getAllByTestId(avatarId)).toHaveLength(1)
    expect(screen.getByTestId(avatarId).className).toContain('size-9')
    expect(screen.getByTestId(avatarId).className).toContain('rounded-[10px]')
    expectOrder(avatarId, progressCardId)
    expect(screen.queryByTestId('msg-final')).toBeNull()
  })

  it('开场白后调工具再产出正文时整轮仅开场白顶部一个头像', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    const slots = [
      rowSlot(prompt, { status: turnStatus(Date.now(), 20) }),
      rowSlot(opening),
      rowSlot(syncCall),
      rowSlot(conclusion)
    ]
    render(
      <TranscriptFixture slots={slots} turnMessages={[prompt, opening, syncCall, conclusion]} />
    )
    expect(screen.getAllByTestId(avatarId)).toHaveLength(1)
    expect(within(screen.getByTestId('msg-opening')).getByTestId(avatarId)).toBeTruthy()
    expectOrder(avatarId, progressCardId, 'msg-final')
    expect(within(screen.getByTestId('msg-final')).queryByTestId(avatarId)).toBeNull()
  })

  it('无回合上下文且卡片位于正文上方时正文不重复渲染头像', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '1')
    const toolThenProse = message('mixed', [
      tool('sync', {}),
      { type: 'text', text: '最新经营数据已同步。' }
    ])
    const slot = rowSlot(toolThenProse, { status: turnStatus(1000, 20), statusAbove: true })
    render(<NativeChatTranscriptRow slot={slot} context={rowContext} />)
    expect(screen.getAllByTestId(avatarId)).toHaveLength(1)
    expectOrder(avatarId, progressCardId, 'msg-mixed')
    expect(within(screen.getByTestId('msg-mixed')).queryByTestId(avatarId)).toBeNull()
  })

  it('桌面端不渲染观澜头像与进度卡片', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '0')
    const slots = [
      rowSlot(prompt, { status: turnStatus(1000, 20) }),
      rowSlot(syncCall),
      rowSlot(conclusion)
    ]
    render(<TranscriptFixture slots={slots} turnMessages={[prompt, syncCall, conclusion]} />)
    expect(screen.queryAllByTestId(avatarId)).toHaveLength(0)
    expect(screen.queryByTestId(progressCardId)).toBeNull()
  })
})
