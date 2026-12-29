import { execFile } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  createManagedWebTrimPlugin,
  isManagedViewStoreShim,
  isTrimmedManagedChatModule,
  isTrimmedManagedDesktopAsset,
  isTrimmedManagedDesktopShellModule,
  isTrimmedManagedLocale,
  resolveManagedModulePreloadDependencies,
  trimManagedLocaleCatalog
} from './managed-web-trim.ts'
import { precompressStaticDir } from './web-static-gzip.ts'

function trimModule(enabled: boolean, source: string, importer?: string) {
  const { resolveId, load } = createManagedWebTrimPlugin({ enabled })
  if (typeof resolveId !== 'function' || typeof load !== 'function') {
    throw new Error('Expected callable trim hooks')
  }
  const id: unknown = Reflect.apply(resolveId, undefined, [source, importer, { isEntry: false }])
  const code: unknown = typeof id === 'string' ? Reflect.apply(load, undefined, [id]) : null
  return { id, code }
}

const locales = ['de', 'es', 'fr', 'ja', 'ko', 'pt', 'ru', 'tr', 'zh-Hant']
const desktopAssets = [
  'monaco-editor',
  '@monaco-editor/react',
  'ts.worker',
  'monaco-editor/esm/vs/editor/editor.api.js',
  '@vscode/tree-sitter-wasm',
  'web-tree-sitter',
  './tree-sitter-cpp.wasm'
]

const passedThrough = { id: null, code: null }

describe('managed locale catalog trimming', () => {
  const catalog = {
    fourZone: { label: '工作区' },
    components: {
      'native-chat': { composer: { send: '发送' }, workerDock: {}, mcp: {} },
      terminal: {}
    },
    auto: {
      web: { login: '登录' },
      components: { NativeChatView: { loading: '加载中' }, RecoverablePage: {}, TerminalPane: {} },
      settings: {}
    },
    settings: {},
    bots: {},
    sourceControl: {},
    wslMove: {},
    terminal: {}
  }
  const expected = {
    fourZone: { label: '工作区' },
    components: { 'native-chat': { composer: { send: '发送' } } },
    auto: {
      web: { login: '登录' },
      components: { NativeChatView: { loading: '加载中' }, RecoverablePage: {} }
    }
  }

  it('keeps managed namespaces and removes desktop keys without mutating the catalog', () => {
    const original = structuredClone(catalog)
    expect(trimManagedLocaleCatalog(catalog)).toEqual(expected)
    expect(catalog).toEqual(original)
  })

  it('ignores invalid catalogs', () => {
    for (const input of [null, undefined, 42, 'invalid', []]) {
      expect(trimManagedLocaleCatalog(input)).toEqual({})
    }
  })

  it.each([true, false])('trims only the managed zh JSON asset (enabled=%s)', (enabled) => {
    const { generateBundle } = createManagedWebTrimPlugin({ enabled })
    if (typeof generateBundle !== 'function') {
      throw new Error('Expected callable generateBundle hook')
    }
    const source = JSON.stringify(catalog, null, 2)
    const zh = {
      type: 'asset',
      fileName: 'assets/zh-abc123.json',
      originalFileNames: ['src/renderer/src/i18n/locales/zh.json'],
      source
    }
    const zhBuffer = {
      type: 'asset',
      fileName: 'assets/zh-def456.json',
      originalFileNames: ['src\\i18n\\locales\\zh.json'],
      source: Buffer.from(source)
    }
    const en = {
      type: 'asset',
      fileName: 'assets/en-abc123.json',
      originalFileNames: ['src/renderer/src/i18n/locales/en.json'],
      source
    }
    Reflect.apply(generateBundle, undefined, [
      {},
      { [zh.fileName]: zh, [zhBuffer.fileName]: zhBuffer, [en.fileName]: en },
      false
    ])
    const result = enabled ? JSON.stringify(expected) : source
    expect(zh.source).toBe(result)
    expect(Buffer.isBuffer(zhBuffer.source)).toBe(true)
    expect(zhBuffer.source.toString()).toBe(result)
    expect(en.source).toBe(source)
  })
})

