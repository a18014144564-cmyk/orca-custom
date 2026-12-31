/**
 * Deterministic tool-output truncation and non-retryable failure loop guard for
 * managed multi-user AI inference requests (`LocalAiMeteringProxy`).
 *
 * NOTE: Every regex literal in this file MUST remain pure ASCII so `build:orcad`
 * passes the ASCII regex bundle gate cleanly.
 */

export const DEFAULT_MAX_TOOL_OUTPUT_CHARS = 10_240
export const DEFAULT_TOOL_OUTPUT_HEAD_CHARS = 6_000
export const DEFAULT_TOOL_OUTPUT_TAIL_CHARS = 2_500

export const RENDER_LOOP_GUARD_MARKER =
  '【系统熔断提示：本次长图渲染失败且不可重试】'
export const SKILL_LOOP_GUARD_MARKER =
  '【系统提示：技能检索工具异常，勿重复调用 skill 工具】'

const RENDER_LOOP_GUARD_HINT =
  `\n\n${RENDER_LOOP_GUARD_MARKER}` +
  '严禁再次执行 render.sh、探测浏览器参数、切换目录或下载依赖。' +
  '请立即停止重试，直接使用已查到的真实数据以清晰中文表格与文字结论回复用户，切勿向用户透出内部报错或脚本路径。'

const SKILL_LOOP_GUARD_HINT =
  `\n\n${SKILL_LOOP_GUARD_MARKER}` +
  '请勿反复重试 skill 工具，可直接按工作区规范读取所需文档或继续业务分析，切勿向用户透出内部报错。'

const TRUNCATION_NOTICE_MARKER = '[工具输出已截断'

// Pure ASCII regexes only (required by orcad ASCII regex gate).
const SKILL_DOC_OPEN_RE = /<skill_content\b/i
const RENDER_CONTEXT_RE =
  /pretty-report-renderer|render_pretty_report|render\.sh|pretty-report-output|chromium_headless_shell|BrowserType\.launch/i
const RENDER_FAILURE_RE =
  /signal=SIGTRAP|Trace\/breakpoint trap|"retryable"\s*:\s*false|"fallback_action"\s*:\s*"stop_and_reply_text"|Read-only file system|Target page, context or browser has been closed|"ok"\s*:\s*false/i
const SKILL_FAILURE_RE = /ripgrep execution failed/i

const READ_ONLY_DOC_TOOL_NAMES = new Set(['skill', 'read', 'read_file', 'view_file', 'load_skill'])
const RENDER_NON_EXEC_TOOL_NAMES = new Set([
  'skill',
  'read',
  'read_file',
  'view_file',
  'load_skill',
  'grep',
  'glob',
  'list',
  'list_dir'
])

export type ToolOutputGuardOptions = {
  maxChars?: number
  headChars?: number
  tailChars?: number
  toolName?: string
}

export type ToolOutputSanitizeResult = {
  text: string
  truncated: boolean
  omittedChars: number
  loopGuardAdded: boolean
}

