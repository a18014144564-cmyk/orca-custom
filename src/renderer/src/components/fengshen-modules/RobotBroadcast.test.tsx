// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { appStoreActions } from '@/store/actions'
import { ManagedChatBroadcastAction } from './ChatBroadcastDialog'
import { CronEditorPage } from './CronEditorPage'
import { deleteManagedCronJob, upsertManagedCronJob } from './cron-jobs-store'
import {
  consumeRequestedRobotBroadcastTab,
  resetDingTalkBroadcastStoreForTest
} from './dingtalk-broadcast-store'
import FengshenCronPage from './FengshenCronPage'
import FengshenDingTalkPage from './FengshenDingTalkPage'
import { callFengshenRpc } from './fengshen-rpc-client'
import { isManagedWebClient } from './guanlan-analysis-steps'
import { ManagedSidebarNav } from './ManagedSidebarNav'
import { RobotBroadcastChannelsTab } from './RobotBroadcastChannelsTab'
import type * as TypesModule from './types'
import type {
  ManagedCronJob,
  ManagedUserSummary,
  UiBroadcastAuditLogEntry,
  UiBroadcastChannelSummary
} from './types'

const currentUser = vi.hoisted<{ value: ManagedUserSummary }>(() => ({
  value: { is_boss: true, role: 'owner', displayName: '张老板', collectStatus: 'ok' }
}))

vi.mock('@/store/actions', () => ({
  appStoreActions: {
    setActiveView: vi.fn(),
    openPluginsPage: vi.fn(),
    openAutomationsPage: vi.fn()
  }
}))

vi.mock('@/store/use-app-store-keys', () => ({
  useAppStoreKey: () => 'terminal'
}))

vi.mock('./guanlan-analysis-steps', () => ({
  isManagedWebClient: vi.fn(() => true)
}))

vi.mock('./fengshen-rpc-client', () => ({
  callFengshenRpc: vi.fn(),
  fetchFengshenCollectionStatus: vi.fn().mockResolvedValue({
    overallStatus: 'normal',
    mode: 'cloud',
    lastSuccessAt: null,
    canManage: true,
    tasks: [],
    diagnosis: { reason: null, suggestion: null, suggestedAction: 'none' }
  }),
  getActiveManagedRuntimeBinding: vi.fn(),
  logoutManagedWebSession: vi.fn()
}))

