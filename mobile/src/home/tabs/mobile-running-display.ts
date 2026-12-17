import {
  BOT_CREATED_STATUS_LABEL,
  isBotCreatedKickoff
} from '../../../../src/shared/bot-created-kickoff'
import { isOrchestrationDispatchedPrompt } from './mobile-running-filters'
import type { Translate } from '../../i18n/mobile-i18n'
import {
  getAgentRowPrimaryText,
  isOrcaDispatchPrompt
} from '../../../../src/shared/agent-status/presentation/agent-row-primary-text'
import { withoutNativeChatVisualDirectiveLines } from '../../../../src/shared/native-chat/visuals/native-chat-visual-directive'
import {
  buildMobileRunningTrees,
  type MobileRunningWindowItem as Item,
  type MobileRunningWindowTree as Tree
} from './mobile-running-tree'

export function isCompleted(item: Item) {
  return item.status === 'idle' && item.completedUnseen === true
}

function readable(text?: string | null) {
  if (!text) {
    return ''
  }
  const line = withoutNativeChatVisualDirectiveLines(text.slice(0, 2048))
    .replace(/^─+\s*From:[^\n]*\n/i, '')
    .trim()
  const marker = line.search(
    /(?:^|[\s,，·{"])(?:orcaTabId|orcaPaneId|paneKey|toolInput|shell|exec_command|command|cmd|powershell|bash)["']?\s*[:=]|(?:[a-z]:[\\/]+windows[\\/]+|(?:powershell|pwsh|cmd)\.exe\b)|^\s*(?:\{["']|```|[$>]\s)/i
  )
  return (marker < 0 ? line : line.slice(0, marker).replace(/[\s,，·]+$/, ''))
    .replace(/\s+/g, ' ')
    .trim()
}

export function runningQuestion(item: Item) {
  if (item.botRow?.kind === 'bot' && item.botRow.pendingItemCount) {
    return ''
  }
  const raw = item.agentRow?.entry.agent.prompt ?? item.homePrompt
  if (
    !raw ||
    raw === BOT_CREATED_STATUS_LABEL ||
    isBotCreatedKickoff(raw) ||
    isOrchestrationDispatchedPrompt(raw) ||
    isOrcaDispatchPrompt(raw)
  ) {
    return ''
  }
  return readable(getAgentRowPrimaryText({ prompt: raw }))
}

export function runningTitle(item: Item, t: Translate) {
  if (item.historyTarget) {
    return item.title
  }
  if (item.botRow?.kind === 'bot' && item.botRow.pendingItemCount) {
    return t('bots.items.tab', 'Items') + ' · ' + item.botRow.pendingItemCount
  }
  const agent = item.agentRow?.entry.agent
  if (!agent && item.kind === 'bot') {
    return t('bots.chats.home', 'Home Chat')
  }
  if (item.kind === 'team') {
    return readable(item.title) || t('tasks.options.team', 'Team')
  }
  const candidates = [item.tabTitle, agent?.conversationName, agent?.displayName, agent?.taskTitle]
  const name = candidates
    .map(readable)
    .find((label) => label && !(item.kind === 'bot' && label === item.subtitle))
  return name || t('chat.mcp.source.session', 'Session')
}

export function runningDeviceId(item: Item) {
  return JSON.stringify([
    item.hostId,
    item.agentRow?.entry.executionHost?.id ?? item.botRow?.executionHost ?? 'local'
  ])
}

export function runningGroupName(item: Item) {
  return item.botRow?.title || item.subtitle || item.title
}

export function directRunningTarget(items: readonly Item[]): Item | undefined {
  const active = items.filter((i) => i.status !== 'idle')
  const asks = active.filter((i) => i.status === 'attention')
  if (asks.length === 1) {
    return asks[0]
  }
  return active.length === 1 ? active[0] : undefined
}

export type RunningCardSectionKind = 'win' | 'bot' | 'mac' | 'other'

export const DEFAULT_RUNNING_SECTION_ORDER: readonly RunningCardSectionKind[] = [
  'win',
  'bot',
  'mac',
  'other'
]

export function normalizeRunningSectionOrder(value: unknown): RunningCardSectionKind[] {
  const out: RunningCardSectionKind[] = []
  if (Array.isArray(value)) {
    for (const item of value) {
      if (
        (item === 'win' || item === 'bot' || item === 'mac' || item === 'other') &&
        !out.includes(item)
      ) {
        out.push(item)
      }
    }
  }
  for (const kind of DEFAULT_RUNNING_SECTION_ORDER) {
    if (!out.includes(kind)) {
      out.push(kind)
    }
  }
  return out
}

export function isDefaultRunningSectionOrder(
  order: readonly RunningCardSectionKind[] | undefined
): boolean {
  const normalized = normalizeRunningSectionOrder(order)
  return DEFAULT_RUNNING_SECTION_ORDER.every((kind, index) => normalized[index] === kind)
}

export function moveRunningSectionOrder(
  order: readonly RunningCardSectionKind[] | undefined,
  bucket: RunningCardSectionKind,
  delta: -1 | 1,
  visibleBuckets?: readonly RunningCardSectionKind[]
): RunningCardSectionKind[] {
  const next = normalizeRunningSectionOrder(order)
  const fromIdx = next.indexOf(bucket)
  if (fromIdx === -1) {
    return next
  }
  let targetIdx = fromIdx + delta
  if (visibleBuckets && visibleBuckets.length > 0) {
    const visible = new Set(visibleBuckets)
    let cursor = fromIdx + delta
    while (cursor >= 0 && cursor < next.length && !visible.has(next[cursor]!)) {
      cursor += delta
    }
    targetIdx = cursor
  }
  if (targetIdx < 0 || targetIdx >= next.length) {
    return next
  }
  const [moved] = next.splice(fromIdx, 1)
  next.splice(targetIdx, 0, moved!)
  return next
}

export function moveRunningSectionToTop(
  order: readonly RunningCardSectionKind[] | undefined,
  bucket: RunningCardSectionKind
): RunningCardSectionKind[] {
  const next = normalizeRunningSectionOrder(order)
  const idx = next.indexOf(bucket)
  if (idx <= 0) {
    return next
  }
  const [moved] = next.splice(idx, 1)
  next.unshift(moved!)
  return next
}

export type RunningCardSection = Readonly<{
  id: RunningCardSectionKind
  kind: RunningCardSectionKind
  title: string
  subtitle: string
  showSourceTag: boolean
  trees: readonly Tree[]
}>

export function runningSourceTag(item: Item): string {
  if (item.platform === 'win') {
    return 'Win'
  }
  if (item.platform === 'mac') {
    return 'Mac'
  }
  return item.deviceName
}

function projectSectionSubtitle(
  items: readonly Item[],
  platformTitle: string,
  t: Translate
): {
  subtitle: string
  multiDevice: boolean
} {
  const names = Array.from(new Set(items.map((item) => item.deviceName).filter(Boolean)))
  if (names.length > 1) {
    return {
      subtitle: t('fourZone.devicesValue', 'Devices: {{value0}}', { value0: names.length }),
      multiDevice: true
    }
  }
  const sole = names[0] ?? ''
  return { subtitle: sole !== platformTitle ? sole : '', multiDevice: false }
}

/** Default visual order: Win projects -> Bot (all devices) -> Mac projects -> Other; user-reorderable. */
export function bucketRunningSections(
  items: readonly Item[],
  sectionOrder: readonly RunningCardSectionKind[] | undefined,
  t: Translate
): RunningCardSection[] {
  const winProjects: Item[] = []
  const bots: Item[] = []
  const macProjects: Item[] = []
  const otherProjects: Item[] = []
  for (const item of items) {
    if (item.kind === 'bot' || item.kind === 'team') {
      bots.push(item)
    } else if (item.platform === 'win') {
      winProjects.push(item)
    } else if (item.platform === 'mac') {
      macProjects.push(item)
    } else {
      otherProjects.push(item)
    }
  }
  const byKind = new Map<RunningCardSectionKind, RunningCardSection>()
  if (winProjects.length > 0) {
    const info = projectSectionSubtitle(winProjects, 'Windows', t)
    byKind.set('win', {
      id: 'win',
      kind: 'win',
      title: t('fourZone.windows', 'Windows'),
      subtitle: info.subtitle,
      showSourceTag: info.multiDevice,
      trees: buildMobileRunningTrees(winProjects)
    })
  }
  if (bots.length > 0) {
    const trees = buildMobileRunningTrees(bots)
    byKind.set('bot', {
      id: 'bot',
      kind: 'bot',
      title: t('fourZone.bot', 'Bot'),
      subtitle: t('fourZone.assistantsValue', 'Assistants: {{value0}}', {
        value0: trees.length
      }),
      showSourceTag: true,
      trees
    })
  }
  if (macProjects.length > 0) {
    const info = projectSectionSubtitle(macProjects, 'Mac', t)
    byKind.set('mac', {
      id: 'mac',
      kind: 'mac',
      title: t('fourZone.mac', 'Mac'),
      subtitle: info.subtitle,
      showSourceTag: info.multiDevice,
      trees: buildMobileRunningTrees(macProjects)
    })
  }
  if (otherProjects.length > 0) {
    const names = Array.from(new Set(otherProjects.map((item) => item.deviceName).filter(Boolean)))
    byKind.set('other', {
      id: 'other',
      kind: 'other',
      title: names.length === 1 ? names[0]! : '其他设备',
      subtitle: names.length > 1 ? `${names.length} 台设备` : '',
      showSourceTag: names.length > 1,
      trees: buildMobileRunningTrees(otherProjects)
    })
  }
  const sections: RunningCardSection[] = []
  for (const kind of normalizeRunningSectionOrder(sectionOrder)) {
    const section = byKind.get(kind)
    if (section) {
      sections.push(section)
    }
  }
  return sections
}

export function runningDeviceCounts(items: readonly Item[], idle: number) {
  const counts = { working: 0, attention: 0, completed: 0, idle }
  for (const item of items) {
    if (isCompleted(item)) {
      counts.completed += 1
    }
    if (item.status !== 'idle') {
      counts[item.status] +=
        item.status === 'attention' && item.botRow?.kind === 'bot'
          ? item.botRow.pendingItemCount || 1
          : 1
    }
  }
  return counts
}
