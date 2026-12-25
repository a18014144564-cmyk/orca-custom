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
import { DesktopDispatchTargetPicker } from './DesktopDispatchTargetPicker'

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
      ) : null}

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
