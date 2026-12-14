#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  copyObject,
  deleteObject,
  encodeS3Key,
  listObjects,
  putBufferObject,
  uploadFileObject
} from './r2-s3-client.mjs'

export {
  buildSignedS3Request,
  copyObject,
  deleteObject,
  encodeRfc3986,
  encodeS3Key,
  listObjects,
  putBufferObject,
  uploadFileObject
} from './r2-s3-client.mjs'

const DEFAULT_KEEP_RELEASES = 2

const PLATFORM_LATEST_NAME = {
  windows: 'orca-reset-windows-latest.exe',
  macos: 'orca-reset-macos-latest.dmg',
  android: 'orca-reset-android-latest.apk',
  ios: 'orca-reset-ios-latest.ipa'
}

const PLATFORM_TAG_PREFIX = {
  windows: 'desktop-win-',
  macos: 'desktop-mac-',
  android: 'android-',
  ios: 'ios-'
}

export function contentTypeFor(filename) {
  const lower = filename.toLowerCase()
  if (lower.endsWith('.dmg')) {
    return 'application/x-apple-diskimage'
  }
  if (lower.endsWith('.exe')) {
    return 'application/vnd.microsoft.portable-executable'
  }
  if (lower.endsWith('.apk')) {
    return 'application/vnd.android.package-archive'
  }
  if (lower.endsWith('.ipa')) {
    return 'application/octet-stream'
  }
  if (lower.endsWith('.json')) {
    return 'application/json'
  }
  if (lower.endsWith('.zip')) {
    return 'application/zip'
  }
  return 'application/octet-stream'
}

export async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

export async function pruneOldPlatformReleases(
  config,
  { platform, currentTag, keepCount = DEFAULT_KEEP_RELEASES }
) {
  const tagPrefix = PLATFORM_TAG_PREFIX[platform]
  if (!tagPrefix || keepCount <= 0) {
    return { keptTags: [], prunedTags: [], prunedKeys: [] }
  }

  const objects = await listObjects(config, `releases/${tagPrefix}`)
  const byTag = new Map()
  for (const obj of objects) {
    const segments = obj.key.split('/')
    if (segments.length < 3 || segments[0] !== 'releases') {
      continue
    }
    const releaseTag = segments[1]
    const entry = byTag.get(releaseTag) || { tag: releaseTag, newestMs: 0, keys: [] }
    const ts = Date.parse(obj.lastModified)
    if (Number.isFinite(ts) && ts > entry.newestMs) {
      entry.newestMs = ts
    }
    entry.keys.push(obj.key)
    byTag.set(releaseTag, entry)
  }

  const sorted = [...byTag.values()].sort((a, b) => {
    if (a.tag === currentTag && b.tag !== currentTag) {
      return -1
    }
    if (b.tag === currentTag && a.tag !== currentTag) {
      return 1
    }
    if (b.newestMs !== a.newestMs) {
      return b.newestMs - a.newestMs
    }
    return b.tag.localeCompare(a.tag)
  })

  const keptTags = sorted.slice(0, keepCount).map((entry) => entry.tag)
  const toPrune = sorted.slice(keepCount)
  const prunedTags = []
  const prunedKeys = []

  for (const entry of toPrune) {
    for (const key of entry.keys) {
      await deleteObject(config, key)
      prunedKeys.push(key)
      console.log(`[r2] pruned old release object: s3://${config.bucket}/${key}`)
    }
    prunedTags.push(entry.tag)
  }

  return { keptTags, prunedTags, prunedKeys }
}

export function resolveR2Config(env = process.env) {
  const accountId = (env.R2_ACCOUNT_ID || '').trim()
  const accessKeyId = (env.R2_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = (env.R2_SECRET_ACCESS_KEY || '').trim()
  const bucket = (env.R2_BUCKET || '').trim()
  const publicBaseUrl = (env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '')
  const endpoint = (
    env.R2_ENDPOINT || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '')
  ).trim()

  const missing = []
  if (!endpoint) {
    missing.push('R2_ACCOUNT_ID')
  }
  if (!accessKeyId) {
    missing.push('R2_ACCESS_KEY_ID')
  }
  if (!secretAccessKey) {
    missing.push('R2_SECRET_ACCESS_KEY')
  }
  if (!bucket) {
    missing.push('R2_BUCKET')
  }
  if (!publicBaseUrl) {
    missing.push('R2_PUBLIC_BASE_URL')
  }

  if (missing.length > 0) {
    return { configured: false, missing }
  }

  return {
    configured: true,
    endpoint,
    accessKeyId,
    secretAccessKey,
    bucket,
    publicBaseUrl,
    region: (env.R2_REGION || 'auto').trim()
  }
}

