import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

type BotFilter = 'all' | 'groups' | 'bots'

export function SidebarMergedBotsZone({
  onOpenBot,
  botsSection
}: {
  onOpenBot: () => void
  botsSection: React.ComponentType<{
    onOpenBot: () => void
    entryFilter?: 'all' | 'groups' | 'bots'
    standalone?: boolean
    titleOverride?: string
  }>
}): React.JSX.Element {
  const t = useTranslate()
  const [filter, setFilter] = useState<BotFilter>('all')
  const Section = botsSection
  const options: readonly (readonly [BotFilter, string])[] = [
    ['all', t('fourZone.showAll', 'Show all')],
    ['groups', t('fourZone.teams', 'Teams')],
    ['bots', t('fourZone.personalBots', 'Personal')]
  ]
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mx-2 mt-1.5 mb-1 flex shrink-0 items-center gap-0.5 rounded-md bg-foreground/[0.045] p-0.5 dark:bg-foreground/[0.06]">
        {options.map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setFilter(value)}
            className={cn(
              'h-6 flex-1 rounded-[5px] text-[11px] font-medium transition-colors',
              filter === value
                ? 'bg-background text-foreground shadow-2xs ring-1 ring-foreground/[0.08]'
                : 'text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground'
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <React.Suspense fallback={null}>
        <Section
          onOpenBot={onOpenBot}
          entryFilter={filter}
          standalone
          titleOverride={t('fourZone.bot', 'Bot')}
        />
      </React.Suspense>
    </div>
  )
}