vi.mock('./dingtalk-status-store', () => ({
  useDingTalkStore: () => ({
    loaded: true,
    checking: false,
    error: null,
    connection: {
      status: 'connected',
      accountName: '张老板',
      orgName: '九腾物流',
      checkedAt: '10:00',
      message: null,
      capabilities: []
    },
    quota: { month: '2026-12', used: 200, monthlyLimit: 10000, remaining: 9800 }
  }),
  refreshDingTalkStatus: vi.fn().mockResolvedValue(undefined),
  refreshDingTalkQuota: vi.fn().mockResolvedValue(undefined),
  disconnectDingTalkWorkspace: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('./managed-chat-store', () => ({
  useManagedChatStore: () => ({ sessions: [], activeSessionId: null }),
  groupChatSessionsByRecency: () => [],
  refreshManagedChatHistory: vi.fn(),
  resetToNewManagedChat: vi.fn(),
  selectManagedChatSession: vi.fn(),
  startNewManagedAdvisorChat: vi.fn(),
  deleteManagedChatSession: vi.fn()
}))

vi.mock('./types', async (importOriginal) => ({
  ...(await importOriginal<typeof TypesModule>()),
  readStoredManagedUserSummary: () => currentUser.value
}))

const rpc = vi.mocked(callFengshenRpc)
const managedMode = vi.mocked(isManagedWebClient)

const SAMPLE_CHANNELS: UiBroadcastChannelSummary[] = [
  {
    id: 'ch_ops',
    name: '经营早报群',
    remark: '每日 8 点推送',
    enabled: true,
    webhookMasked: 'https://oapi.dingtalk.com/robot/send?access_token=abcd...wxyz',
    hasSecret: true,
    createdAt: '2026-12-30T08:00:00Z',
    updatedAt: '2026-12-30T08:00:00Z',
    lastSentAt: '2026-12-31T08:00:00Z',
    lastStatus: 'ok',
    lastError: null
  },
  {
    id: 'ch_paused',
    name: '站长备用群',
    remark: '',
    enabled: false,
    webhookMasked: 'https://oapi.dingtalk.com/robot/send?access_token=1111...9999',
    hasSecret: true,
    createdAt: '2026-12-30T09:00:00Z',
    updatedAt: '2026-12-30T09:00:00Z',
    lastSentAt: null,
    lastStatus: 'idle',
    lastError: null
  }
]

const SAMPLE_LOGS: UiBroadcastAuditLogEntry[] = [
  {
    id: 'log_1',
    sentAt: '2026-12-31T08:00:00Z',
    source: 'cron',
    triggerLabel: '早 8 点经营日盘',
    channelId: 'ch_ops',
    channelName: '经营早报群',
    ok: true,
    errorMessage: null
  }
]

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  window.localStorage.clear()
  resetDingTalkBroadcastStoreForTest()
  currentUser.value = { is_boss: true, role: 'owner', displayName: '张老板', collectStatus: 'ok' }
  managedMode.mockReturnValue(true)
  rpc.mockImplementation(async (method) => {
    if (method === 'fengshen.dingtalkBroadcast.list') {
      return { channels: SAMPLE_CHANNELS }
    }
    if (method === 'fengshen.dingtalkBroadcast.logs') {
      return { logs: SAMPLE_LOGS }
    }
    if (method === 'fengshen.modules.list') {
      return {
        official: [
          {
            id: 'overview',
            title: '站点日运营概览汇总',
            tier: 'zero_token',
            scope: 'official',
            runCount: 1,
            savedTokenRuns: 1
          }
        ]
      }
    }
    return {}
  })
})

afterEach(() => {
  cleanup()
})

describe('侧边栏改名与钉钉连接去机器人化', () => {
  it('侧边栏显示「机器人播报」且无旧「定时早报」字样', () => {
    render(<ManagedSidebarNav />)
    const navBtn = screen.getByRole('button', { name: '机器人播报' })
    expect(navBtn).toBeTruthy()
    expect(screen.queryByText(/定时早报/)).toBeNull()
    fireEvent.click(navBtn)
    expect(appStoreActions.openAutomationsPage).toHaveBeenCalledOnce()
  })

  it('钉钉连接页彻底去机器人化，保留个人工作区连接状态与 5 项个人能力', () => {
    render(<FengshenDingTalkPage />)
    expect(screen.getByText('已连接钉钉工作区')).toBeTruthy()
    expect(screen.queryByText('群机器人播报配置请前往左侧「机器人播报」')).toBeNull()
    expect(screen.queryByRole('button', { name: /前往播报群管理/ })).toBeNull()
    expect(screen.queryByText(/早报推送|发群报|机器人播报/)).toBeNull()
    for (const label of [
      '个人群聊消息读取',
      '通讯录与组织查人',
      '个人待办查询与创建',
      'OA 待我审批调阅',
      '钉钉在线表格与云盘读写'
    ]) {
      expect(screen.getByText(label)).toBeTruthy()
    }
  })
})

describe('机器人播报统一概览主卡与双标签切换', () => {
  it('切换「播报任务 ↔ 播报群管理」时顶部暖白概览主卡、指标与右侧记录常驻，右上角按钮自动切换', async () => {
    await act(async () => {
      render(<FengshenCronPage />)
    })
    const overview = screen.getByRole('region', { name: '机器人播报概览' })
    expect(within(overview).getByRole('heading', { name: '机器人播报' })).toBeTruthy()
    expect(within(overview).getByText('群机器人独立推送 · 免绑个人钉钉')).toBeTruthy()
    expect(within(overview).getByText('启用播报群')).toBeTruthy()
    expect(within(overview).getByText('运行中任务')).toBeTruthy()
    expect(within(overview).getByText('近期推送')).toBeTruthy()
    expect(within(overview).getByRole('button', { name: '新建播报任务' })).toBeTruthy()
    expect(screen.queryByText(/钉钉本月免费余量/)).toBeNull()
    expect(screen.getByRole('region', { name: '最近播报记录' })).toBeTruthy()

    const tablist = within(screen.getByRole('tablist', { name: '机器人播报' }))
    fireEvent.click(tablist.getByRole('tab', { name: /播报群管理/ }))

    expect(within(overview).getByRole('heading', { name: '机器人播报' })).toBeTruthy()
    expect(within(overview).getByText('启用播报群')).toBeTruthy()
    expect(within(overview).getByRole('button', { name: '新增播报群' })).toBeTruthy()
    expect(screen.getByRole('region', { name: '最近播报记录' })).toBeTruthy()

    fireEvent.click(within(overview).getByRole('button', { name: '新增播报群' }))
    expect(screen.getByRole('dialog', { name: '新增钉钉播报群' })).toBeTruthy()
  })

  it('老板在播报群空态看到 3 步新手接入引导卡，点击按钮弹出居中二级弹窗', () => {
    render(
      <RobotBroadcastChannelsTab
        isBoss
        channels={[]}
        logs={[]}
        loading={false}
        error={null}
        onNotify={vi.fn()}
      />
    )
    expect(screen.getByText('3 步接入钉钉群机器人，自动推送经营简报')).toBeTruthy()
    expect(screen.getByText('钉钉群添加机器人')).toBeTruthy()
    expect(screen.getByText('勾选「加签」安全设置')).toBeTruthy()
    expect(screen.getByText('粘贴并测试连通')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '立即添加首个播报群' }))
    const modal = screen.getByRole('dialog', { name: '新增钉钉播报群' })
    expect(modal.className).toContain('items-center')
    expect(modal.className).toContain('justify-center')
    expect(within(modal).getByLabelText('群名称')).toBeTruthy()
  })
})