describe('managed view store shim', () => {
  const renderer = '/orca/src/renderer/src'
  const fengshen = `${renderer}/components/fengshen-modules`
  const storeSources = ['use-app-store-keys', 'actions'].flatMap((name) => [
    `@/store/${name}`,
    `@renderer/store/${name}.ts`,
    `${renderer}/store/${name}.ts`,
    `../../store/${name}`
  ])

  it.each(['ManagedGuanlanShell.tsx', 'ManagedSidebarNav.tsx', 'managed-chat-store.ts'])(
    'provides navigation-only store exports to %s only in managed web',
    (file) => {
      const importer = `${fengshen}/${file}`
      for (const source of storeSources) {
        expect(isManagedViewStoreShim(source, importer)).toBe(true)
        const { id, code } = trimModule(true, source, importer)
        expect(id).toBe('\0guanlan-managed-view-store')
        expect(code).toContain('export function useAppStoreKey')
        expect(code).toContain('export const appStoreActions')
        expect(trimModule(false, source, importer)).toEqual(passedThrough)
      }
    }
  )

  it.each([
    `${fengshen}/ManagedNativeChatPane.tsx`,
    `${fengshen}/ManagedNativeChatPane.ts`,
    `${renderer}/components/native-chat/NativeChatView.tsx`,
    `${renderer}/App.tsx`,
    `${fengshen}-extra/ManagedGuanlanShell.tsx`,
    undefined
  ])('does not shim store imports from %s', (importer) => {
    for (const source of storeSources) {
      expect(isManagedViewStoreShim(source, importer)).toBe(false)
      expect(trimModule(true, source, importer)).toEqual(passedThrough)
      expect(trimModule(false, source, importer)).toEqual(passedThrough)
    }
  })

  it.each(['@/store/index', '@/store/actions-extra', '/other/store/actions.ts'])(
    'does not shim %s in fengshen-modules',
    (source) => {
      const importer = `${fengshen}/ManagedGuanlanShell.tsx`
      expect(isManagedViewStoreShim(source, importer)).toBe(false)
      expect(trimModule(true, source, importer)).toEqual(passedThrough)
    }
  )
})

