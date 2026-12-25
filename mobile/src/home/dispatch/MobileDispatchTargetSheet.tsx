import { useMemo, useState } from 'react'
import { Bot } from 'lucide-react-native'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { MobileSearchField } from '../../components/controls/MobileSearchField'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { MobileDispatchProjectTree } from './MobileDispatchProjectTree'
import type {
  MobileDispatchPlatform,
  MobileDispatchTargetBot,
  MobileDispatchTargetHost,
  MobileDispatchTargetProject,
  MobileDispatchTargetsResult,
  MobileDispatchTargetWorktree
} from './use-mobile-dispatch-targets'

export type MobilePickedTarget =
  | {
      kind: 'project'
      host: MobileDispatchTargetHost
      project: MobileDispatchTargetProject
      worktree: MobileDispatchTargetWorktree
    }
  | { kind: 'bot'; host: MobileDispatchTargetHost; bot: MobileDispatchTargetBot }

function platformBucketHosts(
  targets: MobileDispatchTargetsResult,
  platform: MobileDispatchPlatform
): MobileDispatchTargetHost[] {
  if (platform === 'win') {
    return targets.winHosts
  }
  if (platform === 'mac') {
    return targets.macHosts
  }
  return targets.otherHosts
}

export function MobileDispatchTargetSheet(props: {
  visible: boolean
  targets: MobileDispatchTargetsResult
  initialHostId?: string
  title?: string
  showApplyMode?: boolean
  onPick: (target: MobilePickedTarget, applyMode: 'replace' | 'add') => void
  onClose: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const defaultHost =
    props.targets.hosts.find((h) => h.id === props.initialHostId) ??
    props.targets.winHosts[0] ??
    props.targets.macHosts[0] ??
    props.targets.hosts[0]
  const [platform, setPlatform] = useState<MobileDispatchPlatform>(defaultHost?.platform ?? 'win')
  const [hostId, setHostId] = useState<string>(defaultHost?.id ?? '')
  const [kind, setKind] = useState<'project' | 'bot'>('project')
  const [query, setQuery] = useState('')
  const [applyMode, setApplyMode] = useState<'replace' | 'add'>('replace')

  const bucketHosts = platformBucketHosts(props.targets, platform)
  const selectedHost =
    bucketHosts.find((h) => h.id === hostId) ?? bucketHosts[0] ?? props.targets.hosts[0] ?? null

  const winCount = useMemo(
    () => props.targets.winHosts.reduce((sum, h) => sum + h.projects.length, 0),
    [props.targets.winHosts]
  )
  const macCount = useMemo(
    () => props.targets.macHosts.reduce((sum, h) => sum + h.projects.length, 0),
    [props.targets.macHosts]
  )
  const otherCount = useMemo(
    () => props.targets.otherHosts.reduce((sum, h) => sum + h.projects.length, 0),
    [props.targets.otherHosts]
  )

  const needle = query.trim().toLowerCase()
  const filteredBots = useMemo(() => {
    const bots = selectedHost?.bots ?? []
    return needle ? bots.filter((b) => b.name.toLowerCase().includes(needle)) : bots
  }, [needle, selectedHost])

  const handleClose = () => {
    setQuery('')
    props.onClose()
  }

  const pickPlatform = (next: MobileDispatchPlatform) => {
    setPlatform(next)
    const first = platformBucketHosts(props.targets, next)[0]
    setHostId(first?.id ?? '')
  }

  const dotColor = (online: boolean) => (online ? colors.statusGreen : colors.textMuted)

  return (
    <BottomDrawer visible={props.visible} onClose={handleClose}>
      <SheetHeader title={props.title ?? t('dispatch.pickTargetTitle', 'Choose target')} />
      <View style={styles.body}>
        <View style={styles.segRow}>
          {props.targets.winHosts.length > 0 ? (
            <Pressable
              style={[styles.segBtn, platform === 'win' && styles.segOn]}
              onPress={() => pickPlatform('win')}
            >
              <View
                style={[
                  styles.dot,
                  { backgroundColor: dotColor(props.targets.winHealth === 'healthy') }
                ]}
              />
              <Text style={[styles.segText, platform === 'win' && styles.segTextOn]}>
                {t('dispatch.platformWin', 'Win')} {winCount}
              </Text>
            </Pressable>
          ) : null}
          {props.targets.macHosts.length > 0 ? (
            <Pressable
              style={[styles.segBtn, platform === 'mac' && styles.segOn]}
              onPress={() => pickPlatform('mac')}
            >
              <View
                style={[
                  styles.dot,
                  { backgroundColor: dotColor(props.targets.macHealth === 'healthy') }
                ]}
              />
              <Text style={[styles.segText, platform === 'mac' && styles.segTextOn]}>
                {t('dispatch.platformMac', 'Mac')} {macCount}
              </Text>
            </Pressable>
          ) : null}
          {props.targets.otherHosts.length > 0 ? (
            <Pressable
              style={[styles.segBtn, platform === 'other' && styles.segOn]}
              onPress={() => pickPlatform('other')}
            >
              <View
                style={[
                  styles.dot,
                  {
                    backgroundColor: dotColor(props.targets.otherHosts.some((h) => h.connected))
                  }
                ]}
              />
              <Text style={[styles.segText, platform === 'other' && styles.segTextOn]}>
                {t('dispatch.platformOther', 'Other')} {otherCount}
              </Text>
            </Pressable>
          ) : null}
        </View>

        {bucketHosts.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={styles.subHostRow}>
              {bucketHosts.map((host) => (
                <Pressable
                  key={host.id}
                  style={[styles.subHostPill, selectedHost?.id === host.id && styles.segOn]}
                  onPress={() => setHostId(host.id)}
                >
                  <View style={[styles.dot, { backgroundColor: dotColor(host.connected) }]} />
                  <Text
                    style={[styles.modeText, selectedHost?.id === host.id && styles.segTextOn]}
                    numberOfLines={1}
                  >
                    {host.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        ) : null}

        <View style={styles.segRow}>
          <Pressable
            style={[styles.segBtn, kind === 'project' && styles.segOn]}
            onPress={() => setKind('project')}
          >
            <Text style={[styles.segText, kind === 'project' && styles.segTextOn]}>
              {t('dispatch.targetProjectDirsCount', 'Projects ({{count}})', {
                count: selectedHost?.projects.length ?? 0
              })}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.segBtn, kind === 'bot' && styles.segOn]}
            onPress={() => setKind('bot')}
          >
            <Text style={[styles.segText, kind === 'bot' && styles.segTextOn]}>
              {t('dispatch.targetBotsCount', 'Orca Bot ({{count}})', {
                count: selectedHost?.bots.length ?? 0
              })}
            </Text>
          </Pressable>
        </View>

        {props.showApplyMode ? (
          <View style={styles.segRow}>
            <Pressable
              style={[styles.modeBtn, applyMode === 'replace' && styles.modeOn]}
              onPress={() => setApplyMode('replace')}
            >
              <Text style={[styles.modeText, applyMode === 'replace' && styles.segTextOn]}>
                {t('dispatch.replaceBinding', 'Replace')}
              </Text>
            </Pressable>
            <Pressable
              style={[styles.modeBtn, applyMode === 'add' && styles.modeOn]}
              onPress={() => setApplyMode('add')}
            >
              <Text style={[styles.modeText, applyMode === 'add' && styles.segTextOn]}>
                {t('dispatch.addWindow', 'Attach another')}
              </Text>
            </Pressable>
          </View>
        ) : null}

        <MobileSearchField
          value={query}
          onChangeText={setQuery}
          placeholder={t('dispatch.searchTargetPlaceholder', 'Search host, project, or bot…')}
        />

        <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
          {!selectedHost ? (
            <Text style={styles.empty}>{t('dispatch.noProjects', 'No projects mounted')}</Text>
          ) : kind === 'project' ? (
            <MobileDispatchProjectTree
              host={selectedHost}
              query={query}
              onSelectProject={(project) => {
                setQuery('')
                props.onPick(
                  {
                    kind: 'project',
                    host: selectedHost,
                    project,
                    worktree: project.primaryWorktree
                  },
                  applyMode
                )
              }}
            />
          ) : filteredBots.length === 0 ? (
            <Text style={styles.empty}>
              {t('dispatch.noBotsOnHost', 'No bots available on this host yet.')}
            </Text>
          ) : (
            <View style={styles.botList}>
              {filteredBots.map((bot) => (
                <Pressable
                  key={`${selectedHost.id}:${bot.id}`}
                  style={styles.botRow}
                  onPress={() => {
                    setQuery('')
                    props.onPick({ kind: 'bot', host: selectedHost, bot }, applyMode)
                  }}
                >
                  <Bot size={16} color={colors.textMuted} />
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {bot.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </ScrollView>
      </View>
    </BottomDrawer>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  body: { paddingHorizontal: 14, paddingBottom: 20, gap: 10 },
  segRow: { flexDirection: 'row', gap: 6 },
  segBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 7,
    borderRadius: 8,
    backgroundColor: colors.translucentFill
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  subHostRow: { flexDirection: 'row', gap: 6 },
  subHostPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: colors.translucentFill
  },
  modeBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPanel
  },
  segOn: { backgroundColor: colors.textPrimary },
  modeOn: { backgroundColor: colors.textPrimary, borderColor: colors.textPrimary },
  segText: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
  modeText: { fontSize: 12, fontWeight: '500', color: colors.textMuted },
  segTextOn: { color: colors.bgBase },
  list: { maxHeight: 360 },
  botList: { gap: 4 },
  botRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.bgPanel,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  rowTitle: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  empty: { paddingVertical: 24, textAlign: 'center', fontSize: 12, color: colors.textMuted }
}))