describe('播报群管理（老板 CRUD + 测试发送 + 员工只读隔离）', () => {
  it('老板可新增播报群、测试发送并查看最近播报记录', async () => {
    const onNotify = vi.fn()
    rpc.mockImplementation(async (method) => {
      if (method === 'fengshen.dingtalkBroadcast.create') {
        return { ok: true, channel: SAMPLE_CHANNELS[0] }
      }
      if (method === 'fengshen.dingtalkBroadcast.test') {
        return {
          ok: true,
          channelId: 'ch_ops',
          channelName: '经营早报群',
          sentAt: '2026-12-31T08:05:00Z',
          message: '测试消息已发送至「经营早报群」，请在钉钉群内查收。'
        }
      }
      if (method === 'fengshen.dingtalkBroadcast.list') {
        return { channels: SAMPLE_CHANNELS }
      }
      if (method === 'fengshen.dingtalkBroadcast.logs') {
        return { logs: SAMPLE_LOGS }
      }
      return {}
    })

    render(
      <RobotBroadcastChannelsTab
        isBoss
        channels={SAMPLE_CHANNELS}
        logs={SAMPLE_LOGS}
        loading={false}
        error={null}
        onNotify={onNotify}
      />
    )

    expect(screen.getByText('早 8 点经营日盘')).toBeTruthy()

    // Test send
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '测试发送 经营早报群' }))
    })
    expect(rpc).toHaveBeenCalledWith('fengshen.dingtalkBroadcast.test', { id: 'ch_ops' }, 15_000)
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining('测试消息已发送'))

    // Create channel
    fireEvent.click(screen.getByRole('button', { name: '新增播报群' }))
    const createDialog = screen.getByRole('dialog', { name: '新增钉钉播报群' })
    expect(createDialog).toBeTruthy()
    expect(
      within(createDialog).getByText(/钉钉群设置 → 智能群助手 → 添加自定义机器人/)
    ).toBeTruthy()
    fireEvent.change(screen.getByLabelText('群名称'), { target: { value: '晚班调度群' } })
    fireEvent.change(screen.getByLabelText('Webhook 地址'), {
      target: {
        value: 'https://oapi.dingtalk.com/robot/send?access_token=abcdef1234567890abcdef12'
      }
    })
    fireEvent.change(screen.getByLabelText('加签密钥（Secret）'), {
      target: { value: 'SECdemo1234567890' }
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
    })
    expect(rpc).toHaveBeenCalledWith(
      'fengshen.dingtalkBroadcast.create',
      expect.objectContaining({
        name: '晚班调度群',
        secret: 'SECdemo1234567890',
        enabled: true
      }),
      15_000
    )
  })

  it('非老板席位仅只读查看已启用群，隐藏新增/编辑/删除/测试发送', () => {
    render(
      <RobotBroadcastChannelsTab
        isBoss={false}
        channels={SAMPLE_CHANNELS}
        logs={SAMPLE_LOGS}
        loading={false}
        error={null}
        onNotify={vi.fn()}
      />
    )
    expect(screen.getByText('经营早报群')).toBeTruthy()
    expect(screen.queryByText('站长备用群')).toBeNull()
    expect(screen.queryByRole('button', { name: '新增播报群' })).toBeNull()
    expect(screen.queryByRole('button', { name: /测试发送/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /删除/ })).toBeNull()
    expect(screen.queryByRole('switch')).toBeNull()
  })
})

