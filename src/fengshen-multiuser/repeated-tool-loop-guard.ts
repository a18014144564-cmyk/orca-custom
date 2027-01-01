/**
 * Detects 3 consecutive identical tool errors or identical command+output retries
 * within the latest user turn, without placing any cap on distinct deep-dive steps.
 *
 * NOTE: Every regex literal in this file MUST remain pure ASCII so `build:orcad`
 * passes the ASCII regex bundle gate cleanly.
 */

export const REPEATED_FAILURE_LOOP_GUARD_MARKER =
  '【系统提示：已连续 3 次重复失败或原地重试】'

export const REPEATED_FAILURE_THRESHOLD = 3

const REPEATED_FAILURE_LOOP_GUARD_HINT =
  `\n\n${REPEATED_FAILURE_LOOP_GUARD_MARKER}` +
  '请勿继续重复执行同一失败操作或追试同一报错。请立即改换其他查询路径、核查口径，或直接用已查到的真实数据向用户说明情况与缺口。'

const SKILL_DOC_OPEN_RE = /<skill_content\b/i
const GENERIC_ERROR_OUTPUT_RE =
  /\b(?:ERROR|FATAL|PANIC|Traceback|SyntaxError|TypeError|ReferenceError|ValueError|OperationalError|PermissionError|FileNotFoundError)\b|permission denied|does not exist|command not found|No such file or directory|Read-only file system|"ok"\s*:\s*false|exit(?:ed with)? (?:code|status)[:= ]+[1-9]\d*/i
const WHITESPACE_COLLAPSE_RE = /\s+/g
const VOLATILE_ERROR_TOKENS_RE =
  /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b|\bline \d+\b|\bpid[= ]+\d+\b|\b\d+\s*ms\b/gi

export type ToolCallMeta = {
  name: string
  argsKey: string
}

export type ObservedToolOutcome = {
  name: string
  argsKey: string
  outputKey: string
  isError: boolean
  alreadyGuarded: boolean
  appendHint: () => void
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeToolName(toolName: string | undefined): string {
  return typeof toolName === 'string' ? toolName.trim().toLowerCase() : ''
}

function sortObjectKeys(obj: Record<string, unknown>): string {
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(obj).sort()) {
    sorted[key] = obj[key]
  }
  return JSON.stringify(sorted)
}

export function normalizeArgsKey(raw: unknown): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) {
      return ''
    }
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (isPlainObject(parsed)) {
        return sortObjectKeys(parsed).slice(0, 600)
      }
    } catch {
      // Keep raw string normalized by whitespace.
    }
    return trimmed.replace(WHITESPACE_COLLAPSE_RE, ' ').slice(0, 600)
  }
  return isPlainObject(raw) ? sortObjectKeys(raw).slice(0, 600) : ''
}

function stripGuardMarkers(text: string, markers: readonly string[]): string {
  let clean = text
  for (const marker of markers) {
    const idx = clean.indexOf(marker)
    if (idx !== -1) {
      clean = clean.slice(0, idx)
    }
  }
  return clean.trim()
}

export function extractContainerText(
  container: Record<string, unknown>,
  field: 'content' | 'output'
): string {
  const val = container[field]
  if (typeof val === 'string') {
    return val
  }
  if (!Array.isArray(val)) {
    return ''
  }
  return val
    .map((part) => {
      if (!isPlainObject(part)) {
        return ''
      }
      if (typeof part.text === 'string') {
        return part.text
      }
      return typeof part.content === 'string' ? part.content : ''
    })
    .filter(Boolean)
    .join('\n')
}

function appendHintToContainer(
  container: Record<string, unknown>,
  field: 'content' | 'output',
  hint: string
): boolean {
  const val = container[field]
  if (typeof val === 'string') {
    container[field] = val + hint
    return true
  }
  if (!Array.isArray(val)) {
    return false
  }
  for (let i = val.length - 1; i >= 0; i -= 1) {
    const part = val[i]
    if (!isPlainObject(part)) {
      continue
    }
    if (typeof part.text === 'string') {
      part.text += hint
      return true
    }
    if (typeof part.content === 'string') {
      part.content += hint
      return true
    }
  }
  return false
}

