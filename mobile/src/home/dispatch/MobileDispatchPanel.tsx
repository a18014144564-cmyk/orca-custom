import {
  ArrowLeftRight,
  ChevronRight,
  ExternalLink,
  MessageSquare,
  Plus,
  RefreshCw,
  Send
} from 'lucide-react-native'
import { useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { PickerModal, type PickerOption } from '../../components/sheets/PickerModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import {
  dispatchStatusLabel,
  type DispatchNotebook,
  type DispatchTask,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import type { MobileDispatchTargetsResult } from './use-mobile-dispatch-targets'
import { MobileDispatchTargetSheet, type MobilePickedTarget } from './MobileDispatchTargetSheet'
import { mobileDispatchPanelStyles as baseStyles } from './mobile-dispatch-styles'
import { mobileDispatchPanelExtraStyles as extraStyles } from './mobile-dispatch-tab-styles'
import { buildMobileWindowFromPicked } from './mobile-dispatch-window-builder'
import {
  buildMobileGeminiOptions,
  buildMobileWindowOptions,
  MOBILE_DISPATCH_RESCAN_OPTION,
  resolveMobileGeminiBinding
} from './mobile-dispatch-options'

type Props = {
  targets: MobileDispatchTargetsResult
  notebooks: DispatchNotebook[]
  activeTask: DispatchTask | null
  activeWindowLabel?: string
  creating: boolean
  prompt: string
  suggestedAction: 'send-bound' | 'new-tab' | null
  busy: boolean
  notice: { tone: 'ok' | 'warn'; text: string } | null
  bottomInset: number
  getCurrentGemini: () => { url: string; title: string } | undefined
  onRescanNotebooks: () => void
  onPromptChange: (value: string) => void
  onCancelCreate: () => void
  onCreateTask: (payload: {
    title: string
    geminiUrl: string
    geminiTitle: string
    notebookId?: string
    notebookName?: string
    activateNotebookName?: string
    initialWindow: DispatchWindowRef | null
  }) => void
  onSelectWindowIndex: (index: number) => void
  onReplaceOrAddWindow: (mode: 'replace' | 'add', win: DispatchWindowRef) => void
  onFocusWindow: (win: DispatchWindowRef) => void
  onReturnToGemini: (task: DispatchTask, win: DispatchWindowRef) => void
  onDispatch: (mode: 'send-bound' | 'new-tab') => void
}

export function MobileDispatchPanel(props: Props) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(baseStyles)
  const rowStyles = useThemedStyles(extraStyles)

  const [geminiChoice, setGeminiChoice] = useState<string>(
    props.notebooks[0] ? `nb:${props.notebooks[0].id}` : 'current'
  )
  const [pickedOverride, setPickedOverride] = useState<MobilePickedTarget | null>(null)
  const [windowChoice, setWindowChoice] = useState<string>('new:antigravity')
  const [geminiPickerOpen, setGeminiPickerOpen] = useState(false)
  const [targetSheetOpen, setTargetSheetOpen] = useState(false)
  const [windowPickerOpen, setWindowPickerOpen] = useState(false)
  const [switchSheetOpen, setSwitchSheetOpen] = useState(false)

  const defaultPicked = useMemo<MobilePickedTarget | null>(() => {
    const firstHost =
      props.targets.hosts.find((h) => h.projects.length > 0) ?? props.targets.hosts[0]
    const firstProj = firstHost?.projects[0]
    if (firstHost && firstProj) {
      return {
        kind: 'project',
        host: firstHost,
        project: firstProj,
        worktree: firstProj.primaryWorktree
      }
    }
    return firstHost?.bots[0] ? { kind: 'bot', host: firstHost, bot: firstHost.bots[0] } : null
  }, [props.targets])

  const picked = pickedOverride ?? defaultPicked

  const geminiOptions = useMemo<PickerOption<string>[]>(
    () =>
      buildMobileGeminiOptions({
        notebooks: props.notebooks,
        scanLabel: t('dispatch.scanNotebooksAction', '↻ Scan notebooks from Gemini'),
        autoOpenLabel: t('dispatch.notebookAutoOpen', 'Auto open'),
        currentPageLabel: t('dispatch.geminiCurrentPage', 'Current Gemini page'),
        blankChatLabel: t('dispatch.geminiBlankChat', 'New blank chat')
      }),
    [props.notebooks, t]
  )

  const windowOptions = useMemo<PickerOption<string>[]>(
    () =>
      buildMobileWindowOptions({
        picked,
        newWindowSection: t('dispatch.windowModeNew', 'New window'),
        existingWindowSection: t('dispatch.windowModeExisting', 'Existing window'),
        newAgentLabel: (agent) => t('dispatch.newAgentWindow', 'New {{agent}}', { agent })
      }),
    [picked, t]
  )

  const activeTask = props.activeTask
  const activeWindow = activeTask
    ? (activeTask.windows[activeTask.activeWindowIndex] ?? activeTask.windows[0] ?? null)
    : null

  const selectedGeminiLabel =
    geminiOptions.find((o) => o.value === geminiChoice && o.value !== MOBILE_DISPATCH_RESCAN_OPTION)
      ?.label ?? t('dispatch.geminiCurrentPage', 'Current Gemini page')

  const selectedTargetLabel = !picked
    ? t('dispatch.noProjects', 'No projects mounted')
    : picked.kind === 'bot'
      ? `${picked.host.label} · Bot ${picked.bot.name}`
      : `${picked.host.label} · ${picked.project.repoName}`

  const selectedWindowLabel =
    picked?.kind === 'bot'
      ? picked.bot.name
      : (windowOptions.find((o) => o.value === windowChoice)?.label ?? 'New Antigravity')

  const buildWin = (target: MobilePickedTarget, choice: string) =>
    buildMobileWindowFromPicked(target, choice, (host, name) =>
      t('dispatch.botWindowLabel', '{{host}} · Bot {{name}}', { host, name })
    )

  const submitCreate = () => {
    const binding = resolveMobileGeminiBinding({
      geminiChoice,
      notebooks: props.notebooks,
      current: props.getCurrentGemini()
    })
    const initialWindow = picked ? buildWin(picked, windowChoice) : null
    props.onCreateTask({
      title:
        binding.notebookName ||
        initialWindow?.repoName ||
        initialWindow?.botName ||
        t('dispatch.title', 'Dispatch'),
      geminiUrl: binding.geminiUrl,
      geminiTitle: binding.geminiTitle,
      notebookId: binding.notebookId,
      notebookName: binding.notebookName,
      activateNotebookName: binding.activateNotebookName,
      initialWindow
    })
  }

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={[styles.content, { paddingBottom: props.bottomInset + 24 }]}
      keyboardShouldPersistTaps="handled"
    >
      {props.notice ? (
        <View style={[styles.notice, props.notice.tone === 'warn' && styles.noticeWarn]}>
          <Text style={styles.noticeText}>{props.notice.text}</Text>
        </View>
      ) : null}

      {props.creating || !activeTask ? (
        <View style={styles.section}>
          <View style={rowStyles.cardHeader}>
            <Text style={styles.sectionTitle}>{t('dispatch.createAndBind', 'New & bind')}</Text>
            <Pressable style={rowStyles.switchBtn} onPress={props.onRescanNotebooks}>
              <RefreshCw size={12} color={colors.textPrimary} />
              <Text style={rowStyles.switchBtnText}>
                {t('dispatch.scanNotebooks', 'Scan notebooks')}
              </Text>
            </Pressable>
          </View>
          <View style={rowStyles.formCard}>
            <Pressable style={rowStyles.formRow} onPress={() => setGeminiPickerOpen(true)}>
              <Text style={rowStyles.rowKey}>{t('dispatch.rowGemini', 'Gemini')}</Text>
              <View style={rowStyles.rowRight}>
                <Text style={rowStyles.rowVal} numberOfLines={1}>
                  {selectedGeminiLabel}
                </Text>
                <ChevronRight size={15} color={colors.textMuted} />
              </View>
            </Pressable>
            <View style={rowStyles.divider} />
            <Pressable style={rowStyles.formRow} onPress={() => setTargetSheetOpen(true)}>
              <Text style={rowStyles.rowKey}>{t('dispatch.rowTarget', 'Send to')}</Text>
              <View style={rowStyles.rowRight}>
                <Text style={rowStyles.rowVal} numberOfLines={1}>
                  {selectedTargetLabel}
                </Text>
                <ChevronRight size={15} color={colors.textMuted} />
              </View>
            </Pressable>
            <View style={rowStyles.divider} />
            <Pressable
              style={rowStyles.formRow}
              disabled={picked?.kind === 'bot'}
              onPress={() => setWindowPickerOpen(true)}
            >
              <Text style={rowStyles.rowKey}>{t('dispatch.rowWindow', 'Window')}</Text>
              <View style={rowStyles.rowRight}>
                <Text style={rowStyles.rowVal} numberOfLines={1}>
                  {selectedWindowLabel}
                </Text>
                {picked?.kind !== 'bot' ? (
                  <ChevronRight size={15} color={colors.textMuted} />
                ) : null}
              </View>
            </Pressable>
          </View>
          <View style={styles.row}>
            {activeTask ? (
              <Pressable style={styles.outlineBtn} onPress={props.onCancelCreate}>
                <Text style={styles.outlineBtnText}>{t('common.cancel', 'Cancel')}</Text>
              </Pressable>
            ) : null}
            <Pressable style={styles.primaryBtn} onPress={submitCreate}>
              <Text style={styles.primaryBtnText}>
                {t('dispatch.createSubmit', 'Create & bind')}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.section}>
          <View style={styles.card}>
            <View style={rowStyles.cardHeader}>
              <Text style={styles.label}>{t('dispatch.boundWindow', 'Bound window')}</Text>
              <Pressable style={rowStyles.switchBtn} onPress={() => setSwitchSheetOpen(true)}>
                <ArrowLeftRight size={12} color={colors.textPrimary} />
                <Text style={rowStyles.switchBtnText}>
                  {t('dispatch.switchOrAddShort', 'Switch / Add')}
                </Text>
              </Pressable>
            </View>
            {activeTask.windows.length > 1 ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={rowStyles.tabRow}>
                  {activeTask.windows.map((w, idx) => (
                    <Pressable
                      key={w.id}
                      style={[styles.pill, idx === activeTask.activeWindowIndex && styles.segOn]}
                      onPress={() => props.onSelectWindowIndex(idx)}
                    >
                      <Text
                        style={[
                          styles.segText,
                          idx === activeTask.activeWindowIndex && styles.segTextOn
                        ]}
                      >
                        {idx === 0
                          ? t('dispatch.mainWindow', 'Main')
                          : t('dispatch.subTab', 'Tab {{index}}', { index: idx + 1 })}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </ScrollView>
            ) : null}
            {activeWindow ? (
              <>
                <Text style={styles.boundTitle} numberOfLines={2}>
                  {props.activeWindowLabel ?? activeWindow.label} ·{' '}
                  {dispatchStatusLabel(activeWindow.status)}
                </Text>
                <View style={styles.row}>
                  <Pressable
                    style={styles.outlineBtn}
                    onPress={() => props.onFocusWindow(activeWindow)}
                  >
                    <ExternalLink size={14} color={colors.textPrimary} />
                    <Text style={styles.outlineBtnText}>
                      {t('dispatch.viewWindow', 'Open window')}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={styles.outlineBtn}
                    onPress={() => props.onReturnToGemini(activeTask, activeWindow)}
                  >
                    <MessageSquare size={14} color={colors.textPrimary} />
                    <Text style={styles.outlineBtnText}>
                      {t('dispatch.returnToGemini', 'Send back')}
                    </Text>
                  </Pressable>
                </View>
              </>
            ) : (
              <Text style={styles.muted}>{t('dispatch.noBoundWindow', 'No window bound yet')}</Text>
            )}
          </View>

          <Text style={styles.label}>{t('dispatch.promptLabel', 'Message for bound window')}</Text>
          <TextInput
            style={styles.textarea}
            multiline
            value={props.prompt}
            onChangeText={props.onPromptChange}
            placeholder={t(
              'dispatch.promptPlaceholder',
              'Click a button under a Gemini reply to fill it here, then confirm and send…'
            )}
            placeholderTextColor={colors.textMuted}
          />
          <View style={styles.row}>
            <Pressable
              disabled={props.busy}
              style={props.suggestedAction === 'new-tab' ? styles.outlineBtn : styles.primaryBtn}
              onPress={() => props.onDispatch('send-bound')}
            >
              <Send
                size={14}
                color={props.suggestedAction === 'new-tab' ? colors.textPrimary : colors.bgBase}
              />
              <Text
                style={
                  props.suggestedAction === 'new-tab'
                    ? styles.outlineBtnText
                    : styles.primaryBtnText
                }
              >
                {t('dispatch.sendToBound', 'Send to bound')}
              </Text>
            </Pressable>
            <Pressable
              disabled={props.busy}
              style={props.suggestedAction === 'new-tab' ? styles.primaryBtn : styles.outlineBtn}
              onPress={() => props.onDispatch('new-tab')}
            >
              <Plus
                size={14}
                color={props.suggestedAction === 'new-tab' ? colors.bgBase : colors.textPrimary}
              />
              <Text
                style={
                  props.suggestedAction === 'new-tab'
                    ? styles.primaryBtnText
                    : styles.outlineBtnText
                }
              >
                {t('dispatch.newTabDispatch', 'New tab dispatch')}
              </Text>
            </Pressable>
          </View>
        </View>
      )}

      <PickerModal
        visible={geminiPickerOpen}
        title={t('dispatch.stepBindGemini', '① Bind Gemini')}
        options={geminiOptions}
        selected={geminiChoice}
        onSelect={(val) => {
          if (val === MOBILE_DISPATCH_RESCAN_OPTION) {
            setGeminiPickerOpen(false)
            props.onRescanNotebooks()
            return
          }
          setGeminiChoice(val)
        }}
        onClose={() => setGeminiPickerOpen(false)}
      />
      <PickerModal
        visible={windowPickerOpen}
        title={t('dispatch.rowWindow', 'Window')}
        options={windowOptions}
        selected={windowChoice}
        onSelect={setWindowChoice}
        onClose={() => setWindowPickerOpen(false)}
      />
      <MobileDispatchTargetSheet
        visible={targetSheetOpen}
        targets={props.targets}
        initialHostId={picked?.host.id}
        onPick={(next) => {
          setPickedOverride(next)
          setWindowChoice('new:antigravity')
          setTargetSheetOpen(false)
        }}
        onClose={() => setTargetSheetOpen(false)}
      />
      <MobileDispatchTargetSheet
        visible={switchSheetOpen}
        targets={props.targets}
        initialHostId={activeWindow?.hostId}
        title={t('dispatch.switchWindowTitle', 'Switch binding or attach another window')}
        showApplyMode
        onPick={(next, applyMode) => {
          setSwitchSheetOpen(false)
          props.onReplaceOrAddWindow(applyMode, buildWin(next, 'new:antigravity'))
        }}
        onClose={() => setSwitchSheetOpen(false)}
      />
    </ScrollView>
  )
}