describe('播报任务编辑器选群与试跑自动推群故障隔离', () => {
  it('编辑器默认「仅在观澜内查看」，可勾选多个已启用群并提交 broadcastChannelIds', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined)
    render(
      <CronEditorPage
        availableModules={[]}
        channels={SAMPLE_CHANNELS}
        isBoss
        submitting={false}
        error={null}
        onBack={vi.fn()}
        onSubmit={onSubmit}
      />
    )

    const localOnlyBtn = screen.getByRole('button', { name: '仅在观澜内查看' })
    expect(localOnlyBtn.getAttribute('aria-pressed')).toBe('true')
    // Disabled channel is not selectable
    expect(screen.queryByLabelText('站长备用群')).toBeNull()

    fireEvent.change(screen.getByLabelText('任务名称'), { target: { value: '早 8 点推群' } })
    fireEvent.click(screen.getByLabelText('经营早报群'))
    expect(localOnlyBtn.getAttribute('aria-pressed')).toBe('false')

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存并启用' }))
    })
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '早 8 点推群',
        broadcastChannelIds: ['ch_ops']
      })
    )
  })

  it('无可用播报群时提供前往「播报群管理」快捷跳转', () => {
    const onManageChannels = vi.fn()
    render(
      <CronEditorPage
        availableModules={[]}
        channels={[]}
        isBoss
        submitting={false}
        error={null}
        onBack={vi.fn()}
        onManageChannels={onManageChannels}
        onSubmit={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: '前往「播报群管理」添加' }))
    expect(onManageChannels).toHaveBeenCalledOnce()
  })

  it('任务试跑触发受控推群钩子，推群异常不阻断任务结果落盘', async () => {
    const job: ManagedCronJob = {
      id: 'cron_push_test',
      name: '早班站点推群',
      mode: 'zero_token',
      cronExpr: '0 8 * * *',
      preset: { mode: 'zero_token', frequency: 'daily', time: '08:00', intervalMinutes: 1440 },
      moduleId: 'overview',
      moduleScope: 'official',
      moduleTitle: '站点日运营概览汇总',
      broadcastChannelIds: ['ch_ops'],
      enabled: true,
      lastStatus: 'idle',
      runs: []
    }
    upsertManagedCronJob(job)
    rpc.mockImplementation(async (method) => {
      if (method === 'fengshen.dingtalkBroadcast.list') {
        return { channels: SAMPLE_CHANNELS }
      }
      if (method === 'fengshen.dingtalkBroadcast.logs') {
        return { logs: SAMPLE_LOGS }
      }
      if (method === 'fengshen.modules.runZeroToken') {
        return {
          moduleId: 'overview',
          title: '站点日运营概览汇总',
          llmCalls: 0,
          tokensUsed: 0,
          rowCount: 6,
          grouping: 'flat_station',
          groups: [],
          rows: [{ station: '城东站', orders: 420 }],
          offlineCostNotice: null
        }
      }
      if (method === 'fengshen.dingtalkBroadcast.dispatchCron') {
        throw new Error('network error')
      }
      return {}
    })

    await act(async () => {
      render(<FengshenCronPage />)
    })
    const card = screen.getByRole('article', { name: '早班站点推群' })
    expect(within(card).getByText('推群：经营早报群')).toBeTruthy()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '立即试跑 早班站点推群' }))
    })
    expect(rpc).toHaveBeenCalledWith(
      'fengshen.dingtalkBroadcast.dispatchCron',
      expect.objectContaining({
        jobId: 'cron_push_test',
        broadcastChannelIds: ['ch_ops']
      }),
      25_000
    )
    expect(within(card).getByText(/执行成功 · 生成 6 条汇总记录/)).toBeTruthy()
    expect(within(card).getByText(/推群异常（任务结果已留存）/)).toBeTruthy()

    deleteManagedCronJob(job.id)
  })
})

