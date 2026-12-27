import React from 'react'

export type DingTalkIconProps = {
  className?: string
  strokeWidth?: number
}

export function DingTalkIcon({
  className = 'size-4',
  strokeWidth = 1.75
}: DingTalkIconProps): React.JSX.Element {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M3 6.5c5.5 1.6 12 .6 18-3.5-1 3.6-3.3 6-6.4 7.8l3.2-.6-3 4.4-2.4.5.5 2.4L8.5 21l.9-5.5-3.3-2 2-1.4C5.6 11.2 3.8 9.4 3 6.5Z" />
      <path d="M8.1 12.1c2.2.2 4.3-.2 6.5-1.3" />
    </svg>
  )
}