describe('managed web build trimming', () => {
  it.each(locales)('stubs the %s locale from a relative or resolved import', (locale) => {
    const resolved = `C:\\orca\\src\\renderer\\src\\i18n\\locales\\${locale}.json?url`
    const expected = { id: `\0guanlan-trimmed-locale:${locale}`, code: "export default ''" }
    expect(isTrimmedManagedLocale(resolved)).toBe(true)
    expect(trimModule(true, resolved)).toEqual(expected)
    expect(trimModule(true, `@/i18n/locales/${locale}.json?url`)).toEqual(expected)
    expect(
      trimModule(true, `./locales/${locale}.json?url`, '/orca/src/renderer/src/i18n/load.ts')
    ).toEqual(expected)
  })

  it.each(['zh', 'en', 'en-runtime-required'])('keeps %s in managed web', (locale) => {
    const path = `/orca/src/renderer/src/i18n/locales/${locale}.json?url`
    expect(isTrimmedManagedLocale(path)).toBe(false)
    expect(trimModule(true, path)).toEqual(passedThrough)
  })

  it.each(desktopAssets)('stubs the desktop asset %s', (asset) => {
    expect(isTrimmedManagedDesktopAsset(asset)).toBe(true)
    const result = trimModule(true, asset)
    expect(result.id).toMatch(/^\0guanlan-trimmed-desktop:/)
    expect(result.code).toContain('export default')
  })

  it('provides named desktop exports and stubs for worker and URL imports', () => {
    const { code } = trimModule(true, 'monaco-editor')
    for (const symbol of [
      'Editor',
      'DiffEditor',
      'loader',
      'Range',
      'URI',
      'EditorOption',
      'MouseTargetType',
      'PasteAction',
      'InMemoryClipboardMetadataManager',
      'Parser',
      'Language',
      'languages',
      'editor',
      'KeyMod',
      'KeyCode',
      'MarkerSeverity',
      'Delayer',
      'JSONSchemaService',
      'JSONWorker',
      'ReferenceWidget',
      'conf',
      'initialize',
      'language',
      'typescript'
    ]) {
      expect(code).toMatch(new RegExp(`export (?:const|class) ${symbol}\\b`))
    }
    expect(trimModule(true, './ts.worker?worker&inline').code).toContain(
      'export default class DisabledDesktopWorker'
    )
    expect(trimModule(true, './tree-sitter-cpp.wasm?url').code).toBe("export default ''")
  })

  it('stubs the relative JSONC worker import only in managed web', () => {
    const source = './jsonc-aware-json.worker?worker'
    const importer = '/orca/src/renderer/src/monaco-setup.ts'
    const { id, code } = trimModule(true, source, importer)
    expect(id).toBe('\0guanlan-trimmed-desktop:worker')
    expect(code).toContain('export default class DisabledDesktopWorker')
    expect(trimModule(false, source, importer)).toEqual(passedThrough)
  })

  it.each([
    { path: 'components/sidebar/index', names: ['default'] },
    { path: 'components/app-rail/AppRail', names: ['AppRail'] },
    {
      path: 'components/right-sidebar/right-sidebar-preload',
      names: ['RightSidebar'],
      preload: true
    },
    {
      path: 'components/terminal/workbench/TerminalWorkbenchContainer',
      names: ['TerminalWorkbenchContainer']
    },
    {
      path: 'components/plain-ssh-terminal/PlainSshTerminalPanels',
      names: ['PlainSshTerminalPanels']
    },
    {
      path: 'components/worktree-jump/worktree-jump-palette-preload',
      names: ['WorktreeJumpPalette'],
      preload: true
    },
    {
      path: 'components/new-workspace/composer/new-workspace-composer-modal-preload',
      names: ['NewWorkspaceComposerModal'],
      preload: true
    },
    {
      path: 'components/right-sidebar/ai-vault/session-list/agent-session-history-dialog-preload',
      names: ['AiVaultSessionHistoryDialog'],
      preload: true,
      extraExports: ['export const usePreloadAgentSessionHistoryDialog = () => {}']
    },
    {
      path: 'components/browser-pane/page-prompts/browser-page-prompts',
      names: ['BrowserPagePrompts'],
      extraExports: [
        'export const askBrowserPagePrompt = () => Promise.resolve(null)',
        'export const reportBrowserPagePromptFailed = () => {}'
      ]
    },
    {
      path: 'app-shell/AppWorkspaceShellLazyHosts',
      names: ['BotDialogMounts', 'RightSidebarLazyHost', 'SharedBotPendingPageHost']
    },
    {
      path: 'components/star-nag/StarNagAgentValueMomentObserver',
      names: ['SecondaryStarNagRunObserver', 'StarNagAgentValueMomentObserver']
    }
  ])('stubs $path only in managed web', ({ path, names, preload, extraExports }) => {
    const resolved = `C:\\orca\\src\\renderer\\src\\${path.replaceAll('/', '\\')}.tsx`
    const code = names
      .map((name) => {
        if (name === 'default') {
          return 'export default () => null'
        }
        const component = preload
          ? 'Object.assign(() => null, { preload: () => Promise.resolve() })'
          : '() => null'
        return `export const ${name} = ${component}`
      })
      .concat(extraExports ?? [])
      .join('\n')
    const expected = { id: `\0guanlan-trimmed-desktop-shell:${path}`, code }
    const importer = 'C:\\orca\\src\\renderer\\src\\app-shell\\AppWorkspaceShell.tsx'
    for (const source of [resolved, `@/${path}`, `@renderer/${path}.tsx`, `../${path}`]) {
      expect(trimModule(true, source, importer)).toEqual(expected)
      expect(trimModule(false, source, importer)).toEqual(passedThrough)
    }
    expect(isTrimmedManagedDesktopShellModule(resolved)).toBe(true)
    expect(isTrimmedManagedDesktopShellModule(`@renderer/${path}`)).toBe(true)
  })

  it('recognizes the sidebar directory import without trimming similarly named modules', () => {
    const importer = '/orca/src/renderer/src/App.tsx'
    expect(trimModule(true, './components/sidebar', importer)).toEqual({
      id: '\0guanlan-trimmed-desktop-shell:components/sidebar/index',
      code: 'export default () => null'
    })
    expect(trimModule(false, './components/sidebar', importer)).toEqual(passedThrough)
    expect(trimModule(true, '@/components/sidebar/index-extra')).toEqual(passedThrough)
    expect(trimModule(true, './components/sidebar', '/other/App.tsx')).toEqual(passedThrough)
  })

  it.each([
    'heic-to',
    'heic-to/csp',
    'react',
    '@/components/fengshen-modules/GuanlanBrand',
    '@/components/fengshen-modules/ManagedGuanlanShell',
    '@renderer/components/fengshen-modules/ManagedAdvisorChatSurface.tsx',
    '@/components/fengshen-modules/ManagedSidebarNav',
    '@/app-shell/AppRootSurfaces',
    '@/app-shell/AppBackgroundServices',
    '/orca/src/renderer/src/components/native-chat/NativeChatView.tsx',
    '../native-chat/NativeChatView'
  ])('passes %s through in managed web', (source) => {
    expect(isTrimmedManagedDesktopShellModule(source)).toBe(false)
    expect(
      trimModule(
        true,
        source,
        '/orca/src/renderer/src/components/fengshen-modules/ManagedAdvisorChatSurface.tsx'
      )
    ).toEqual(passedThrough)
  })

  it.each([
    { path: 'components/native-chat/NativeChatResolvedView', names: ['NativeChatResolvedView'] },
    {
      path: 'components/native-chat/host-access/NativeChatSessionGate',
      names: ['NativeChatSessionGate']
    },
    {
      path: 'components/native-chat/usage/NativeChatUsageLimitActions',
      names: [
        'UsageLimitActionsContext',
        'useNativeChatUsageLimitActions',
        'NativeChatUsageLimitActionsProvider'
      ],
      fragments: [
        'UsageLimitActionsContext = createContext(null)',
        'NativeChatUsageLimitActionsProvider = ({ children }) => children'
      ]
    },
    {
      path: 'components/native-chat/composer/controls/NativeChatComposerWorkspace',
      names: ['NativeChatComposerWorkspace']
    },
    {
      path: 'components/native-chat/mcp/NativeChatMcpTray',
      names: ['NativeChatMcpTray', 'NativeChatMcpTrayView']
    },
    {
      path: 'components/bots/use-bot-chat-composer-room',
      names: ['useBotChatComposerRoom', 'BotChatRoom', 'BotWorkspaceChatRoom']
    },
    {
      path: 'components/native-chat/subagents/use-structured-native-chat-subagents',
      names: ['useStructuredNativeChatSubagents'],
      fragments: [
        "layer: { paneKey: '', sessionKey: null, stop: undefined, waiting: undefined }",
        'promptSlot: (card) => card',
        'chip: null',
        'dock: null'
      ]
    },
    {
      path: 'components/native-chat/subagents/NativeChatSubagentSheetLayer',
      names: [
        'NativeChatSubagentSheetHost',
        'NativeChatSubagentSheetPromptSlot',
        'NativeChatSubagentSheetLayer'
      ]
    },
    {
      path: 'components/native-chat/pane/actions/use-native-chat-context-menu',
      names: ['emptyNativeChatContextMenuActions', 'useNativeChatContextMenu'],
      fragments: ['onPointerDownCapture: noop', 'onContextMenuCapture: undefined', 'menu: null']
    },
    {
      path: 'components/native-chat/media/visuals/native-chat-visual-markdown-extension',
      names: ['useNativeChatVisualMarkdownExtension']
    },
    {
      path: 'components/native-chat/paired-server-asks/NativeChatPairedServerAskStack',
      names: ['NativeChatPairedServerAskStack']
    },
    {
      path: 'components/native-chat/NativeChatBotCreateOfferCard',
      names: ['NativeChatBotCreateOfferCard']
    },
    {
      path: 'components/native-chat/bot-items/NativeChatBotItemNoteRow',
      names: ['ItemChip', 'NativeChatBotItemNoteRow']
    },
    {
      path: 'components/native-chat/worker-lifetime/NativeChatWorkerAutoCloseBanner',
      names: ['NativeChatWorkerAutoCloseBanner']
    },
    {
      path: 'components/native-chat/worker-approvals/NativeChatWorkerApprovals',
      names: [
        'NativeChatWorkerApprovalReceipt',
        'NativeChatWorkerApprovalStack',
        'nativeChatWorkerApprovalParty',
        'NativeChatWorkerApprovalTimeline'
      ],
      fragments: ["typeof children === 'function' ? children([]) : (children ?? null)"]
    },
    {
      path: 'components/native-chat/antigravity-auth/native-chat-antigravity-auth',
      names: [
        'NativeChatAntigravityAuthContext',
        'useNativeChatAntigravityAuth',
        'NativeChatAntigravityAuthProvider'
      ]
    },
    {
      path: 'components/native-chat/host-access/NativeChatInstallSlot',
      names: ['useNativeChatInstallSlot', 'nativeChatInstallSlotState', 'NativeChatInstallSlot'],
      fragments: [
        "const NONE = { kind: 'none' }",
        "agent: props?.agent ?? 'opencode'",
        "agentLabel: props?.agent ?? 'opencode'",
        'slot: NONE',
        'signIn: null',
        'sendBlockedReason: null',
        'unavailableHint: undefined',
        'antigravityAuth: null'
      ]
    },
    {
      path: 'components/native-chat/pane/actions/use-native-chat-hand-off',
      names: ['useNativeChatHandOff']
    },
    {
      path: 'components/native-chat/queue/NativeChatQueuedMessageRows',
      names: ['NativeChatQueuedMessageRows'],
      fragments: ['props.cards.map((card) => props.renderCard(card))']
    },
    {
      path: 'components/native-chat/pane/actions/NativeChatPaneHeader',
      names: ['NativeChatPaneHeader', 'nativeChatPaneHeader'],
      fragments: [
        'export const NativeChatPaneHeader = () => null',
        'export const nativeChatPaneHeader = () => null'
      ]
    },
    {
      path: 'components/native-chat/automation-run/NativeChatAutomationSavedRow',
      names: ['NativeChatAutomationSavedRow'],
      fragments: ['export const NativeChatAutomationSavedRow = () => null']
    },
    {
      path: 'components/native-chat/links/previews/NativeChatLinkPeek',
      names: ['NativeChatLinkPeek'],
      fragments: ['export const NativeChatLinkPeek = ({ children }) => children ?? null']
    },
    {
      path: 'components/bots/avatars/BotAvatar',
      names: ['BotAvatar', 'CarriedBotAvatar', 'BotAvatarTile'],
      fragments: [
        'export const BotAvatar = () => null',
        'export const CarriedBotAvatar = () => null',
        'export const BotAvatarTile = () => null'
      ]
    },
    {
      path: 'components/bots/create/BotFirstScreen',
      names: ['BotFirstScreen'],
      fragments: ['export const BotFirstScreen = () => null']
    }
  ])('stubs chat module $path only in managed web', ({ path, names, fragments = [] }) => {
    const resolved = `C:\\orca\\src\\renderer\\src\\${path.replaceAll('/', '\\')}.tsx?build`
    const importer = 'C:\\orca\\src\\renderer\\src\\components\\native-chat\\NativeChatView.tsx'
    const relative = path.startsWith('components/native-chat/')
      ? `./${path.slice('components/native-chat/'.length)}`
      : `../${path.slice('components/'.length)}`
    for (const source of [resolved, `@/${path}`, `@renderer/${path}.tsx`, relative]) {
      const { id, code } = trimModule(true, source, importer)
      expect(id).toBe(`\0guanlan-trimmed-chat:${path}`)
      for (const fragment of [...names.map((name) => `export const ${name} =`), ...fragments]) {
        expect(code).toContain(fragment)
      }
      expect(trimModule(false, source, importer)).toEqual(passedThrough)
    }
    expect(isTrimmedManagedChatModule(resolved)).toBe(true)
    expect(isTrimmedManagedChatModule(`@renderer/${path}`)).toBe(true)
  })

  it.each([
    'NativeChatView',
    'NativeChatStructuredSession',
    'NativeChatMessageList',
    'composer/NativeChatComposer',
    'markdown/NativeChatMarkdown',
    'NativeChatResolvedView-extra'
  ])('does not trim chat module %s in managed web', (path) => {
    const source = `@/components/native-chat/${path}.tsx`
    expect(isTrimmedManagedChatModule(source)).toBe(false)
    expect(trimModule(true, source)).toEqual(passedThrough)
  })

  it('passes all locales and desktop assets through in unmanaged web', () => {
    for (const source of [
      ...[...locales, 'zh', 'en', 'en-runtime-required'].map(
        (locale) => `/orca/src/renderer/src/i18n/locales/${locale}.json?url`
      ),
      ...desktopAssets,
      'monaco-editor/esm/vs/language/typescript/ts.worker.js?worker'
    ]) {
      expect(trimModule(false, source)).toEqual(passedThrough)
    }
  })

  it('caps HTML preloads but leaves lazy JavaScript preloads unchanged', () => {
    const core = [
      'assets/react-vendor-react.js',
      'assets/web-boot-boot.js',
      ...Array.from({ length: 8 }, (_, i) => `assets/web-index-${i}.js`)
    ]
    const css = 'assets/web-index-style.css'
    const deps = [
      'assets/i18n-lazy.js',
      'assets/ts.worker-editor.js',
      ...core,
      css,
      'assets/store.js'
    ]
    expect(
      resolveManagedModulePreloadDependencies('assets/web-index.js', deps, {
        hostId: 'web-index.html',
        hostType: 'html'
      })
    ).toEqual([...core.slice(0, 7), css])
    expect(
      resolveManagedModulePreloadDependencies('assets/web-index.js', deps, {
        hostId: 'assets/web-index.js',
        hostType: 'js'
      })
    ).toBe(deps)
  })
})

