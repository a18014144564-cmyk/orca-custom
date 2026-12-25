import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type { DispatchWindowRef } from './dispatch-model'
import type { DispatchTargetHost } from './use-dispatch-targets'
import {
  buildWindowRefFromSelection,
  DISPATCH_AGENTS,
  dispatchStatusMeta,
  resolveDispatchSelection,
  type TargetKind,
  type WindowMode
} from './dispatch-target-selection'
import { DispatchHostPicker } from './DispatchHostPicker'

type Props = {
  hosts: DispatchTargetHost[]
  initialHostId?: string
  onApply: (mode: 'replace' | 'add', nextWindow: DispatchWindowRef) => void
}

export function DispatchSwitchWindowPopover({
  hosts,
  initialHostId,
  onApply
}: Props): React.JSX.Element {
  const t = useTranslate()
  const [hostId, setHostId] = useState(initialHostId ?? hosts[0]?.id ?? '')
  const [kind, setKind] = useState<TargetKind>('project')
  const [targetId, setTargetId] = useState('')
  const [worktreeId, setWorktreeId] = useState('')
  const [winMode, setWinMode] = useState<WindowMode>('new')
  const [windowId, setWindowId] = useState('')
  const [agent, setAgent] = useState('antigravity')

  const sel = resolveDispatchSelection(hosts, hostId, kind, targetId, worktreeId, windowId)

  const handleApply = (mode: 'replace' | 'add') => {
    const nextWin = buildWindowRefFromSelection({
      sel,
      kind,
      winMode,
      agent,
      newLabelSuffix: '新标签'
    })
    if (!nextWin) {
      return
    }
    onApply(mode, nextWin)
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border bg-background p-2.5">
      <div className="text-[11px] font-semibold">
        {t('dispatch.switchWindowTitle', 'Switch binding or attach another window')}
      </div>
      <DispatchHostPicker
        hosts={hosts}
        selectedId={sel.host?.id}
        onSelect={(nextId) => {
          setHostId(nextId)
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
            'rounded-md border py-1 text-[11px]',
            kind === 'project'
              ? 'border-primary bg-primary/10 font-medium'
              : 'border-border text-muted-foreground'
          )}
        >
          {t('dispatch.targetProjectShort', 'Project')}
        </button>
        <button
          type="button"
          onClick={() => {
            setKind('bot')
            setTargetId('')
          }}
          className={cn(
            'rounded-md border py-1 text-[11px]',
            kind === 'bot'
              ? 'border-primary bg-primary/10 font-medium'
              : 'border-border text-muted-foreground'
          )}
        >
          {t('dispatch.targetBot', 'Orca Bot')}
        </button>
      </div>

      {kind === 'project' ? (
        <>
          <select
            value={sel.project?.id ?? ''}
            onChange={(e) => {
              setTargetId(e.target.value)
              setWorktreeId('')
              setWindowId('')
            }}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs outline-none"
          >
            {(sel.host?.projects.length ?? 0) === 0 ? (
              <option value="">{t('dispatch.noProjects', 'No projects mounted')}</option>
            ) : (
              (sel.host?.projects ?? []).map((p) => (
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
                'rounded-md border py-1 text-[11px]',
                winMode === 'new'
                  ? 'border-primary bg-primary/10 font-medium'
                  : 'border-border text-muted-foreground'
              )}
            >
              {t('dispatch.windowModeNew', 'New window')}
            </button>
            <button
              type="button"
              onClick={() => setWinMode('existing')}
              className={cn(
                'rounded-md border py-1 text-[11px]',
                winMode === 'existing'
                  ? 'border-primary bg-primary/10 font-medium'
                  : 'border-border text-muted-foreground'
              )}
            >
              {t('dispatch.windowModeExistingShort', 'Existing')}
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
          ) : (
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
          )}
        </>
      ) : (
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
      )}

      <div className="grid grid-cols-2 gap-1.5">
        <Button variant="default" size="xs" onClick={() => handleApply('replace')}>
          {t('dispatch.replaceBinding', 'Replace')}
        </Button>
        <Button variant="outline" size="xs" onClick={() => handleApply('add')}>
          {t('dispatch.addWindow', 'Attach another')}
        </Button>
      </div>
    </div>
  )
}
