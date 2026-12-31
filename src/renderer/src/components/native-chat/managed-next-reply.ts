import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'

export type ManagedNextReplyPrediction = { messageId: string; text: string }

export type ManagedNextReplyMessage = Pick<NativeChatMessage, 'id' | 'role'> & {
  blocks: readonly { type: string; text?: string; content?: string }[]
}

const NEXT_REPLY_NAME = 'guanlan-next-reply'
const MIN_PREDICTION_LENGTH = 2
const MAX_PREDICTION_LENGTH = 48
const MAX_CONFIRMATION_LENGTH = 28
const CONFIRMATION_PREFIX = '好的，'
const GENERIC_CONFIRMATION = '好的，按你建议处理'
const ACK_CONFIRMATION = '好的，确认按你建议处理'

const confirmationAsks = [
  '要不要我',
  '要不要现在',
  '要不要直接',
  '要不要顺便',
  '要不要继续',
  '需要我帮你',
  '需要我为您',
  '需要我先',
  '需要我把',
  '需要我继续',
  '需要我现在',
  '确认后我再',
  '您确认后',
  '是否需要',
  '是否要我',
  '要我帮你',
  '要我现在',
  '您看要不要',
  '需要现在',
  '确认的话我'
]

const bareAskQuestion = /(?<!决定|考虑|不确定|不需要|无需|不用)要不要[^。！？!?\n]*[？?吗呢]\s*$/

const techJargon =
  /api|sql|json|csv|xml|http|url|token|rpc|cli|mcp|sdk|schema|endpoint|webhook|接口|字段|脚本|数据库|正则|回调|枚举|序列化|埋点/i

const invitationSuffix =
  /[，,]?\s*(?:有需要的话|需要的话|需要时)?\s*(?:请|直接|随时)?(?:告诉我|说一声|跟我说|回复我)(?:即可|就行|就好|吧)?$/
const statementOffer = /(?<![不无需])(?:如果需要|如需|需要我)([^。！？!?\n]*)/
const helpOffer = /(?<!不)(?:我也|我|也)?可以(?:帮你|为您)([^。！？!?\n]*)/
const negatedOffer =
  /(?:不需要|无需|不用)我|不可以(?:马上|直接|现在|手动|帮你|为您)|(?:不需要|无需|不用)(?:手动触发|补采)|暂不需要|暂不建议/
const questionOffer = /(?:您看)?(?:要不要|是否要我|要我|是否需要|需要我|需要)([^。！？!?\n]*)/
const offerProbeSuffix =
  /[，,]?\s*(?:要不要|可以吗|需要吗|要吗|行吗|好吗|行不行|好不好)[吗呢？?。！!，,\s]*$/
const offerProbe =
  /(?<!不)(?:我可以|我先|我现在就|我马上|也可以)([^。！？!?\n]*?)[，,]?\s*(?:要不要|可以吗|需要吗|要吗|行吗|好吗|行不行|好不好)[吗呢？?。！!，,\s]*$/

function cleanManagedPredictionText(raw: string): string | null {
  const text = raw
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const length = [...text].length
  return length >= MIN_PREDICTION_LENGTH && length <= MAX_PREDICTION_LENGTH ? text : null
}

export function parseManagedNextReplyTag(rawText: string): string | null {
  const comments = /<!--\s*guanlan-next-reply\s*:\s*([\s\S]*?)-->/gi
  let prediction: string | null = null
  for (const match of rawText.matchAll(comments)) {
    const candidate = cleanManagedPredictionText(match[1] ?? '')
    if (candidate !== null) {
      prediction = candidate
    }
  }
  return prediction
}

function hideManagedStreamingTail(text: string): string {
  const open = text.lastIndexOf('<!--')
  if (open !== -1 && !text.includes('-->', open)) {
    const tail = text.slice(open + 4).replace(/^\s+/, '')
    const colon = tail.indexOf(':')
    const name = (colon === -1 ? tail : tail.slice(0, colon)).trimEnd().toLowerCase()
    const isProtocol =
      tail === '' || (colon === -1 ? NEXT_REPLY_NAME.startsWith(name) : name === NEXT_REPLY_NAME)
    if (isProtocol) {
      return text.slice(0, open)
    }
  }
  const partialOpen = /(?:<!-|<!|<)$/.exec(text)
  return partialOpen ? text.slice(0, partialOpen.index) : text
}