describe('static web gzip', () => {
  it('compresses all eligible files, including tiny and nested assets, and skips sidecars', async () => {
    const tmp = process.env.TMPDIR || process.env.TEMP || process.env.TMP || '/tmp'
    const dir = await mkdtemp(join(tmp, 'web-static-gzip-'))
    try {
      await mkdir(join(dir, 'assets'))
      const files = new Map([
        ['assets/index.js', Buffer.from('let a = 1;')],
        ['assets/index.css', Buffer.from('a{}')],
        ['web-index.html', Buffer.from('<html>观澜</html>')],
        ['assets/zh.json', Buffer.from('{}')],
        ['assets/icon.svg', Buffer.from('<svg/>')],
        ['assets/tiny.wasm', Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])]
      ])
      for (const [name, data] of files) {
        await writeFile(join(dir, name), data)
      }
      await writeFile(join(dir, 'assets/index.js.gz'), 'stale sidecar')
      const skipped = ['assets/image.png', 'assets/other.js.gz', 'assets/other.css.br']
      for (const name of skipped) {
        await writeFile(join(dir, name), 'untouched')
      }

      const totals = await precompressStaticDir(dir, { concurrency: 2 })
      let rawBytes = 0
      let gzipBytes = 0
      for (const [name, data] of files) {
        const compressed = await readFile(join(dir, `${name}.gz`))
        expect(gunzipSync(compressed)).toEqual(data)
        rawBytes += data.length
        gzipBytes += compressed.length
      }
      expect(totals).toEqual({
        compressedCount: files.size,
        totalRawBytes: rawBytes,
        totalGzipBytes: gzipBytes
      })
      for (const name of skipped) {
        expect(await readFile(join(dir, name), 'utf8')).toBe('untouched')
        await expect(access(join(dir, `${name}.gz`))).rejects.toMatchObject({ code: 'ENOENT' })
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

const verifyScriptPath = fileURLToPath(
  new URL('../scripts/web-build/execution/verify-web-build.mjs', import.meta.url)
)

async function writeManagedFixture(chunks: Map<string, string>) {
  const tmp = process.env.TMPDIR || process.env.TEMP || process.env.TMP || '/tmp'
  const dir = await mkdtemp(join(tmp, 'managed-web-verify-'))
  await mkdir(join(dir, 'assets'))
  const html = [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<title>观澜 · 经营参谋</title>',
    '<link rel="icon" href="./assets/guanlan-seal.svg" />',
    '<script type="module" src="./assets/web-index-boot.js"></script>',
    '</head>',
    '<body></body>',
    '</html>'
  ].join('\n')
  await writeFile(join(dir, 'web-index.html'), html)
  await writeFile(join(dir, 'assets/guanlan-seal.svg'), '<svg/>')
  await writeFile(join(dir, 'assets/web-index-boot.js'), 'export const boot = 1\n')
  for (const [name, source] of chunks) {
    await writeFile(join(dir, 'assets', name), source)
  }
  return dir
}

function runVerifyWebBuild(indexPath: string) {
  return new Promise<{ code: number; stderr: string }>((resolvePromise) => {
    execFile(
      process.execPath,
      [verifyScriptPath, indexPath, '--skip-gzip-check'],
      { env: { ...process.env, VITE_ORCA_MANAGED: '1' } },
      (error, _stdout, stderr) => {
        const code = typeof error?.code === 'number' ? error.code : error ? 1 : 0
        resolvePromise({ code, stderr })
      }
    )
  })
}

const acyclicManagedChunks = new Map([
  [
    'ManagedApp-abc123.js',
    "import { core } from './managed-app-core-abc123.js'\nconsole.log(core)\n"
  ],
  ['ManagedGuanlanShell-abc123.js', "import './ManagedApp-abc123.js'\n"],
  ['managed-app-core-abc123.js', 'export const core = 1\n'],
  ['ManagedNativeChatPane-abc123.js', "import './managed-chat-view-abc123.js'\n"],
  ['managed-chat-view-abc123.js', 'export const chat = 1\n']
])

describe('managed web chunk cycle verification', () => {
  it('keeps managed-app-core without a standalone store group', async () => {
    const source = await readFile(new URL('../vite.web.config.ts', import.meta.url), 'utf8')
    expect(source).not.toContain("name: 'managed-store'")
    expect(source).toContain("name: 'managed-app-core'")
  })

  it('passes verify-web-build for an acyclic managed build', async () => {
    const dir = await writeManagedFixture(acyclicManagedChunks)
    try {
      const result = await runVerifyWebBuild(join(dir, 'web-index.html'))
      expect(result.stderr).toBe('')
      expect(result.code).toBe(0)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('fails verify-web-build on a cross-chunk static import cycle', async () => {
    const chunks = new Map(acyclicManagedChunks)
    chunks.set(
      'managed-app-core-abc123.js',
      "import './managed-other-abc123.js'\nexport const core = 1\n"
    )
    chunks.set(
      'managed-other-abc123.js',
      "import './managed-app-core-abc123.js'\nexport const other = 1\n"
    )
    const dir = await writeManagedFixture(chunks)
    try {
      const result = await runVerifyWebBuild(join(dir, 'web-index.html'))
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('static import cycle')
      const cyclePath = [
        'managed-app-core-abc123.js',
        'managed-other-abc123.js',
        'managed-app-core-abc123.js'
      ]
        .map((name) => join('assets', name))
        .join(' -> ')
      expect(result.stderr).toContain(cyclePath)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('fails verify-web-build when a standalone managed-store chunk exists', async () => {
    const chunks = new Map(acyclicManagedChunks)
    chunks.set('managed-store-abc123.js', 'export const store = 1\n')
    const dir = await writeManagedFixture(chunks)
    try {
      const result = await runVerifyWebBuild(join(dir, 'web-index.html'))
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('managed-store')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
