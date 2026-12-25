import {
  ArrowLeftRight,
  ChevronRight,
  ExternalLink,
  MessageSquare,
  Plus,
  Send
} from 'lucide-react-native'
import { useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { PickerModal, type PickerOption } from '../../components/sheets/PickerModal'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import {
  DEFAULT_GEMINI_URL,
  DISPATCH_AGENTS,
  dispatchStatusLabel,
  type DispatchNotebook,
  type DispatchTask,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import type { MobileDispatchTargetHost } from './use-mobile-dispatch-targets'
import { MobileDispatchTargetSheet, type MobilePickedTarget } from './MobileDispatchTargetSheet'
import { mobileDispatchPanelStyles as baseStyles } from './mobile-dispatch-styles'
import { mobileDispatchPanelExtraStyles as extraStyles } from './mobile-dispatch-tab-styles'
import { buildMobileWindowFromPicked } from './mobile-dispatch-window-builder'

type Props = {
  hosts: MobileDispatchTargetHost[]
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
  onPromptChange: (value: string) => void
  onCancelCreate: () => void
  onCreateTask: (payload: {
    title: string
    geminiUrl: string
    geminiTitle: string
    notebookId?: string
    notebookName?: string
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
    props.notebooks[0] ? `nb:${props.notebooks[0].id}` : 'blank'
  )
  const [pickedOverride, setPickedOverride] = useState<MobilePickedTarget | null>(null)
  const [windowChoice, setWindowChoice] = useState<string>('new:antigravity')
  const [geminiPickerOpen, setGeminiPickerOpen] = useState(false)
  const [targetSheetOpen, setTargetSheetOpen] = useState(false)
  const [windowPickerOpen, setWindowPickerOpen] = useState(false)
  const [switchSheetOpen, setSwitchSheetOpen] = useState(false)

  const defaultPicked = useMemo<MobilePickedTarget | null>(() => {
    const firstHost = props.hosts.find((h) => h.worktrees.length > 0) ?? props.hosts[0]
    if (!firstHost) {
      return null
    }
    if (firstHost.worktrees[0]) {
      return { kind: 'project', host: firstHost, worktree: firstHost.worktrees[0] }
    }
    if (firstHost.bots[0]) {
      return { kind: 'bot', host: firstHost, bot: firstHost.bots[0] }
    }
    return null
  }, [props.hosts])

  const picked = pickedOverride ?? defaultPicked

  const geminiOptions = useMemo<PickerOption<string>[]>(
    () => [
      ...props.notebooks.map((nb) => ({ value: `nb:${nb.id}`, label: nb.name, subtitle: nb.url })),
      { value: 'current', label: t('dispatch.geminiCurrentPage', 'Current Gemini page') },
      { value: 'blank', label: t('dispatch.geminiBlankChat', 'New blank chat') }
    ],
    [props.notebooks, t]
  )

  const windowOptions = useMemo<PickerOption<string>[]>(() => {
    const newItems: PickerOption<string>[] = DISPATCH_AGENTS.map((a) => ({
      value: `new:${a.id}`,
      label: t('dispatch.newAgentWindow', 'New {{agent}}', { agent: a.label }),
      section: t('dispatch.windowModeNew', 'New window')
    }))
    if (picked?.kind !== 'project' || picked.worktree.windows.length === 0) {
      return newItems
    }
    const existingItems: PickerOption<string>[] = picked.worktree.windows.map((w) => ({
      value: `win:${w.id}`,
      label: w.title,
      subtitle: dispatchStatusLabel(w.status),
      section: t('dispatch.windowModeExisting', 'Existing window')
    }))
    return [...newItems, ...existingItems]
  }, [picked, t])

  const activeTask = props.activeTask
  const activeWindow = activeTask
    ? (activeTask.windows[activeTask.activeWindowIndex] ?? activeTask.windows[0] ?? null)
    : null

  const selectedGeminiLabel =
    geminiOptions.find((o) => o.value === geminiChoice)?.label ??
    t('dispatch.geminiBlankChat', 'New blank chat')

  const selectedTargetLabel = !picked
    ? t('dispatch.noProjects', 'No projects mounted')
    : picked.kind === 'bot'
      ? `${picked.host.label} · Bot ${picked.bot.name}`
      : `${picked.host.label} · ${picked.worktree.branch ? `${picked.worktree.repoName} (${picked.worktree.branch})` : picked.worktree.repoName}`

  const selectedWindowLabel =
    picked?.kind === 'bot'
      ? picked.bot.name
      : (windowOptions.find((o) => o.value === windowChoice)?.label ?? 'New Antigravity')

  const buildWin = (target: MobilePickedTarget, choice: string) =>
    buildMobileWindowFromPicked(target, choice, (host, name) =>
      t('dispatch.botWindowLabel', '{{host}} · Bot {{name}}', { host, name })
    )

  const submitCreate = () => {
    const current = props.getCurrentGemini()
    let geminiUrl = DEFAULT_GEMINI_URL
    let geminiTitle = 'Google Gemini'
    let boundNbId: string | undefined
    let boundNbName: string | undefined
    if (geminiChoice.startsWith('nb:')) {
      const nb = props.notebooks.find((n) => `nb:${n.id}` === geminiChoice) ?? props.notebooks[0]
      if (nb) {
        geminiUrl = nb.url
        geminiTitle = nb.name
        boundNbId = nb.id
        boundNbName = nb.name
      }
    } else if (geminiChoice === 'current' && current) {
      geminiUrl = current.url
      geminiTitle = current.title
    }
    const initialWindow = picked ? buildWin(picked, windowChoice) : null
    props.onCreateTask({
      title:
        boundNbName ||
        initialWindow?.repoName ||
        initialWindow?.botName ||
        t('dispatch.title', 'Dispatch'),
      geminiUrl,
      geminiTitle,
      notebookId: boundNbId,
      notebookName: boundNbName,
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
          <Text style={styles.sectionTitle}>{t('dispatch.createAndBind', 'New & bind')}</Text>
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
        onSelect={setGeminiChoice}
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
        hosts={props.hosts}
        onPick={(next) => {
          setPickedOverride(next)
          setWindowChoice('new:antigravity')
          setTargetSheetOpen(false)
        }}
        onClose={() => setTargetSheetOpen(false)}
      />
      <MobileDispatchTargetSheet
        visible={switchSheetOpen}
        hosts={props.hosts}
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
