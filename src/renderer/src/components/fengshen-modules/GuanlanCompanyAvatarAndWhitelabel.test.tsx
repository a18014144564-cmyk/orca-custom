// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_CHAT_COMPOSER_PLACEHOLDER } from '../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import { nativeChatComposerPlaceholder } from '../native-chat/composer/controls/native-chat-composer-placeholder'
import { NativeChatTurnActivityLine } from '../native-chat/messages/reasoning/NativeChatTurnActivityLine'
import { NativeChatUserMessageRow } from '../native-chat/messages/rows/NativeChatUserMessageRow'
import { sanitizeManagedAssistantText } from '../native-chat/managed-web-whitelabel'
import { useNativeChatStartingActivity } from '../native-chat/session/status/use-native-chat-starting-activity'
import { isManagedWebClient } from './guanlan-analysis-steps'
import { GuanlanCompanyAvatar } from './GuanlanCompanyAvatar'
import {
  calibrateCompanyAvatarWithAi,
  extractCompanyShortName,
  registerCompanyAvatarAiResolver,
  resolveCompanyAvatarState
} from './guanlan-company-avatar'
import type { ManagedUserSummary } from './types'

vi.mock('./guanlan-analysis-steps', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isManagedWebClient: vi.fn()
}))

vi.mock('@/i18n/use-translate', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTranslate:
    () =>
    (key: string, fallback = key, params?: Record<string, string>) =>
      fallback.replace(/\{\{(\w+)\}\}/g, (match: string, name: string) => params?.[name] ?? match)
}))

vi.mock('../native-chat/messages/rows/NativeChatUserMessageBody', () => ({
  NativeChatUserMessageBody: ({ markdown }: { markdown: string }) => <span>{markdown}</span>
}))

const user = {
  tenant_id: 'sha-lou',
  companyName: '淮安沙漏科技有限公司',
  displayName: '王小明'
} as ManagedUserSummary
const storageKey = 'guanlan.companyAvatar.v1.sha-lou'
const avatarSelector = '[data-guanlan-company-avatar="true"]'
const avatarLabels = (): (string | null)[] =>
  Array.from(document.querySelectorAll(avatarSelector), (avatar) => avatar.textContent)

beforeEach(() => {
  vi.mocked(isManagedWebClient).mockReturnValue(false)
})

afterEach(() => {
  cleanup()
  registerCompanyAvatarAiResolver(null)
  window.localStorage.clear()
})

