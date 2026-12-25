import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  DEFAULT_GEMINI_URL,
  isGeminiSpecificUrl,
  removeDispatchNotebook,
  type DispatchNotebook,
  type DispatchWindowRef
} from './dispatch-model'
import type { DispatchTargetHost } from './use-dispatch-targets'
import {
  buildWindowRefFromSelection,
  DISPATCH_AGENTS,
  dispatchStatusMeta,
  resolveDispatchSelection,
  type GeminiBindMode,
  type TargetKind,
  type WindowMode
} from './dispatch-target-selection'
import { DesktopDispatchTargetPicker } from './DesktopDispatchTargetPicker'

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
  hosts: DispatchTargetHost[]
  notebooks: DispatchNotebook[]
  canCancel: boolean
  getCurrentGemini: () => { url: string; title: string } | undefined
  onRescanNotebooks: () => void
  onCancel: () => void
  onCreate: (payload: CreateTaskPayload) => void
}

export function DispatchCreateTaskForm({
  hosts,
  notebooks,
  canCancel,
  getCurrentGemini,
  onRescanNotebooks,
  onCancel,
  onCreate
}: Props): React.JSX.Element {
  const t = useTranslate()
  const [name, setName] = useState('')
  const [geminiMode, setGeminiMode] = useState<GeminiBindMode>('notebook')
  const [notebookId, setNotebookId] = useState(notebooks[0]?.id ?? '')
  const [hostId, setHostId] = useState<string>(hosts[0]?.id ?? '')
  const [kind, setKind] = useState<TargetKind>('project')
  const [targetId, setTargetId] = useState('')
  const [worktreeId, setWorktreeId] = useState('')
  const [winMode, setWinMode] = useState<WindowMode>('new')
  const [windowId, setWindowId] = useState('')
  const [agent, setAgent] = useState('antigravity')

  const sel = resolveDispatchSelection(hosts, hostId, kind, targetId, worktreeId, windowId)
  const selectedNotebook = notebooks.find((n) => n.id === notebookId) ?? notebooks[0]

  const handleSubmit = () => {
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
      geminiTitle = current.title || 'Gemini 对话'
    }

    const initialWindow = buildWindowRefFromSelection({
      sel,
      kind,
      winMode,
      agent,
      newLabelSuffix: '待启动'
    })

    onCreate({
      title:
        name.trim() ||
        boundNotebookName ||
        (initialWindow ? initialWindow.repoName || initialWindow.botName || '新任务' : '新任务'),
      geminiUrl,
      geminiTitle,
      notebookId: boundNotebookId,
      notebookName: boundNotebookName,
      activateNotebookName,
      initialWindow
    })
    setName('')
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label className="text-[11px] font-medium text-muted-foreground">
          {t('dispatch.taskNameOptional', 'Task name (optional)')}
        </label>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('dispatch.taskNamePlaceholder', 'e.g. Add status badge to header')}
          className="h-8 rounded-md border border-input bg-background px-2.5 text-xs outline-none focus:border-ring"
        />
      </div>

      <div className="flex flex-col gap-2 rounded-lg border border-border bg-background p-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold">
            {t('dispatch.stepBindGemini', '① Bind Gemini')}
          </span>
          <Button variant="ghost" size="xs" onClick={onRescanNotebooks}>
            <RefreshCw className="size-3" />
            <span>{t('dispatch.scanNotebooks', 'Scan notebooks')}</span>
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              ['notebook', t('dispatch.geminiModeNotebook', 'Notebook')],
              ['current', t('dispatch.geminiModeCurrent', 'Current page')],
              ['blank', t('dispatch.geminiModeBlank', 'Blank chat')]
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setGeminiMode(m)}
              className={cn(
                'rounded-md border px-1.5 py-1.5 text-[11px] font-medium transition-colors',
                geminiMode === m
                  ? 'border-primary bg-primary/10 text-foreground'
                  : 'border-border bg-background text-muted-foreground hover:bg-accent'
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {geminiMode === 'notebook' ? (
          <div className="flex flex-col gap-1.5">
            {notebooks.length > 0 ? (
              <div className="flex items-center gap-1.5">
                <select
                  value={selectedNotebook?.id ?? ''}
                  onChange={(e) => setNotebookId(e.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs outline-none"
                >
                  {notebooks.map((nb) => (
                    <option key={nb.id} value={nb.id}>
                      {nb.name}
                    </option>
                  ))}
                </select>
                {selectedNotebook ? (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    title={t('dispatch.deleteNotebook', 'Delete notebook')}
                    onClick={() => removeDispatchNotebook(selectedNotebook.id)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                ) : null}
              </div>
            ) : (
              <div className="rounded-md border border-dashed border-border px-2.5 py-2 text-[11px] text-muted-foreground">
                {t(
                  'dispatch.noNotebooksHint',
                  'No notebooks detected yet. Open Gemini and click Scan notebooks.'
                )}
              </div>
            )}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-2 rounded-lg border border-border bg-background p-2.5">
        <div className="text-[11px] font-semibold">
          {t('dispatch.stepBindWindow', '② Bind work window')}
        </div>
        <DesktopDispatchTargetPicker
          hosts={hosts}
          selectedHost={sel.host}
          kind={kind}
          selectedProjectId={sel.project?.id}
          selectedWorktreeId={sel.worktree?.id}
          selectedBotId={sel.bot?.id}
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
          onSelectProject={(nextId) => {
            setTargetId(nextId)
            setWorktreeId('')
            setWindowId('')
          }}
          onSelectWorktree={(nextId) => {
            setWorktreeId(nextId)
            setWindowId('')
          }}
          onSelectBot={(nextId) => setTargetId(nextId)}
        />

        {kind === 'project' && sel.project ? (
          <>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => setWinMode('new')}
                className={cn(
                  'rounded-md border py-1 text-[11px] font-medium',
                  winMode === 'new'
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border text-muted-foreground'
                )}
              >
                {t('dispatch.windowModeNew', 'New window')}
              </button>
              <button
                type="button"
                onClick={() => setWinMode('existing')}
                className={cn(
                  'rounded-md border py-1 text-[11px] font-medium',
                  winMode === 'existing'
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border text-muted-foreground'
                )}
              >
                {t('dispatch.windowModeExisting', 'Existing window')}
              </button>
            </div>
            {winMode === 'new' ? (
              <select
                value={agent}
                onChange={(e) => setAgent(e.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2 text-xs outline-none"
              >
                {DISPATCH_AGENTS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            ) : (sel.worktree?.windows.length ?? 0) > 0 ? (
              <select
                value={sel.win?.id ?? ''}
                onChange={(e) => setWindowId(e.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2 text-xs outline-none"
              >
                {(sel.worktree?.windows ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {`${w.title} · ${dispatchStatusMeta(w.status).label}`}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-[11px] text-muted-foreground">
                {t(
                  'dispatch.noOpenWindows',
                  'No open windows in this project. Switch back to New window.'
                )}
              </span>
            )}
          </>
        ) : null}
      </div>

      <div className="flex gap-2">
        {canCancel ? (
          <Button variant="outline" size="sm" className="flex-1" onClick={onCancel}>
            {t('common.cancel', 'Cancel')}
          </Button>
        ) : null}
        <Button variant="default" size="sm" className="flex-1" onClick={handleSubmit}>
          {t('dispatch.createSubmit', 'Create & bind')}
        </Button>
      </div>
    </div>
  )
}
