#!/usr/bin/env node

import { createHash, createHmac } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, stat, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const MULTIPART_THRESHOLD_BYTES = 16 * 1024 * 1024
const PART_SIZE_BYTES = 16 * 1024 * 1024
const UPLOAD_CONCURRENCY = 4
const MAX_RETRIES = 5

const PLATFORM_LATEST_NAME = {
  windows: 'orca-reset-windows-latest.exe',
  macos: 'orca-reset-macos-latest.dmg',
  android: 'orca-reset-android-latest.apk',
  ios: 'orca-reset-ios-latest.ipa'
}

export function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

export function encodeS3Key(key) {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeRfc3986(segment))
    .join('/')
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

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

function hmac(key, data) {
  return createHmac('sha256', key).update(data).digest()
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

function formatAmzDate(date) {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '')
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8)
  }
}

function canonicalQueryString(params) {
  return Object.entries(params)
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v ?? '')])
    .sort(([aKey, aVal], [bKey, bVal]) =>
      aKey === bKey ? (aVal < bVal ? -1 : aVal > bVal ? 1 : 0) : aKey < bKey ? -1 : 1
    )
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
}

export function buildSignedS3Request({
  method,
  endpoint,
  bucket,
  key,
  query = {},
  headers = {},
  body = Buffer.alloc(0),
  accessKeyId,
  secretAccessKey,
  region = 'auto',
  now = new Date()
}) {
  const endpointUrl = new URL(endpoint)
  const canonicalUri = `/${encodeRfc3986(bucket)}/${encodeS3Key(key)}`
  const canonicalQuery = canonicalQueryString(query)
  const payloadHash = body.length === 0 ? EMPTY_SHA256 : sha256Hex(body)
  const { amzDate, dateStamp } = formatAmzDate(now)

  const normalizedHeaders = new Map()
  normalizedHeaders.set('host', endpointUrl.host)
  normalizedHeaders.set('x-amz-content-sha256', payloadHash)
  normalizedHeaders.set('x-amz-date', amzDate)
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || value === null) {
      continue
    }
    normalizedHeaders.set(name.toLowerCase(), String(value).trim().replace(/\s+/g, ' '))
  }

  const sortedHeaderNames = [...normalizedHeaders.keys()].sort()
  const canonicalHeaders = sortedHeaderNames
    .map((name) => `${name}:${normalizedHeaders.get(name)}\n`)
    .join('')
  const signedHeaders = sortedHeaderNames.join(';')

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n')

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n')

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp)
  const kRegion = hmac(kDate, region)
  const kService = hmac(kRegion, 's3')
  const kSigning = hmac(kService, 'aws4_request')
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  const requestHeaders = Object.fromEntries(normalizedHeaders)
  requestHeaders.authorization = authorization
  delete requestHeaders.host

  const url = `${endpointUrl.origin}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`
  return { url, headers: requestHeaders }
}

async function retry(label, fn, attempts = MAX_RETRIES) {
  let delayMs = 2000
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn()
    } catch (error) {
      if (attempt >= attempts) {
        throw error
      }
      console.error(`[r2] ${label} failed (attempt ${attempt}/${attempts}): ${error.message}`)
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      delayMs = Math.min(delayMs * 2, 30_000)
    }
  }
  throw new Error(`${label} exhausted retries`)
}

async function s3Request(config, params) {
  const { url, headers } = buildSignedS3Request({
    ...params,
    endpoint: config.endpoint,
    bucket: config.bucket,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region
  })
  const res = await fetch(url, {
    method: params.method,
    headers,
    body: params.body && params.body.length > 0 ? params.body : undefined
  })
  const text = await res.text()
  if (!res.ok) {
    throw new Error(
      `S3 ${params.method} ${params.key} failed (${res.status}): ${text.slice(0, 400)}`
    )
  }
  return { res, text }
}

export async function putBufferObject(
  config,
  { key, body, contentType, cacheControl, contentDisposition }
) {
  return retry(`PUT ${key}`, async () => {
    await s3Request(config, {
      method: 'PUT',
      key,
      body,
      headers: {
        'content-type': contentType,
        'cache-control': cacheControl,
        'content-disposition': contentDisposition
      }
    })
  })
}

