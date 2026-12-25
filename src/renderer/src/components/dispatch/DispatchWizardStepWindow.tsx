import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Check } from 'lucide-react'
import { cn } from '@/lib/class-names'
import {
  aggregateProjectWindows,
  type AggregatedProjectWindow
} from '../../../../shared/dispatch/dispatch-gemini-hub'
import { formatCleanBranchName } from './dispatch-model'
import type {
  DispatchTargetHost,
  DispatchTargetProject,
  DispatchTargetWindow
} from './use-dispatch-targets'
import { DISPATCH_AGENTS, type WindowMode } from './dispatch-target-selection'
import { dispatchStatusDotClass } from './DispatchTaskList'

type Props = {
  host: DispatchTargetHost | undefined
  project: DispatchTargetProject | undefined
  winMode: WindowMode
  selectedWindowId: string
  selectedWorktreeId: string
  selectedAgent: string
  onWinModeChange: (mode: WindowMode) => void
  onSelectWindow: (win: AggregatedProjectWindow<DispatchTargetWindow>) => void
  onSelectWorktree: (worktreeId: string) => void
  onSelectAgent: (agentId: string) => void
}

export function DispatchWizardStepWindow({
  host,
  project,
  winMode,
  selectedWindowId,
  selectedWorktreeId,
  selectedAgent,
  onWinModeChange,
  onSelectWindow,
  onSelectWorktree,
  onSelectAgent
}: Props): React.JSX.Element {
  const t = useTranslate()
  const openWindows = project ? aggregateProjectWindows(project.worktrees) : []

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-md bg-muted p-0.5">
          <button
            type="button"
            onClick={() => onWinModeChange('existing')}
            className={cn(
              'rounded px-2 py-1 text-2xs font-medium transition-colors',
              winMode === 'existing'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('dispatch.existingWindowsCount', 'Existing ({{count}})', {
              count: openWindows.length
            })}
          </button>
          <button
            type="button"
            onClick={() => onWinModeChange('new')}
            className={cn(
              'rounded px-2 py-1 text-2xs font-medium transition-colors',
              winMode === 'new'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {t('dispatch.windowModeNew', 'New window')}
          </button>
        </div>
        {host && project ? (
          <span className="truncate text-2xs text-muted-foreground">
            {host.label} / {project.name}
          </span>
        ) : null}
      </div>

      <div className="scrollbar-sleek flex max-h-[240px] flex-col gap-0.5 overflow-y-auto border-y border-border py-1">
        {winMode === 'existing' ? (
          openWindows.length === 0 ? (
            <div className="py-8 text-center text-2xs text-muted-foreground">
              {t(
                'dispatch.noOpenWindows',
                'No open windows in this project. Switch back to New window.'
              )}
            </div>
          ) : (
            openWindows.map((item) => {
              const active =
                item.window.id === selectedWindowId || item.window.paneKey === selectedWindowId
              return (
                <button
                  key={item.window.paneKey}
                  type="button"
                  onClick={() => onSelectWindow(item)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors',
                    active ? 'bg-accent text-foreground' : 'hover:bg-muted/70'
                  )}
                >
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      dispatchStatusDotClass(item.window.status)
                    )}
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-xs font-medium">{item.window.title}</span>
                    <span className="truncate text-2xs text-muted-foreground">
                      {item.worktreeLabel} · {item.window.agent}
                    </span>
                  </div>
                  {active ? <Check className="size-3.5 shrink-0 text-foreground" /> : null}
                </button>
              )
            })
          )
        ) : (
          <>
            {DISPATCH_AGENTS.map((agent) => {
              const active = agent.id === selectedAgent
              return (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => onSelectAgent(agent.id)}
                  className={cn(
                    'flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition-colors',
                    active
                      ? 'bg-accent font-medium text-foreground'
                      : 'text-foreground/90 hover:bg-muted/70'
                  )}
                >
                  <span>{agent.label}</span>
                  {active ? <Check className="size-3.5 shrink-0 text-foreground" /> : null}
                </button>
              )
            })}
          </>
        )}
      </div>

      {winMode === 'new' && project && project.worktrees.length > 1 ? (
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-2xs text-muted-foreground">
            {t('dispatch.worktreeLabel', 'Workspace:')}
          </span>
          {project.worktrees.map((wt) => {
            const label = formatCleanBranchName(wt.branch) || wt.name
            const active = wt.id === selectedWorktreeId
            return (
              <button
                key={wt.id}
                type="button"
                onClick={() => onSelectWorktree(wt.id)}
                className={cn(
                  'rounded-md border px-2 py-0.5 text-2xs transition-colors',
                  active
                    ? 'border-foreground bg-accent font-medium text-foreground'
                    : 'border-border text-muted-foreground hover:bg-muted'
                )}
              >
                {label}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
