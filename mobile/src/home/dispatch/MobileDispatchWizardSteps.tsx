import { BookOpen, Check, RotateCw, Trash2 } from 'lucide-react-native'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import {
  DISPATCH_AGENTS,
  formatCleanBranchName,
  type DispatchNotebook
} from '../../../../src/shared/dispatch/dispatch-model'
import {
  aggregateProjectWindows,
  type AggregatedProjectWindow
} from '../../../../src/shared/dispatch/dispatch-gemini-hub'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { mobileDispatchStatusDotColor } from './MobileDispatchTaskList'
import { removeMobileDispatchNotebook } from './mobile-dispatch-store'
import type {
  MobileDispatchTargetHost,
  MobileDispatchTargetProject,
  MobileDispatchTargetWindow
} from './use-mobile-dispatch-targets'

export type MobileGeminiBindMode = 'notebook' | 'current' | 'blank'
export type MobileWindowMode = 'new' | 'existing'

export function MobileWizardStepGemini(props: {
  geminiMode: MobileGeminiBindMode
  notebooks: DispatchNotebook[]
  selectedNotebookId: string | undefined
  scanning: boolean
  scanResult: string | null
  name: string
  onGeminiModeChange: (mode: MobileGeminiBindMode) => void
  onSelectNotebook: (id: string) => void
  onScan: () => void
  onNameChange: (name: string) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)

  return (
    <View style={styles.col}>
      <View style={styles.toolbar}>
        <View style={styles.seg}>
          {(
            [
              ['notebook', t('dispatch.geminiModeNotebook', 'Notebook')],
              ['current', t('dispatch.geminiModeCurrent', 'Current page')],
              ['blank', t('dispatch.geminiModeBlank', 'Blank chat')]
            ] as const
          ).map(([key, label]) => {
            const on = props.geminiMode === key
            return (
              <Pressable
                key={key}
                style={[styles.segItem, on && styles.segOn]}
                onPress={() => props.onGeminiModeChange(key)}
              >
                <Text style={[styles.segText, on && styles.segTextOn]}>{label}</Text>
              </Pressable>
            )
          })}
        </View>
        <Pressable disabled={props.scanning} style={styles.syncBtn} onPress={props.onScan}>
          <RotateCw size={12} color={colors.textMuted} />
          <Text style={styles.syncText}>
            {props.scanResult ?? t('dispatch.syncNotebooks', 'Sync notebooks')}
          </Text>
        </Pressable>
      </View>

      {props.geminiMode === 'notebook' ? (
        <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
          {props.notebooks.length === 0 ? (
            <Text style={styles.empty}>
              {t(
                'dispatch.noNotebooksHint',
                'No notebooks detected yet. Open Gemini and click Sync notebooks.'
              )}
            </Text>
          ) : (
            props.notebooks.map((nb) => {
              const active = nb.id === props.selectedNotebookId
              return (
                <Pressable
                  key={nb.id}
                  style={[styles.row, active && styles.rowOn]}
                  onPress={() => props.onSelectNotebook(nb.id)}
                >
                  <BookOpen size={14} color={colors.textMuted} />
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {nb.name}
                  </Text>
                  <Pressable hitSlop={8} onPress={() => removeMobileDispatchNotebook(nb.id)}>
                    <Trash2 size={13} color={colors.textMuted} />
                  </Pressable>
                  {active ? <Check size={14} color={colors.textPrimary} /> : null}
                </Pressable>
              )
            })
          )}
        </ScrollView>
      ) : null}

      <TextInput
        value={props.name}
        onChangeText={props.onNameChange}
        placeholder={t('dispatch.taskNamePlaceholderShort', 'Task name (optional)')}
        placeholderTextColor={colors.textMuted}
        style={styles.input}
      />
    </View>
  )
}

