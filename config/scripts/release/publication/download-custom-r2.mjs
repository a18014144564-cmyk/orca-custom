#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const CHUNK_SIZE_BYTES = 1 * 1024 * 1024
const DEFAULT_CONCURRENCY = 32
const MAX_RETRIES = 6
const IDLE_TIMEOUT_MS = 20_000

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

async function resolvePublicBaseUrl(explicit) {
  if (explicit && explicit.trim()) {
    return explicit.trim().replace(/\/+$/, '')
  }
  if (process.env.ORCA_R2_PUBLIC_BASE_URL && process.env.ORCA_R2_PUBLIC_BASE_URL.trim()) {
    return process.env.ORCA_R2_PUBLIC_BASE_URL.trim().replace(/\/+$/, '')
  }
  const candidates = [
    join(dirname(process.argv[1] || process.cwd()), 'r2-config.json'),
    'D:\\orca\\releases\\r2-config.json',
    join(homedir(), '.orca-r2-config.json')
  ]
  for (const candidate of candidates) {
    try {
      const raw = (await readFile(candidate, 'utf8')).replace(/^\uFEFF/, '')
      const parsed = JSON.parse(raw)
      if (parsed?.publicBaseUrl && String(parsed.publicBaseUrl).trim()) {
        return String(parsed.publicBaseUrl).trim().replace(/\/+$/, '')
      }
    } catch {
      // Ignore missing or unreadable config files.
    }
  }
  throw new Error(
    'Missing R2 public base URL. Pass --base-url <url>, set ORCA_R2_PUBLIC_BASE_URL, or configure r2-config.json.'
  )
}

function fetchRangeChunk(urlString, start, end, agents, onBytes) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(urlString)
    const isHttps = parsedUrl.protocol === 'https:'
    const transport = isHttps ? https : http
    const agent = isHttps ? agents.https : agents.http
    let settled = false
    let timer = null

    const finish = (err, value) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      if (err) {
        reject(err)
      } else {
        resolve(value)
      }
    }

    const req = transport.get(
      parsedUrl,
      {
        agent,
        headers: {
          Range: `bytes=${start}-${end}`,
          'Accept-Encoding': 'identity'
        }
      },
      (res) => {
        if (
          res.statusCode &&
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          res.resume()
          const nextUrl = new URL(res.headers.location, parsedUrl).toString()
          fetchRangeChunk(nextUrl, start, end, agents, onBytes).then(
            (buf) => finish(null, buf),
            (err) => finish(err)
          )
          return
        }
        if (res.statusCode !== 206 && res.statusCode !== 200) {
          res.resume()
          finish(new Error(`HTTP ${res.statusCode} for range ${start}-${end}`))
          return
        }
        const chunks = []
        let received = 0
        res.on('data', (chunk) => {
          resetTimer()
          chunks.push(chunk)
          received += chunk.length
          onBytes(chunk.length)
        })
        res.on('error', (err) => finish(err))
        res.on('end', () => {
          const expected = end - start + 1
          if (res.statusCode === 206 && received !== expected) {
            finish(new Error(`Truncated chunk ${start}-${end}: got ${received}/${expected}`))
            return
          }
          finish(null, Buffer.concat(chunks, received))
        })
      }
    )

    const resetTimer = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        req.destroy(new Error(`Idle timeout downloading chunk ${start}-${end}`))
      }, IDLE_TIMEOUT_MS)
    }

    req.on('error', (err) => finish(err))
    resetTimer()
  })
}

async function downloadParallel({ url, size, destPath, concurrency }) {
  const partPath = `${destPath}.part`
  await mkdir(dirname(destPath), { recursive: true })
  const fh = await open(partPath, 'w+')
  const agents = {
    https: new https.Agent({ keepAlive: true, maxSockets: concurrency }),
    http: new http.Agent({ keepAlive: true, maxSockets: concurrency })
  }

  try {
    await fh.truncate(size)
    const totalChunks = Math.max(1, Math.ceil(size / CHUNK_SIZE_BYTES))
    let nextIndex = 0
    let downloadedBytes = 0
    const startedAt = Date.now()
    let lastLogAt = 0

    const reportProgress = (force = false) => {
      const now = Date.now()
      if (!force && now - lastLogAt < 1500) {
        return
      }
      lastLogAt = now
      const elapsedSec = Math.max(0.1, (now - startedAt) / 1000)
      const pct = ((downloadedBytes / size) * 100).toFixed(1)
      const mbDone = (downloadedBytes / 1024 / 1024).toFixed(1)
      const mbTotal = (size / 1024 / 1024).toFixed(1)
      const speed = (downloadedBytes / elapsedSec / 1024 / 1024).toFixed(2)
      console.log(`[r2] ${pct}% (${mbDone}/${mbTotal} MB) · ${speed} MB/s`)
    }

    const worker = async () => {
      while (true) {
        const index = nextIndex
        nextIndex += 1
        if (index >= totalChunks) {
          break
        }
        const start = index * CHUNK_SIZE_BYTES
        const end = Math.min(size - 1, start + CHUNK_SIZE_BYTES - 1)
        let buffer = null
        let lastErr = null

        for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
          let attemptBytes = 0
          try {
            buffer = await fetchRangeChunk(url, start, end, agents, (delta) => {
              attemptBytes += delta
              downloadedBytes += delta
              reportProgress()
            })
            break
          } catch (error) {
            downloadedBytes = Math.max(0, downloadedBytes - attemptBytes)
            lastErr = error
            await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * attempt, 5000)))
          }
        }
        if (!buffer) {
          throw lastErr || new Error(`Failed chunk ${index}`)
        }
        await fh.write(buffer, 0, buffer.length, start)
        reportProgress()
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, totalChunks) }, () => worker()))
    reportProgress(true)
  } catch (error) {
    await fh.close().catch(() => {})
    await rm(partPath, { force: true }).catch(() => {})
    throw error
  } finally {
    agents.https.destroy()
    agents.http.destroy()
  }

  await fh.close()
  await rename(partPath, destPath)
}

