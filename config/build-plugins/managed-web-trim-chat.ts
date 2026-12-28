import { posix } from 'node:path'

export const MANAGED_CHAT_PREFIX = '\0guanlan-trimmed-chat:'

export const managedChatStubs: ReadonlyMap<string, string> = new Map([
  [
    'components/native-chat/NativeChatResolvedView',
    'export const NativeChatResolvedView = () => null'
  ],
  [
    'components/native-chat/host-access/NativeChatSessionGate',
    'export const NativeChatSessionGate = () => null'
  ],
  [
    'components/native-chat/usage/NativeChatUsageLimitActions',
    `import { createContext } from 'react'
export const UsageLimitActionsContext = createContext(null)
export const useNativeChatUsageLimitActions = () => null
export const NativeChatUsageLimitActionsProvider = ({ children }) => children`
  ],
  [
    'components/native-chat/composer/controls/NativeChatComposerWorkspace',
    'export const NativeChatComposerWorkspace = () => null'
  ],
  [
    'components/native-chat/mcp/NativeChatMcpTray',
    `export const NativeChatMcpTray = () => null
export const NativeChatMcpTrayView = () => null`
  ],
  [
    'components/bots/use-bot-chat-composer-room',
    `export const useBotChatComposerRoom = () => undefined
export const BotChatRoom = ({ children }) => children
export const BotWorkspaceChatRoom = ({ children }) => children`
  ],
  [
    'components/native-chat/subagents/use-structured-native-chat-subagents',
    `export const useStructuredNativeChatSubagents = () => ({
  layer: { paneKey: '', sessionKey: null, stop: undefined, waiting: undefined },
  promptSlot: (card) => card,
  chip: null,
  dock: null
})`
  ],
  [
    'components/native-chat/subagents/NativeChatSubagentSheetLayer',
    `import { createContext } from 'react'
export const NativeChatSubagentSheetHost = createContext(null)
export const NativeChatSubagentSheetPromptSlot = ({ children }) => children
export const NativeChatSubagentSheetLayer = ({ children }) => children`
  ],
  [
    'components/native-chat/pane/actions/use-native-chat-context-menu',
    `export const emptyNativeChatContextMenuActions = {}
const noop = () => {}
export const useNativeChatContextMenu = () => ({
  onPointerDownCapture: noop,
  onContextMenuCapture: undefined,
  menu: null
})`
  ],
  [
    'components/native-chat/media/visuals/native-chat-visual-markdown-extension',
    'export const useNativeChatVisualMarkdownExtension = () => undefined'
  ],
  [
    'components/native-chat/paired-server-asks/NativeChatPairedServerAskStack',
    'export const NativeChatPairedServerAskStack = () => null'
  ],
  [
    'components/native-chat/NativeChatBotCreateOfferCard',
    'export const NativeChatBotCreateOfferCard = () => null'
  ],
  [
    'components/native-chat/bot-items/NativeChatBotItemNoteRow',
    `export const ItemChip = () => null
export const NativeChatBotItemNoteRow = () => null`
  ],
  [
    'components/native-chat/worker-lifetime/NativeChatWorkerAutoCloseBanner',
    'export const NativeChatWorkerAutoCloseBanner = () => null'
  ],
  [
    'components/native-chat/worker-approvals/NativeChatWorkerApprovals',
    `export const NativeChatWorkerApprovalReceipt = () => null
export const NativeChatWorkerApprovalStack = () => null
export const nativeChatWorkerApprovalParty = () => null
export const NativeChatWorkerApprovalTimeline = ({ children }) =>
  typeof children === 'function' ? children([]) : (children ?? null)`
  ],
  [
    'components/native-chat/antigravity-auth/native-chat-antigravity-auth',
    `import { createContext } from 'react'
export const NativeChatAntigravityAuthContext = createContext(null)
export const useNativeChatAntigravityAuth = () => null
export const NativeChatAntigravityAuthProvider = ({ children }) => children`
  ],
  [
    'components/native-chat/host-access/NativeChatInstallSlot',
    `const NONE = { kind: 'none' }
export const useNativeChatInstallSlot = (props) => ({
  agent: props?.agent ?? 'opencode',
  agentLabel: props?.agent ?? 'opencode',
  slot: NONE,
  signIn: null,
  sendBlockedReason: null,
  unavailableHint: undefined,
  antigravityAuth: null
})
export const nativeChatInstallSlotState = () => NONE
export const NativeChatInstallSlot = () => null`
  ],
  [
    'components/native-chat/pane/actions/use-native-chat-hand-off',
    `const noop = () => {}
export const useNativeChatHandOff = () => ({
  available: false,
  preparing: false,
  open: noop,
  reset: noop,
  dialog: null
})`
  ],
  [
    'components/native-chat/queue/NativeChatQueuedMessageRows',
    'export const NativeChatQueuedMessageRows = (props) => props.cards.map((card) => props.renderCard(card))'
  ],
  [
    'components/native-chat/pane/actions/NativeChatPaneHeader',
    `export const NativeChatPaneHeader = () => null
export const nativeChatPaneHeader = () => null`
  ],
  [
    'components/native-chat/automation-run/NativeChatAutomationSavedRow',
    'export const NativeChatAutomationSavedRow = () => null'
  ],
  [
    'components/native-chat/links/previews/NativeChatLinkPeek',
    'export const NativeChatLinkPeek = ({ children }) => children ?? null'
  ],
  [
    'components/bots/avatars/BotAvatar',
    `export const BotAvatar = () => null
export const CarriedBotAvatar = () => null
export const BotAvatarTile = () => null`
  ],
  ['components/bots/create/BotFirstScreen', 'export const BotFirstScreen = () => null']
])