export function stripManagedNextReplyProtocol(
  text: string,
  options?: { streaming?: boolean }
): string {
  const complete = /[ \t]*(?:\r?\n)?[ \t]*<!--\s*guanlan-next-reply\s*:[\s\S]*?-->/gi
  let result = text.replace(complete, '')
  if (options?.streaming === true) {
    result = hideManagedStreamingTail(result)
  }
  if (result !== text) {
    result = result.replace(/\n{3,}/g, '\n\n').trimEnd()
  }
  return result
}

function cleanOfferAction(raw: string): string {
  const phrase =
    raw
      .replace(/^我/, '')
      .replace(invitationSuffix, '')
      .split(/[，,]\s*或(?:者)?|或者/)[0] ?? ''
  return phrase
    .replace(/^(?:帮你|为您)/, '帮我')
    .replace(offerProbeSuffix, '')
    .replace(/[吗呢？?。！!，,\s]+$/g, '')
    .trim()
}

function extractOfferPhrase(tail: string): string | null {
  const statement = statementOffer.exec(tail)
  if (statement && invitationSuffix.test(statement[1] ?? '')) {
    const phrase = cleanOfferAction(statement[1] ?? '')
    return phrase === '' || phrase.startsWith('帮我') ? phrase : `帮我${phrase}`
  }
  const help = helpOffer.exec(tail)
  if (help) {
    const phrase = cleanOfferAction(help[1] ?? '')
    return phrase === '' ? '' : `帮我${phrase}`
  }
  const probe = offerProbe.exec(tail)
  if (probe) {
    const phrase = cleanOfferAction(probe[1] ?? '')
    return phrase === '' ? '' : `帮我${phrase}`
  }
  if (!confirmationAsks.some((ask) => tail.includes(ask)) && !bareAskQuestion.test(tail)) {
    return null
  }
  return cleanOfferAction(questionOffer.exec(tail)?.[1] ?? '')
}

export function inferManagedNextReplyFallback(assistantText: string): string | null {
  const prose = stripManagedNextReplyProtocol(assistantText)
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '')
  const sentences = prose.split(/(?<=[。！？!?\n])/).filter((sentence) => sentence.trim() !== '')
  const tail = sentences.slice(-2).join('').trim()
  if (!tail || negatedOffer.test(tail)) {
    return null
  }
  const phrase = extractOfferPhrase(tail)
  if (phrase === null) {
    return null
  }
  if (/确认后|确认的话/.test(tail)) {
    return ACK_CONFIRMATION
  }
  const confirmation = phrase ? `${CONFIRMATION_PREFIX}${phrase}` : ''
  if (
    confirmation &&
    [...confirmation].length <= MAX_CONFIRMATION_LENGTH &&
    [...phrase].length >= MIN_PREDICTION_LENGTH &&
    /[\u4e00-\u9fff]/.test(phrase) &&
    !techJargon.test(phrase)
  ) {
    return confirmation
  }
  return GENERIC_CONFIRMATION
}

function managedMessageRawText(message: ManagedNextReplyMessage): string {
  return message.blocks
    .map((block) => {
      if (block.type !== 'text') {
        return ''
      }
      if ('text' in block && typeof block.text === 'string') {
        return block.text
      }
      if ('content' in block && typeof block.content === 'string') {
        return block.content
      }
      return ''
    })
    .join('')
}

export function deriveManagedNextReply(
  messages: readonly ManagedNextReplyMessage[] | undefined,
  isWorking: boolean
): ManagedNextReplyPrediction | null {
  if (isWorking || !messages?.length) {
    return null
  }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (!message || message.role === 'user') {
      return null
    }
    if (message.role !== 'assistant') {
      continue
    }
    const rawText = managedMessageRawText(message)
    if (rawText.trim() === '') {
      continue
    }
    const tagged = parseManagedNextReplyTag(rawText)
    if (tagged !== null) {
      return { messageId: message.id, text: tagged }
    }
    const fallback = inferManagedNextReplyFallback(stripManagedNextReplyProtocol(rawText))
    return fallback === null ? null : { messageId: message.id, text: fallback }
  }
  return null
}