function parseArgs(argv) {
  const args = {
    platform: 'windows',
    outDir: '',
    baseUrl: '',
    jsonOut: '',
    concurrency: DEFAULT_CONCURRENCY,
    force: false
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--force') {
      args.force = true
    } else if (token === '--platform') {
      args.platform = argv[++i]
    } else if (token === '--out-dir') {
      args.outDir = argv[++i]
    } else if (token === '--base-url') {
      args.baseUrl = argv[++i]
    } else if (token === '--json-out') {
      args.jsonOut = argv[++i]
    } else if (token === '--concurrency') {
      args.concurrency = Math.max(1, Math.min(64, Number(argv[++i]) || DEFAULT_CONCURRENCY))
    } else {
      throw new Error(`Unknown argument: ${token}`)
    }
  }
  return args
}

export async function downloadCustomR2(options) {
  const baseUrl = await resolvePublicBaseUrl(options.baseUrl)
  const outDir = options.outDir || process.cwd()
  const targets =
    options.platform === 'all' ? ['windows', 'macos', 'android', 'ios'] : [options.platform]
  const results = []

  for (const target of targets) {
    const manifestUrl = `${baseUrl}/latest/${target}.json`
    console.log(`[r2] fetching manifest: ${manifestUrl}`)
    const res = await fetch(manifestUrl)
    if (!res.ok) {
      throw new Error(`Failed to fetch ${manifestUrl}: HTTP ${res.status}`)
    }
    const manifest = await res.json()
    if (!manifest.url || !manifest.filename || !manifest.sha256 || !manifest.size) {
      throw new Error(`Invalid manifest at ${manifestUrl}`)
    }

    const destPath = join(outDir, manifest.filename)
    const expectedHash = String(manifest.sha256).toLowerCase()

    if (!options.force) {
      try {
        await stat(destPath)
        const existingHash = await sha256File(destPath)
        if (existingHash === expectedHash) {
          console.log(`[r2] already up-to-date and verified (${manifest.tag}): ${destPath}`)
          results.push({
            platform: target,
            tag: manifest.tag,
            path: destPath,
            sha256: expectedHash
          })
          continue
        }
      } catch {
        // Not downloaded yet.
      }
    }

    const t0 = Date.now()
    console.log(
      `[r2] downloading ${manifest.filename} (${(manifest.size / 1024 / 1024).toFixed(1)} MB) with ${options.concurrency} connections`
    )
    await downloadParallel({
      url: manifest.url,
      size: Number(manifest.size),
      destPath,
      concurrency: options.concurrency
    })

    const actualHash = await sha256File(destPath)
    if (actualHash !== expectedHash) {
      await rm(destPath, { force: true })
      throw new Error(
        `SHA256 mismatch for ${manifest.filename}: expected ${expectedHash}, got ${actualHash}`
      )
    }
    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1)
    const avgMb = (manifest.size / 1024 / 1024 / Math.max(0.1, Number(elapsedSec))).toFixed(2)
    console.log(`[r2] verified OK (${manifest.tag}) in ${elapsedSec}s (${avgMb} MB/s): ${destPath}`)
    results.push({ platform: target, tag: manifest.tag, path: destPath, sha256: actualHash })
  }

  if (options.jsonOut) {
    const { writeFile } = await import('node:fs/promises')
    await mkdir(dirname(options.jsonOut), { recursive: true })
    await writeFile(options.jsonOut, `${JSON.stringify(results, null, 2)}\n`, 'utf8')
  }

  return results
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  downloadCustomR2(parseArgs(process.argv.slice(2))).catch((error) => {
    console.error(`[r2] fatal: ${error.message}`)
    process.exitCode = 1
  })
}
