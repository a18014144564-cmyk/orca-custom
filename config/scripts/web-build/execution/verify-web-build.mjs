import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, extname, relative, resolve } from 'node:path'

const args = process.argv.slice(2)
const indexPath = resolve(args.find((arg) => arg !== '--skip-gzip-check') ?? 'out/web/web-index.html')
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

for (const file of firstScreen) {
  if (extname(file) !== '.js') {
    continue
  }
  const source = await readFile(file, 'utf8')
  for (const [, , specifier] of source.matchAll(moduleSyntax)) {
    const dependency = localAsset(file, specifier)
    if (dependency && extname(dependency) === '.js') {
      firstScreen.add(dependency)
    }
  }
}

async function sizeOf(paths) {
  const sizes = await Promise.all([...paths].map(async (path) => (await stat(path)).size))
  return sizes.reduce((sum, size) => sum + size, 0)
}

const firstScreenGzip = [...firstScreen].map((path) => `${path}.gz`)
const [firstScreenRawBytes, firstScreenGzipBytes, totalRawBytes] = await Promise.all([
  sizeOf(firstScreen),
  firstScreenGzip.every((path) => files.has(path)) ? sizeOf(firstScreenGzip) : 'n/a (missing .gz)',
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
  errors.push(`Missing static gzip files:\n${missingGz.map((path) => `  ${relative(outDir, path)}.gz`).join('\n')}`)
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
    errors.push(`Managed web contains desktop assets or trimmed locales:\n${unexpected.map((path) => `  ${relative(outDir, path)}`).join('\n')}`)
  }
}
if (errors.length) {
  console.error(errors.join('\n'))
  process.exit(1)
}
