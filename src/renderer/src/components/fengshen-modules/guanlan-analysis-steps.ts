import type {
  NativeChatMessage,
  NativeChatToolCallBlock
} from '../../../../shared/native-chat/native-chat-types'
import type { NativeChatTranscriptSlot } from '../native-chat/conversation/slots/native-chat-transcript-slots'

type Status = NonNullable<Extract<NativeChatTranscriptSlot, { kind: 'message' }>['status']>
type AgentTurnOutcome = NonNullable<Status['verdict']>

export type ManagedAnalysisStep = {
  id: string
  label: string
  status: 'completed' | 'running' | 'pending'
  kind?: 'plan' | 'tool'
  count?: number
  completedCount?: number
}

export function normalizeAnalysisStepLabel(
  label: string,
  status: ManagedAnalysisStep['status']
): string {
  if (status === 'running' || !label.startsWith('正在')) {
    return label
  }
  const stripped = label.replace(/^正在/, '').trim()
  return stripped || label
}

export function isManagedWebClient(): boolean {
  return import.meta.env.VITE_ORCA_MANAGED === '1'
}

const fileOrPath =
  /\.(?:tsx?|[mc]?[jt]s|py|sh|sql|json|ya?ml|log|md)(?!\w)|\/(?:opt|home|tmp)\/|\bsrc\/|[a-z]:[/\\]|[\w.-]+[/\\][\w.-]+/i
const queryOrToolId =
  /\b(?:select\s|from\s|where\s|join\s|group\s+by\b)|tenant_ai_views|seat_u|call_|toolu_|mcp__|fn_/i
