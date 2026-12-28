import { markdownParserAliases } from './build-plugins/markdown-parser-exports.ts'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { Features } from 'lightningcss'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createKatexWoff2OnlyPlugin } from './build-plugins/katex-woff2-only.ts'
import { createRendererCssSupportedFallbacksPlugin } from './build-plugins/renderer-css-supported-fallbacks.ts'
import { createMinifyLocaleJsonPlugin } from './build-plugins/minify-locale-json.ts'
import { createPdfjsViewerAssetsPlugin } from './build-plugins/pdfjs-viewer-assets.ts'
import { createInlinedWasmAssetsPlugin } from './build-plugins/inlined-wasm-assets.ts'
import { createPierreHighlightsCoreAliasPlugin } from './build-plugins/pierre-highlights-core-alias.ts'
import { createPierreDiffsShikiStubPlugin } from './build-plugins/pierre-diffs-shiki-stub.ts'
import { createViteCacheRetentionPlugin } from './build-plugins/vite-cache-retention.ts'
import {
  ignoreIneffectiveDynamicImport,
  RENDERER_CHUNK_SIZE_WARNING_LIMIT_KB
} from './build-plugins/rollup-warning-filter.ts'
import { reactPluginOptions } from './build-plugins/react-compiler.ts'
import { createDarkBuildMarkerPlugin } from './build-plugins/dark-build-marker.ts'
import {
  createManagedWebTrimPlugin,
  resolveManagedModulePreloadDependencies
} from './build-plugins/managed-web-trim.ts'
import { createWebStaticGzipPlugin } from './build-plugins/web-static-gzip.ts'
import { resolveBuildSourceCommit } from './scripts/build-identity/build-source-commit.mjs'

const isManaged = process.env.VITE_ORCA_MANAGED === '1'
const bootModules = new Set<string>()
const readyAppModules = new Set<string>()
const chatViewModules = new Set<string>()
const readyAppEntries = [
  'src/renderer/src/App.tsx',
  'src/renderer/src/web/web-preload-api.ts',
  'src/renderer/src/i18n/I18nProvider.tsx',
  'src/renderer/src/web/pairing/WebPairingSecurityNotice.tsx',
  'src/renderer/src/components/fengshen-modules/ManagedGuanlanShell.tsx',
  'src/renderer/src/components/fengshen-modules/ManagedAdvisorChatSurface.tsx'
]
const chatViewEntry = 'src/renderer/src/components/native-chat/NativeChatView.tsx'
const nodeModules = /[\\/]node_modules[\\/]/

function normalizeModuleId(id: string): string {
  return id.replaceAll('\\', '/')
}

const { darkBuildDefines }: { darkBuildDefines: () => Record<string, string> } = createRequire(
  import.meta.url
)('./dark-build-switches.cjs')

function createManagedWebBrandingHtmlPlugin() {
  return {
    name: 'guanlan-managed-web-html',
    transformIndexHtml: {
      order: 'pre' as const,
      handler(html: string) {
        if (!isManaged) {
          return html
        }
        return html
          .replace(
            '<link rel="icon" type="image/webp" href="./src/assets/app-icons/orca-blue-preview.webp" />',
            '<link rel="icon" type="image/svg+xml" href="./src/assets/guanlan/guanlan-seal.svg?no-inline" />'
          )
          .replace('<title>Orca Web</title>', '<title>观澜 · 经营参谋</title>')
      }
    }
  }
}

