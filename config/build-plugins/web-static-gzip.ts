import { readdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { constants, gzip } from 'node:zlib'
import type { Plugin } from 'vite'

export const STATIC_GZIP_EXTENSIONS = new Set(['.js', '.css', '.html', '.json', '.svg', '.wasm'])

async function collectStaticFiles(dir: string, files: string[]): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      await collectStaticFiles(path, files)
    } else if (entry.isFile() && STATIC_GZIP_EXTENSIONS.has(extname(entry.name))) {
      files.push(path)
    }
  }
}

export async function precompressStaticDir(
  outDir: string,
  {
    concurrency = 8,
    level = constants.Z_BEST_COMPRESSION
  }: { concurrency?: number; level?: number } = {}
): Promise<{ compressedCount: number; totalRawBytes: number; totalGzipBytes: number }> {
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError('Static gzip concurrency must be a positive integer')
  }

  const files: string[] = []
  await collectStaticFiles(outDir, files)

  const totals = { compressedCount: 0, totalRawBytes: 0, totalGzipBytes: 0 }
  let next = 0
  async function compressFiles(): Promise<void> {
    for (let path = files[next++]; path !== undefined; path = files[next++]) {
      const raw = await readFile(path)
      const compressed = await new Promise<Buffer>((accept, reject) => {
        gzip(raw, { level }, (error, result) => {
          if (error) {
            reject(error)
          } else {
            accept(result)
          }
        })
      })
      await writeFile(`${path}.gz`, compressed)
      totals.compressedCount++
      totals.totalRawBytes += raw.length
      totals.totalGzipBytes += compressed.length
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, compressFiles))
  return totals
}

export function createWebStaticGzipPlugin(
  { enabled = true, outDir }: { enabled?: boolean; outDir?: string } = {}
): Plugin {
  let resolvedOutDir: string | undefined
  let written = false
  return {
    name: 'web-static-gzip',
    apply: 'build',
    configResolved(config) {
      resolvedOutDir = resolve(config.root, outDir ?? config.build.outDir)
    },
    writeBundle() {
      written = true
    },
    closeBundle: {
      order: 'post',
      async handler() {
        if (enabled && written && resolvedOutDir) {
          written = false
          await precompressStaticDir(resolvedOutDir)
        }
      }
    }
  }
}