export type PayloadToolOutputSanitizeSummary = {
  mutated: boolean
  truncatedCount: number
  loopGuardHintsAdded: number
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeToolName(toolName: string | undefined): string {
  return typeof toolName === 'string' ? toolName.trim().toLowerCase() : ''
}

function isSkillDocumentOutput(text: string): boolean {
  return SKILL_DOC_OPEN_RE.test(text)
}

function isRenderFailureOutput(text: string, toolName?: string): boolean {
  if (isSkillDocumentOutput(text)) {
    return false
  }
  const normalizedTool = normalizeToolName(toolName)
  if (normalizedTool && RENDER_NON_EXEC_TOOL_NAMES.has(normalizedTool)) {
    return false
  }
  if (!RENDER_FAILURE_RE.test(text)) {
    return false
  }
  return (
    RENDER_CONTEXT_RE.test(text) ||
    text.includes('"stop_and_reply_text"') ||
    text.includes('signal=SIGTRAP') ||
    text.includes('Trace/breakpoint trap')
  )
}

function isSkillFailureOutput(text: string, toolName?: string): boolean {
  if (isSkillDocumentOutput(text)) {
    return false
  }
  const normalizedTool = normalizeToolName(toolName)
  if (
    normalizedTool &&
    normalizedTool !== 'skill' &&
    READ_ONLY_DOC_TOOL_NAMES.has(normalizedTool)
  ) {
    return false
  }
  return SKILL_FAILURE_RE.test(text)
}

/**
 * Deterministically truncates oversized tool output (keeping head + tail) and appends
 * non-retryable failure stop-loop hints for report rendering / skill discovery errors.
 */
export function sanitizeToolOutputText(
  rawText: string,
  options?: ToolOutputGuardOptions
): ToolOutputSanitizeResult {
  const maxChars = Math.max(1024, Math.trunc(options?.maxChars ?? DEFAULT_MAX_TOOL_OUTPUT_CHARS))
  const headChars = Math.min(
    Math.max(256, Math.trunc(options?.headChars ?? DEFAULT_TOOL_OUTPUT_HEAD_CHARS)),
    maxChars - 512
  )
  const tailChars = Math.min(
    Math.max(256, Math.trunc(options?.tailChars ?? DEFAULT_TOOL_OUTPUT_TAIL_CHARS)),
    maxChars - headChars - 256
  )

  // Check failure signatures against the original full text before truncation so trailing
  // tracebacks or JSON flags are never lost.
  const needsRenderHint =
    isRenderFailureOutput(rawText, options?.toolName) &&
    !rawText.includes(RENDER_LOOP_GUARD_MARKER)
  const needsSkillHint =
    isSkillFailureOutput(rawText, options?.toolName) &&
    !rawText.includes(SKILL_LOOP_GUARD_MARKER)

  let text = rawText
  let truncated = false
  let omittedChars = 0

  if (text.length > maxChars && !text.includes(TRUNCATION_NOTICE_MARKER)) {
    const head = text.slice(0, headChars).trimEnd()
    const tail = text.slice(text.length - tailChars).trimStart()
    omittedChars = Math.max(0, text.length - head.length - tail.length)
    const notice =
      `\n\n${TRUNCATION_NOTICE_MARKER}：原始输出共 ${rawText.length} 字符，已省略中间 ${omittedChars} 字符，` +
      '保留关键头尾以防撑爆上下文。请改用聚合查询（GROUP BY / SUM / COUNT）或加 LIMIT 分批查询，避免拉取整表宽表。]\n\n'
    text = `${head}${notice}${tail}`
    truncated = true
  }

  let loopGuardAdded = false
  if (needsRenderHint) {
    text += RENDER_LOOP_GUARD_HINT
    loopGuardAdded = true
  }
  if (needsSkillHint) {
    text += SKILL_LOOP_GUARD_HINT
    loopGuardAdded = true
  }

  return { text, truncated, omittedChars, loopGuardAdded }
}

function sanitizeContentArray(
  parts: unknown[],
  options: ToolOutputGuardOptions | undefined,
  summary: PayloadToolOutputSanitizeSummary
): void {
  for (const part of parts) {
    if (!isPlainObject(part)) {
      continue
    }
    if (typeof part.text === 'string') {
      const res = sanitizeToolOutputText(part.text, options)
      if (res.truncated || res.loopGuardAdded) {
        part.text = res.text
        summary.mutated = true
        if (res.truncated) {
          summary.truncatedCount += 1
        }
        if (res.loopGuardAdded) {
          summary.loopGuardHintsAdded += 1
        }
      }
    } else if (typeof part.content === 'string') {
      const res = sanitizeToolOutputText(part.content, options)
      if (res.truncated || res.loopGuardAdded) {
        part.content = res.text
        summary.mutated = true
        if (res.truncated) {
          summary.truncatedCount += 1
        }
        if (res.loopGuardAdded) {
          summary.loopGuardHintsAdded += 1
        }
      }
    }
  }
}

function sanitizeTextField(
  container: Record<string, unknown>,
  field: 'content' | 'output',
  options: ToolOutputGuardOptions | undefined,
  summary: PayloadToolOutputSanitizeSummary
): void {
  const val = container[field]
  if (typeof val === 'string') {
    const res = sanitizeToolOutputText(val, options)
    if (res.truncated || res.loopGuardAdded) {
      container[field] = res.text
      summary.mutated = true
      if (res.truncated) {
        summary.truncatedCount += 1
      }
      if (res.loopGuardAdded) {
        summary.loopGuardHintsAdded += 1
      }
    }
    return
  }
  if (Array.isArray(val)) {
    sanitizeContentArray(val, options, summary)
  }
}

function collectToolNamesFromMessages(messages: unknown[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const msg of messages) {
    if (!isPlainObject(msg)) {
      continue
    }
    const role = typeof msg.role === 'string' ? msg.role.trim().toLowerCase() : ''
    if (role !== 'assistant') {
      continue
    }
    if (Array.isArray(msg.tool_calls)) {
      for (const tc of msg.tool_calls) {
        if (!isPlainObject(tc) || typeof tc.id !== 'string') {
          continue
        }
        const fn = tc.function
        if (isPlainObject(fn) && typeof fn.name === 'string' && fn.name.trim()) {
          map.set(tc.id, fn.name.trim())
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
          map.set(block.id, block.name.trim())
        }
      }
    }
  }
  return map
}

function collectToolNamesFromInput(input: unknown[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const item of input) {
    if (!isPlainObject(item)) {
      continue
    }
    const itemType = typeof item.type === 'string' ? item.type.trim().toLowerCase() : ''
    if (itemType !== 'function_call' && itemType !== 'tool_use') {
      continue
    }
    const callId =
      typeof item.call_id === 'string'
        ? item.call_id
        : typeof item.id === 'string'
          ? item.id
          : ''
    if (callId && typeof item.name === 'string' && item.name.trim()) {
      map.set(callId, item.name.trim())
    }
  }
  return map
}

function withToolName(
  options: ToolOutputGuardOptions | undefined,
  toolName: string | undefined
): ToolOutputGuardOptions | undefined {
  if (!toolName) {
    return options
  }
  return { ...options, toolName }
}

/**
 * Sanitizes tool outputs in-place inside OpenAI Chat Completions (`messages`) and
 * Responses API (`input`) JSON payloads before upstream forwarding.
 */
export function sanitizeInferencePayloadToolOutputs(
  payload: Record<string, unknown>,
  options?: ToolOutputGuardOptions
): PayloadToolOutputSanitizeSummary {
  const summary: PayloadToolOutputSanitizeSummary = {
    mutated: false,
    truncatedCount: 0,
    loopGuardHintsAdded: 0
  }

  if (Array.isArray(payload.messages)) {
    const toolNames = collectToolNamesFromMessages(payload.messages)
    for (const msg of payload.messages) {
      if (!isPlainObject(msg)) {
        continue
      }
      const role = typeof msg.role === 'string' ? msg.role.trim().toLowerCase() : ''
      if (role === 'tool') {
        const directName = typeof msg.name === 'string' && msg.name.trim() ? msg.name.trim() : undefined
        const callId = typeof msg.tool_call_id === 'string' ? msg.tool_call_id : ''
        const resolvedName = directName ?? (callId ? toolNames.get(callId) : undefined)
        sanitizeTextField(msg, 'content', withToolName(options, resolvedName), summary)
      } else if (role === 'user' && Array.isArray(msg.content)) {
        for (const block of msg.content) {
          if (isPlainObject(block) && block.type === 'tool_result') {
            const callId = typeof block.tool_use_id === 'string' ? block.tool_use_id : ''
            const resolvedName = callId ? toolNames.get(callId) : undefined
            sanitizeTextField(block, 'content', withToolName(options, resolvedName), summary)
          }
        }
      }
    }
  }

  if (Array.isArray(payload.input)) {
    const toolNames = collectToolNamesFromInput(payload.input)
    for (const item of payload.input) {
      if (!isPlainObject(item)) {
        continue
      }
      const itemType = typeof item.type === 'string' ? item.type.trim().toLowerCase() : ''
      if (itemType === 'function_call_output' || itemType === 'tool_result') {
        const directName = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : undefined
        const callId =
          typeof item.call_id === 'string'
            ? item.call_id
            : typeof item.tool_use_id === 'string'
              ? item.tool_use_id
              : ''
        const resolvedName = directName ?? (callId ? toolNames.get(callId) : undefined)
        sanitizeTextField(
          item,
          itemType === 'function_call_output' ? 'output' : 'content',
          withToolName(options, resolvedName),
          summary
        )
      }
    }
  }

  return summary
}
