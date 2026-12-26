import React, { useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/class-names'
import {
  aggregateProjectWindows,
  pickDefaultDispatchHostId
} from '../../../../shared/dispatch/dispatch-gemini-hub'
import {
  DEFAULT_GEMINI_URL,
  isGeminiSpecificUrl,
  type DispatchNotebook,
  type DispatchWindowRef
} from './dispatch-model'
import { isDispatchHostOnline } from './dispatch-target-types'
import type { DispatchTargetHost } from './use-dispatch-targets'
import {
  buildWindowRefFromSelection,
  resolveDispatchSelection,
  type GeminiBindMode,
  type TargetKind,
  type WindowMode
} from './dispatch-target-selection'
import { openNewBotTabAndDispatch } from './dispatch-actions'
import { DispatchWizardStepDirectory } from './DispatchWizardStepDirectory'
import { DispatchWizardStepGemini } from './DispatchWizardStepGemini'
import { DispatchWizardStepWindow } from './DispatchWizardStepWindow'

export type WizardMode = 'create' | 'replace' | 'add'

export type CreateTaskPayload = {
  title: string
  geminiUrl: string
  geminiTitle: string
  notebookId?: string
  notebookName?: string
  activateNotebookName?: string
  initialWindow: DispatchWindowRef | null
}

type Props = {
  open: boolean
  mode: WizardMode
  hosts: DispatchTargetHost[]
  notebooks: DispatchNotebook[]
  initialHostId?: string
  getCurrentGemini: () => { url: string; title: string } | undefined
  onRescanNotebooks: () => Promise<{ count: number }>
  onClose: () => void
  onCreate: (payload: CreateTaskPayload) => void
  onApplyWindow: (mode: 'replace' | 'add', nextWindow: DispatchWindowRef) => void
}

export function DispatchWizardDialog({
  open,
  mode,
  hosts,
  notebooks,
  initialHostId,
  getCurrentGemini,
  onRescanNotebooks,
  onClose,
  onCreate,
  onApplyWindow
}: Props): React.JSX.Element {
  const t = useTranslate()
  const firstStep = mode === 'create' ? 1 : 2
  const defaultHostId = useMemo(
    () =>
      initialHostId && hosts.some((h) => h.id === initialHostId)
        ? initialHostId
        : pickDefaultDispatchHostId(
            hosts.map((h) => ({
              id: h.id,
              itemCount: h.projects.length + h.bots.length,
              connected: isDispatchHostOnline(h),
              isLocal: h.kind === 'local'
            }))
          ),
    [hosts, initialHostId]
  )

  const [step, setStep] = useState<1 | 2 | 3>(firstStep)
  const [name, setName] = useState('')
  const [geminiMode, setGeminiMode] = useState<GeminiBindMode>('notebook')
  const [notebookId, setNotebookId] = useState(notebooks[0]?.id ?? '')
  const [scanning, setScanning] = useState(false)
  const [scanResult, setScanResult] = useState<string | null>(null)
  const [hostId, setHostId] = useState(defaultHostId)
  const [kind, setKind] = useState<TargetKind>('project')
  const [targetId, setTargetId] = useState('')
  const [worktreeId, setWorktreeId] = useState('')
  const [winMode, setWinMode] = useState<WindowMode>('new')
  const [windowId, setWindowId] = useState('')
  const [agent, setAgent] = useState('antigravity')
  const [botChatMode, setBotChatMode] = useState<'new' | 'home'>('new')
  const [finishing, setFinishing] = useState(false)

  const sel = resolveDispatchSelection(
    hosts,
    hostId || defaultHostId,
    kind,
    targetId,
    worktreeId,
    windowId
  )
  const selectedNotebook = notebooks.find((n) => n.id === notebookId) ?? notebooks[0]

  const enterStep3ForProject = (projectId: string) => {
    const proj = sel.host?.projects.find((p) => p.id === projectId) ?? sel.project
    const openWins = proj ? aggregateProjectWindows(proj.worktrees) : []
    setTargetId(projectId)
    if (openWins.length > 0) {
      setWinMode('existing')
      setWorktreeId(openWins[0]!.worktreeId)
      setWindowId(openWins[0]!.window.id)
    } else {
      setWinMode('new')
      setWorktreeId(proj?.worktrees[0]?.id ?? '')
      setWindowId('')
    }
    setStep(3)
  }

  const handleScan = async () => {
    setScanning(true)
    setScanResult(null)
    try {
      const res = await onRescanNotebooks()
      setScanResult(
        res.count > 0
          ? t('dispatch.scanResultCount', 'Synced {{count}}', { count: res.count })
          : t('dispatch.scanResultNone', 'None found')
      )
    } catch {
      setScanResult(t('dispatch.scanResultNone', 'None found'))
    }
    setScanning(false)
  }

  const handleFinish = async () => {
    if (finishing) {
      return
    }
    let initialWindow = buildWindowRefFromSelection({
      sel,
      kind,
      winMode,
      agent,
      newLabelSuffix: mode === 'create' ? '待启动' : '新标签'
    })
    if (kind === 'bot' && botChatMode === 'new' && sel.host && sel.bot) {
      setFinishing(true)
      try {
        const launched = await openNewBotTabAndDispatch({
          hostRuntimeId: sel.host.hostRuntimeId,
          hostLabel: sel.host.label,
          botId: sel.bot.id,
          botName: sel.bot.name,
          worktreeId: sel.bot.folderWorkspaceId,
          prompt: '',
          label: `${sel.host.label} · ${sel.bot.name} · ${name.trim() || '子对话'}`
        })
        initialWindow = launched.window
      } catch {
        // Fall back to existing Home chat if starting a side chat fails (e.g. host offline).
      } finally {
        setFinishing(false)
      }
    }
    if (mode !== 'create') {
      if (initialWindow) {
        onApplyWindow(mode, initialWindow)
      }
      onClose()
      return
    }
    const current = getCurrentGemini()
    let geminiUrl = DEFAULT_GEMINI_URL
    let geminiTitle = 'Google Gemini'
    let boundNotebookId: string | undefined
    let boundNotebookName: string | undefined
    let activateNotebookName: string | undefined
    if (geminiMode === 'notebook' && selectedNotebook) {
      boundNotebookId = selectedNotebook.id
      boundNotebookName = selectedNotebook.name
      geminiTitle = selectedNotebook.name
      if (isGeminiSpecificUrl(selectedNotebook.url)) {
        geminiUrl = selectedNotebook.url
      } else {
        activateNotebookName = selectedNotebook.name
      }
    } else if (geminiMode === 'current' && current) {
      geminiUrl = current.url || DEFAULT_GEMINI_URL
      geminiTitle = current.title || 'Google Gemini'
    }
    onCreate({
      title:
        name.trim() ||
        boundNotebookName ||
        initialWindow?.repoName ||
        initialWindow?.botName ||
        t('dispatch.title', 'Dispatch'),
      geminiUrl,
      geminiTitle,
      notebookId: boundNotebookId,
      notebookName: boundNotebookName,
      activateNotebookName,
      initialWindow
    })
    onClose()
  }

  const title =
    mode === 'create'
      ? t('dispatch.wizardCreateTitle', 'New dispatch')
      : mode === 'add'
        ? t('dispatch.addBoundMenu', 'Add sub-window…').replace(/…$/, '')
        : t('dispatch.switchBoundMenu', 'Switch bound window…').replace(/…$/, '')

  const crumbs: { num: 1 | 2 | 3; label: string }[] =
    mode === 'create'
      ? [
          { num: 1, label: `1. ${t('dispatch.stepGemini', 'Gemini')}` },
          { num: 2, label: `2. ${t('dispatch.stepDirectory', 'Directory')}` },
          { num: 3, label: `3. ${t('dispatch.stepWindow', 'Window')}` }
        ]
      : [
          { num: 2, label: `1. ${t('dispatch.stepDirectory', 'Directory')}` },
          { num: 3, label: `2. ${t('dispatch.stepWindow', 'Window')}` }
        ]

  const isFinalStep = step === 3 || (step === 2 && kind === 'bot')

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-[520px]">
        <div className="flex h-11 items-center justify-between border-b border-border px-4">
          <DialogTitle className="text-xs font-semibold">{title}</DialogTitle>
          <div className="flex items-center gap-1 pr-6 text-2xs text-muted-foreground">
            {crumbs.map((c, idx) => (
              <React.Fragment key={c.num}>
                {idx > 0 ? <span className="opacity-50">/</span> : null}
                <button
                  type="button"
                  onClick={() => (c.num <= step ? setStep(c.num) : undefined)}
                  className={cn(
                    'rounded px-1.5 py-0.5 transition-colors',
                    step === c.num
                      ? 'bg-muted font-semibold text-foreground'
                      : c.num < step
                        ? 'hover:text-foreground'
                        : 'opacity-60'
                  )}
                >
                  {c.label}
                </button>
              </React.Fragment>
            ))}
          </div>
        </div>

        <div className="p-4">
          {step === 1 ? (
            <DispatchWizardStepGemini
              geminiMode={geminiMode}
              notebooks={notebooks}
              selectedNotebookId={selectedNotebook?.id}
              scanning={scanning}
              scanResult={scanResult}
              name={name}
              onGeminiModeChange={setGeminiMode}
              onSelectNotebook={setNotebookId}
              onScan={() => void handleScan()}
              onNameChange={setName}
            />
          ) : step === 2 ? (
            <DispatchWizardStepDirectory
              hosts={hosts}
              selectedHost={sel.host}
              kind={kind}
              selectedProjectId={sel.project?.id ?? ''}
              selectedBotId={sel.bot?.id ?? ''}
              botChatMode={botChatMode}
              onSelectHost={(nextId) => {
                setHostId(nextId)
                setTargetId('')
                setWorktreeId('')
                setWindowId('')
              }}
              onSelectKind={(nextKind) => {
                setKind(nextKind)
                setTargetId('')
                setWorktreeId('')
                setWindowId('')
              }}
              onSelectProject={(projectId) => {
                setTargetId(projectId)
                setWorktreeId('')
                setWindowId('')
              }}
              onDoubleClickProject={enterStep3ForProject}
              onSelectBot={setTargetId}
              onBotChatModeChange={setBotChatMode}
            />
          ) : (
            <DispatchWizardStepWindow
              host={sel.host}
              project={sel.project}
              winMode={winMode}
              selectedWindowId={windowId}
              selectedWorktreeId={sel.worktree?.id ?? ''}
              selectedAgent={agent}
              onWinModeChange={setWinMode}
              onSelectWindow={(item) => {
                setWorktreeId(item.worktreeId)
                setWindowId(item.window.id)
              }}
              onSelectWorktree={(nextId) => {
                setWorktreeId(nextId)
                setWindowId('')
              }}
              onSelectAgent={setAgent}
            />
          )}
        </div>

        <div className="flex h-11 items-center justify-between border-t border-border bg-card/50 px-4">
          <div>
            {step > firstStep ? (
              <Button variant="ghost" size="xs" onClick={() => setStep(step === 3 ? 2 : 1)}>
                {t('dispatch.wizardPrev', 'Back')}
              </Button>
            ) : null}
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="xs" onClick={onClose}>
              {t('common.cancel', 'Cancel')}
            </Button>
            {isFinalStep ? (
              <Button
                variant="default"
                size="xs"
                disabled={finishing}
                onClick={() => void handleFinish()}
              >
                {finishing ? '创建中…' : t('dispatch.wizardFinish', 'Finish')}
              </Button>
            ) : (
              <Button
                variant="default"
                size="xs"
                onClick={() => {
                  if (step === 1) {
                    setStep(2)
                  } else if (sel.project) {
                    enterStep3ForProject(sel.project.id)
                  } else {
                    setStep(3)
                  }
                }}
              >
                {t('dispatch.wizardNext', 'Next')}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
