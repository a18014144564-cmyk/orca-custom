import { ChevronRight } from 'lucide-react'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import { cn } from '../../../../lib/class-names'
import { useTranslate } from '../../../../i18n/use-translate'
import type {
  NativeChatBlock,
  NativeChatTextBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import type { nativeChatNoticeLook } from '../../../../../../shared/native-chat/transcript/notices/native-chat-notice'
import { nativeChatProviderFrameSummary } from '../../../../../../shared/native-chat/transcript/notices/native-chat-provider-frame-summary'
import { hostCopyStatusRowText } from '../../../../lib/host-copy/host-copy-text'
import { nativeChatTimelineRevealClass } from '../events/native-chat-timeline-row'

export function ProviderFrameRow({
  block,
  summary,
  detail,
  showProvider = true,
  revealChevronOnHover = false,
  summaryClassName,
  bodyClassName,
  open,
  onOpenChange
}: {
  block: NativeChatBlock
  summary?: string
  detail?: string
  showProvider?: boolean
  revealChevronOnHover?: boolean
  summaryClassName?: string
  bodyClassName?: string
} & DisclosureOpenProps): React.JSX.Element | null {
  const t = useTranslate()
  if (isManagedWebClient() || block.type !== 'text' || (!block.providerFrame && !detail)) {
    return null
  }
  const frame = block.providerFrame
  return (
    <NativeChatDetailsDisclosure
      open={open}
      onOpenChange={onOpenChange}
      revealChevronOnHover={revealChevronOnHover}
      summaryClassName={summaryClassName}
      bodyClassName={bodyClassName}
      lead={
        showProvider && frame ? (
          <span className="font-medium text-chat-foreground-strong">{frame.provider}</span>
        ) : null
      }
      summary={summary ?? hostCopyStatusRowText(block, t) ?? nativeChatProviderFrameSummary(block)}
      trail={
        frame?.payload.truncated ? (
          <span>
            ·{' '}
            {t('components.native-chat.providerFrame.byteCount', '{{count}} bytes', {
              count: frame.payload.byteLength,
              defaultValue_one: '{{count}} byte'
            })}
          </span>
        ) : null
      }
    >
      {detail}
      {detail && frame ? '\n\n' : ''}
      {frame?.payload.head}
      {frame?.payload.truncated ? '\n…' : ''}
    </NativeChatDetailsDisclosure>
  )
}

export function NativeChatDiagnosticNoticeDisclosure({
  block,
  look,
  agent,
  bodyClassName,
  t
}: {
  block: NativeChatTextBlock
  look: DiagnosticNoticeLook
  agent: string | undefined
  bodyClassName: string
  t: ReturnType<typeof useTranslate>
}): React.JSX.Element | null {
  if (isManagedWebClient()) {
    return null
  }
  const payload = block.providerFrame?.payload
  return (
    <NativeChatDetailsDisclosure
      summary={diagnosticNoticeSummary(look, agent, t)}
      bodyClassName={bodyClassName}
      revealChevronOnHover
    >
      {block.text}
      {payload ? '\n\n' : ''}
      {payload?.truncated
        ? `${t(
            'components.native-chat.notices.truncatedResponse',
            'Provider response truncated (original size: {{bytes}} bytes).',
            { bytes: payload.byteLength }
          )}\n`
        : ''}
      {payload?.head}
    </NativeChatDetailsDisclosure>
  )
}

type DiagnosticNoticeLook = Extract<
  ReturnType<typeof nativeChatNoticeLook>,
  { kind: 'codex-notice' | 'settled-permission' }
>

function diagnosticNoticeSummary(
  look: DiagnosticNoticeLook,
  agent: string | undefined,
  t: ReturnType<typeof useTranslate>
): string {
  if (look.kind === 'codex-notice') {
    return look.label === 'configuration'
      ? t(
          'components.native-chat.notices.configurationWarning',
          '{{agent}} configuration warning. View details.',
          { agent }
        )
      : t(
          'components.native-chat.notices.deprecationNotice',
          '{{agent}} deprecation notice. View details.',
          { agent }
        )
  }
  if (look.decision === 'approved') {
    return t(
      'components.native-chat.notices.safetyReviewApproved',
      '{{agent}} approved this action. View details.',
      { agent }
    )
  }
  if (look.decision === 'denied') {
    return t(
      'components.native-chat.notices.permissionDenied',
      '{{agent}} denied permission. View details.',
      { agent }
    )
  }
  return t(
    'components.native-chat.notices.safetyReview',
    '{{agent}} reported a safety review warning. View details.',
    { agent }
  )
}

type DisclosureOpenProps = {
  /** Controlled open state; uncontrolled (starts collapsed) when omitted. */
  open?: boolean
  onOpenChange?: (open: boolean, details: HTMLDetailsElement) => void
}

/** A collapsed monospace body, for provider frames and the diagnostics behind a failure. */
export function NativeChatDetailsDisclosure({
  summary,
  lead,
  trail,
  revealChevronOnHover = false,
  summaryClassName,
  bodyClassName,
  open,
  onOpenChange,
  children
}: {
  summary: string
  lead?: React.ReactNode
  trail?: React.ReactNode
  /** Hide the chevron until hover/focus when rendered as a full-width chat timeline row. */
  revealChevronOnHover?: boolean
  summaryClassName?: string
  bodyClassName?: string
  children: React.ReactNode
} & DisclosureOpenProps): React.JSX.Element {
  return (
    <details
      className={cn(
        'group text-xs text-chat-foreground-faint',
        revealChevronOnHover && 'group/timeline-row'
      )}
      open={open}
      onToggle={
        onOpenChange
          ? (event) => onOpenChange(event.currentTarget.open, event.currentTarget)
          : undefined
      }
    >
      <summary
        className={cn(
          'flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1 font-mono hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden',
          summaryClassName
        )}
      >
        {lead}
        <span className="min-w-0 truncate">{summary}</span>
        {trail}
        <ChevronRight
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none group-open:rotate-90',
            nativeChatTimelineRevealClass(false, revealChevronOnHover)
          )}
        />
      </summary>
      <pre
        data-native-chat-code-content
        className={cn(
          'scrollbar-sleek mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted p-2 font-mono text-chat-code text-foreground',
          bodyClassName
        )}
      >
        {children}
      </pre>
    </details>
  )
}
