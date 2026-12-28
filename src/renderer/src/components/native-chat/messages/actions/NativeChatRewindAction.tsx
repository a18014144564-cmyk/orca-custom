import { useNativeChatRewindConfirm } from '../../slack-mirror/native-chat-slack-mirror'
import { History } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import type { NativeChatRewindSurface } from './use-native-chat-rewind-host'

type NativeChatRewindActionProps = { itemId: string; rewind: NativeChatRewindSurface }

export function NativeChatRewindAction(
  props: NativeChatRewindActionProps
): React.JSX.Element | null {
  return isManagedWebClient() ? null : <DesktopNativeChatRewindAction {...props} />
}

function DesktopNativeChatRewindAction({
  itemId,
  rewind
}: NativeChatRewindActionProps): React.JSX.Element {
  const t = useTranslate()
  const confirm = useNativeChatRewindConfirm()
  const label = t('components.native-chat.rewind.action', 'Rewind to here')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-chat-foreground-faint transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-50"
          aria-label={label}
          aria-description={rewind.disabledReason ?? undefined}
          aria-disabled={Boolean(rewind.disabledReason)}
          onClick={() => {
            if (!rewind.disabledReason) {
              void rewind.request(itemId, confirm)
            }
          }}
        >
          <History className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {rewind.disabledReason ?? label}
      </TooltipContent>
    </Tooltip>
  )
}