describe('观澜公司文字头像', () => {
  it.each([
    ['淮安沙漏科技有限公司', '沙漏'],
    ['江苏九腾物流有限公司', '九腾'],
    ['无锡市顺达速递有限公司', '顺达'],
    ['江苏省淮安市清江浦区星辰供应链管理有限公司', '星辰'],
    [' —广西壮族自治区南宁市星火数据科技集团有限公司（南宁办）/ ', '星火']
  ])('本地识别 %s 为 %s', (company, expected) => {
    expect(extractCompanyShortName(company)).toBe(expected)
  })

  it('无公司名时取中文用户名首字，不暴露英文登录名', () => {
    expect(resolveCompanyAvatarState({ displayName: '王小明' } as ManagedUserSummary).label).toBe(
      '王'
    )
    expect(resolveCompanyAvatarState({ displayName: 'wangxm' } as ManagedUserSummary).label).toBe(
      '我'
    )
  })

  it('保存和恢复时立即同步两个头像，并按租户持久化', () => {
    render(
      <>
        <GuanlanCompanyAvatar size="sidebar" user={user} />
        <GuanlanCompanyAvatar size="chat" user={user} />
      </>
    )
    const [sidebar, chat] = screen.getAllByRole('button', { name: '修改公司头像简称' })
    if (!sidebar || !chat) {
      throw new Error('未找到两个头像按钮')
    }
    expect(avatarLabels()).toEqual(['沙漏', '沙漏'])
    fireEvent.click(sidebar)
    fireEvent.change(screen.getByRole('textbox', { name: '头像简称' }), {
      target: { value: '飞马' }
    })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(avatarLabels()).toEqual(['飞马', '飞马'])
    expect(window.localStorage.getItem(storageKey)).toBe(JSON.stringify({ custom: '飞马' }))
    expect(
      resolveCompanyAvatarState({ ...user, tenant_id: 'other' } as ManagedUserSummary).label
    ).toBe('沙漏')

    fireEvent.click(chat)
    fireEvent.click(screen.getByRole('button', { name: '恢复自动识别' }))
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: '头像简称' }).value).toBe('沙漏')
    expect(avatarLabels()).toEqual(['沙漏', '沙漏'])
    expect(window.localStorage.getItem(storageKey)).not.toContain('custom')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: '头像简称' })).toBeNull()
  })

  it('AI 校准写入同公司缓存并更新已挂载头像，手动简称仍优先', async () => {
    render(<GuanlanCompanyAvatar user={user} editable={false} />)
    const resolver = vi.fn(async () => '星云')
    registerCompanyAvatarAiResolver(resolver)
    await act(async () => {
      expect(await calibrateCompanyAvatarWithAi(user)).toBe('星云')
    })
    expect(resolver).toHaveBeenCalledWith('淮安沙漏科技有限公司')
    expect(avatarLabels()).toEqual(['星云'])
    expect(window.localStorage.getItem(storageKey)).toBe(
      JSON.stringify({
        aiCached: '星云',
        sourceCompanyName: '淮安沙漏科技有限公司'
      })
    )
    expect(await calibrateCompanyAvatarWithAi(user)).toBe('星云')
    expect(resolver).toHaveBeenCalledTimes(1)
    expect(
      resolveCompanyAvatarState({
        ...user,
        companyName: '合肥飞马科技有限公司'
      } as ManagedUserSummary).label
    ).toBe('飞马')
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({
        custom: '蓝海',
        aiCached: '星云',
        sourceCompanyName: '淮安沙漏科技有限公司'
      })
    )
    expect(resolveCompanyAvatarState(user)).toMatchObject({
      label: '蓝海',
      autoLabel: '星云',
      isCustom: true
    })
  })

  it('对话区头像放大为 36px/10px 圆角，侧栏头像尺寸保持原样', () => {
    const single = { tenant_id: 'dan-zi', displayName: '王小明' } as ManagedUserSummary
    const { container } = render(
      <>
        <GuanlanCompanyAvatar size="chat" user={user} editable={false} />
        <GuanlanCompanyAvatar size="chat" user={single} editable={false} />
        <GuanlanCompanyAvatar size="sidebar" user={user} editable={false} />
        <GuanlanCompanyAvatar size="sidebar" user={single} editable={false} />
      </>
    )
    const [chatDouble, chatSingle, sideDouble, sideSingle] = Array.from(
      container.querySelectorAll(avatarSelector)
    )
    expect(chatDouble?.className).toContain('size-9')
    expect(chatDouble?.className).toContain('rounded-[10px]')
    expect(chatDouble?.className).toContain('text-[13px]')
    expect(chatDouble?.className).toContain('font-semibold')
    expect(chatDouble?.className).toContain('bg-[#FFF4ED]')
    expect(chatDouble?.className).toContain('border-[#FED7AA]')
    expect(chatDouble?.className).toContain('text-[#C2410C]')
    expect(chatDouble?.className).not.toContain('tracking-[-0.04em]')
    expect(chatSingle?.className).toContain('size-9')
    expect(chatSingle?.className).toContain('rounded-[10px]')
    expect(chatSingle?.className).toContain('text-[15px]')
    expect(sideDouble?.className).toContain('size-7')
    expect(sideDouble?.className).toContain('rounded-lg')
    expect(sideDouble?.className).toContain('text-[11px]')
    expect(sideSingle?.className).toContain('size-7')
    expect(sideSingle?.className).toContain('rounded-lg')
    expect(sideSingle?.className).toContain('text-[12px]')
  })
})

function waitingLine(
  delivering: boolean
): Parameters<typeof NativeChatTurnActivityLine>[0]['line'] {
  return { delivering, waitingFor: 'OpenCode', reasoning: null } as Parameters<
    typeof NativeChatTurnActivityLine
  >[0]['line']
}

