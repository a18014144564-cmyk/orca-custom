import { posix } from 'node:path'
import type { Plugin } from 'vite'

export const MANAGED_KEEP_LOCALES = new Set(['zh', 'en'])

const localePrefix = '\0guanlan-trimmed-locale:'
const desktopPrefix = '\0guanlan-trimmed-desktop:'
const desktopShellPrefix = '\0guanlan-trimmed-desktop-shell:'
const corePreload = /^(?:web-index|react-vendor|web-boot)(?:-[\w-]+)?\.js$/
const maxHtmlPreloads = 8

function cleanId(id: string): string {
  return (id.split(/[?#]/, 1)[0] ?? '').replaceAll('\\', '/')
}

function trimmedLocale(id: string): string | undefined {
  const locale = /(?:^@(?:renderer)?\/|(?:^|\/)src\/)i18n\/locales\/([\w-]+)\.json$/.exec(
    cleanId(id)
  )?.[1]
  return locale && locale !== 'en-runtime-required' && !MANAGED_KEEP_LOCALES.has(locale)
    ? locale
    : undefined
}

export function isTrimmedManagedLocale(id: string): boolean {
  return trimmedLocale(id) !== undefined
}

export function isTrimmedManagedDesktopAsset(id: string): boolean {
  const path = cleanId(id)
  return (
    /(?:^|\/node_modules\/)(?:monaco-editor|@monaco-editor\/react|@vscode\/tree-sitter-wasm|web-tree-sitter)(?:\/|$)/.test(
      path
    ) ||
    /(?:^|\/)(?:(?:ts|css|html|json|editor|jsonc-aware-json)\.worker|editor\.api)(?:\.[cm]?[jt]s)?$/.test(
      path
    ) ||
    /(?:^|\/)tree-sitter-[^/]+\.wasm$/.test(path)
  )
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
  ['components/skills/freshness/SkillFreshnessUpdateDialogHost', ['SkillFreshnessUpdateDialogHost']],
  [
    'components/star-nag/StarNagAgentValueMomentObserver',
    ['SecondaryStarNagRunObserver', 'StarNagAgentValueMomentObserver']
  ],
  ['components/settings/mcp-servers/McpStaleTerminalsStartupOffer', ['McpStaleTerminalsStartupOffer']],
  ['components/onboarding/telemetry/TelemetryFirstLaunchSurface', ['TelemetryFirstLaunchSurface']],
  ['components/wsl-host-set-aside/WslHostSetAsideDialogHost', ['WslHostSetAsideDialogHost']],
  ['components/wsl-move/WslMoveDialog', ['WslMoveDialogHost']],
  ['components/agent-cli-update/AgentCliUpdateFailedDialogHost', ['AgentCliUpdateFailedDialogHost']],
  ['components/macos-update-requirement/MacosUpdateRequirementHost', ['MacosUpdateRequirementHost']],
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

function trimmedDesktopShellModule(id: string): string | undefined {
  const path = posix.normalize(cleanId(id))
  const modulePath = /(?:^@(?:renderer)?\/|(?:^|\/)src\/renderer\/src\/)(.+)$/.exec(path)?.[1] ?? path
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

function stubDesktopShellModule(moduleId: string): string | null {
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

export function resolveManagedModulePreloadDependencies(
  _filename: string,
  deps: string[],
  context: { hostId: string; hostType: 'html' | 'js' }
): string[] {
  if (context.hostType !== 'html') {
    return deps
  }

  let remaining = maxHtmlPreloads - deps.filter((dep) => cleanId(dep).endsWith('.css')).length
  return deps.filter((dep) => {
    const path = cleanId(dep)
    if (path.endsWith('.css')) {
      return true
    }
    if (remaining > 0 && corePreload.test(posix.basename(path))) {
      remaining--
      return true
    }
    return false
  })
}

const emptyUrl = "export default ''"
const emptyWorker = `export default class DisabledDesktopWorker {
  postMessage() {}
  terminate() {}
  addEventListener() {}
  removeEventListener() {}
  dispatchEvent() { return false }
}`

const inertExports = [
  'AccessibilitySupport',
  'CancellationToken',
  'CancellationTokenSource',
  'CommandsRegistry',
  'CompletionItemInsertTextRule',
  'CompletionItemKind',
  'CompletionItemTag',
  'ContentWidgetPositionPreference',
  'CursorChangeReason',
  'Delayer',
  'Disposable',
  'DocumentHighlightKind',
  'EditorAutoIndentStrategy',
  'EditorOption',
  'EditorType',
  'Emitter',
  'EndOfLinePreference',
  'EndOfLineSequence',
  'HoverOperation',
  'InMemoryClipboardMetadataManager',
  'InjectedTextCursorStops',
  'JSONSchemaService',
  'JSONWorker',
  'KeyCode',
  'KeyMod',
  'LookaheadIterator',
  'MarkerSeverity',
  'MarkerTag',
  'MouseTargetType',
  'Node',
  'OverlayWidgetPositionPreference',
  'OverviewRulerLane',
  'PasteAction',
  'Position',
  'Query',
  'Range',
  'ReferenceWidget',
  'RenderLineNumbersType',
  'ScrollbarVisibility',
  'ScrollType',
  'Selection',
  'SelectionDirection',
  'SelectionType',
  'StandaloneServices',
  'SymbolKind',
  'SymbolTag',
  'Token',
  'TrackedRangeStickiness',
  'Tree',
  'TreeCursor',
  'URI',
  'Uri',
  'WrappingIndent',
  'conf',
  'editor',
  'initialize',
  'language',
  'languages',
  'typescript'
]

const desktopStub = `
const inert = new Proxy(function () {}, {
  get(target, key, receiver) {
    if (key === 'then') return undefined
    if (key === Symbol.toPrimitive) return () => 0
    if (key === Symbol.iterator) return function* () {}
    return Reflect.has(target, key) ? Reflect.get(target, key, receiver) : inert
  },
  apply() { return inert },
  construct() { return inert }
})
export const Editor = () => null
export const DiffEditor = Editor
export const loader = { config() {}, async init() { return inert } }
export const useMonaco = () => null
export const MonacoEnvironment = { getWorkerUrl: () => '' }
export class Language { static async load() { return new Language() } }
export class Parser {
  static Language = Language
  static async init() {}
  setLanguage() {}
  setLogger() {}
  parse() { return null }
  reset() {}
  delete() {}
}
export const LANGUAGE_VERSION = 0
export const MIN_COMPATIBLE_VERSION = 0
${inertExports.map((name) => `export const ${name} = inert`).join('\n')}
`

export function createManagedWebTrimPlugin(options: { enabled?: boolean } = {}): Plugin {
  const enabled = options.enabled ?? process.env.VITE_ORCA_MANAGED === '1'
  return {
    name: 'guanlan-managed-web-trim',
    apply: 'build',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!enabled) {
        return null
      }
      const path = cleanId(source)
      const resolvedPath =
        path.startsWith('.') && importer ? posix.join(posix.dirname(cleanId(importer)), path) : path
      const locale = trimmedLocale(resolvedPath)
      if (locale) {
        return localePrefix + locale
      }
      const shellModule = trimmedDesktopShellModule(resolvedPath)
      if (shellModule) {
        return desktopShellPrefix + shellModule
      }
      if (!isTrimmedManagedDesktopAsset(path)) {
        return null
      }
      const query = source.split('?')[1]?.split('#', 1)[0] ?? ''
      if (/(?:^|&)(?:shared)?worker(?:[=&]|$)/.test(query)) {
        return desktopPrefix + 'worker'
      }
      if (/(?:^|&)url(?:[=&]|$)/.test(query) || path.endsWith('.wasm')) {
        return desktopPrefix + 'url'
      }
      if (/(?:^|\/)@monaco-editor\/react(?:\/|$)/.test(path)) {
        return desktopPrefix + 'react'
      }
      if (/(?:^|\/)web-tree-sitter(?:\/|$)/.test(path)) {
        return desktopPrefix + 'parser'
      }
      return desktopPrefix + 'esm'
    },
    load(id) {
      if (!enabled) {
        return null
      }
      if (id.startsWith(localePrefix) || id === desktopPrefix + 'url') {
        return emptyUrl
      }
      if (id === desktopPrefix + 'worker') {
        return emptyWorker
      }
      if (id === desktopPrefix + 'react') {
        return desktopStub + 'export default Editor'
      }
      if (id === desktopPrefix + 'parser') {
        return desktopStub + 'export default Parser'
      }
      if (id === desktopPrefix + 'esm') {
        return desktopStub + 'export default inert'
      }
      if (id.startsWith(desktopShellPrefix)) {
        return stubDesktopShellModule(id.slice(desktopShellPrefix.length))
      }
      return null
    }
  }
}
