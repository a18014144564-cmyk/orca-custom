import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname, relative, resolve } from 'node:path'

const args = process.argv.slice(2)
const indexPath = resolve(
  args.find((arg) => arg !== '--skip-gzip-check') ?? 'out/web/web-index.html'
)
const outDir = dirname(indexPath)
const legacyLayout = /(?:^|[\\/])out[\\/]renderer$/.test(outDir)
const skipGzipCheck = legacyLayout || args.includes('--skip-gzip-check')
const html = await readFile(indexPath, 'utf8')

const absoluteAssetReference = /\b(?:src|href)\s*=\s*["']?\/assets\//i.exec(html)

if (absoluteAssetReference) {
  console.error(
    `Web build must use relative asset URLs for reverse-proxy pairing URLs; found ${absoluteAssetReference[0]} in ${indexPath}`
  )
  process.exit(1)
}

const staticExtensions = new Set(['.js', '.css', '.html', '.json', '.svg', '.wasm'])

async function listFiles(dir) {
  const files = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path)))
    } else if (entry.isFile()) {
      files.push(path)
    }
  }
  return files
}

const files = new Set(await listFiles(outDir))
const staticFiles = [...files].filter((path) => staticExtensions.has(extname(path)))
const missingGz = staticFiles.filter((path) => !files.has(`${path}.gz`))

