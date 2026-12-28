import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  createManagedWebTrimPlugin,
  isTrimmedManagedDesktopAsset,
  isTrimmedManagedLocale,
  resolveManagedModulePreloadDependencies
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

  it.each(['heic-to', 'heic-to/csp', 'react', '@/components/fengshen-modules/GuanlanBrand'])(
    'passes %s through in managed web',
    (source) => {
      expect(trimModule(true, source)).toEqual(passedThrough)
    }
  )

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
    const deps = ['assets/i18n-lazy.js', 'assets/ts.worker-editor.js', ...core, css, 'assets/store.js']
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