describe('对话内一键人工确认播报（托管模式隔离）', () => {
  it('非托管桌面端返回 null，对桌面端零影响', () => {
    managedMode.mockReturnValue(false)
    const { container } = render(
      <TooltipProvider>
        <ManagedChatBroadcastAction markdown="今日完单达成 102%" />
      </TooltipProvider>
    )
    expect(container.innerHTML).toBe('')
  })

  it('托管模式点击「发到钉钉群」弹出确认框，剥离隐藏标记并带 confirmed:true 发送', async () => {
    rpc.mockImplementation(async (method) => {
      if (method === 'fengshen.dingtalkBroadcast.list') {
        return { channels: SAMPLE_CHANNELS }
      }
      if (method === 'fengshen.dingtalkBroadcast.send') {
        return {
          ok: true,
          channelId: 'ch_ops',
          channelName: '经营早报群',
          sentAt: '2026-12-31T09:00:00Z',
          message: '已发送至「经营早报群」。'
        }
      }
      return {}
    })

    const rawMarkdown = [
      '### 今日达成速览',
      '城东站准时率 98.2%',
      '<!-- guanlan-next-reply: {"suggestions":["继续查看"]} -->'
    ].join('\n')

    render(
      <TooltipProvider>
        <ManagedChatBroadcastAction markdown={rawMarkdown} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '发到钉钉群' }))
    const dialog = await screen.findByRole('dialog', { name: '确认发送到钉钉群' })
    await waitFor(() => expect(within(dialog).getByLabelText('目标播报群')).toBeTruthy())

    expect(dialog.textContent).toContain('城东站准时率 98.2%')
    expect(dialog.textContent).not.toContain('guanlan-next-reply')

    fireEvent.change(within(dialog).getByLabelText('播报标题'), {
      target: { value: '早会达成同步' }
    })

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: '确认发送' }))
    })
    expect(rpc).toHaveBeenCalledWith(
      'fengshen.dingtalkBroadcast.send',
      expect.objectContaining({
        channelId: 'ch_ops',
        title: '早会达成同步',
        confirmed: true
      }),
      15_000
    )
    expect(within(dialog).getByText('已发送至「经营早报群」。')).toBeTruthy()
  })

  it('无可用播报群时温和提示并允许老板跳转播报群管理', async () => {
    rpc.mockResolvedValue({ channels: [] })
    render(
      <TooltipProvider>
        <ManagedChatBroadcastAction markdown="今日异常单复盘" />
      </TooltipProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: '发到钉钉群' }))
    const dialog = await screen.findByRole('dialog', { name: '确认发送到钉钉群' })
    await waitFor(() =>
      expect(within(dialog).getByText(/当前尚未配置可用的钉钉播报群/)).toBeTruthy()
    )
    fireEvent.click(within(dialog).getByRole('button', { name: '前往播报群管理' }))
    expect(consumeRequestedRobotBroadcastTab()).toBe('channels')
    await waitFor(() => expect(appStoreActions.openAutomationsPage).toHaveBeenCalledOnce())
  })
})
