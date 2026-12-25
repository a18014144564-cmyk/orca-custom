import { useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { Bot, FolderGit2 } from 'lucide-react-native'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { MobileSearchField } from '../../components/controls/MobileSearchField'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type {
  MobileDispatchTargetBot,
  MobileDispatchTargetHost,
  MobileDispatchTargetWorktree
} from './use-mobile-dispatch-targets'

export type MobilePickedTarget =
  | { kind: 'project'; host: MobileDispatchTargetHost; worktree: MobileDispatchTargetWorktree }
  | { kind: 'bot'; host: MobileDispatchTargetHost; bot: MobileDispatchTargetBot }

export function MobileDispatchTargetSheet(props: {
  visible: boolean
  hosts: readonly MobileDispatchTargetHost[]
  title?: string
  showApplyMode?: boolean
  onPick: (target: MobilePickedTarget, applyMode: 'replace' | 'add') => void
  onClose: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const [kind, setKind] = useState<'project' | 'bot'>('project')
  const [query, setQuery] = useState('')
  const [applyMode, setApplyMode] = useState<'replace' | 'add'>('replace')

  const needle = query.trim().toLowerCase()

  const groupedProjects = useMemo(() => {
    const out: { host: MobileDispatchTargetHost; worktrees: MobileDispatchTargetWorktree[] }[] = []
    for (const host of props.hosts) {
      const worktrees = host.worktrees.filter((wt) => {
        if (!needle) {
          return true
        }
        return (
          host.label.toLowerCase().includes(needle) ||
          wt.repoName.toLowerCase().includes(needle) ||
          wt.name.toLowerCase().includes(needle) ||
          (wt.branch ?? '').toLowerCase().includes(needle)
        )
      })
      if (worktrees.length > 0) {
        out.push({ host, worktrees })
      }
    }
    return out
  }, [needle, props.hosts])

  const groupedBots = useMemo(() => {
    const out: { host: MobileDispatchTargetHost; bots: MobileDispatchTargetBot[] }[] = []
    for (const host of props.hosts) {
      const bots = host.bots.filter(
        (b) =>
          !needle ||
          host.label.toLowerCase().includes(needle) ||
          b.name.toLowerCase().includes(needle)
      )
      if (bots.length > 0) {
        out.push({ host, bots })
      }
    }
    return out
  }, [needle, props.hosts])

  const handleClose = () => {
    setQuery('')
    props.onClose()
  }

  return (
    <BottomDrawer visible={props.visible} onClose={handleClose}>
      <SheetHeader title={props.title ?? t('dispatch.pickTargetTitle', 'Choose target')} />
      <View style={styles.body}>
        <View style={styles.segRow}>
          <Pressable
            style={[styles.segBtn, kind === 'project' && styles.segOn]}
            onPress={() => setKind('project')}
          >
            <Text style={[styles.segText, kind === 'project' && styles.segTextOn]}>
              {t('dispatch.targetProject', 'Project window')}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.segBtn, kind === 'bot' && styles.segOn]}
            onPress={() => setKind('bot')}
          >
            <Text style={[styles.segText, kind === 'bot' && styles.segTextOn]}>
              {t('dispatch.targetBot', 'Orca Bot')}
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
          {kind === 'project' ? (
            groupedProjects.length === 0 ? (
              <Text style={styles.empty}>{t('dispatch.noProjects', 'No projects mounted')}</Text>
            ) : (
              groupedProjects.map(({ host, worktrees }) => (
                <View key={host.id} style={styles.group}>
                  <Text style={styles.groupTitle}>{host.label}</Text>
                  {worktrees.map((wt) => (
                    <Pressable
                      key={`${host.id}:${wt.id}`}
                      style={styles.row}
                      onPress={() => {
                        setQuery('')
                        props.onPick({ kind: 'project', host, worktree: wt }, applyMode)
                      }}
                    >
                      <FolderGit2 size={16} color={colors.textMuted} />
                      <View style={styles.rowText}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {wt.branch ? `${wt.repoName} (${wt.branch})` : wt.repoName}
                        </Text>
                        <Text style={styles.rowSub} numberOfLines={1}>
                          {wt.windows.length > 0
                            ? t('dispatch.openWindowsCount', '{{count}} open window(s)', {
                                count: wt.windows.length
                              })
                            : wt.name}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              ))
            )
          ) : groupedBots.length === 0 ? (
            <Text style={styles.empty}>
              {t('dispatch.noBotsOnHost', 'No bots available on this host yet.')}
            </Text>
          ) : (
            groupedBots.map(({ host, bots }) => (
              <View key={host.id} style={styles.group}>
                <Text style={styles.groupTitle}>{host.label}</Text>
                {bots.map((bot) => (
                  <Pressable
                    key={`${host.id}:${bot.id}`}
                    style={styles.row}
                    onPress={() => {
                      setQuery('')
                      props.onPick({ kind: 'bot', host, bot }, applyMode)
                    }}
                  >
                    <Bot size={16} color={colors.textMuted} />
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {bot.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ))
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
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: 8,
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
  group: { marginTop: 6, gap: 4 },
  groupTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textMuted,
    paddingHorizontal: 4,
    paddingVertical: 2
  },
  row: {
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
  rowText: { flex: 1, gap: 1 },
  rowTitle: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  rowSub: { fontSize: 11, color: colors.textMuted },
  empty: { paddingVertical: 24, textAlign: 'center', fontSize: 12, color: colors.textMuted }
}))
