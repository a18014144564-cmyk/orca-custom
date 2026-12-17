import { useTranslate } from '@/i18n/use-translate'
import { Brain, Wrench } from 'lucide-react'
import {
  toggleDesktopChatReasoning,
  toggleDesktopChatToolDetails,
  useDesktopChatDisplayPrefs
} from './chat-display-prefs'

export function ChatDisplayToggleBar({
  className
}: { className?: string } = {}): React.JSX.Element {
  const t = useTranslate()

  const { showReasoning, showToolDetails } = useDesktopChatDisplayPrefs()
  return (
    <div className={`pointer-events-auto flex items-center gap-1.5 ${className ?? ''}`}>
      <button
        type="button"
        onClick={toggleDesktopChatReasoning}
        title={
          showReasoning
            ? t('fourZone.hideReasoning', 'Hide reasoning')
            : t('fourZone.showReasoning', 'Show reasoning')
        }
        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs transition-colors ${
          showReasoning
            ? 'border-border/80 bg-muted/70 text-foreground'
            : 'border-border/40 bg-transparent text-muted-foreground hover:text-foreground'
        }`}
      >
        <Brain className="h-3 w-3" />
        <span>
          {t('fourZone.reasoning', 'Reasoning')} {showReasoning ? '开' : '关'}
        </span>
      </button>
      <button
        type="button"
        onClick={toggleDesktopChatToolDetails}
        title={
          showToolDetails
            ? t('fourZone.hideToolCallDetails', 'Hide tool call details')
            : t('fourZone.showToolCallDetails', 'Show tool call details')
        }
        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs transition-colors ${
          showToolDetails
            ? 'border-border/80 bg-muted/70 text-foreground'
            : 'border-border/40 bg-transparent text-muted-foreground hover:text-foreground'
        }`}
      >
        <Wrench className="h-3 w-3" />
        <span>
          {t('fourZone.tools', 'Tools')} {showToolDetails ? '开' : '关'}
        </span>
      </button>
    </div>
  )
}