export function buildObservedOutcome(args: {
  container: Record<string, unknown>
  field: 'content' | 'output'
  name: string
  argsKey: string
  isErrorFlag?: boolean
  markers: readonly string[]
}): ObservedToolOutcome {
  const rawText = extractContainerText(args.container, args.field)
  const cleanText = stripGuardMarkers(rawText, args.markers)
  const outputKey = cleanText
    .replace(VOLATILE_ERROR_TOKENS_RE, '')
    .replace(WHITESPACE_COLLAPSE_RE, ' ')
    .trim()
    .slice(0, 400)
  return {
    name: args.name,
    argsKey: args.argsKey,
    outputKey,
    isError: args.isErrorFlag === true || GENERIC_ERROR_OUTPUT_RE.test(cleanText),
    alreadyGuarded: args.markers.some((m) => rawText.includes(m)),
    appendHint: () => {
      appendHintToContainer(args.container, args.field, REPEATED_FAILURE_LOOP_GUARD_HINT)
    }
  }
}

export function collectToolCallsFromMessages(messages: unknown[]): Map<string, ToolCallMeta> {
  const map = new Map<string, ToolCallMeta>()
  for (const msg of messages) {
    if (!isPlainObject(msg) || String(msg.role ?? '').trim().toLowerCase() !== 'assistant') {
      continue
    }
    if (Array.isArray(msg.tool_calls)) {
      for (const tc of msg.tool_calls) {
        if (!isPlainObject(tc) || typeof tc.id !== 'string') {
          continue
        }
        const fn = tc.function
        if (isPlainObject(fn) && typeof fn.name === 'string' && fn.name.trim()) {
          map.set(tc.id, { name: fn.name.trim(), argsKey: normalizeArgsKey(fn.arguments) })
        }
      }
    }
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (
          isPlainObject(block) &&
          block.type === 'tool_use' &&
          typeof block.id === 'string' &&
          typeof block.name === 'string' &&
          block.name.trim()
        ) {
          map.set(block.id, { name: block.name.trim(), argsKey: normalizeArgsKey(block.input) })
        }
      }
    }
  }
  return map
}

export function collectToolCallsFromInput(input: unknown[]): Map<string, ToolCallMeta> {
  const map = new Map<string, ToolCallMeta>()
  for (const item of input) {
    if (!isPlainObject(item)) {
      continue
    }
    const itemType = typeof item.type === 'string' ? item.type.trim().toLowerCase() : ''
    if (itemType !== 'function_call' && itemType !== 'tool_use') {
      continue
    }
    const callId =
      typeof item.call_id === 'string' ? item.call_id : typeof item.id === 'string' ? item.id : ''
    if (callId && typeof item.name === 'string' && item.name.trim()) {
      map.set(callId, { name: item.name.trim(), argsKey: normalizeArgsKey(item.arguments ?? item.input) })
    }
  }
  return map
}

export function detectRepeatedFailureLoop(outcomes: readonly ObservedToolOutcome[]): boolean {
  if (outcomes.length < REPEATED_FAILURE_THRESHOLD) {
    return false
  }
  const latest = outcomes.at(-1)
  if (!latest || !latest.outputKey || latest.alreadyGuarded || SKILL_DOC_OPEN_RE.test(latest.outputKey)) {
    return false
  }
  const normalizedLatestTool = normalizeToolName(latest.name)
  let streak = 1
  for (let i = outcomes.length - 2; i >= 0; i -= 1) {
    const prev = outcomes[i]
    if (normalizeToolName(prev.name) !== normalizedLatestTool) {
      break
    }
    const sameArgsAndOutput =
      latest.argsKey.length > 0 &&
      prev.argsKey === latest.argsKey &&
      prev.outputKey === latest.outputKey
    const sameErrorOutput = latest.isError && prev.isError && prev.outputKey === latest.outputKey
    if (!sameArgsAndOutput && !sameErrorOutput) {
      break
    }
    streak += 1
    if (streak >= REPEATED_FAILURE_THRESHOLD) {
      latest.appendHint()
      return true
    }
  }
  return false
}