const commands =
  /`|--[a-z]|\b(?:bash|zsh|sh|python\d*|curl|psql|node|pnpm|git|grep|rg|npm|npx|yarn|docker|kubectl|powershell|sudo|chmod|cat|awk|sed|tool_call|todowrite|update_plan)\b/i
const platforms =
  /(?:^|[^a-z0-9])(?:orca|opencode|claude|codex|antigravity|anthropic|deepseek|sql|rpc|json|https?|postgres(?:ql)?)(?![a-z0-9])/i

export function containsAnalysisTechLeak(text: string): boolean {
  const normalized = text.normalize('NFKC')
  return (
    fileOrPath.test(normalized) ||
    queryOrToolId.test(normalized) ||
    commands.test(normalized) ||
    platforms.test(normalized)
  )
}

function businessActivity(
  text: string
): 'sync' | 'fees' | 'data' | 'compute' | 'reference' | 'summary' | null {
  if (/钉钉|早报|同步|采集|dingtalk|dingding|sync|ingestion|collection|daily.?report/i.test(text)) {
    return 'sync'
  }
  if (/账单|费用明细|成本明细|bill|invoice|fee_daily|expense/i.test(text)) {
    return 'fees'
  }
  if (
    /波动|归因|计算|脚本|calc|compute|statistic|\b(?:bash|command|exec|shell|node|python\d*)\b/i.test(
      text
    )
  ) {
    return 'compute'
  }
  if (
    /查询|查数|数据库|数据|指标|\b(?:sql|query|select|postgres(?:ql)?)\b|(?:tenant_ai_views|__query|_query)/i.test(
      text
    )
  ) {
    return 'data'
  }
  if (/汇总|整理|总结|结论|建议|\b(?:write|edit|patch|summari[sz]e)\b/i.test(text)) {
    return 'summary'
  }
  if (/资料|规则|台账|口径|查阅|\b(?:read|search|web|fetch|glob|grep)\b/i.test(text)) {
    return 'reference'
  }
  return /统计/.test(text) ? 'compute' : null
}

const toolLabels = {
  sync: '正在核对最新经营同步状态',
  fees: '正在核对账单与费用明细',
  data: '正在查询相关经营数据',
  compute: '正在计算并核对指标波动原因',
  reference: '正在查阅相关经营台账与口径',
  summary: '正在汇总分析结论'
}

const planLabels = {
  sync: '核对最新经营同步状态',
  fees: '核对账单与费用明细',
  data: '核对关键经营数据',
  compute: '分析指标与波动原因',
  reference: '查阅经营台账与统计口径',
  summary: '汇总经营建议与结论'
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function decode(value: unknown): unknown {
  if (typeof value === 'string' && /^\s*(?:\{|\[)/.test(value)) {
    try {
      return JSON.parse(value) as unknown
    } catch {
      return value
    }
  }
  return value
}

function inputText(value: unknown, depth = 0): string {
  if (typeof value === 'string') {
    return value.slice(0, 2000)
  }
  if (depth >= 3 || !value || typeof value !== 'object') {
    return ''
  }
  return Object.values(value)
    .slice(0, 16)
    .map((entry) => inputText(entry, depth + 1))
    .join(' ')
}

function toolName(block: Record<string, unknown>): string {
  return [block.name, block.toolName, record(block.tool)?.name, block.tool]
    .map(text)
    .join(' ')
    .trim()
}

function toolInput(block: Record<string, unknown>): unknown {
  return decode(
    block.input ??
      block.args ??
      block.arguments ??
      block.parameters ??
      block.rawInput ??
      block.parsedInput
  )
}

export function translateToolCallToBusinessStep(block: NativeChatToolCallBlock): string {
  const fields = record(block) ?? {}
  const activity = businessActivity(
    `${toolName(fields)} ${text(fields.kind)} ${text(fields.toolKind)} ${text(fields.toolType)} ${inputText(toolInput(fields))}`
  )
  return toolLabels[activity ?? 'data']
}

export function sanitizePlanStepLabel(raw: string): string {
  const normalized = raw.normalize('NFKC').trim().replace(/\s+/g, ' ')
  const short = [...normalized].slice(0, 28).join('')
  if (
    /\p{Script=Han}/u.test(short) &&
    !containsAnalysisTechLeak(normalized) &&
    !containsAnalysisTechLeak(short)
  ) {
    return short
  }
  return planLabels[businessActivity(normalized) ?? 'data']
}

function planItems(input: unknown, depth = 0): readonly unknown[] | undefined {
  const fields = record(input)
  const list: unknown = decode(fields?.todos ?? fields?.plan ?? fields?.steps ?? input)
  if (Array.isArray(list)) {
    return list
  }
  const nested = fields?.value ?? fields?.arguments ?? fields?.input
  return depth < 2 && nested != null ? planItems(decode(nested), depth + 1) : undefined
}

function planStatus(value: unknown): ManagedAnalysisStep['status'] {
  switch (text(value).toLowerCase().replaceAll('-', '_')) {
    case 'completed':
    case 'done':
      return 'completed'
    case 'in_progress':
    case 'running':
      return 'running'
    default:
      return 'pending'
  }
}

function toolStatus(value: unknown, isWorking: boolean): ManagedAnalysisStep['status'] {
  if (/^(?:completed|success|succeeded|done|error|failed)$/i.test(text(value))) {
    return 'completed'
  }
  if (/^(?:pending|queued)$/i.test(text(value))) {
    return 'pending'
  }
  return isWorking || planStatus(value) === 'running' || !value ? 'running' : 'pending'
}

export function buildManagedAnalysisSteps(
  messages: readonly NativeChatMessage[],
  { isWorking, verdict }: { isWorking: boolean; verdict?: AgentTurnOutcome }
): ManagedAnalysisStep[] {
  const groups: ManagedAnalysisStep[][] = []
  const planGroups = new Map<string, number>()
  const toolBuckets = new Map<
    string,
    { step: ManagedAnalysisStep; running: boolean; completed: boolean }
  >()
  let reasoning = false
  for (const message of messages) {
    reasoning ||= message.role === 'reasoning'
    for (const block of message.blocks) {
      if (block.type !== 'tool-call') {
        continue
      }
      const fields = record(block) ?? {}
      const plan = /(?:^|[\W_])(todo_?write|update_plan)(?=$|[\W_])/i
        .exec(toolName(fields))?.[1]
        ?.toLowerCase()
        .replace(/^todo_write$/, 'todowrite')
      if (plan) {
        const items = planItems(toolInput(fields))
        if (items) {
          const group = planGroups.get(plan) ?? groups.length
          planGroups.set(plan, group)
          groups[group] = items.flatMap((item, itemIndex) => {
            const entry = record(item)
            const label = text(entry?.content ?? entry?.step ?? entry?.label ?? item)
            return label.trim()
              ? [
                  {
                    id: `${plan}:${itemIndex}`,
                    label: sanitizePlanStepLabel(label),
                    status: planStatus(entry?.status),
                    kind: 'plan' as const
                  }
                ]
              : []
          })
        }
        continue
      }
      if (block.callId == null) {
        continue
      }
      const label = translateToolCallToBusinessStep(block)
      const status = toolStatus(block.state, isWorking)
      const key = normalizeAnalysisStepLabel(label, 'completed')
      const bucket = toolBuckets.get(key)
      if (bucket) {
        bucket.running ||= status === 'running'
        bucket.completed ||= status === 'completed'
        bucket.step.count = (bucket.step.count ?? 1) + 1
        if (status === 'completed') {
          bucket.step.completedCount = (bucket.step.completedCount ?? 0) + 1
        }
        bucket.step.status = bucket.running ? 'running' : bucket.completed ? 'completed' : 'pending'
        bucket.step.label = bucket.running ? label : key
      } else {
        const step: ManagedAnalysisStep = {
          id: block.callId,
          label,
          status,
          kind: 'tool',
          count: 1,
          completedCount: status === 'completed' ? 1 : 0
        }
        toolBuckets.set(key, {
          step,
          running: status === 'running',
          completed: status === 'completed'
        })
        groups.push([step])
      }
    }
  }
  const steps = groups.flat()
  if (!steps.length && (reasoning || isWorking)) {
    steps.push({
      id: reasoning ? 'reasoning' : 'warming-up',
      label: reasoning ? '梳理分析思路与排查方向' : '正在梳理问题并定位所需经营数据',
      status: 'running'
    })
  }
  if (!isWorking) {
    for (const step of steps) {
      if (step.status === 'running') {
        const interrupted = verdict === 'interruption' || verdict === 'cancellation'
        step.status = interrupted ? 'pending' : 'completed'
        if (!interrupted && step.kind === 'tool') {
          step.completedCount = step.count ?? 1
        }
      }
    }
  }
  for (const step of steps) {
    step.label = normalizeAnalysisStepLabel(step.label, step.status)
  }
  return steps
}

export function formatAnalysisDuration(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return total < 60
    ? `${total}s`
    : `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`
}