function formatSizeMb(sizeBytes) {
  return `${(sizeBytes / 1024 / 1024).toFixed(1)} MB`
}

export function formatReleaseNotes({
  platform,
  tag,
  filename,
  size,
  sha256,
  commit,
  extraNotes,
  repo,
  r2Url,
  latestUrl,
  missingSecrets
}) {
  const githubUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(filename)}`
  const lines = []

  if (r2Url) {
    lines.push('### 高速下载（Cloudflare R2）')
    lines.push(`- **直链下载**：[${filename}](${r2Url})`)
    if (latestUrl) {
      lines.push(
        `- **最新固定链接**：[${PLATFORM_LATEST_NAME[platform] || filename}](${latestUrl})`
      )
    }
    lines.push('')
    if (platform === 'macos') {
      lines.push('```bash')
      lines.push(
        `curl -fL -C - -o "${filename}" "${r2Url}" && echo "${sha256}  ${filename}" | shasum -a 256 -c -`
      )
      lines.push('```')
      lines.push('')
    } else if (platform === 'windows') {
      lines.push('```powershell')
      lines.push(
        `curl.exe -fL -C - -o "${filename}" "${r2Url}"; if ((Get-FileHash -Algorithm SHA256 "${filename}").Hash.ToLower() -ne "${sha256}") { throw "SHA256 mismatch" }`
      )
      lines.push('```')
      lines.push('')
    }
  } else if (missingSecrets && missingSecrets.length > 0) {
    lines.push(
      `> Cloudflare R2 镜像尚未启用（缺少仓库 Secrets：\`${missingSecrets.join('`, `')}\`），配置后将自动附上 R2 高速直链。`
    )
    lines.push('')
  }

  lines.push('### 构建信息')
  lines.push(`- **文件**：\`${filename}\`（${formatSizeMb(size)}）`)
  lines.push(`- **SHA256**：\`${sha256}\``)
  if (commit) {
    lines.push(`- **Commit**：\`${commit}\``)
  }
  if (extraNotes) {
    lines.push(`- **说明**：${extraNotes}`)
  }
  lines.push(`- **GitHub 备用链接**：[${filename}](${githubUrl})`)

  return `${lines.join('\n')}\n`
}

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected argument: ${token}`)
    }
    const key = token.slice(2)
    if (key === 'require-r2') {
      args.requireR2 = true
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

export async function runUploadCustomReleaseR2(options, env = process.env) {
  const filePath = options.file
  const tag = options.tag
  const platform = options.platform
  const repo = options.repo || env.GITHUB_REPOSITORY || 'a18014144564-cmyk/orca-custom'
  const commit = options.commit || env.GITHUB_SHA || ''
  const extraNotes = options['extra-notes'] || ''
  const notesFile = options['notes-file'] || ''
  const jsonOut = options['json-out'] || ''
  const requireR2 = Boolean(options.requireR2)
  const keepRaw = options.keep ?? env.R2_KEEP_RELEASES_PER_PLATFORM
  const keepCount =
    keepRaw === undefined || keepRaw === '' ? DEFAULT_KEEP_RELEASES : Number(keepRaw)

  if (!filePath || !tag || !platform) {
    throw new Error(
      'Required arguments: --file <path> --tag <tag> --platform <windows|macos|android|ios>'
    )
  }
  if (!PLATFORM_LATEST_NAME[platform]) {
    throw new Error(
      `Unsupported platform "${platform}". Expected one of: ${Object.keys(PLATFORM_LATEST_NAME).join(', ')}`
    )
  }

  const filename = basename(filePath)
  const { size } = await stat(filePath)
  const sha256 = await sha256File(filePath)
  const r2Config = resolveR2Config(env)

  let r2Url = ''
  let latestUrl = ''
  let manifestUrl = ''
  let uploaded = false
  let prunedTags = []

  if (!r2Config.configured) {
    const msg = `Skipping R2 upload; missing env vars: ${r2Config.missing.join(', ')}`
    if (requireR2) {
      throw new Error(msg)
    }
    console.warn(`[r2] ${msg}`)
  } else {
    const contentType = contentTypeFor(filename)
    const versionedKey = `releases/${tag}/${filename}`
    const latestFilename = PLATFORM_LATEST_NAME[platform]
    const latestKey = `latest/${latestFilename}`
    const manifestKey = `latest/${platform}.json`

    console.log(
      `[r2] uploading ${filename} (${formatSizeMb(size)}) -> s3://${r2Config.bucket}/${versionedKey}`
    )
    await uploadFileObject(r2Config, {
      filePath,
      key: versionedKey,
      contentType,
      cacheControl: 'public, max-age=31536000, immutable',
      contentDisposition: `attachment; filename="${filename}"`
    })

    console.log(`[r2] updating alias -> s3://${r2Config.bucket}/${latestKey}`)
    await copyObject(r2Config, {
      srcKey: versionedKey,
      dstKey: latestKey,
      contentType,
      cacheControl: 'public, max-age=300',
      contentDisposition: `attachment; filename="${latestFilename}"`
    })

    r2Url = `${r2Config.publicBaseUrl}/${encodeS3Key(versionedKey)}`
    latestUrl = `${r2Config.publicBaseUrl}/${encodeS3Key(latestKey)}`
    manifestUrl = `${r2Config.publicBaseUrl}/${encodeS3Key(manifestKey)}`

    const manifestPayload = {
      platform,
      tag,
      filename,
      latestFilename,
      url: r2Url,
      latestUrl,
      size,
      sha256,
      commit,
      extraNotes,
      publishedAt: new Date().toISOString()
    }

    console.log(`[r2] writing manifest -> s3://${r2Config.bucket}/${manifestKey}`)
    await putBufferObject(r2Config, {
      key: manifestKey,
      body: Buffer.from(`${JSON.stringify(manifestPayload, null, 2)}\n`, 'utf8'),
      contentType: 'application/json',
      cacheControl: 'public, max-age=60'
    })

    if (Number.isFinite(keepCount) && keepCount > 0) {
      try {
        const pruneResult = await pruneOldPlatformReleases(r2Config, {
          platform,
          currentTag: tag,
          keepCount
        })
        prunedTags = pruneResult.prunedTags
        console.log(
          `[r2] retention (${platform}, keep ${keepCount}): kept=[${pruneResult.keptTags.join(', ')}] pruned=[${prunedTags.join(', ')}]`
        )
      } catch (error) {
        console.warn(`[r2] warning: failed to prune old ${platform} releases: ${error.message}`)
      }
    }

    uploaded = true
    console.log(`[r2] done: ${r2Url}`)
  }

  const notes = formatReleaseNotes({
    platform,
    tag,
    filename,
    size,
    sha256,
    commit,
    extraNotes,
    repo,
    r2Url,
    latestUrl,
    missingSecrets: r2Config.configured ? [] : r2Config.missing
  })

  if (notesFile) {
    await mkdir(dirname(notesFile), { recursive: true })
    await writeFile(notesFile, notes, 'utf8')
  }

  const result = {
    uploaded,
    platform,
    tag,
    filename,
    size,
    sha256,
    r2Url,
    latestUrl,
    manifestUrl,
    prunedTags
  }

  if (jsonOut) {
    await mkdir(dirname(jsonOut), { recursive: true })
    await writeFile(jsonOut, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
  }

  return { result, notes }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runUploadCustomReleaseR2(parseArgs(process.argv.slice(2)))
    .then(({ result }) => {
      console.log(JSON.stringify(result))
    })
    .catch((error) => {
      console.error(`[r2] fatal: ${error.stack || error.message}`)
      process.exitCode = 1
    })
}