export default defineConfig({
  root: resolve('src/renderer'),
  // Keep direction selectors in sync with the desktop renderer.
  css: { lightningcss: { exclude: Features.DirSelector } },
  cacheDir: resolve('.cache/vite/web'),
  // Resolve assets relatively for reverse-proxy pairing prefixes such as /orca/web-index.html.
  base: './',
  plugins: [
    createManagedWebTrimPlugin({ enabled: isManaged }),
    isManaged && {
      name: 'guanlan-web-static-entry-graph',
      apply: 'build',
      buildEnd(error) {
        bootModules.clear()
        readyAppModules.clear()
        chatViewModules.clear()
        if (error) {
          return
        }

        const ids = [...this.getModuleIds()]
        const readyAppPaths = new Set(readyAppEntries.map((path) => normalizeModuleId(resolve(path))))
        const chatViewPath = normalizeModuleId(resolve(chatViewEntry))
        const collectStaticModules = (
          modules: Set<string>,
          pending: string[],
          ...excluded: Set<string>[]
        ): void => {
          for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
            if (modules.has(id) || excluded.some((earlier) => earlier.has(id))) {
              continue
            }
            modules.add(id)
            for (const dependency of this.getModuleInfo(id)?.importedIds ?? []) {
              pending.push(dependency)
            }
          }
        }
        collectStaticModules(
          bootModules,
          ids.filter((id) => this.getModuleInfo(id)?.isEntry)
        )
        collectStaticModules(
          readyAppModules,
          ids.filter((id) => readyAppPaths.has(normalizeModuleId(id))),
          bootModules
        )
        collectStaticModules(
          chatViewModules,
          ids.filter((id) => normalizeModuleId(id) === chatViewPath),
          bootModules,
          readyAppModules
        )
      }
    },
    createManagedWebBrandingHtmlPlugin(),
    createDarkBuildMarkerPlugin(),
    react(reactPluginOptions()),
    tailwindcss(),
    createRendererCssSupportedFallbacksPlugin(),
    createKatexWoff2OnlyPlugin(),
    createMinifyLocaleJsonPlugin(),
    createPdfjsViewerAssetsPlugin(),
    // The 6.5 KB emitter stays inlined: a .wasm loader needs a top-level await, which splits every renderer chunk.
    createInlinedWasmAssetsPlugin({ keepInlined: ['pierre-highlights-emitter'] }),
    createPierreHighlightsCoreAliasPlugin(),
    createPierreDiffsShikiStubPlugin(),
    createViteCacheRetentionPlugin(),
    createWebStaticGzipPlugin({ enabled: true })
  ],
  define: {
    ORCA_BUILD_COMMIT: JSON.stringify(resolveBuildSourceCommit()),
    ...darkBuildDefines()
  },
  resolve: {
    alias: {
      ...markdownParserAliases,
      // Pin the browser-safe UMD entry so an unpatched package.json cannot bundle lib/addon-ligatures.mjs (which imports node:diagnostics_channel).
      '@xterm/addon-ligatures': resolve(
        'node_modules/@xterm/addon-ligatures/lib/addon-ligatures.js'
      ),
      '@renderer': resolve('src/renderer/src'),
      '@': resolve('src/renderer/src')
    }
  },
  build: {
    outDir: resolve('out/web'),
    emptyOutDir: true,
    reportCompressedSize: false,
    chunkSizeWarningLimit: RENDERER_CHUNK_SIZE_WARNING_LIMIT_KB,
    target: 'es2022',
    // Match Tailwind CSS v4's browser floor so Lightning CSS minify does not re-emit lab() fallbacks.
    cssTarget: ['chrome111', 'safari16.4', 'firefox128'],
    modulePreload: isManaged
      ? { polyfill: false, resolveDependencies: resolveManagedModulePreloadDependencies }
      : undefined,
    rollupOptions: {
      input: resolve('src/renderer/web-index.html'),
      onwarn: ignoreIneffectiveDynamicImport,
      output: {
        charset: 'ascii',
        ...(isManaged
          ? {
              codeSplitting: {
                includeDependenciesRecursively: false,
                groups: [
                  {
                    name: 'react-vendor',
                    priority: 50,
                    test: (id: string) =>
                      bootModules.has(id) &&
                      /[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/.test(id)
                  },
                  {
                    name: 'web-boot',
                    priority: 40,
                    test: (id: string) => bootModules.has(id)
                  },
                  {
                    name: 'managed-vendor',
                    priority: 35,
                    test: (id: string) => readyAppModules.has(id) && nodeModules.test(id)
                  },
                  {
                    name: 'managed-store',
                    priority: 30,
                    test: (id: string) =>
                      readyAppModules.has(id) &&
                      normalizeModuleId(id).includes('/src/renderer/src/store/')
                  },
                  {
                    name: 'managed-app-core',
                    priority: 25,
                    test: (id: string) => readyAppModules.has(id)
                  },
                  {
                    name: 'managed-chat-vendor',
                    priority: 20,
                    test: (id: string) => chatViewModules.has(id) && nodeModules.test(id)
                  },
                  {
                    name: 'managed-chat-view',
                    priority: 15,
                    test: (id: string) => chatViewModules.has(id)
                  }
                ]
              }
            }
          : {})
      }
    }
  },
  worker: {
    format: 'es',
    plugins: () => [
      createManagedWebTrimPlugin({ enabled: isManaged }),
      createInlinedWasmAssetsPlugin(),
      createPierreDiffsShikiStubPlugin()
    ],
    rollupOptions: {
      output: { charset: 'ascii' }
    }
  }
})
