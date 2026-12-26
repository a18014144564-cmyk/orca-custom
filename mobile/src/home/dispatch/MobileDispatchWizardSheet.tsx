import { useEffect, useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import {
  createDispatchId,
  DEFAULT_GEMINI_URL,
  isGeminiSpecificUrl,
  type DispatchNotebook,
  type DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import {
  aggregateProjectWindows,
  pickDefaultDispatchHostId
} from '../../../../src/shared/dispatch/dispatch-gemini-hub'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { MobileWizardStepDirectory } from './MobileWizardStepDirectory'
import {
  MobileWizardStepGemini,
  MobileWizardStepWindow,
  type MobileGeminiBindMode,
  type MobileWindowMode
} from './MobileDispatchWizardSteps'
import type {
  MobileDispatchTargetProject,
  MobileDispatchTargetsResult
} from './use-mobile-dispatch-targets'

export type MobileWizardMode = 'create' | 'replace' | 'add'

export type MobileCreateTaskPayload = {
  title: string
  geminiUrl: string
  geminiTitle: string
  notebookId?: string
  notebookName?: string
  activateNotebookName?: string
  initialWindow: DispatchWindowRef | null
}

export function MobileDispatchWizardSheet(props: {
  visible: boolean
  sessionSeq: number
  mode: MobileWizardMode
  targets: MobileDispatchTargetsResult
  notebooks: DispatchNotebook[]
  initialHostId?: string
  getCurrentGemini: () => { url: string; title: string } | undefined
  onRescanNotebooks: () => Promise<{ count: number }>
  onClose: () => void
  onCreate: (payload: MobileCreateTaskPayload) => void
  onApplyWindow: (mode: 'replace' | 'add', nextWindow: DispatchWindowRef) => void
}) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const firstStep: 1 | 2 = props.mode === 'create' ? 1 : 2

  const visibleHosts = useMemo(() => {
    const withItems = props.targets.hosts.filter((h) => h.projects.length + h.bots.length > 0)
    return (withItems.length > 0 ? withItems : props.targets.hosts).sort(
      (a, b) => b.projects.length + b.bots.length - (a.projects.length + a.bots.length)
    )
  }, [props.targets.hosts])

  const defaultHostId = useMemo(
    () =>
      props.initialHostId && visibleHosts.some((h) => h.id === props.initialHostId)
        ? props.initialHostId
        : pickDefaultDispatchHostId(
            visibleHosts.map((h) => ({
              id: h.id,
              itemCount: h.projects.length + h.bots.length,
              connected: h.connected
            }))
          ),
    [props.initialHostId, visibleHosts]
  )

  const [step, setStep] = useState<1 | 2 | 3>(firstStep)
  const [name, setName] = useState('')
  const [geminiMode, setGeminiMode] = useState<MobileGeminiBindMode>('notebook')
  const [notebookId, setNotebookId] = useState(props.notebooks[0]?.id ?? '')
  const [scanning, setScanning] = useState(false)
  const [scanResult, setScanResult] = useState<string | null>(null)
  const [hostId, setHostId] = useState(defaultHostId)
  const [kind, setKind] = useState<'project' | 'bot'>('project')
  const [query, setQuery] = useState('')
  const [projectKey, setProjectKey] = useState('')
  const [botId, setBotId] = useState('')
  const [botChatMode, setBotChatMode] = useState<'new' | 'home'>('new')
  const [worktreeId, setWorktreeId] = useState('')
  const [winMode, setWinMode] = useState<MobileWindowMode>('new')
  const [windowId, setWindowId] = useState('')
  const [agent, setAgent] = useState('antigravity')

  useEffect(() => {
    if (!props.visible) {
      return
    }
    setStep(firstStep)
    setName('')
    setGeminiMode('notebook')
    setNotebookId(props.notebooks[0]?.id ?? '')
    setScanning(false)
    setScanResult(null)
    setHostId(defaultHostId)
    setKind('project')
    setQuery('')
    setProjectKey('')
    setBotId('')
    setBotChatMode('new')
    setWorktreeId('')
    setWinMode('new')
    setWindowId('')
    setAgent('antigravity')
  }, [props.sessionSeq]) // eslint-disable-line react-hooks/exhaustive-deps

  const selectedHost =
    visibleHosts.find((h) => h.id === (hostId || defaultHostId)) ?? visibleHosts[0]
  const selectedProject =
    selectedHost?.projects.find((p) => p.key === projectKey) ?? selectedHost?.projects[0]
  const selectedBot = selectedHost?.bots.find((b) => b.id === botId) ?? selectedHost?.bots[0]
  const selectedNotebook = props.notebooks.find((n) => n.id === notebookId) ?? props.notebooks[0]

  const enterStep3ForProject = (project: MobileDispatchTargetProject) => {
    const openWins = aggregateProjectWindows(project.worktrees)
    setProjectKey(project.key)
    if (openWins.length > 0) {
      setWinMode('existing')
      setWorktreeId(openWins[0]!.worktreeId)
      setWindowId(openWins[0]!.window.id)
    } else {
      setWinMode('new')
      setWorktreeId(project.primaryWorktree.id)
      setWindowId('')
    }
    setStep(3)
  }

  const handleScan = async () => {
    setScanning(true)
    setScanResult(null)
    try {
      const res = await props.onRescanNotebooks()
      setScanResult(
        res.count > 0
          ? t('dispatch.scanResultCount', 'Synced {{count}}', { count: res.count })
          : t('dispatch.scanResultNone', 'None found')
      )
    } catch {
      setScanResult(t('dispatch.scanResultNone', 'None found'))
    }
    setScanning(false)
  }

  const buildWindowRef = (): DispatchWindowRef | null => {
    if (!selectedHost) {
      return null
    }
    if (kind === 'bot' && selectedBot) {
      const useSideChat = botChatMode === 'new'
      return {
        id: createDispatchId('win'),
        kind: 'bot',
        hostRuntimeId: selectedHost.hostRuntimeId,
        hostId: selectedHost.id,
        hostLabel: selectedHost.label,
        worktreeId: selectedBot.folderWorkspaceId,
        botId: selectedBot.id,
        botName: selectedBot.name,
        botSessionId: useSideChat ? undefined : selectedBot.chatSessionId,
        orcaSessionId: useSideChat ? undefined : selectedBot.chatSessionId,
        agent: 'bot',
        label: useSideChat
          ? `${selectedHost.label} · ${selectedBot.name} · ${name.trim() || '子对话'}`
          : `${selectedHost.label} · Bot ${selectedBot.name}`,
        status: 'idle'
      }
    }
    if (kind === 'project' && selectedProject) {
      const openWins = aggregateProjectWindows(selectedProject.worktrees)
      const pickedWin = openWins.find(
        (item) => item.window.id === windowId || item.window.paneKey === windowId
      )
      const worktree =
        selectedProject.worktrees.find((w) => w.id === (pickedWin?.worktreeId ?? worktreeId)) ??
        selectedProject.primaryWorktree
      return winMode === 'existing' && pickedWin
        ? {
            id: createDispatchId('win'),
            kind: 'project',
            hostRuntimeId: selectedHost.hostRuntimeId,
            hostId: selectedHost.id,
            hostLabel: selectedHost.label,
            repoName: selectedProject.repoName,
            worktreeId: worktree.id,
            worktreeName: worktree.name,
            paneKey: pickedWin.window.paneKey,
            agent: pickedWin.window.agent,
            label: `${selectedHost.label} · ${selectedProject.repoName} · ${pickedWin.window.title}`,
            status: pickedWin.window.status
          }
        : {
            id: createDispatchId('win'),
            kind: 'project',
            hostRuntimeId: selectedHost.hostRuntimeId,
            hostId: selectedHost.id,
            hostLabel: selectedHost.label,
            repoName: selectedProject.repoName,
            worktreeId: worktree.id,
            worktreeName: worktree.name,
            agent,
            label: `${selectedHost.label} · ${selectedProject.repoName} · ${agent}`,
            status: 'idle'
          }
    }
    return null
  }

  const handleFinish = () => {
    const initialWindow = buildWindowRef()
    if (props.mode !== 'create') {
      if (initialWindow) {
        props.onApplyWindow(props.mode, initialWindow)
      }
      props.onClose()
      return
    }
    const current = props.getCurrentGemini()
    let geminiUrl = DEFAULT_GEMINI_URL
    let geminiTitle = 'Google Gemini'
    let boundNotebookId: string | undefined
    let boundNotebookName: string | undefined
    let activateNotebookName: string | undefined
    if (geminiMode === 'notebook' && selectedNotebook) {
      boundNotebookId = selectedNotebook.id
      boundNotebookName = selectedNotebook.name
      geminiTitle = selectedNotebook.name
      if (isGeminiSpecificUrl(selectedNotebook.url)) {
        geminiUrl = selectedNotebook.url
      } else {
        activateNotebookName = selectedNotebook.name
      }
    } else if (geminiMode === 'current' && current) {
      geminiUrl = current.url || DEFAULT_GEMINI_URL
      geminiTitle = current.title || 'Google Gemini'
    }
    props.onCreate({
      title:
        name.trim() ||
        boundNotebookName ||
        initialWindow?.repoName ||
        initialWindow?.botName ||
        t('dispatch.title', 'Dispatch'),
      geminiUrl,
      geminiTitle,
      notebookId: boundNotebookId,
      notebookName: boundNotebookName,
      activateNotebookName,
      initialWindow
    })
    props.onClose()
  }

  const title =
    props.mode === 'create'
      ? t('dispatch.wizardCreateTitle', 'New dispatch')
      : props.mode === 'add'
        ? t('dispatch.addBoundMenu', 'Add sub-window…').replace(/…$/, '')
        : t('dispatch.switchBoundMenu', 'Switch bound window…').replace(/…$/, '')

  const crumbs =
    props.mode === 'create'
      ? [
          { num: 1 as const, label: `1. ${t('dispatch.stepGemini', 'Gemini')}` },
          { num: 2 as const, label: `2. ${t('dispatch.stepDirectory', 'Directory')}` },
          { num: 3 as const, label: `3. ${t('dispatch.stepWindow', 'Window')}` }
        ]
      : [
          { num: 2 as const, label: `1. ${t('dispatch.stepDirectory', 'Directory')}` },
          { num: 3 as const, label: `2. ${t('dispatch.stepWindow', 'Window')}` }
        ]

  const isFinalStep = step === 3 || (step === 2 && kind === 'bot')

  return (
    <BottomDrawer visible={props.visible} onClose={props.onClose}>
      <SheetHeader title={title} />
      <View style={styles.body}>
        <View style={styles.crumbs}>
          {crumbs.map((c, idx) => (
            <Pressable
              key={c.num}
              disabled={c.num > step}
              onPress={() => setStep(c.num)}
              style={[styles.crumbPill, step === c.num && styles.crumbOn]}
            >
              <Text style={[styles.crumbText, step === c.num && styles.crumbTextOn]}>
                {idx > 0 ? `/ ${c.label}` : c.label}
              </Text>
            </Pressable>
          ))}
        </View>

        {step === 1 ? (
          <MobileWizardStepGemini
            geminiMode={geminiMode}
            notebooks={props.notebooks}
            selectedNotebookId={selectedNotebook?.id}
            scanning={scanning}
            scanResult={scanResult}
            name={name}
            onGeminiModeChange={setGeminiMode}
            onSelectNotebook={setNotebookId}
            onScan={() => void handleScan()}
            onNameChange={setName}
          />
        ) : step === 2 ? (
          <MobileWizardStepDirectory
            visibleHosts={visibleHosts}
            selectedHost={selectedHost}
            kind={kind}
            query={query}
            selectedBotId={selectedBot?.id}
            botChatMode={botChatMode}
            onSelectHost={(nextId) => {
              setHostId(nextId)
              setProjectKey('')
              setBotId('')
            }}
            onSelectKind={setKind}
            onQueryChange={setQuery}
            onPickProject={enterStep3ForProject}
            onSelectBot={setBotId}
            onBotChatModeChange={setBotChatMode}
          />
        ) : (
          <MobileWizardStepWindow
            host={selectedHost}
            project={selectedProject}
            winMode={winMode}
            selectedWindowId={windowId}
            selectedWorktreeId={worktreeId || (selectedProject?.primaryWorktree.id ?? '')}
            selectedAgent={agent}
            onWinModeChange={setWinMode}
            onSelectWindow={(item) => {
              setWorktreeId(item.worktreeId)
              setWindowId(item.window.id)
            }}
            onSelectWorktree={(nextId) => {
              setWorktreeId(nextId)
              setWindowId('')
            }}
            onSelectAgent={setAgent}
          />
        )}

        <View style={styles.footer}>
          <View>
            {step > firstStep ? (
              <Pressable style={styles.ghostBtn} onPress={() => setStep(step === 3 ? 2 : 1)}>
                <Text style={styles.ghostText}>{t('dispatch.wizardPrev', 'Back')}</Text>
              </Pressable>
            ) : null}
          </View>
          <View style={styles.footerRight}>
            <Pressable style={styles.ghostBtn} onPress={props.onClose}>
              <Text style={styles.ghostText}>{t('common.cancel', 'Cancel')}</Text>
            </Pressable>
            <Pressable
              style={styles.primaryBtn}
              onPress={() =>
                isFinalStep
                  ? handleFinish()
                  : step === 1
                    ? setStep(2)
                    : selectedProject
                      ? enterStep3ForProject(selectedProject)
                      : setStep(3)
              }
            >
              <Text style={styles.primaryText}>
                {isFinalStep
                  ? t('dispatch.wizardFinish', 'Finish')
                  : t('dispatch.wizardNext', 'Next')}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </BottomDrawer>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  body: { paddingHorizontal: 14, paddingBottom: 20, gap: 10 },
  crumbs: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  crumbPill: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: 5 },
  crumbOn: { backgroundColor: colors.translucentFill },
  crumbText: { fontSize: 11, color: colors.textMuted },
  crumbTextOn: { color: colors.textPrimary, fontWeight: '600' },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6
  },
  footerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ghostBtn: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 7 },
  ghostText: { fontSize: 12, fontWeight: '500', color: colors.textMuted },
  primaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 7,
    backgroundColor: colors.textPrimary
  },
  primaryText: { fontSize: 12, fontWeight: '600', color: colors.bgBase }
}))