describe('托管对话白牌', () => {
  it('发送及等待状态不暴露引擎名', () => {
    vi.mocked(isManagedWebClient).mockReturnValue(true)
    const { container, rerender } = render(<NativeChatTurnActivityLine line={waitingLine(true)} />)
    expect(screen.getByText('正在连接经营参谋…')).toBeTruthy()
    expect(container.textContent).not.toMatch(/OpenCode|发送给/)
    rerender(<NativeChatTurnActivityLine line={waitingLine(false)} />)
    expect(screen.getByText('正在思考…')).toBeTruthy()
    expect(container.textContent).not.toContain('OpenCode')
  })

  it('托管启动态和输入框仅显示经营参谋文案', () => {
    vi.mocked(isManagedWebClient).mockReturnValue(true)
    const { result } = renderHook(() => useNativeChatStartingActivity(['fs-mcp'], 'OpenCode'))
    expect(result.current).toEqual({ kind: 'description', text: '正在连接经营参谋…' })
    expect(nativeChatComposerPlaceholder(false, false)).toBe('正在连接经营参谋…')
    expect(nativeChatComposerPlaceholder(true, false)).toBe('当前会话正在其他设备输入中…')
    expect(nativeChatComposerPlaceholder(true, true)).toBe(
      '问点经营数据，比如“昨天各站单量怎么样？”'
    )
  })

  it.each([
    '已达到本任务允许的最大步骤数，工具已停用，以下是当前进展。\n',
    'Maximum steps for this task have been reached. Tools are disabled. Here is the current progress: ',
    'Step limit reached: '
  ])('替换步骤限制但保留实际进展：%s', (notice) => {
    const shown = sanitizeManagedAssistantText(`${notice}1. 淮安站完单 320 单`)
    expect(shown).toBe(
      '本次排查的数据维度较多，先为您整理目前已核实的关键进展：\n1. 淮安站完单 320 单'
    )
    expect(shown).not.toMatch(/最大步骤数|工具已停用|maximum steps|tools are disabled/i)
  })

  it.each(['', '淮安站今日完单 320 单。'])('原样保留空字符串和正常经营回复：%j', (text) => {
    expect(sanitizeManagedAssistantText(text)).toBe(text)
  })

  it('桌面端保留默认输入提示、引擎发送状态和启动提示', () => {
    const { result } = renderHook(() => useNativeChatStartingActivity(['fs-mcp'], 'OpenCode'))
    expect(result.current).toEqual({
      kind: 'description',
      text: 'Starting OpenCode with MCP servers: fs-mcp…'
    })
    expect(
      nativeChatComposerPlaceholder(true, true, undefined, (key, fallback) => fallback ?? key)
    ).toBe(NATIVE_CHAT_COMPOSER_PLACEHOLDER)
    render(<NativeChatTurnActivityLine line={waitingLine(true)} />)
    expect(screen.getByText('Sending to OpenCode…')).toBeTruthy()
  })

  it('仅托管用户气泡显示头像并清洗未包装的投递文案', () => {
    type RowProps = Parameters<typeof NativeChatUserMessageRow>[0]
    const message = {
      id: 'user-1',
      role: 'user',
      blocks: [],
      timestamp: null
    } as unknown as RowProps['message']
    const row = () => (
      <NativeChatUserMessageRow
        message={message}
        markdown="昨天各站单量"
        prose={[]}
        rowRef={{ current: null }}
        onRefolded={() => {}}
        deliveryNotice={{ text: 'OpenCode connection closed', sending: true }}
      />
    )
    const { container, unmount } = render(row())
    expect(container.querySelector(avatarSelector)).toBeNull()
    expect(screen.getByText('OpenCode connection closed')).toBeTruthy()

    unmount()
    vi.mocked(isManagedWebClient).mockReturnValue(true)
    const managed = render(row())
    expect(managed.container.querySelector(avatarSelector)).not.toBeNull()
    expect(screen.getByText('昨天各站单量')).toBeTruthy()
    expect(screen.getByText('经营参谋服务正在重连，请稍后重试。')).toBeTruthy()
    expect(managed.container.textContent).not.toContain('OpenCode')
  })
})
