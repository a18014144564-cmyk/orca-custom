import { createHash, createHmac } from 'node:crypto'
import { open, stat } from 'node:fs/promises'

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const MULTIPART_THRESHOLD_BYTES = 16 * 1024 * 1024
const PART_SIZE_BYTES = 16 * 1024 * 1024
const UPLOAD_CONCURRENCY = 4
const MAX_RETRIES = 5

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

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

function hmac(key, data) {
  return createHmac('sha256', key).update(data).digest()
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
  const encodedKey = key ? encodeS3Key(key) : ''
  const canonicalUri = encodedKey
    ? `/${encodeRfc3986(bucket)}/${encodedKey}`
    : `/${encodeRfc3986(bucket)}`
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

function unescapeXml(value) {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
}

export async function listObjects(config, prefix) {
  const items = []
  let continuationToken = ''
  while (true) {
    const query = { 'list-type': '2', prefix }
    if (continuationToken) {
      query['continuation-token'] = continuationToken
    }
    const { text } = await retry(`ListObjectsV2 ${prefix}`, () =>
      s3Request(config, { method: 'GET', key: '', query })
    )
    const blockRegex = /<Contents>([\s\S]*?)<\/Contents>/g
    for (const match of text.matchAll(blockRegex)) {
      const block = match[1]
      const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block)
      const modMatch = /<LastModified>([\s\S]*?)<\/LastModified>/.exec(block)
      if (keyMatch) {
        items.push({
          key: unescapeXml(keyMatch[1]),
          lastModified: modMatch ? unescapeXml(modMatch[1]) : ''
        })
      }
    }
    const truncated = /<IsTruncated>true<\/IsTruncated>/i.test(text)
    const tokenMatch = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(text)
    if (!truncated || !tokenMatch) {
      break
    }
    continuationToken = unescapeXml(tokenMatch[1])
  }
  return items
}

export async function deleteObject(config, key) {
  return retry(`DeleteObject ${key}`, async () => {
    await s3Request(config, { method: 'DELETE', key })
  })
}