export function cleanId(id: string): string {
  return (id.split(/[?#]/, 1)[0] ?? '').replaceAll('\\', '/')
}

function rendererModulePath(id: string): string {
  const path = posix.normalize(cleanId(id))
  return /(?:^@(?:renderer)?\/|(?:^|\/)src\/renderer\/src\/)(.+)$/.exec(path)?.[1] ?? path
}

export function trimmedManagedChatModule(id: string): string | undefined {
  const moduleId = rendererModulePath(id).replace(/\.[cm]?[jt]sx?$/, '')
  return managedChatStubs.has(moduleId) ? moduleId : undefined
}

export function isTrimmedManagedChatModule(id: string): boolean {
  return trimmedManagedChatModule(id) !== undefined
}

export function stubManagedChatModule(moduleId: string): string | null {
  return managedChatStubs.get(moduleId) ?? null
}

const desktopShellExports = new Map<string, readonly string[]>([
  ['components/sidebar/index', ['default']],
  ['components/app-rail/AppRail', ['AppRail']],
  ['components/right-sidebar/right-sidebar-preload', ['RightSidebar']],
  [
    'components/floating-terminal/trigger/FloatingTerminalToggleButton',
    ['FloatingTerminalToggleButton']
  ],
  ['components/terminal/workbench/TerminalWorkbenchContainer', ['TerminalWorkbenchContainer']],
  [
    'app-shell/AppWorkspaceShellLazyHosts',
    ['BotDialogMounts', 'RightSidebarLazyHost', 'SharedBotPendingPageHost']
  ],
  ['app-shell/chrome/TitlebarLeftControls', ['TitlebarLeftControls']],
  ['app-shell/chrome/AppShellLeftColumn', ['AppShellLeftColumn']],
  ['app-shell/chrome/RightSidebarToggle', ['RightSidebarToggle']],
  ['app-shell/chrome/TitlebarMainStrip', ['TitlebarMainStrip']],
  ['app-shell/chrome/WindowControls', ['WindowControls']],
  ['app-shell/chrome/TitleBarOverlaySync', ['TitleBarOverlaySync']],
  ['components/plugins/dialogs/PluginUpdateReviewHost', ['PluginUpdateReviewHost']],
  ['components/plugins/dialogs/PluginInstallTrustDialogHost', ['PluginInstallTrustDialogHost']],
  ['components/plugins/view/PluginShotReplayMount', ['PluginShotReplayMount']],
  [
    'components/browser-pane/page-prompts/browser-webauthn-account-dialog',
    ['BrowserWebAuthnAccountDialog']
  ],
  [
    'components/browser-pane/page-prompts/browser-extension-install-dialog',
    ['BrowserExtensionInstallDialog']
  ],
  [
    'components/browser-pane/page-prompts/browser-page-prompts',
    ['BrowserPagePrompts', 'askBrowserPagePrompt', 'reportBrowserPagePromptFailed']
  ],
  ['components/terminal-pane/layout/close/PinnedTabCloseDialog', ['default']],
  ['components/terminal-pane/layout/close/RunningTerminalCloseDialog', ['default']],
  ['components/bots/BotFollowUpsChangeDialog', ['default']],
  ['components/sidebar/workspace-creation/base-ref-update/WorktreeBaseFallbackDialog', ['default']],
  [
    'components/sidebar/workspace-creation/hook-trust/OrcaYamlTrustDialogHost',
    ['OrcaYamlTrustDialogHost']
  ],
  ['components/provider-accounts/account-switch/AccountSwitchDialog', ['default']],
  ['components/workspace-space/SpaceWindowStatePublisher', ['SpaceWindowStatePublisher']],
  ['components/plain-ssh-terminal/PlainSshTerminalPanels', ['PlainSshTerminalPanels']],
  ['components/editor/markdown/documents/MarkdownTemplatePicker', ['MarkdownTemplatePicker']],
  ['components/tab-bar/recent-switcher/RecentTabSwitcher', ['default']],
  [
    'components/skills/freshness/SkillFreshnessUpdateDialogHost',
    ['SkillFreshnessUpdateDialogHost']
  ],
  [
    'components/star-nag/StarNagAgentValueMomentObserver',
    ['SecondaryStarNagRunObserver', 'StarNagAgentValueMomentObserver']
  ],
  [
    'components/settings/mcp-servers/McpStaleTerminalsStartupOffer',
    ['McpStaleTerminalsStartupOffer']
  ],
  ['components/onboarding/telemetry/TelemetryFirstLaunchSurface', ['TelemetryFirstLaunchSurface']],
  ['components/wsl-host-set-aside/WslHostSetAsideDialogHost', ['WslHostSetAsideDialogHost']],
  ['components/wsl-move/WslMoveDialog', ['WslMoveDialogHost']],
  [
    'components/agent-cli-update/AgentCliUpdateFailedDialogHost',
    ['AgentCliUpdateFailedDialogHost']
  ],
  [
    'components/macos-update-requirement/MacosUpdateRequirementHost',
    ['MacosUpdateRequirementHost']
  ],
  ['components/worktree-jump/worktree-jump-palette-preload', ['WorktreeJumpPalette']],
  [
    'components/new-workspace/composer/new-workspace-composer-modal-preload',
    ['NewWorkspaceComposerModal']
  ],
  ['app-shell/root-surfaces/NewWorkspaceComposerSurface', ['NewWorkspaceComposerSurface']],
  [
    'components/right-sidebar/ai-vault/session-list/agent-session-history-dialog-preload',
    ['AiVaultSessionHistoryDialog', 'usePreloadAgentSessionHistoryDialog']
  ]
])

const desktopShellPreloadExports = new Set([
  'RightSidebar',
  'WorktreeJumpPalette',
  'NewWorkspaceComposerModal',
  'AiVaultSessionHistoryDialog'
])

export function trimmedDesktopShellModule(id: string): string | undefined {
  const modulePath = rendererModulePath(id)
  const moduleId = modulePath.replace(/\.[cm]?[jt]sx?$/, '')
  if (desktopShellExports.has(moduleId)) {
    return moduleId
  }
  if (modulePath === 'components/sidebar' || modulePath === 'components/sidebar/') {
    return 'components/sidebar/index'
  }
  return undefined
}

export function isTrimmedManagedDesktopShellModule(id: string): boolean {
  return trimmedDesktopShellModule(id) !== undefined
}

export function stubDesktopShellModule(moduleId: string): string | null {
  const names = desktopShellExports.get(moduleId)
  if (!names) {
    return null
  }
  return names
    .map((name) => {
      if (name === 'default') {
        return 'export default () => null'
      }
      if (desktopShellPreloadExports.has(name)) {
        return `export const ${name} = Object.assign(() => null, { preload: () => Promise.resolve() })`
      }
      if (name === 'askBrowserPagePrompt') {
        return `export const ${name} = () => Promise.resolve(null)`
      }
      if (
        name === 'usePreloadAgentSessionHistoryDialog' ||
        name === 'reportBrowserPagePromptFailed'
      ) {
        return `export const ${name} = () => {}`
      }
      return `export const ${name} = () => null`
    })
    .join('\n')
}