function localAsset(from, url) {
  if (!url || /^(?:[\\/]|[\w+.-]+:|[?#])/.test(url)) {
    return undefined
  }
  const path = resolve(dirname(from), decodeURIComponent(url.split(/[?#]/, 1)[0]))
  return files.has(path) ? path : undefined
}

const firstScreen = new Set([indexPath])
let modulePreloads = 0
for (const [, rawTag, attributes] of html.matchAll(/<!--[\s\S]*?-->|<(link|script)\b([^>]*)>/gi)) {
  if (!rawTag) {
    continue
  }
  const tag = rawTag.toLowerCase()
  const attrs = new Map(
    [...attributes.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map(
      ([, key, doubleQuoted, singleQuoted, unquoted]) => [
        key.toLowerCase(),
        doubleQuoted ?? singleQuoted ?? unquoted
      ]
    )
  )
  const rel = attrs.get('rel')?.toLowerCase().split(/\s+/) ?? []
  if (tag === 'link' && rel.includes('modulepreload')) {
    modulePreloads++
  }
  const url =
    tag === 'link' && rel.includes('stylesheet')
      ? attrs.get('href')
      : tag === 'script' && attrs.get('type')?.toLowerCase() === 'module'
        ? attrs.get('src')
        : undefined
  const path = localAsset(indexPath, url)
  if (path) {
    firstScreen.add(path)
  }
}

const moduleSyntax =
  /(?:\bimport\s*(?:(?:[\w$]+(?:\s*,\s*)?)?(?:\{[^{}]*\}|\*\s*as\s+[\w$]+)?\s*\bfrom\s*)?|\bexport\s*(?:\{[^{}]*\}|\*(?:\s*as\s+[\w$]+)?)\s*from\s*)(["'])(\.\.?\/[^"'\r\n]+)\1|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/g

async function addStaticDependencies(paths, knownClosure) {
  for (const file of paths) {
    if (knownClosure?.has(file) || extname(file) !== '.js') {
      continue
    }
    const source = await readFile(file, 'utf8')
    for (const [, , specifier] of source.matchAll(moduleSyntax)) {
      const dependency = localAsset(file, specifier)
      if (dependency && extname(dependency) === '.js') {
        paths.add(dependency)
      }
    }
  }
}

async function buildStaticImportGraph(paths) {
  const graph = new Map()
  for (const file of paths) {
    if (extname(file) !== '.js') {
      continue
    }
    const dependencies = new Set()
    const source = await readFile(file, 'utf8')
    for (const [, , specifier] of source.matchAll(moduleSyntax)) {
      const dependency = localAsset(file, specifier)
      if (dependency && extname(dependency) === '.js' && dependency !== file) {
        dependencies.add(dependency)
      }
    }
    graph.set(file, dependencies)
  }
  return graph
}

function findStaticImportCycles(graph) {
  const cycles = []
  const visited = new Set()
  const onStack = new Set()
  const stack = []
  const visit = (file) => {
    visited.add(file)
    onStack.add(file)
    stack.push(file)
    for (const dependency of graph.get(file) ?? []) {
      if (onStack.has(dependency)) {
        cycles.push([...stack.slice(stack.indexOf(dependency)), dependency])
      } else if (!visited.has(dependency)) {
        visit(dependency)
      }
    }
    stack.pop()
    onStack.delete(file)
  }
  for (const file of graph.keys()) {
    if (!visited.has(file)) {
      visit(file)
    }
  }
  return cycles
}

await addStaticDependencies(firstScreen)

async function sizeOf(paths) {
  const sizes = await Promise.all([...paths].map(async (path) => (await stat(path)).size))
  return sizes.reduce((sum, size) => sum + size, 0)
}

function sizeOfGzip(paths) {
  const sidecars = [...paths].map((path) => `${path}.gz`)
  return sidecars.every((path) => files.has(path)) ? sizeOf(sidecars) : 'n/a (missing .gz)'
}

function findEntryChunks(name) {
  const pattern = new RegExp(`^${name}-[\\w-]+\\.js$`)
  return staticFiles.filter((path) => pattern.test(basename(path)))
}

async function logStage(name, paths) {
  const [rawBytes, gzipBytes] = await Promise.all([sizeOf(paths), sizeOfGzip(paths)])
  console.log(`Web ${name}: ${paths.size} files, raw bytes: ${rawBytes}, gzip bytes: ${gzipBytes}`)
}

const [firstScreenRawBytes, firstScreenGzipBytes, totalRawBytes] = await Promise.all([
  sizeOf(firstScreen),
  sizeOfGzip(firstScreen),
  sizeOf(staticFiles)
])
console.log(`Web HTML modulepreloads: ${modulePreloads}`)
console.log(
  `Web first screen: ${firstScreen.size} requests, raw bytes: ${firstScreenRawBytes}, gzip bytes: ${firstScreenGzipBytes}`
)
console.log(
  `Web static output: ${staticFiles.length} files, raw bytes: ${totalRawBytes}, missing .gz: ${missingGz.length}`
)

const errors = []
if (!skipGzipCheck && missingGz.length) {
  errors.push(
    `Missing static gzip files:\n${missingGz.map((path) => `  ${relative(outDir, path)}.gz`).join('\n')}`
  )
}
if (!legacyLayout && process.env.VITE_ORCA_MANAGED === '1') {
  if (!html.includes('<title>观澜 · 经营参谋</title>') || !html.includes('guanlan-seal')) {
    errors.push(`Managed web branding is missing from ${indexPath}`)
  }
  if (modulePreloads > 20) {
    errors.push(`Managed web HTML has ${modulePreloads} modulepreloads; maximum is 20`)
  }
  const trimmedAsset =
    /^(?:(?:de|es|fr|ja|ko|pt|ru|tr|zh-Hant)(?:-[\w-]+)?\.json|(?:ts|css|html|json|jsonc-aware-json|editor)\.worker[^/]*\.js|tree-sitter-[^/]+\.wasm)$/
  const unexpected = staticFiles.filter((path) => trimmedAsset.test(basename(path)))
  if (unexpected.length) {
    errors.push(
      `Managed web contains desktop assets or trimmed locales:\n${unexpected.map((path) => `  ${relative(outDir, path)}`).join('\n')}`
    )
  }

  const stage2Entries = [
    'App',
    'web-preload-api',
    'I18nProvider',
    'WebPairingSecurityNotice',
    'ManagedGuanlanShell',
    'ManagedAdvisorChatSurface'
  ]
  const requiredEntries = ['App', 'ManagedGuanlanShell', 'NativeChatView']
  const entryChunks = new Map(
    [...stage2Entries, 'NativeChatView'].map((name) => [name, findEntryChunks(name)])
  )
  for (const name of requiredEntries) {
    if (!entryChunks.get(name).length) {
      errors.push(`Managed web is missing the ${name}-*.js entry chunk`)
    }
  }

  const stage2 = new Set([
    ...firstScreen,
    ...stage2Entries.flatMap((name) => entryChunks.get(name))
  ])
  await addStaticDependencies(stage2, firstScreen)
  const stage3 = new Set([...stage2, ...entryChunks.get('NativeChatView')])
  await addStaticDependencies(stage3, stage2)
  const stage3Increment = new Set([...stage3].filter((path) => !stage2.has(path)))

  await logStage('Stage 2', stage2)
  await logStage('Stage 3', stage3)
  await logStage('Stage 3 increment', stage3Increment)

  if (stage2.size > 25) {
    errors.push(`Managed web Stage 2 has ${stage2.size} files; maximum is 25`)
  }
  if (stage3Increment.size > 5) {
    errors.push(`Managed web Stage 3 adds ${stage3Increment.size} files; maximum is 5`)
  }
  if (stage3.size > 30) {
    errors.push(`Managed web Stage 3 has ${stage3.size} files; maximum is 30`)
  }

  const storeChunks = findEntryChunks('managed-store')
  if (storeChunks.length) {
    errors.push(
      `Managed web must not emit a standalone managed-store chunk:\n${storeChunks.map((path) => `  ${relative(outDir, path)}`).join('\n')}`
    )
  }
  const importGraph = await buildStaticImportGraph(stage3)
  for (const cycle of findStaticImportCycles(importGraph)) {
    errors.push(
      `Managed web has a cross-chunk static import cycle:\n  ${cycle.map((path) => relative(outDir, path)).join(' -> ')}`
    )
  }
}
if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
