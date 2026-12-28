import { posix } from 'node:path'
import type { Plugin } from 'vite'
import {
  cleanId,
  isTrimmedManagedChatModule,
  isTrimmedManagedDesktopShellModule,
  MANAGED_CHAT_PREFIX,
  stubDesktopShellModule,
  stubManagedChatModule,
  trimmedDesktopShellModule,
  trimmedManagedChatModule
} from './managed-web-trim-chat.ts'

export { isTrimmedManagedChatModule, isTrimmedManagedDesktopShellModule }

export const MANAGED_KEEP_LOCALES = new Set(['zh', 'en'])

const localePrefix = '\0guanlan-trimmed-locale:'
const desktopPrefix = '\0guanlan-trimmed-desktop:'
const desktopShellPrefix = '\0guanlan-trimmed-desktop-shell:'
const corePreload = /^(?:web-index|react-vendor|web-boot)(?:-[\w-]+)?\.js$/
const maxHtmlPreloads = 8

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
    return Reflect.has(target, key, receiver) ? Reflect.get(target, key, receiver) : inert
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
      if (enabled !== true) {
        return null
      }
      const path = cleanId(source)
      const resolvedPath =
        path.startsWith('.') && importer ? posix.join(posix.dirname(cleanId(importer)), path) : path
      const locale = trimmedLocale(resolvedPath)
      if (locale) {
        return `${localePrefix}${locale}`
      }
      const shellModule = trimmedDesktopShellModule(resolvedPath)
      if (shellModule) {
        return `${desktopShellPrefix}${shellModule}`
      }
      const chatModule = trimmedManagedChatModule(resolvedPath)
      if (chatModule) {
        return `${MANAGED_CHAT_PREFIX}${chatModule}`
      }
      if (!isTrimmedManagedDesktopAsset(path)) {
        return null
      }
      const query = source.split('?')[1]?.split('#', 1)[0] ?? ''
      if (/(?:^|&)(?:shared)?worker(?:[=&]|$)/.test(query)) {
        return `${desktopPrefix}worker`
      }
      if (/(?:^|&)url(?:[=&]|$)/.test(query) || path.endsWith('.wasm')) {
        return `${desktopPrefix}url`
      }
      if (/(?:^|\/)@monaco-editor\/react(?:\/|$)/.test(path)) {
        return `${desktopPrefix}react`
      }
      if (/(?:^|\/)web-tree-sitter(?:\/|$)/.test(path)) {
        return `${desktopPrefix}parser`
      }
      return `${desktopPrefix}esm`
    },
    load(id) {
      if (enabled !== true) {
        return null
      }
      if (id.startsWith(localePrefix) || id === `${desktopPrefix}url`) {
        return emptyUrl
      }
      if (id === `${desktopPrefix}worker`) {
        return emptyWorker
      }
      if (id === `${desktopPrefix}react`) {
        return `${desktopStub}export default Editor`
      }
      if (id === `${desktopPrefix}parser`) {
        return `${desktopStub}export default Parser`
      }
      if (id === `${desktopPrefix}esm`) {
        return `${desktopStub}export default inert`
      }
      if (id.startsWith(desktopShellPrefix)) {
        return stubDesktopShellModule(id.slice(desktopShellPrefix.length))
      }
      if (id.startsWith(MANAGED_CHAT_PREFIX)) {
        return stubManagedChatModule(id.slice(MANAGED_CHAT_PREFIX.length))
      }
      return null
    }
  }
}
