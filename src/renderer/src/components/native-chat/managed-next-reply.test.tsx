import { describe, expect, it, vi } from 'vitest'
import type { KeyboardEvent } from 'react'
import {
  deriveManagedNextReply,
  inferManagedNextReplyFallback,
  parseManagedNextReplyTag,
  stripManagedNextReplyProtocol,
  type ManagedNextReplyMessage
} from './managed-next-reply'
import { MANAGED_MAX_STEPS_COPY, sanitizeManagedAssistantText } from './managed-web-whitelabel'
import {
  acceptNativeChatPromptSuggestion,
  insertNativeChatPromptSuggestion
} from './composer/editor/native-chat-prompt-suggestion-accept'
import type { NativeChatComposerInput } from './composer/editor/native-chat-composer-input'

vi.mock('@/lib/text-input/ime/ime-composition-keyboard-event', () => ({
  isImeOwnedKeyboardEvent: (event: { keyCode: number; nativeEvent: { isComposing: boolean } }) =>
    event.keyCode === 229 || event.nativeEvent.isComposing
}))

function chatMessage(
  id: string,
  role: 'assistant' | 'user',
  text: string
): ManagedNextReplyMessage {
  return { id, role, blocks: [{ type: 'text', text }] }
}

function composerInput(options?: { value?: string; disabled?: boolean; withSelection?: boolean }) {
  const state = { value: options?.value ?? '', disabled: options?.disabled ?? false }
  const focus = vi.fn()
  const insertText = vi.fn((text: string) => {
    state.value += text
  })
  const setSelectionRange = vi.fn()
  const input: Partial<NativeChatComposerInput> = {
    get value() {
      return state.value
    },
    get disabled() {
      return state.disabled
    },
    focus,
    insertText,
    ...(options?.withSelection === false ? {} : { setSelectionRange })
  }
  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal test double implementing only the composer input fields exercised by the unit test
    input: input as NativeChatComposerInput,
    state,
    focus,
    insertText,
    setSelectionRange
  }
}

type KeyEventExtras = {
  composing?: boolean
  nativeComposing?: boolean
  keyCode?: number
  repeat?: boolean
  shiftKey?: boolean
  altKey?: boolean
  metaKey?: boolean
  ctrlKey?: boolean
}

