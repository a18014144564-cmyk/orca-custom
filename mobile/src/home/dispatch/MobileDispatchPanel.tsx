import { ExternalLink, MessageSquare, Plus, Send } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import {
  createDispatchId,
  DEFAULT_GEMINI_URL,
  DISPATCH_AGENTS,
  dispatchStatusLabel,
  type DispatchNotebook,
  type DispatchTask,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { MobileDispatchTargetHost } from './use-mobile-dispatch-targets'
import { mobileDispatchPanelStyles as stylesSheet } from './mobile-dispatch-styles'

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
  onFocusWindow: (win: DispatchWindowRef) => void
  onReturnToGemini: (task: DispatchTask, win: DispatchWindowRef) => void
  onDispatch: (mode: 'send-bound' | 'new-tab') => void
}

export function MobileDispatchPanel(props: Props) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const [name, setName] = useState('')
  const [geminiMode, setGeminiMode] = useState<'notebook' | 'current' | 'blank'>('notebook')
  const [notebookId, setNotebookId] = useState(props.notebooks[0]?.id ?? '')
  const [hostIdx, setHostIdx] = useState(0)
  const [kind, setKind] = useState<'project' | 'bot'>('project')
  const [targetIdx, setTargetIdx] = useState(0)
  const [agent, setAgent] = useState('antigravity')

  const host = props.hosts[hostIdx] ?? props.hosts[0]
  const activeTask = props.activeTask
  const activeWindow = activeTask
    ? (activeTask.windows[activeTask.activeWindowIndex] ?? activeTask.windows[0] ?? null)
    : null

  const submitCreate = () => {
    const current = props.getCurrentGemini()
    let geminiUrl = DEFAULT_GEMINI_URL
    let geminiTitle = 'Google Gemini'
    let boundNbId: string | undefined
    let boundNbName: string | undefined
    if (geminiMode === 'notebook') {
      const nb = props.notebooks.find((n) => n.id === notebookId) ?? props.notebooks[0]
      if (nb) {
        geminiUrl = nb.url
        geminiTitle = nb.name
        boundNbId = nb.id
        boundNbName = nb.name
      }
    } else if (geminiMode === 'current' && current) {
      geminiUrl = current.url
      geminiTitle = current.title
    }
    let initialWindow: DispatchWindowRef | null = null
    if (host) {
      if (kind === 'bot' && host.bots[targetIdx]) {
        const bot = host.bots[targetIdx]
        initialWindow = {
          id: createDispatchId('win'),
          kind: 'bot',
          hostRuntimeId: host.hostRuntimeId,
          hostId: host.id,
          hostLabel: host.label,
          worktreeId: bot.folderWorkspaceId,
          botId: bot.id,
          botName: bot.name,
          botSessionId: bot.chatSessionId,
          orcaSessionId: bot.chatSessionId,
          agent: 'bot',
          label: `${host.label} · Bot ${bot.name}`,
          status: 'idle'
        }
      } else if (kind === 'project' && host.worktrees[targetIdx]) {
        const wt = host.worktrees[targetIdx]
        initialWindow = {
          id: createDispatchId('win'),
          kind: 'project',
          hostRuntimeId: host.hostRuntimeId,
          hostId: host.id,
          hostLabel: host.label,
          repoName: wt.repoName,
          worktreeId: wt.id,
          worktreeName: wt.name,
          agent,
          label: `${host.label} · ${wt.repoName} · 待启动(${agent})`,
          status: 'idle'
        }
      }
    }
    props.onCreateTask({
      title:
        name.trim() || boundNbName || initialWindow?.repoName || initialWindow?.botName || '新任务',
      geminiUrl,
      geminiTitle,
      notebookId: boundNbId,
      notebookName: boundNbName,
      initialWindow
    })
    setName('')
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
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder={t('dispatch.taskNameOptional', 'Task name (optional)')}
            placeholderTextColor={colors.textMuted}
          />
          <Text style={styles.label}>{t('dispatch.stepBindGemini', '① Bind Gemini')}</Text>
          <View style={styles.row}>
            {(
              [
                ['notebook', '常用笔记本'],
                ['current', '当前页面'],
                ['blank', '普通对话']
              ] as const
            ).map(([m, lbl]) => (
              <Pressable
                key={m}
                style={[styles.segBtn, geminiMode === m && styles.segOn]}
                onPress={() => setGeminiMode(m)}
              >
                <Text style={[styles.segText, geminiMode === m && styles.segTextOn]}>{lbl}</Text>
              </Pressable>
            ))}
          </View>
          {geminiMode === 'notebook' ? (
            <View style={styles.wrapRow}>
              {props.notebooks.map((nb) => (
                <Pressable
                  key={nb.id}
                  style={[styles.pill, notebookId === nb.id && styles.segOn]}
                  onPress={() => setNotebookId(nb.id)}
                >
                  <Text style={[styles.segText, notebookId === nb.id && styles.segTextOn]}>
                    {nb.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          <Text style={styles.label}>
            {t('dispatch.mobileStepSelectTarget', '② Choose host and target')}
          </Text>
          <View style={styles.wrapRow}>
            {props.hosts.map((h, idx) => (
              <Pressable
                key={h.id}
                style={[styles.pill, hostIdx === idx && styles.segOn]}
                onPress={() => {
                  setHostIdx(idx)
                  setTargetIdx(0)
                }}
              >
                <Text style={[styles.segText, hostIdx === idx && styles.segTextOn]}>{h.label}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.row}>
            <Pressable
              style={[styles.segBtn, kind === 'project' && styles.segOn]}
              onPress={() => {
                setKind('project')
                setTargetIdx(0)
              }}
            >
              <Text style={[styles.segText, kind === 'project' && styles.segTextOn]}>
                {t('dispatch.targetProject', 'Project window')}
              </Text>
            </Pressable>
            <Pressable
              style={[styles.segBtn, kind === 'bot' && styles.segOn]}
              onPress={() => {
                setKind('bot')
                setTargetIdx(0)
              }}
            >
              <Text style={[styles.segText, kind === 'bot' && styles.segTextOn]}>
                {t('dispatch.targetBot', 'Orca Bot')}
              </Text>
            </Pressable>
          </View>
          <View style={styles.wrapRow}>
            {(kind === 'project' ? (host?.worktrees ?? []) : (host?.bots ?? [])).map((item, i) => (
              <Pressable
                key={item.id}
                style={[styles.pill, targetIdx === i && styles.segOn]}
                onPress={() => setTargetIdx(i)}
              >
                <Text style={[styles.segText, targetIdx === i && styles.segTextOn]}>
                  {item.name}
                </Text>
              </Pressable>
            ))}
          </View>
          {kind === 'project' ? (
            <View style={styles.wrapRow}>
              {DISPATCH_AGENTS.map((a) => (
                <Pressable
                  key={a.id}
                  style={[styles.pill, agent === a.id && styles.segOn]}
                  onPress={() => setAgent(a.id)}
                >
                  <Text style={[styles.segText, agent === a.id && styles.segTextOn]}>
                    {a.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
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
            <Text style={styles.label}>{t('dispatch.boundWindow', 'Bound window')}</Text>
            {activeTask.windows.length > 1 ? (
              <View style={styles.wrapRow}>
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
            ) : null}
            {activeWindow ? (
              <>
                <Text style={styles.boundTitle}>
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
              style={[props.suggestedAction === 'new-tab' ? styles.outlineBtn : styles.primaryBtn]}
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
              style={[props.suggestedAction === 'new-tab' ? styles.primaryBtn : styles.outlineBtn]}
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
    </ScrollView>
  )
}