export async function uploadFileObject(
  config,
  { filePath, key, contentType, cacheControl, contentDisposition }
) {
  const { size } = await stat(filePath)
  if (size <= MULTIPART_THRESHOLD_BYTES) {
    const fh = await open(filePath, 'r')
    try {
      const buffer = Buffer.alloc(size)
      if (size > 0) {
        await fh.read(buffer, 0, size, 0)
      }
      await putBufferObject(config, {
        key,
        body: buffer,
        contentType,
        cacheControl,
        contentDisposition
      })
      return
    } finally {
      await fh.close()
    }
  }

  const init = await retry(`CreateMultipartUpload ${key}`, () =>
    s3Request(config, {
      method: 'POST',
      key,
      query: { uploads: '' },
      headers: {
        'content-type': contentType,
        'cache-control': cacheControl,
        'content-disposition': contentDisposition
      }
    })
  )
  const uploadIdMatch = /<UploadId>([^<]+)<\/UploadId>/.exec(init.text)
  if (!uploadIdMatch) {
    throw new Error(`CreateMultipartUpload missing UploadId: ${init.text.slice(0, 400)}`)
  }
  const uploadId = uploadIdMatch[1]
  const totalParts = Math.ceil(size / PART_SIZE_BYTES)
  const completedParts = Array.from({ length: totalParts })
  const fh = await open(filePath, 'r')

  try {
    let nextPart = 1
    const workers = Array.from({ length: Math.min(UPLOAD_CONCURRENCY, totalParts) }, async () => {
      while (true) {
        const partNumber = nextPart
        nextPart += 1
        if (partNumber > totalParts) {
          break
        }

        const offset = (partNumber - 1) * PART_SIZE_BYTES
        const length = Math.min(PART_SIZE_BYTES, size - offset)
        const chunk = Buffer.alloc(length)
        await fh.read(chunk, 0, length, offset)

        const { res } = await retry(`UploadPart ${key} #${partNumber}/${totalParts}`, () =>
          s3Request(config, {
            method: 'PUT',
            key,
            query: { partNumber: String(partNumber), uploadId },
            body: chunk
          })
        )
        const etag = res.headers.get('etag')
        if (!etag) {
          throw new Error(`UploadPart #${partNumber} returned no ETag`)
        }
        completedParts[partNumber - 1] = { partNumber, etag }
        console.log(
          `[r2] uploaded part ${partNumber}/${totalParts} (${(length / 1024 / 1024).toFixed(1)} MiB)`
        )
      }
    })
    await Promise.all(workers)

    const completeXml = [
      '<CompleteMultipartUpload>',
      ...completedParts.map(
        ({ partNumber, etag }) =>
          `<Part><PartNumber>${partNumber}</PartNumber><ETag>${etag}</ETag></Part>`
      ),
      '</CompleteMultipartUpload>'
    ].join('')

    await retry(`CompleteMultipartUpload ${key}`, async () => {
      const { text } = await s3Request(config, {
        method: 'POST',
        key,
        query: { uploadId },
        headers: { 'content-type': 'application/xml' },
        body: Buffer.from(completeXml, 'utf8')
      })
      if (text.includes('<Error>')) {
        throw new Error(`CompleteMultipartUpload error body: ${text.slice(0, 400)}`)
      }
    })
  } catch (error) {
    try {
      await s3Request(config, {
        method: 'DELETE',
        key,
        query: { uploadId }
      })
    } catch {
      // Best-effort abort so failed uploads do not leak multipart storage.
    }
    throw error
  } finally {
    await fh.close()
  }
}

export async function copyObject(
  config,
  { srcKey, dstKey, contentType, cacheControl, contentDisposition }
) {
  const copySource = `/${encodeRfc3986(config.bucket)}/${encodeS3Key(srcKey)}`
  return retry(`CopyObject ${srcKey} -> ${dstKey}`, async () => {
    const { text } = await s3Request(config, {
      method: 'PUT',
      key: dstKey,
      headers: {
        'x-amz-copy-source': copySource,
        'x-amz-metadata-directive': 'REPLACE',
        'content-type': contentType,
        'cache-control': cacheControl,
        'content-disposition': contentDisposition
      }
    })
    if (text.includes('<Error>')) {
      throw new Error(`CopyObject error body: ${text.slice(0, 400)}`)
    }
  })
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
    manifestUrl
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
