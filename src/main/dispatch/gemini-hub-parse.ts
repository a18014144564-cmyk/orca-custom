import type {
  GeminiHubConversationResult,
  GeminiHubMessage
} from '../../shared/dispatch/dispatch-gemini-hub'

export function parseConversationPayload(
  raw: unknown,
  fallbackUrl: string
): GeminiHubConversationResult {
  if (!raw || typeof raw !== 'object') {
    return {
      available: true,
      loggedIn: false,
      conversationUrl: fallbackUrl,
      title: 'Google Gemini',
      generating: false,
      messages: []
    }
  }
  const rawMsgs = 'messages' in raw && Array.isArray(raw.messages) ? raw.messages : []
  const messages: GeminiHubMessage[] = rawMsgs
    .filter(
      (m): m is GeminiHubMessage =>
        Boolean(m) &&
        typeof m === 'object' &&
        'role' in m &&
        (m.role === 'user' || m.role === 'model') &&
        'text' in m &&
        typeof m.text === 'string'
    )
    .map((m, idx) => ({
      id: typeof m.id === 'string' ? m.id : `${m.role}_${idx}`,
      role: m.role,
      text: m.text
    }))
  return {
    available: true,
    loggedIn: 'loggedIn' in raw && raw.loggedIn === true,
    conversationUrl:
      'conversationUrl' in raw && typeof raw.conversationUrl === 'string'
        ? raw.conversationUrl
        : fallbackUrl,
    title: 'title' in raw && typeof raw.title === 'string' ? raw.title : 'Google Gemini',
    generating: 'generating' in raw && raw.generating === true,
    messages
  }
}
