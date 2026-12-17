import type { ReactNode } from 'react'
import { HostListOverflowNote } from './HostListOverflowNote'
import { HostListSearchField } from './HostListSearchField'
import { useBoundedHostRows } from './use-bounded-host-rows'

export function BoundedHostListRows<T>({
  rows,
  identify,
  children,
  inMenu = false
}: {
  rows: readonly T[]
  identify: (row: T) => { id: string; label: string }
  children: (row: T) => ReactNode
  inMenu?: boolean
}): React.JSX.Element {
  const list = useBoundedHostRows(rows.map((row) => ({ ...identify(row), row })))
  return (
    <>
      {list.searchable && (
        <HostListSearchField value={list.query} onChange={list.setQuery} inMenu={inMenu} />
      )}
      {list.shown.map(({ row }) => children(row))}
      <HostListOverflowNote hiddenCount={list.hiddenCount} />
    </>
  )
}
