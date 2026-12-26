import { useMemo } from 'react'
import { Bot, Check } from 'lucide-react-native'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { MobileSearchField } from '../../components/controls/MobileSearchField'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { MobileDispatchProjectTree } from './MobileDispatchProjectTree'
import type {
  MobileDispatchTargetHost,
  MobileDispatchTargetProject
} from './use-mobile-dispatch-targets'

export function MobileWizardStepDirectory(props: {
  visibleHosts: MobileDispatchTargetHost[]
  selectedHost: MobileDispatchTargetHost | undefined
  kind: 'project' | 'bot'
  query: string
  selectedBotId: string | undefined
  botChatMode: 'new' | 'home'
  onSelectHost: (hostId: string) => void
  onSelectKind: (kind: 'project' | 'bot') => void
  onQueryChange: (q: string) => void
  onPickProject: (project: MobileDispatchTargetProject) => void
  onSelectBot: (botId: string) => void
  onBotChatModeChange: (mode: 'new' | 'home') => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  const needle = props.query.trim().toLowerCase()
  const filteredBots = useMemo(() => {
    const bots = props.selectedHost?.bots ?? []
    return needle ? bots.filter((b) => b.name.toLowerCase().includes(needle)) : bots
  }, [needle, props.selectedHost])

  return (
    <View style={styles.step2}>
      <View style={styles.toolbar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={styles.seg}>
            {props.visibleHosts.map((host) => {
              const active = props.selectedHost?.id === host.id
              return (
                <Pressable
                  key={host.id}
                  style={[styles.segItem, active && styles.segOn]}
                  onPress={() => props.onSelectHost(host.id)}
                >
                  <View
                    style={[
                      styles.dot,
                      { backgroundColor: host.connected ? colors.agentDone : colors.textMuted }
                    ]}
                  />
                  <Text style={[styles.segText, active && styles.segTextOn]}>
                    {host.label} {host.projects.length}
                  </Text>
                </Pressable>
              )
            })}
          </View>
        </ScrollView>
        <View style={styles.seg}>
          <Pressable
            style={[styles.segItem, props.kind === 'project' && styles.segOn]}
            onPress={() => props.onSelectKind('project')}
          >
            <Text style={[styles.segText, props.kind === 'project' && styles.segTextOn]}>
              {t('dispatch.targetProjectShort', 'Project')}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.segItem, props.kind === 'bot' && styles.segOn]}
            onPress={() => props.onSelectKind('bot')}
          >
            <Text style={[styles.segText, props.kind === 'bot' && styles.segTextOn]}>
              {t('dispatch.targetBotCountShort', 'Bot ({{count}})', {
                count: props.selectedHost?.bots.length ?? 0
              })}
            </Text>
          </Pressable>
        </View>
      </View>
      <MobileSearchField
        value={props.query}
        onChangeText={props.onQueryChange}
        placeholder={t('dispatch.searchDirectoryPlaceholder', 'Filter directory…')}
      />
      <ScrollView style={styles.treeList} keyboardShouldPersistTaps="handled">
        {!props.selectedHost ? (
          <Text style={styles.empty}>{t('dispatch.noProjects', 'No projects mounted')}</Text>
        ) : props.kind === 'project' ? (
          <MobileDispatchProjectTree
            host={props.selectedHost}
            query={props.query}
            onSelectProject={props.onPickProject}
          />
        ) : filteredBots.length === 0 ? (
          <Text style={styles.empty}>
            {t('dispatch.noBotsOnHost', 'No bots available on this host yet.')}
          </Text>
        ) : (
          filteredBots.map((bot) => {
            const active = bot.id === props.selectedBotId
            return (
              <Pressable
                key={`${props.selectedHost!.id}:${bot.id}`}
                style={[styles.botRow, active && styles.botRowOn]}
                onPress={() => props.onSelectBot(bot.id)}
              >
                <Bot size={15} color={colors.textMuted} />
                <Text style={styles.botTitle} numberOfLines={1}>
                  {bot.name}
                </Text>
                {active ? <Check size={14} color={colors.textPrimary} /> : null}
              </Pressable>
            )
          })
        )}
      </ScrollView>
      {props.kind === 'bot' ? (
        <View style={styles.toolbar}>
          <Text style={styles.segText}>对话方式</Text>
          <View style={styles.seg}>
            <Pressable
              style={[styles.segItem, props.botChatMode === 'new' && styles.segOn]}
              onPress={() => props.onBotChatModeChange('new')}
            >
              <Text style={[styles.segText, props.botChatMode === 'new' && styles.segTextOn]}>
                新开独立子对话
              </Text>
            </Pressable>
            <Pressable
              style={[styles.segItem, props.botChatMode === 'home' && styles.segOn]}
              onPress={() => props.onBotChatModeChange('home')}
            >
              <Text style={[styles.segText, props.botChatMode === 'home' && styles.segTextOn]}>
                绑定主窗口
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  step2: { gap: 8 },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  seg: {
    flexDirection: 'row',
    borderRadius: 7,
    backgroundColor: colors.translucentFill,
    padding: 2
  },
  segItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 5
  },
  segOn: { backgroundColor: colors.bgBase },
  dot: { width: 6, height: 6, borderRadius: 3 },
  segText: { fontSize: 11, fontWeight: '500', color: colors.textMuted },
  segTextOn: { color: colors.textPrimary, fontWeight: '600' },
  treeList: {
    maxHeight: 280,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    paddingVertical: 4
  },
  botRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 7
  },
  botRowOn: { backgroundColor: colors.translucentFill },
  botTitle: { flex: 1, fontSize: 13, fontWeight: '500', color: colors.textPrimary },
  empty: { paddingVertical: 24, textAlign: 'center', fontSize: 12, color: colors.textMuted }
}))
