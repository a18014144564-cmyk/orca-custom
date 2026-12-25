import { BOT_HERO_FACE } from '../../bots/avatars/MobileBotAvatar'
import { MobileBotFaceStack } from '../../bots/avatars/MobileBotFaceStack'
import { pairedHostIdOfBotsKey } from '../../bots/core/host-bots-read'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import { ListGroup } from '../../components/list/ListGroup'
import { HostUpdateNotice } from '../../host-update-notice/HostUpdateNotice'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { HomeBotsUnavailable } from './home-bot-rows'

const HERO_FACES = [
  { id: 'A1', avatar: { kind: 'mascot', id: 'A1' } },
  { id: 'G1', avatar: { kind: 'mascot', id: 'G1' } },
  { id: 'D1', avatar: { kind: 'mascot', id: 'D1' } }
] as const

/** The paired computer, with its Update; a server is named and its computer updates it. */
export function homeBotsUpdateTarget(entry: HomeBotsUnavailable) {
  const hostId = pairedHostIdOfBotsKey(entry.key)
  return entry.desktopLabel === undefined && hostId
    ? { hostId, hostName: entry.label }
    : { serverName: entry.label }
}

export function HomeBotsUpdateRows(props: { entries: readonly HomeBotsUnavailable[] }) {
  const t = useMobileTranslation()
  return (
    <ListGroup>
      {props.entries.map((entry) => (
        <HostUpdateNotice
          key={entry.key}
          variant="row"
          feature={t('home.bots.needsNewerOrca', 'Bots need a newer version.')}
          {...homeBotsUpdateTarget(entry)}
        />
      ))}
    </ListGroup>
  )
}

export function HomeBotsFirstState(props: {
  pair: boolean
  bottomInset: number
  onPairDesktop: () => void
  onNewBot?: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  return (
    <MobileStateView
      iconElement={
        <MobileBotFaceStack
          faces={HERO_FACES}
          slot={BOT_HERO_FACE}
          ringColor={colors.groupedPage}
        />
      }
      title={
        props.pair
          ? t('home.bots.pairTitle', 'Bots on your phone')
          : t('home.bots.noBotsTitle', 'No bots yet')
      }
      message={
        props.pair
          ? t('home.bots.pairComputer', 'Pair a computer to see its bots here.')
          : t(
              'home.bots.firstBody',
              'Start with a template or describe what you want your bot to do.'
            )
      }
      action={
        props.pair
          ? {
              label: t('home.computers.pairComputer', 'Pair a computer'),
              onPress: props.onPairDesktop
            }
          : props.onNewBot
            ? { label: t('bots.section.newBot', 'New bot'), onPress: props.onNewBot }
            : null
      }
      bottomInset={props.bottomInset}
    />
  )
}
