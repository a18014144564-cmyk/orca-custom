import { LayoutGrid, Plus, Settings, Users } from 'lucide-react-native'
import { useMemo } from 'react'
import { ActivityIndicator, ScrollView, View } from 'react-native'
import { MobileBotsListEnd } from '../../bots/MobileBotsSectionHeader'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { HomeBotRow } from '../bots/home-bot-rows'
import { MobileHomeBotRows } from '../bots/MobileHomeBotRow'
import { MobileHomeSectionHeading } from '../MobileHomeSectionHeading'
import type { MobileHomeData } from '../use-mobile-home-data'
import { homeBotsNotice } from './MobileHomeBotsTab'
import { filterHomeBotRowsByKind } from './mobile-four-zone'
import { MobileHomeTabEmpty } from './MobileHomeTabEmpty'
import { MobileHomeTabHeader, MobileHomeTabHeaderButton } from './MobileHomeTabHeader'

function homeBotRowsByComputer(
  rows: readonly HomeBotRow[]
): { placeKey: string; label: string; rows: HomeBotRow[] }[] {
  const byPlace = new Map<string, { placeKey: string; label: string; rows: HomeBotRow[] }>()
  for (const row of rows) {
    const place = byPlace.get(row.placeKey)
    if (place) {
      place.rows.push(row)
    } else {
      byPlace.set(row.placeKey, { placeKey: row.placeKey, label: row.hostLabel, rows: [row] })
    }
  }
  return [...byPlace.values()]
}

/** 4-zone Teams tab: shows ONLY Bot Groups (team chats) across all paired desktops. */
export function MobileHomeTeamsTab(props: {
  data: MobileHomeData
  bottomInset: number
  onOpenBot: (row: HomeBotRow) => void
  onPairDesktop: () => void
  onOpenSettings: () => void
  onToggleClassicLayout: () => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const { data } = props

  const groupRows = useMemo(
    () => filterHomeBotRowsByKind(data.bots.rows, 'group'),
    [data.bots.rows]
  )
  const computers = useMemo(() => homeBotRowsByComputer(groupRows), [groupRows])
  const notice = useMemo(
    () =>
      homeBotsNotice(
        {
          rows: groupRows,
          unavailable: data.bots.unavailable,
          listable: data.bots.listable,
          awaiting: data.bots.awaiting
        },
        t
      ),
    [data.bots.awaiting, data.bots.listable, data.bots.unavailable, groupRows, t]
  )

  const header = (
    <MobileHomeTabHeader
      title={t('fourZone.teams', 'Teams')}
      trailing={
        <>
          <MobileHomeTabHeaderButton
            icon={LayoutGrid}
            accessibilityLabel={t('fourZone.switchToClassicView', 'Switch to classic view')}
            onPress={props.onToggleClassicLayout}
          />
          <MobileHomeTabHeaderButton
            icon={Plus}
            accessibilityLabel={t('home.desktops.pairDesktop', 'Pair a desktop')}
            onPress={props.onPairDesktop}
          />
          <MobileHomeTabHeaderButton
            icon={Settings}
            accessibilityLabel={t('common.settings', 'Settings')}
            onPress={props.onOpenSettings}
          />
        </>
      }
    />
  )

  if (!data.hostCatalogLoaded) {
    return header
  }

  if (data.hostCatalog.length === 0) {
    return (
      <>
        {header}
        <MobileHomeTabEmpty
          icon={Users}
          title={t('fourZone.noBotTeamsYet', 'No bot teams yet')}
          message={t(
            'fourZone.pairAWindowsPCOrMacToSync',
            'Pair a Windows PC or Mac to sync bot team chats.'
          )}
        />
      </>
    )
  }

  return (
    <>
      {header}
      {groupRows.length === 0 && notice.kind !== 'waiting' ? (
        <MobileHomeTabEmpty
          icon={Users}
          title={t('fourZone.noBotTeamsYet', 'No bot teams yet')}
          message={t(
            'fourZone.createABotTeamOnTheDesktopTo',
            'Create a bot team on the desktop to see its group chat here.'
          )}
        />
      ) : (
        <ScrollView
          contentContainerStyle={[
            { paddingBottom: props.bottomInset },
            isWideLayout && { maxWidth: contentMaxWidth, width: '100%', alignSelf: 'center' }
          ]}
        >
          {computers.length > 1 ? (
            computers.map((computer, index) => (
              <View key={computer.placeKey}>
                <View style={styles.computer}>
                  <MobileHomeSectionHeading
                    title={computer.label}
                    count={computer.rows.length}
                    first={index === 0}
                  />
                </View>
                <MobileHomeBotRows rows={computer.rows} onOpen={props.onOpenBot} />
              </View>
            ))
          ) : (
            <MobileHomeBotRows rows={groupRows} onOpen={props.onOpenBot} />
          )}
          {notice.kind === 'waiting' ? (
            <View style={styles.connecting}>
              <ActivityIndicator size="small" color={colors.textSecondary} />
            </View>
          ) : notice.kind === 'lines' && notice.lines.length > 0 && groupRows.length > 0 ? (
            <MobileBotsListEnd lines={notice.lines} underRows />
          ) : null}
        </ScrollView>
      )}
    </>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  computer: { paddingHorizontal: spacing.lg },
  connecting: { paddingVertical: spacing.xl, alignItems: 'center' }
}))
