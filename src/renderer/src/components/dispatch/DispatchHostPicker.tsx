import React from 'react'
import { useBoundedHostRows } from '@/components/host-picker/use-bounded-host-rows'
import { HostListOverflowNote } from '@/components/host-picker/HostListOverflowNote'
import { cn } from '@/lib/class-names'
import type { DispatchTargetHost } from './use-dispatch-targets'

export function DispatchHostPicker({
  hosts,
  selectedId,
  onSelect
}: {
  hosts: DispatchTargetHost[]
  selectedId: string | undefined
  onSelect: (id: string) => void
}): React.JSX.Element {
  const { shown, hiddenCount } = useBoundedHostRows(hosts)
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-3 gap-1">
        {shown.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => onSelect(entry.id)}
            className={cn(
              'truncate rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
              selectedId === entry.id
                ? 'border-primary bg-primary/10 text-foreground'
                : 'border-border bg-background text-muted-foreground hover:bg-accent'
            )}
          >
            {entry.label}
          </button>
        ))}
      </div>
      <HostListOverflowNote hiddenCount={hiddenCount} />
    </div>
  )
}