export function MobileWizardStepWindow(props: {
  host: MobileDispatchTargetHost | undefined
  project: MobileDispatchTargetProject | undefined
  winMode: MobileWindowMode
  selectedWindowId: string
  selectedWorktreeId: string
  selectedAgent: string
  onWinModeChange: (mode: MobileWindowMode) => void
  onSelectWindow: (item: AggregatedProjectWindow<MobileDispatchTargetWindow>) => void
  onSelectWorktree: (worktreeId: string) => void
  onSelectAgent: (agentId: string) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const openWindows = props.project ? aggregateProjectWindows(props.project.worktrees) : []

  return (
    <View style={styles.col}>
      <View style={styles.toolbar}>
        <View style={styles.seg}>
          <Pressable
            style={[styles.segItem, props.winMode === 'existing' && styles.segOn]}
            onPress={() => props.onWinModeChange('existing')}
          >
            <Text style={[styles.segText, props.winMode === 'existing' && styles.segTextOn]}>
              {t('dispatch.existingWindowsCount', 'Existing ({{count}})', {
                count: openWindows.length
              })}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.segItem, props.winMode === 'new' && styles.segOn]}
            onPress={() => props.onWinModeChange('new')}
          >
            <Text style={[styles.segText, props.winMode === 'new' && styles.segTextOn]}>
              {t('dispatch.windowModeNew', 'New window')}
            </Text>
          </Pressable>
        </View>
        {props.host && props.project ? (
          <Text style={styles.pathText} numberOfLines={1}>
            {props.host.label} / {props.project.repoName}
          </Text>
        ) : null}
      </View>

      <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
        {props.winMode === 'existing' ? (
          openWindows.length === 0 ? (
            <Text style={styles.empty}>
              {t(
                'dispatch.noOpenWindows',
                'No open windows in this project. Switch back to New window.'
              )}
            </Text>
          ) : (
            openWindows.map((item) => {
              const active =
                item.window.id === props.selectedWindowId ||
                item.window.paneKey === props.selectedWindowId
              return (
                <Pressable
                  key={item.window.paneKey}
                  style={[styles.row, active && styles.rowOn]}
                  onPress={() => props.onSelectWindow(item)}
                >
                  <View
                    style={[
                      styles.dot,
                      {
                        backgroundColor: mobileDispatchStatusDotColor(item.window.status, colors)
                      }
                    ]}
                  />
                  <View style={styles.rowTextCol}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {item.window.title}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {item.worktreeLabel} · {item.window.agent}
                    </Text>
                  </View>
                  {active ? <Check size={14} color={colors.textPrimary} /> : null}
                </Pressable>
              )
            })
          )
        ) : (
          DISPATCH_AGENTS.map((agent) => {
            const active = agent.id === props.selectedAgent
            return (
              <Pressable
                key={agent.id}
                style={[styles.row, active && styles.rowOn]}
                onPress={() => props.onSelectAgent(agent.id)}
              >
                <Text style={styles.rowTitle}>{agent.label}</Text>
                {active ? <Check size={14} color={colors.textPrimary} /> : null}
              </Pressable>
            )
          })
        )}
      </ScrollView>

      {props.winMode === 'new' && props.project && props.project.worktrees.length > 1 ? (
        <View style={styles.wtRow}>
          <Text style={styles.wtLabel}>{t('dispatch.worktreeLabel', 'Workspace:')}</Text>
          {props.project.worktrees.map((wt) => {
            const label = formatCleanBranchName(wt.branch) || wt.name
            const active = wt.id === props.selectedWorktreeId
            return (
              <Pressable
                key={wt.id}
                style={[styles.wtPill, active && styles.wtPillOn]}
                onPress={() => props.onSelectWorktree(wt.id)}
              >
                <Text style={[styles.wtText, active && styles.wtTextOn]}>{label}</Text>
              </Pressable>
            )
          })}
        </View>
      ) : null}
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  col: { gap: 10 },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  seg: {
    flexDirection: 'row',
    borderRadius: 7,
    backgroundColor: colors.translucentFill,
    padding: 2
  },
  segItem: { paddingHorizontal: 8, paddingVertical: 5, borderRadius: 5 },
  segOn: { backgroundColor: colors.bgBase },
  segText: { fontSize: 11, fontWeight: '500', color: colors.textMuted },
  segTextOn: { color: colors.textPrimary, fontWeight: '600' },
  syncBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 4
  },
  syncText: { fontSize: 11, color: colors.textMuted, fontWeight: '500' },
  pathText: { flex: 1, textAlign: 'right', fontSize: 11, color: colors.textMuted },
  list: {
    maxHeight: 230,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 7
  },
  rowOn: { backgroundColor: colors.translucentFill },
  dot: { width: 6, height: 6, borderRadius: 3 },
  rowTextCol: { flex: 1, gap: 1 },
  rowTitle: { flex: 1, fontSize: 13, fontWeight: '500', color: colors.textPrimary },
  rowSub: { fontSize: 11, color: colors.textMuted },
  empty: { paddingVertical: 24, textAlign: 'center', fontSize: 12, color: colors.textMuted },
  input: {
    height: 36,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgBase,
    paddingHorizontal: 10,
    fontSize: 13,
    color: colors.textPrimary
  },
  wtRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  wtLabel: { fontSize: 11, color: colors.textMuted },
  wtPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle
  },
  wtPillOn: { borderColor: colors.textPrimary, backgroundColor: colors.translucentFill },
  wtText: { fontSize: 11, color: colors.textMuted },
  wtTextOn: { color: colors.textPrimary, fontWeight: '600' }
}))
