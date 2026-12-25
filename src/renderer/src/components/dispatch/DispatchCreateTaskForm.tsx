import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import {
  DEFAULT_GEMINI_URL,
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
import { DispatchHostPicker } from './DispatchHostPicker'

export type CreateTaskPayload = {
  title: string
  geminiUrl: string
  geminiTitle: string
  notebookId?: string
  notebookName?: string
  initialWindow: DispatchWindowRef | null
}

type Props = {
  hosts: DispatchTargetHost[]
  notebooks: DispatchNotebook[]
  canCancel: boolean
  getCurrentGemini: () => { url: string; title: string } | undefined
  onCancel: () => void
  onCreate: (payload: CreateTaskPayload) => void
}

export function DispatchCreateTaskForm({
  hosts,
  notebooks,
  canCancel,
  getCurrentGemini,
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
  const [projectQuery, setProjectQuery] = useState('')

  const sel = resolveDispatchSelection(hosts, hostId, kind, targetId, worktreeId, windowId)
  const hostProjects = sel.host?.projects ?? []
  const projectNeedle = projectQuery.trim().toLowerCase()
  const filteredProjects = projectNeedle
    ? hostProjects.filter((p) => p.name.toLowerCase().includes(projectNeedle))
    : hostProjects
  const selectedNotebook = notebooks.find((n) => n.id === notebookId) ?? notebooks[0]

  const handleSubmit = () => {
    const current = getCurrentGemini()
    let geminiUrl = DEFAULT_GEMINI_URL
    let geminiTitle = 'Google Gemini'
    let boundNotebookId: string | undefined
    let boundNotebookName: string | undefined

    if (geminiMode === 'notebook') {
      const nb = notebooks.find((n) => n.id === notebookId) ?? notebooks[0]
      if (nb) {
        geminiUrl = nb.url
        geminiTitle = nb.name
        boundNotebookId = nb.id
        boundNotebookName = nb.name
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
        <div className="text-[11px] font-semibold">
          {t('dispatch.stepBindGemini', '① Bind Gemini')}
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              ['notebook', '常用笔记本'],
              ['current', '当前页面'],
              ['blank', '普通对话']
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
            <div className="flex items-center gap-1.5">
              <select
                value={notebookId}
                onChange={(e) => setNotebookId(e.target.value)}
                className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-xs outline-none"
              >
                {notebooks.map((nb) => (
                  <option key={nb.id} value={nb.id}>
                    {nb.name}
                  </option>
                ))}
              </select>
              {notebooks.length > 1 && selectedNotebook && selectedNotebook.id !== 'nb_fengshen' ? (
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
            <span className="text-[10px] text-muted-foreground">
              {t(
                'dispatch.bookmarkHint',
                'Click Save in the center toolbar to keep the current notebook here.'
              )}
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-2 rounded-lg border border-border bg-background p-2.5">
        <div className="text-[11px] font-semibold">
          {t('dispatch.stepBindWindow', '② Bind work window')}
        </div>
        <DispatchHostPicker
          hosts={hosts}
          selectedId={sel.host?.id}
          onSelect={(nextId) => {
            setHostId(nextId)
            setProjectQuery('')
            setTargetId('')
            setWorktreeId('')
            setWindowId('')
          }}
        />

        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => {
              setKind('project')
              setTargetId('')
            }}
            className={cn(
              'rounded-md border py-1 text-[11px] font-medium',
              kind === 'project'
                ? 'border-primary bg-primary/10 text-foreground'
                : 'border-border text-muted-foreground'
            )}
          >
            {t('dispatch.targetProject', 'Project window')}
          </button>
          <button
            type="button"
            onClick={() => {
              setKind('bot')
              setTargetId('')
            }}
            className={cn(
              'rounded-md border py-1 text-[11px] font-medium',
              kind === 'bot'
                ? 'border-primary bg-primary/10 text-foreground'
                : 'border-border text-muted-foreground'
            )}
          >
            {t('dispatch.targetBot', 'Orca Bot')}
          </button>
        </div>

        {kind === 'project' ? (
          <>
            {hostProjects.length > 6 ? (
              <input
                value={projectQuery}
                onChange={(e) => setProjectQuery(e.target.value)}
                placeholder={t('dispatch.filterProjectsPlaceholder', 'Filter projects…')}
                className="h-7 rounded-md border border-input bg-background px-2 text-xs outline-none focus:border-ring"
              />
            ) : null}
            <select
              value={sel.project?.id ?? ''}
              onChange={(e) => {
                setTargetId(e.target.value)
                setWorktreeId('')
                setWindowId('')
              }}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs outline-none"
            >
              {filteredProjects.length === 0 ? (
                <option value="">{t('dispatch.noProjects', 'No projects mounted')}</option>
              ) : (
                filteredProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              )}
            </select>
            {(sel.project?.worktrees.length ?? 0) > 1 ? (
              <select
                value={sel.worktree?.id ?? ''}
                onChange={(e) => {
                  setWorktreeId(e.target.value)
                  setWindowId('')
                }}
                className="h-8 rounded-md border border-input bg-background px-2 text-xs outline-none"
              >
                {(sel.project?.worktrees ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.branch ? `${w.name} (${w.branch})` : w.name}
                  </option>
                ))}
              </select>
            ) : null}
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
        ) : (sel.host?.bots.length ?? 0) > 0 ? (
          <select
            value={sel.bot?.id ?? ''}
            onChange={(e) => setTargetId(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs outline-none"
          >
            {(sel.host?.bots ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-[11px] text-muted-foreground">
            {t('dispatch.noBotsOnHost', 'No bots available on this host yet.')}
          </span>
        )}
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
