import type { PickerOption } from '../../components/sheets/PickerModal'
import {
  DEFAULT_GEMINI_URL,
  DISPATCH_AGENTS,
  dispatchStatusLabel,
  formatCleanBranchName,
  isGeminiSpecificUrl,
  type DispatchNotebook
} from '../../../../src/shared/dispatch/dispatch-model'
import type { MobilePickedTarget } from './MobileDispatchTargetSheet'

export const MOBILE_DISPATCH_RESCAN_OPTION = '__rescan__'

export function buildMobileGeminiOptions(args: {
  notebooks: readonly DispatchNotebook[]
  scanLabel: string
  autoOpenLabel: string
  currentPageLabel: string
  blankChatLabel: string
}): PickerOption<string>[] {
  return [
    { value: MOBILE_DISPATCH_RESCAN_OPTION, label: args.scanLabel },
    ...args.notebooks.map((nb) => ({
      value: `nb:${nb.id}`,
      label: nb.name,
      subtitle: isGeminiSpecificUrl(nb.url) ? nb.url : args.autoOpenLabel
    })),
    { value: 'current', label: args.currentPageLabel },
    { value: 'blank', label: args.blankChatLabel }
  ]
}

export function buildMobileWindowOptions(args: {
  picked: MobilePickedTarget | null
  newWindowSection: string
  existingWindowSection: string
  newAgentLabel: (agent: string) => string
}): PickerOption<string>[] {
  const { picked } = args
  if (picked?.kind !== 'project') {
    return []
  }
  const multiBranch = picked.project.worktrees.length > 1
  const newItems: PickerOption<string>[] = []
  if (multiBranch) {
    for (const wt of picked.project.worktrees) {
      const br = formatCleanBranchName(wt.branch) || wt.name
      for (const a of DISPATCH_AGENTS) {
        newItems.push({
          value: `new:${a.id}::${wt.id}`,
          label: `${a.label} · ${br}`,
          section: args.newWindowSection
        })
      }
    }
  } else {
    for (const a of DISPATCH_AGENTS) {
      newItems.push({
        value: `new:${a.id}`,
        label: args.newAgentLabel(a.label),
        section: args.newWindowSection
      })
    }
  }
  const existingItems: PickerOption<string>[] = picked.project.worktrees.flatMap((wt) =>
    wt.windows.map((w) => {
      const br = multiBranch ? formatCleanBranchName(wt.branch) : ''
      return {
        value: `win:${w.id}`,
        label: w.title,
        subtitle: br ? `${br} · ${dispatchStatusLabel(w.status)}` : dispatchStatusLabel(w.status),
        section: args.existingWindowSection
      }
    })
  )
  return [...newItems, ...existingItems]
}

export function resolveMobileGeminiBinding(args: {
  geminiChoice: string
  notebooks: readonly DispatchNotebook[]
  current: { url: string; title: string } | undefined
}): {
  geminiUrl: string
  geminiTitle: string
  notebookId?: string
  notebookName?: string
  activateNotebookName?: string
} {
  if (args.geminiChoice.startsWith('nb:')) {
    const nb = args.notebooks.find((n) => `nb:${n.id}` === args.geminiChoice) ?? args.notebooks[0]
    if (nb) {
      return {
        geminiUrl: isGeminiSpecificUrl(nb.url) ? nb.url : DEFAULT_GEMINI_URL,
        geminiTitle: nb.name,
        notebookId: nb.id,
        notebookName: nb.name,
        ...(isGeminiSpecificUrl(nb.url) ? {} : { activateNotebookName: nb.name })
      }
    }
  }
  if (args.geminiChoice === 'current' && args.current) {
    return { geminiUrl: args.current.url, geminiTitle: args.current.title }
  }
  return { geminiUrl: DEFAULT_GEMINI_URL, geminiTitle: 'Google Gemini' }
}
