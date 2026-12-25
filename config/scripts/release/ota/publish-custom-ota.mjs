#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  deleteObject,
  encodeS3Key,
  listObjects,
  putBufferObject
} from '../publication/r2-s3-client.mjs'
import { resolveR2Config } from '../publication/upload-custom-release-r2.mjs'

const DEFAULT_KEEP_OTA_BUNDLES = 3

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) {
      continue
    }
    const key = token.slice(2)
    if (key === 'reset-base') {
      args.resetBase = true
      continue
    }
    const next = argv[i + 1]
    if (next === undefined) {
      throw new Error(`Missing value for --${key}`)
    }
    args[key] = next
    i += 1
  }
  return args
}

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function readPackageVersion(repoRoot = process.cwd()) {
  try {
    const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
    return typeof pkg.version === 'string' && pkg.version.trim() ? pkg.version.trim() : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

async function fetchJsonSafe(url) {
  try {
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) {
      return null
    }
    return await res.json()
  } catch {
    return null
  }
}

async function pruneOldOtaBundles(
  r2Config,
  platform,
  keepBuildTag,
  keepCount = DEFAULT_KEEP_OTA_BUNDLES
) {
  const objects = await listObjects(r2Config, 'ota/bundles/')
  const suffix = platform === 'desktop' ? '.tar.gz' : `${platform}.zip`
  const byTag = new Map()
  for (const obj of objects) {
    const parts = obj.key.split('/')
    if (parts.length < 4 || parts[0] !== 'ota' || parts[1] !== 'bundles') {
      continue
    }
    const tag = parts[2]
    const file = parts[3]
    if (platform === 'desktop' ? !file.includes('desktop') : !file.includes(platform)) {
      continue
    }
    const ts = Date.parse(obj.lastModified)
    const entry = byTag.get(tag) || { tag, newestMs: 0, keys: [] }
    if (Number.isFinite(ts) && ts > entry.newestMs) {
      entry.newestMs = ts
    }
    entry.keys.push(obj.key)
    byTag.set(tag, entry)
  }
  const sorted = [...byTag.values()].sort((a, b) => {
    if (a.tag === keepBuildTag && b.tag !== keepBuildTag) {
      return -1
    }
    if (b.tag === keepBuildTag && a.tag !== keepBuildTag) {
      return 1
    }
    if (b.newestMs !== a.newestMs) {
      return b.newestMs - a.newestMs
    }
    return b.tag.localeCompare(a.tag)
  })
  for (const entry of sorted.slice(keepCount)) {
    for (const key of entry.keys) {
      await deleteObject(r2Config, key)
      console.log(`[ota] pruned old bundle (${suffix}): s3://${r2Config.bucket}/${key}`)
    }
  }
}

export async function publishBaseOtaAnchor(
  { baseBuildNumber, buildTag, baseAppVersion, commit },
  env = process.env
) {
  const r2Config = resolveR2Config(env)
  if (!r2Config.configured) {
    console.warn(`[ota] skipping base anchor write; missing: ${r2Config.missing.join(', ')}`)
    return { uploaded: false }
  }
  const nowIso = new Date().toISOString()
  const basePayload = {
    schemaVersion: 1,
    baseAppVersion: baseAppVersion || readPackageVersion(),
    baseBuildNumber: Number(baseBuildNumber),
    buildTag,
    shortTag: `b${baseBuildNumber}`,
    commit: commit || env.GITHUB_SHA || '',
    publishedAt: nowIso
  }
  await putBufferObject(r2Config, {
    key: 'ota/base-release.json',
    body: Buffer.from(`${JSON.stringify(basePayload, null, 2)}\n`, 'utf8'),
    contentType: 'application/json',
    cacheControl: 'public, max-age=30'
  })
  const targets = [
    ['desktop', 'ota/desktop-latest.json'],
    ['android', 'ota/mobile-android-latest.json'],
    ['ios', 'ota/mobile-ios-latest.json']
  ]
  for (const [platform, key] of targets) {
    const manifest = {
      schemaVersion: 1,
      platform,
      baseAppVersion: basePayload.baseAppVersion,
      baseBuildNumber: basePayload.baseBuildNumber,
      otaSeq: 0,
      buildTag,
      shortTag: `b${baseBuildNumber}`,
      commit: basePayload.commit,
      publishedAt: nowIso,
      bundleUrl: '',
      sha256: '',
      sizeBytes: 0
    }
    await putBufferObject(r2Config, {
      key,
      body: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'),
      contentType: 'application/json',
      cacheControl: 'public, max-age=30'
    })
  }
  console.log(`[ota] reset base anchor and manifests to b${baseBuildNumber} (${buildTag})`)
  return { uploaded: true, baseBuildNumber: basePayload.baseBuildNumber }
}

export async function resolveNextOtaTag(args, env = process.env) {
  const r2Config = resolveR2Config(env)
  const baseUrl = r2Config.configured
    ? `${r2Config.publicBaseUrl}/ota`
    : 'https://orca-dl.paiban.pw/ota'
  const baseAnchor = await fetchJsonSafe(`${baseUrl}/base-release.json`)
  const baseBuildNumber = Number(args['base-build-number'] || baseAnchor?.baseBuildNumber || 0)
  if (!Number.isInteger(baseBuildNumber) || baseBuildNumber <= 0) {
    throw new Error(
      'Could not resolve baseBuildNumber from --base-build-number or ota/base-release.json'
    )
  }
  const [desktop, android, ios] = await Promise.all([
    fetchJsonSafe(`${baseUrl}/desktop-latest.json`),
    fetchJsonSafe(`${baseUrl}/mobile-android-latest.json`),
    fetchJsonSafe(`${baseUrl}/mobile-ios-latest.json`)
  ])
  let maxSeq = 0
  for (const m of [desktop, android, ios]) {
    if (
      m &&
      m.baseBuildNumber === baseBuildNumber &&
      Number.isInteger(m.otaSeq) &&
      m.otaSeq > maxSeq
    ) {
      maxSeq = m.otaSeq
    }
  }
  const otaSeq = maxSeq + 1
  return {
    baseBuildNumber,
    baseAppVersion: args['base-app-version'] || baseAnchor?.baseAppVersion || readPackageVersion(),
    otaSeq,
    shortTag: `b${baseBuildNumber}.${otaSeq}`
  }
}

export async function publishOtaBundle(options, env = process.env) {
  const r2Config = resolveR2Config(env)
  if (!r2Config.configured) {
    throw new Error(`Missing R2 env vars: ${r2Config.missing.join(', ')}`)
  }
  const platform = options.platform
  const filePath = resolve(options.file)
  const buildTag = options.tag
  const baseBuildNumber = Number(options['base-build-number'])
  const otaSeq = Number(options['ota-seq'])
  const baseAppVersion = options['base-app-version'] || readPackageVersion()
  const commit = options.commit || env.GITHUB_SHA || ''
  const notes = options.notes || ''

  if (!['desktop', 'android', 'ios'].includes(platform)) {
    throw new Error(`Invalid --platform: ${platform}`)
  }
  const fileBuffer = await readFile(filePath)
  const { size } = await stat(filePath)
  const sha256 = sha256Hex(fileBuffer)
  const filename = basename(filePath)
  const bundleKey = `ota/bundles/${buildTag}/${filename}`
  const contentType = filename.endsWith('.tar.gz') ? 'application/gzip' : 'application/zip'

  await putBufferObject(r2Config, {
    key: bundleKey,
    body: fileBuffer,
    contentType,
    cacheControl: 'public, max-age=31536000, immutable'
  })

  const bundleUrl = `${r2Config.publicBaseUrl}/${encodeS3Key(bundleKey)}`
  const manifestKey =
    platform === 'desktop' ? 'ota/desktop-latest.json' : `ota/mobile-${platform}-latest.json`
  const manifest = {
    schemaVersion: 1,
    platform,
    baseAppVersion,
    baseBuildNumber,
    otaSeq,
    buildTag,
    shortTag: `b${baseBuildNumber}.${otaSeq}`,
    commit,
    publishedAt: new Date().toISOString(),
    ...(notes ? { notes } : {}),
    bundleUrl,
    sha256,
    sizeBytes: size
  }

  await putBufferObject(r2Config, {
    key: manifestKey,
    body: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'),
    contentType: 'application/json',
    cacheControl: 'public, max-age=30'
  })

  await pruneOldOtaBundles(r2Config, platform, buildTag, DEFAULT_KEEP_OTA_BUNDLES)
  console.log(`[ota] published ${platform} ${manifest.shortTag} -> ${bundleUrl}`)
  return manifest
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseArgs(process.argv.slice(2))
  const run = async () => {
    if (args.resetBase) {
      return publishBaseOtaAnchor({
        baseBuildNumber: args['base-build-number'],
        buildTag: args.tag,
        baseAppVersion: args['base-app-version'],
        commit: args.commit
      })
    }
    if (args.mode === 'next-tag') {
      return resolveNextOtaTag(args)
    }
    return publishOtaBundle(args)
  }
  run()
    .then((res) => console.log(JSON.stringify(res)))
    .catch((err) => {
      console.error(`[ota] fatal: ${err.stack || err.message}`)
      process.exitCode = 1
    })
}
