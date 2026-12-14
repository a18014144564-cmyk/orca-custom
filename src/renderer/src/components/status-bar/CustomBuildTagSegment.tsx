import React from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { parseCustomBuildTag, type CustomBuildInfo } from '../../../../shared/custom-build-info'

export function getDesktopCustomBuildInfo(): CustomBuildInfo | null {
  const raw = import.meta.env.VITE_ORCA_CUSTOM_BUILD_TAG as string | undefined
  return parseCustomBuildTag(raw)
}

export function CustomBuildTagSegment(): React.JSX.Element | null {
  const info = getDesktopCustomBuildInfo()
  if (!info) {
    return null
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-orca-custom-build-tag={info.raw}
          className="inline-flex shrink-0 cursor-default items-center rounded bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[10px] leading-none font-medium text-muted-foreground/85 transition-colors hover:bg-foreground/[0.1] hover:text-foreground"
        >
          {info.shortTag}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {info.fullLabel}
      </TooltipContent>
    </Tooltip>
  )
}

export function CustomBuildInlineBadge(): React.JSX.Element | null {
  const info = getDesktopCustomBuildInfo()
  if (!info) {
    return null
  }
  return (
    <span
      title={info.fullLabel}
      className="ml-1.5 shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground"
    >
      {info.shortTag}
    </span>
  )
}