function keyEvent(key: string, extras: KeyEventExtras = {}) {
  const preventDefault: () => void = vi.fn()
  const stopPropagation: () => void = vi.fn()
  const rawEvent = {
    key,
    repeat: extras.repeat ?? false,
    shiftKey: extras.shiftKey ?? false,
    altKey: extras.altKey ?? false,
    metaKey: extras.metaKey ?? false,
    ctrlKey: extras.ctrlKey ?? false,
    keyCode: extras.keyCode ?? 0,
    nativeEvent: { isComposing: extras.nativeComposing ?? false },
    preventDefault,
    stopPropagation
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal test double implementing only the keyboard event fields exercised by the unit test
  const event = rawEvent as KeyboardEvent<HTMLElement>
  return { event, preventDefault, stopPropagation, isComposing: () => extras.composing === true }
}

describe('parseManagedNextReplyTag', () => {
  it('parses a single-line hidden tag', () => {
    const raw = '结果如下。\n<!-- guanlan-next-reply: 好的，帮我导出明细 -->'
    expect(parseManagedNextReplyTag(raw)).toBe('好的，帮我导出明细')
  })

  it('is case-insensitive and tolerates spaces around the colon', () => {
    const upper = '<!-- GUANLAN-NEXT-REPLY : 好的，继续 -->'
    expect(parseManagedNextReplyTag(upper)).toBe('好的，继续')
    expect(parseManagedNextReplyTag('<!--guanlan-next-reply:好的，继续-->')).toBe('好的，继续')
  })

  it('strips HTML tags and folds newlines and repeated whitespace', () => {
    const raw = '<!-- guanlan-next-reply: 好的，<b>帮我</b>\n导出  明细 -->'
    expect(parseManagedNextReplyTag(raw)).toBe('好的，帮我 导出 明细')
  })

  it('enforces the 2–48 character bounds', () => {
    const tag = (text: string): string => `<!-- guanlan-next-reply: ${text} -->`
    expect(parseManagedNextReplyTag(tag('好'.repeat(1)))).toBeNull()
    expect(parseManagedNextReplyTag(tag('好'.repeat(2)))).toBe('好'.repeat(2))
    expect(parseManagedNextReplyTag(tag('好'.repeat(48)))).toBe('好'.repeat(48))
    expect(parseManagedNextReplyTag(tag('好'.repeat(49)))).toBeNull()
  })

  it('takes the last valid prediction when several tags appear', () => {
    const first = '<!-- guanlan-next-reply: 好的，继续 -->'
    const last = '<!-- guanlan-next-reply: 好的，帮我导出明细 -->'
    const invalid = '<!-- guanlan-next-reply: 好 -->'
    expect(parseManagedNextReplyTag(`${first}\n正文\n${last}`)).toBe('好的，帮我导出明细')
    expect(parseManagedNextReplyTag(`${first}\n${invalid}`)).toBe('好的，继续')
    expect(parseManagedNextReplyTag(`${invalid}\n${invalid}`)).toBeNull()
  })

  it('returns null without a tag', () => {
    expect(parseManagedNextReplyTag('普通正文，没有隐藏标签。')).toBeNull()
  })
})

describe('stripManagedNextReplyProtocol', () => {
  it('removes complete tags and their extra leading newlines', () => {
    const tag = '<!-- guanlan-next-reply: 好的，继续 -->'
    expect(stripManagedNextReplyProtocol(`正文。\n\n${tag}`)).toBe('正文。')
    expect(stripManagedNextReplyProtocol(`正文 ${tag} 后续`)).toBe('正文 后续')
    const other = '<!-- guanlan-next-reply: 好的，帮我导出明细 -->'
    expect(stripManagedNextReplyProtocol(`甲。\n${tag}\n乙。\n${other}`)).toBe('甲。\n乙。')
  })

  it('hides unclosed streaming tails so raw protocol never flashes', () => {
    const tails = [
      '<',
      '<!',
      '<!-',
      '<!--',
      '<!-- ',
      '<!-- g',
      '<!-- guanlan',
      '<!-- guanlan-next',
      '<!-- guanlan-next-repl',
      '<!-- guanlan-next-reply',
      '<!-- guanlan-next-reply ',
      '<!-- guanlan-next-reply:',
      '<!-- guanlan-next-reply: 好的，现在'
    ]
    for (const tail of tails) {
      expect(stripManagedNextReplyProtocol(`正文${tail}`, { streaming: true })).toBe('正文')
    }
  })

  it('keeps unclosed tails when not streaming', () => {
    expect(stripManagedNextReplyProtocol('正文<!-- guanlan')).toBe('正文<!-- guanlan')
  })

  it('never eats legitimate comparison signs in prose', () => {
    const prose = '同比 < 5%，且 a < b'
    expect(stripManagedNextReplyProtocol(prose, { streaming: true })).toBe(prose)
    const tagged = '同比 < 5%。\n<!-- guanlan-next-reply: 好的 -->'
    expect(stripManagedNextReplyProtocol(tagged, { streaming: true })).toBe('同比 < 5%。')
  })

  it('leaves unrelated comments untouched', () => {
    const other = '正文<!-- other'
    expect(stripManagedNextReplyProtocol(other, { streaming: true })).toBe(other)
    expect(stripManagedNextReplyProtocol('正文<!-- note -->')).toBe('正文<!-- note -->')
  })
})

describe('sanitizeManagedAssistantText with next-reply protocol', () => {
  it('strips hidden tags while keeping the max-steps replacement', () => {
    const tagged = '正文。\n<!-- guanlan-next-reply: 好的，继续 -->'
    expect(sanitizeManagedAssistantText(tagged)).toBe('正文。')
    expect(sanitizeManagedAssistantText('已达到最大步骤数')).toBe(MANAGED_MAX_STEPS_COPY)
    expect(sanitizeManagedAssistantText('昨天各站单量正常。')).toBe('昨天各站单量正常。')
  })

  it('hides streaming half tags only when asked', () => {
    expect(sanitizeManagedAssistantText('正文<!-- guanlan', { streaming: true })).toBe('正文')
    expect(sanitizeManagedAssistantText('正文<!-- guanlan')).toBe('正文<!-- guanlan')
  })
})

describe('inferManagedNextReplyFallback', () => {
  it('builds short natural confirmations from confirmation asks', () => {
    expect(inferManagedNextReplyFallback('数据已整理。要不要我帮你导出明细？')).toBe(
      '好的，帮我导出明细'
    )
    expect(inferManagedNextReplyFallback('要不要现在触发补采？')).toBe('好的，现在触发补采')
    expect(inferManagedNextReplyFallback('需要我帮你整理报表吗')).toBe('好的，帮我整理报表')
    expect(inferManagedNextReplyFallback('是否需要导出明细？')).toBe('好的，导出明细')
    expect(inferManagedNextReplyFallback('确认后我再继续执行')).toBe('好的，确认按你建议处理')
    expect(inferManagedNextReplyFallback('您确认后我再处理')).toBe('好的，确认按你建议处理')
  })

  it('keeps every confirmation within 28 characters', () => {
    const samples = [
      '要不要我帮你导出明细？',
      '要不要现在触发补采？',
      '需要我帮你整理报表吗',
      '是否需要导出明细？',
      '确认后我再继续执行',
      `要不要我帮你${'整理明细'.repeat(10)}？`,
      '要不要我调用 API 导出？'
    ]
    for (const sample of samples) {
      const prediction = inferManagedNextReplyFallback(sample)
      expect(prediction).not.toBeNull()
      expect([...(prediction ?? '')].length).toBeLessThanOrEqual(28)
    }
  })

  it('falls back to a generic confirmation for long or technical actions', () => {
    const long = `要不要我帮你${'整理明细'.repeat(10)}？`
    expect(inferManagedNextReplyFallback(long)).toBe('好的，按你建议处理')
    expect(inferManagedNextReplyFallback('要不要我调用 API 导出？')).toBe('好的，按你建议处理')
  })

  it('returns null for finished statements without an ask', () => {
    expect(inferManagedNextReplyFallback('昨日各站单量已统计完成，整体平稳。')).toBeNull()
    const earlierAsk = '要不要我导出明细？数据已整理完成。整体平稳。'
    expect(inferManagedNextReplyFallback(earlierAsk)).toBeNull()
    const fenced = '```\n要不要我导出明细\n```\n数据已整理完成。'
    expect(inferManagedNextReplyFallback(fenced)).toBeNull()
    const tagged = '正文。<!-- guanlan-next-reply: 好的，继续 -->'
    expect(inferManagedNextReplyFallback(tagged)).toBeNull()
  })

  it('extracts declarative offers ending with an invitation', () => {
    const live = '需要我出一张分站履约看板长图，或导出到在线表，告诉我即可。'
    const prediction = inferManagedNextReplyFallback(live)
    expect(prediction).toBe('好的，帮我出一张分站履约看板长图')
    expect([...(prediction ?? '')].length).toBeLessThanOrEqual(28)
    expect(inferManagedNextReplyFallback('如需查看异常站点明细，请告诉我。')).toBe(
      '好的，帮我查看异常站点明细'
    )
    expect(inferManagedNextReplyFallback('如果需要导出到在线表，告诉我即可。')).toBe(
      '好的，帮我导出到在线表'
    )
    expect(inferManagedNextReplyFallback('如果需要查看异常明细，随时告诉我。')).toBe(
      '好的，帮我查看异常明细'
    )
    expect(inferManagedNextReplyFallback('需要我整理本周报表，随时告诉我。')).toBe(
      '好的，帮我整理本周报表'
    )
    expect(inferManagedNextReplyFallback('需要我导出明细，说一声即可。')).toBe('好的，帮我导出明细')
    expect(inferManagedNextReplyFallback('需要我导出明细或者生成看板，告诉我即可。')).toBe(
      '好的，帮我导出明细'
    )
  })

  it('converts help offers into first-person confirmations', () => {
    expect(
      inferManagedNextReplyFallback('可以帮你把分站异常明细导出到在线表，需要的话告诉我。')
    ).toBe('好的，帮我把分站异常明细导出到在线表')
    expect(inferManagedNextReplyFallback('我也可以为您拆解各站点达成情况。')).toBe(
      '好的，帮我拆解各站点达成情况'
    )
    expect(inferManagedNextReplyFallback('也可以帮你导出明细。')).toBe('好的，帮我导出明细')
    expect(inferManagedNextReplyFallback('我可以帮你整理报表，随时告诉我。')).toBe(
      '好的，帮我整理报表'
    )
    expect(inferManagedNextReplyFallback('我可以为您整理报表，需要的话告诉我。')).toBe(
      '好的，帮我整理报表'
    )
  })

  it('returns null for negated offers', () => {
    expect(inferManagedNextReplyFallback('不需要我再补充数据，本月已结账。')).toBeNull()
    expect(inferManagedNextReplyFallback('暂时无需我处理，整体平稳。')).toBeNull()
    expect(inferManagedNextReplyFallback('不用我继续跟进，已完成。')).toBeNull()
    expect(inferManagedNextReplyFallback('不可以帮你导出明细。')).toBeNull()
  })

  it('still degrades long or technical declarative offers', () => {
    expect(inferManagedNextReplyFallback(`需要我${'整理明细'.repeat(10)}，告诉我即可。`)).toBe(
      '好的，按你建议处理'
    )
    expect(inferManagedNextReplyFallback('需要我调用 API 导出，告诉我即可。')).toBe(
      '好的，按你建议处理'
    )
  })

  it('confirms the live 08:44 colloquial offer without residue', () => {
    const live =
      '如果你想立刻拿到当月最新薪资数据，不用等到明早，我可以马上手动触发一次补采，要吗？'
    const prediction = inferManagedNextReplyFallback(live)
    expect(prediction).not.toBeNull()
    expect(prediction?.startsWith('好的，')).toBe(true)
    expect(prediction).toContain('补采')
    expect(prediction).not.toContain('要吗')
    expect(prediction).not.toContain('吗')
    expect(prediction).not.toContain('？')
    expect([...(prediction ?? '')].length).toBeLessThanOrEqual(28)
    expect(/[\u4e00-\u9fff]/.test(prediction ?? '')).toBe(true)
  })

  it('covers colloquial offer probes and broadened 要不要 asks', () => {
    expect(inferManagedNextReplyFallback('我可以马上手动触发一次补采，要吗？')).toBe(
      '好的，帮我马上手动触发一次补采'
    )
    expect(inferManagedNextReplyFallback('我可以帮你整理报表，要不要？')).toBe('好的，帮我整理报表')
    expect(inferManagedNextReplyFallback('要不要把薪资任务先打开？')).toBe('好的，把薪资任务先打开')
    expect(inferManagedNextReplyFallback('要不要先核对明细？')).toBe('好的，先核对明细')
    expect(inferManagedNextReplyFallback('要不要补采一次？')).toBe('好的，补采一次')
    expect(inferManagedNextReplyFallback('我先核对各站出勤明细，行吗？')).toBe(
      '好的，帮我核对各站出勤明细'
    )
    expect(inferManagedNextReplyFallback('我现在就导出一份对比表，好吗？')).toBe(
      '好的，帮我导出一份对比表'
    )
    expect(inferManagedNextReplyFallback('我可以顺便检查排班状态，可以吗？')).toBe(
      '好的，帮我顺便检查排班状态'
    )
    expect(inferManagedNextReplyFallback('我可以马上重新补采一次，需要吗？')).toBe(
      '好的，帮我马上重新补采一次'
    )
    expect(inferManagedNextReplyFallback('我马上重新补采一次，可以吗？')).toBe(
      '好的，帮我重新补采一次'
    )
    expect(inferManagedNextReplyFallback('也可以帮你导出明细，要吗？')).toBe('好的，帮我导出明细')
  })

  it('keeps the negative guardrails for negated offers, statements, and plain questions', () => {
    expect(inferManagedNextReplyFallback('不用我手动触发，要吗？')).toBeNull()
    expect(inferManagedNextReplyFallback('暂不需要补采')).toBeNull()
    expect(inferManagedNextReplyFallback('暂不建议现在补采。')).toBeNull()
    expect(inferManagedNextReplyFallback('不需要补采，数据已齐。')).toBeNull()
    expect(inferManagedNextReplyFallback('不用手动触发，系统会自动采集。')).toBeNull()
    expect(inferManagedNextReplyFallback('昨日各站单量已统计完成，整体平稳。')).toBeNull()
    expect(inferManagedNextReplyFallback('已经帮您完成补采了。')).toBeNull()
    expect(inferManagedNextReplyFallback('已经帮您补采完成了。')).toBeNull()
    expect(inferManagedNextReplyFallback('下一次自动采集时间是明天 09:30。')).toBeNull()
    expect(inferManagedNextReplyFallback('昨天各站单量正常吗？')).toBeNull()
    expect(inferManagedNextReplyFallback('这个数据口径对吗？')).toBeNull()
    expect(inferManagedNextReplyFallback('这个结果您看正常吗？')).toBeNull()
  })

  it('ignores declarative 要不要 statements and negated immediate-trigger probes', () => {
    expect(inferManagedNextReplyFallback('您可以自行决定要不要调整排班。')).toBeNull()
    expect(inferManagedNextReplyFallback('目前不可以马上手动触发补采，好吗？')).toBeNull()
  })
})

describe('deriveManagedNextReply', () => {
  it('returns null while working or without messages', () => {
    const ask = chatMessage('m1', 'assistant', '要不要我帮你导出明细？')
    expect(deriveManagedNextReply(undefined, false)).toBeNull()
    expect(deriveManagedNextReply([], false)).toBeNull()
    expect(deriveManagedNextReply([ask], true)).toBeNull()
  })

  it('returns null when the last message is not an assistant reply', () => {
    const ask = chatMessage('m1', 'assistant', '要不要我帮你导出明细？')
    const user = chatMessage('m2', 'user', '好的')
    expect(deriveManagedNextReply([ask, user], false)).toBeNull()
  })

  it('prefers the hidden tag over the local fallback', () => {
    const raw = '要不要我帮你导出明细？\n<!-- guanlan-next-reply: 好的，现在触发补采 -->'
    const message = chatMessage('m1', 'assistant', raw)
    expect(deriveManagedNextReply([message], false)).toEqual({
      messageId: 'm1',
      text: '好的，现在触发补采'
    })
  })

  it('prefers the hidden tag over declarative fallback offers', () => {
    const raw =
      '需要我出一张分站履约看板长图，或导出到在线表，告诉我即可。\n<!-- guanlan-next-reply: 好的，现在触发补采 -->'
    const message = chatMessage('m5', 'assistant', raw)
    expect(deriveManagedNextReply([message], false)).toEqual({
      messageId: 'm5',
      text: '好的，现在触发补采'
    })
  })

  it('derives a confirmation from a declarative offer without a tag', () => {
    const offer = chatMessage('m6', 'assistant', '如需查看异常站点明细，请告诉我。')
    expect(deriveManagedNextReply([offer], false)).toEqual({
      messageId: 'm6',
      text: '好的，帮我查看异常站点明细'
    })
  })

  it('falls back to a local confirmation and merges text blocks', () => {
    const ask = chatMessage('m2', 'assistant', '数据已整理。要不要我帮你导出明细？')
    expect(deriveManagedNextReply([ask], false)).toEqual({
      messageId: 'm2',
      text: '好的，帮我导出明细'
    })
    const merged: ManagedNextReplyMessage = {
      id: 'm3',
      role: 'assistant',
      blocks: [
        { type: 'text', text: '要不要我' },
        { type: 'text', text: '帮你导出明细？' }
      ]
    }
    expect(deriveManagedNextReply([merged], false)).toEqual({
      messageId: 'm3',
      text: '好的，帮我导出明细'
    })
  })

  it('returns null for finished statements', () => {
    const done = chatMessage('m4', 'assistant', '昨日单量已统计完成，整体平稳。')
    expect(deriveManagedNextReply([done], false)).toBeNull()
  })

  it('clears on a new streaming round and re-derives per completed reply', () => {
    const first = chatMessage('m1', 'assistant', '要不要我帮你导出明细？')
    const user = chatMessage('u1', 'user', '好的')
    const second = chatMessage('m2', 'assistant', '要不要现在触发补采？')
    expect(deriveManagedNextReply([first], true)).toBeNull()
    const roundOne = deriveManagedNextReply([first], false)
    const roundTwo = deriveManagedNextReply([first, user, second], false)
    expect(roundOne?.messageId).toBe('m1')
    expect(roundTwo?.messageId).toBe('m2')
    expect(roundOne?.messageId).not.toBe(roundTwo?.messageId)
  })

  it('skips trailing reasoning, system, and tool-call-only rows within the same round', () => {
    const ask = chatMessage('m1', 'assistant', '要不要我帮你导出明细？')
    const reasoning: ManagedNextReplyMessage = {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: trailing non-assistant rows are tolerated by deriveManagedNextReply at runtime; the shared message role union is narrower than the live transcript
      role: 'reasoning' as ManagedNextReplyMessage['role'],
      id: 'r1',
      blocks: [{ type: 'text', text: '思考中' }]
    }
    const system: ManagedNextReplyMessage = {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: trailing non-assistant rows are tolerated by deriveManagedNextReply at runtime; the shared message role union is narrower than the live transcript
      role: 'system' as ManagedNextReplyMessage['role'],
      id: 's1',
      blocks: [{ type: 'text', text: '系统提示' }]
    }
    const toolOnly: ManagedNextReplyMessage = {
      id: 't1',
      role: 'assistant',
      blocks: [{ type: 'tool-call' }]
    }
    const expected = { messageId: 'm1', text: '好的，帮我导出明细' }
    expect(deriveManagedNextReply([ask, reasoning], false)).toEqual(expected)
    expect(deriveManagedNextReply([ask, toolOnly], false)).toEqual(expected)
    expect(deriveManagedNextReply([ask, system], false)).toEqual(expected)
    expect(deriveManagedNextReply([ask, reasoning, toolOnly, system], false)).toEqual(expected)
  })

  it('never reuses the previous round when a user message closes the transcript', () => {
    const ask = chatMessage('m1', 'assistant', '要不要我帮你导出明细？')
    const reasoning: ManagedNextReplyMessage = {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: trailing non-assistant rows are tolerated by deriveManagedNextReply at runtime; the shared message role union is narrower than the live transcript
      role: 'reasoning' as ManagedNextReplyMessage['role'],
      id: 'r1',
      blocks: [{ type: 'text', text: '思考中' }]
    }
    const user = chatMessage('u1', 'user', '好的')
    expect(deriveManagedNextReply([ask, user], false)).toBeNull()
    expect(deriveManagedNextReply([ask, reasoning, user], false)).toBeNull()
    expect(deriveManagedNextReply([ask, user, reasoning], false)).toBeNull()
  })
})

describe('managed composer keyboard interaction', () => {
  const suggestion = '好的，帮我导出明细'

  it('fills on Enter in managed mode without sending, caret at the end', () => {
    const { input, state, setSelectionRange } = composerInput()
    const onDismiss = vi.fn()
    const { event, preventDefault, stopPropagation, isComposing } = keyEvent('Enter')
    const accepted = acceptNativeChatPromptSuggestion(event, suggestion, input, isComposing, {
      acceptEnter: true,
      onDismiss
    })
    expect(accepted).toBe(true)
    expect(state.value).toBe(suggestion)
    expect(setSelectionRange).toHaveBeenCalledWith(suggestion.length, suggestion.length)
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(stopPropagation).not.toHaveBeenCalled()
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('fills on Tab and ArrowRight in both modes', () => {
    for (const key of ['Tab', 'ArrowRight']) {
      for (const options of [{ acceptEnter: true }, undefined]) {
        const { input, state, setSelectionRange } = composerInput()
        const { event, preventDefault, isComposing } = keyEvent(key)
        const accepted = acceptNativeChatPromptSuggestion(
          event,
          suggestion,
          input,
          isComposing,
          options
        )
        expect(accepted).toBe(true)
        expect(state.value).toBe(suggestion)
        expect(setSelectionRange).toHaveBeenCalledWith(suggestion.length, suggestion.length)
        expect(preventDefault).toHaveBeenCalledTimes(1)
      }
    }
  })

  it('never intercepts Enter on the non-managed desktop', () => {
    const { input, state } = composerInput()
    const { event, preventDefault, isComposing } = keyEvent('Enter')
    expect(acceptNativeChatPromptSuggestion(event, suggestion, input, isComposing)).toBe(false)
    expect(state.value).toBe('')
    expect(preventDefault).not.toHaveBeenCalled()
    const explicit = acceptNativeChatPromptSuggestion(event, suggestion, input, isComposing, {
      acceptEnter: false
    })
    expect(explicit).toBe(false)
  })

  it('ignores repeated Enter and modified chords', () => {
    const { input, state } = composerInput()
    const repeated = keyEvent('Enter', { repeat: true })
    expect(
      acceptNativeChatPromptSuggestion(repeated.event, suggestion, input, repeated.isComposing, {
        acceptEnter: true
      })
    ).toBe(false)
    const shifted = keyEvent('Tab', { shiftKey: true })
    expect(
      acceptNativeChatPromptSuggestion(shifted.event, suggestion, input, shifted.isComposing, {
        acceptEnter: true
      })
    ).toBe(false)
    const ctrlEnter = keyEvent('Enter', { ctrlKey: true })
    expect(
      acceptNativeChatPromptSuggestion(ctrlEnter.event, suggestion, input, ctrlEnter.isComposing, {
        acceptEnter: true
      })
    ).toBe(false)
    expect(state.value).toBe('')
  })

  it('lets a filled box send normally on the next Enter', () => {
    const { input } = composerInput({ value: suggestion })
    const { event, preventDefault, isComposing } = keyEvent('Enter')
    const accepted = acceptNativeChatPromptSuggestion(event, suggestion, input, isComposing, {
      acceptEnter: true
    })
    expect(accepted).toBe(false)
    expect(preventDefault).not.toHaveBeenCalled()
  })

  it('never fills while an IME composition owns the key', () => {
    const cases: KeyEventExtras[] = [
      { composing: true },
      { nativeComposing: true },
      { keyCode: 229 }
    ]
    for (const extras of cases) {
      for (const key of ['Enter', 'Tab']) {
        const { input, state } = composerInput()
        const { event, preventDefault, isComposing } = keyEvent(key, extras)
        const accepted = acceptNativeChatPromptSuggestion(event, suggestion, input, isComposing, {
          acceptEnter: true
        })
        expect(accepted).toBe(false)
        expect(state.value).toBe('')
        expect(preventDefault).not.toHaveBeenCalled()
      }
    }
  })

  it('dismisses this round on Escape only for an empty enabled managed box', () => {
    const onDismiss = vi.fn()
    const { input, state } = composerInput()
    const { event, preventDefault, stopPropagation, isComposing } = keyEvent('Escape')
    const accepted = acceptNativeChatPromptSuggestion(event, suggestion, input, isComposing, {
      acceptEnter: true,
      onDismiss
    })
    expect(accepted).toBe(true)
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(stopPropagation).toHaveBeenCalledTimes(1)
    expect(state.value).toBe('')
  })

  it('does not dismiss without the callback, a suggestion, or an empty enabled box', () => {
    const { input } = composerInput()
    const noCallback = keyEvent('Escape')
    expect(
      acceptNativeChatPromptSuggestion(
        noCallback.event,
        suggestion,
        input,
        noCallback.isComposing,
        { acceptEnter: true }
      )
    ).toBe(false)
    expect(
      acceptNativeChatPromptSuggestion(noCallback.event, suggestion, input, noCallback.isComposing)
    ).toBe(false)
    const filled = composerInput({ value: '草稿' })
    const filledEvent = keyEvent('Escape')
    expect(
      acceptNativeChatPromptSuggestion(
        filledEvent.event,
        suggestion,
        filled.input,
        filledEvent.isComposing,
        { acceptEnter: true, onDismiss: vi.fn() }
      )
    ).toBe(false)
    const disabled = composerInput({ disabled: true })
    const disabledEvent = keyEvent('Escape')
    expect(
      acceptNativeChatPromptSuggestion(
        disabledEvent.event,
        suggestion,
        disabled.input,
        disabledEvent.isComposing,
        { acceptEnter: true, onDismiss: vi.fn() }
      )
    ).toBe(false)
    const noSuggestion = keyEvent('Escape')
    expect(
      acceptNativeChatPromptSuggestion(
        noSuggestion.event,
        undefined,
        input,
        noSuggestion.isComposing,
        { acceptEnter: true, onDismiss: vi.fn() }
      )
    ).toBe(false)
  })
})

describe('insertNativeChatPromptSuggestion', () => {
  it('inserts into the empty draft and moves the caret to the end', () => {
    const { input, state, focus, insertText, setSelectionRange } = composerInput()
    expect(insertNativeChatPromptSuggestion('好的，继续', input)).toBe(true)
    expect(focus).toHaveBeenCalledTimes(1)
    expect(insertText).toHaveBeenCalledWith('好的，继续')
    expect(state.value).toBe('好的，继续')
    expect(setSelectionRange).toHaveBeenCalledWith(5, 5)
  })

  it('still inserts when the input exposes no setSelectionRange', () => {
    const { input, state } = composerInput({ withSelection: false })
    expect(insertNativeChatPromptSuggestion('好的，继续', input)).toBe(true)
    expect(state.value).toBe('好的，继续')
  })

  it('refuses disabled, filled, composing, or missing inputs', () => {
    const empty = composerInput()
    const disabled = composerInput({ disabled: true })
    const filled = composerInput({ value: '草稿' })
    expect(insertNativeChatPromptSuggestion('好的，继续', null)).toBe(false)
    expect(insertNativeChatPromptSuggestion(undefined, empty.input)).toBe(false)
    expect(insertNativeChatPromptSuggestion('好的，继续', disabled.input)).toBe(false)
    expect(insertNativeChatPromptSuggestion('好的，继续', filled.input)).toBe(false)
    expect(insertNativeChatPromptSuggestion('好的，继续', empty.input, () => true)).toBe(false)
  })
})
