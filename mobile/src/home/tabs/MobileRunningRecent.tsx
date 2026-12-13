import { Search, X } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { useResponsiveLayout } from '../../layout/responsive-layout'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { runningQuestion, runningGroupName, runningTitle } from './mobile-running-display'
import { runningDeviceStyles } from './mobile-running-device-styles'
import type { MobileRunningWindowItem as Item } from './mobile-running-tree'
import type { RunningViewProps } from './MobileHomeRunningTab'

export function MobileRunningRecent({
  items,
  actions
}: {
  items: readonly Item[]
  actions: RunningViewProps
}) {
  const [query, setQuery] = useState('')
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const s = useThemedStyles(runningDeviceStyles)
  const colors = useMobileColors()
  const { isWideLayout, contentMaxWidth } = useResponsiveLayout()
  const needle = query.trim().toLocaleLowerCase()
  const rows = needle
    ? items.filter((item) =>
        [
          runningTitle(item, t),
          runningQuestion(item),
          runningGroupName(item),
          item.deviceName
        ].some((field) => field.toLocaleLowerCase().includes(needle))
      )
    : items
  const today = new Date(actions.now)
  const yesterday = new Date(actions.now)
  yesterday.setDate(today.getDate() - 1)
  const format = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  })
  const sections = new Map<string, Item[]>()
  for (const item of rows) {
    const date = new Date(item.lastActivityAt)
    const day = date.toDateString()
    const label =
      day === today.toDateString()
        ? t('settings.bots.memoryHistory.today', 'Today')
        : day === yesterday.toDateString()
          ? t('settings.bots.memoryHistory.yesterday', 'Yesterday')
          : format.format(date)
    const group = sections.get(label)
    if (group) {
      group.push(item)
    } else {
      sections.set(label, [item])
    }
  }
  const visible = new Set(actions.model.items.map((i) => i.key))
  const clock = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  })
  const windows = new Set(items.filter((i) => i.platform === 'win').map((i) => i.hostId))
  const macs = new Set(items.filter((i) => i.platform === 'mac').map((i) => i.hostId))
  return (
    <View
      style={[
        s.flex,
        isWideLayout && { width: '100%', maxWidth: contentMaxWidth, alignSelf: 'center' }
      ]}
    >
      <View style={s.content}>
        <View style={s.search}>
          <Search size={17} color={colors.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t('runningPanel.search', 'Search titles, questions, projects or devices')}
            placeholderTextColor={colors.textMuted}
            accessibilityLabel={t('agentHistory.panel.placeholder', 'Search')}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={[s.text, s.flex]}
          />
          {!!query && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('runningPanel.remove', 'Clear')}
              onPress={() => setQuery('')}
              hitSlop={8}
            >
              <X color={colors.textMuted} size={17} />
            </Pressable>
          )}
        </View>
      </View>
      <ScrollView
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[s.content, { paddingBottom: actions.bottomInset }]}
      >
        {Array.from(sections, ([label, group]) => (
          <View key={label}>
            <Text style={s.day}>{label}</Text>
            <View style={s.group}>
              {group.map((item) => {
                const title = runningTitle(item, t)
                const question = runningQuestion(item)
                const device =
                  item.platform === 'win' &&
                  windows.size === 1 &&
                  item.deviceName.startsWith('DESKTOP-')
                    ? 'Windows'
                    : item.platform === 'mac' &&
                        macs.size === 1 &&
                        /Mac mini$/i.test(item.deviceName)
                      ? 'Mac mini'
                      : item.deviceName
                const source = [runningGroupName(item), device]
                  .filter((text) => text && text !== title)
                  .join(' · ')
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    onPress={() =>
                      visible.has(item.key) ? actions.handleOpenItem(item) : actions.onRestore(item)
                    }
                    style={({ pressed }) => [s.listRow, pressed && s.selected]}
                  >
                    <View style={s.listInfo}>
                      <View style={s.row}>
                        <Text style={s.historyTitle} numberOfLines={1}>
                          {title}
                        </Text>
                        <Text style={s.meta}>{clock.format(item.lastActivityAt)}</Text>
                      </View>
                      {!!question && question !== title && (
                        <Text style={s.historyQuestion} numberOfLines={2}>
                          {question}
                        </Text>
                      )}
                      {!!source && (
                        <Text style={s.meta} numberOfLines={1}>
                          {source}
                        </Text>
                      )}
                    </View>
                  </Pressable>
                )
              })}
            </View>
          </View>
        ))}
        {!rows.length && (
          <Text style={s.empty}>{t('runningPanel.noMatches', 'No matching sessions')}</Text>
        )}
      </ScrollView>
    </View>
  )
}
