export async function readOtaResponseWithProgress(
  response: Response,
  expectedSize: number,
  onProgress: (downloadedBytes: number, totalBytes: number, percent: number) => void
): Promise<Buffer> {
  const headerLen = Number(response.headers.get('content-length') || 0)
  const total = expectedSize > 0 ? expectedSize : Number.isFinite(headerLen) ? headerLen : 0
  let done = 0
  onProgress(0, total, 0)

  const reader = response.body?.getReader()
  if (!reader) {
    const buf = Buffer.from(await response.arrayBuffer())
    onProgress(buf.length, total, 98)
    return buf
  }
  const chunks: Uint8Array[] = []
  while (true) {
    const { done: finished, value } = await reader.read()
    if (finished) {
      break
    }
    if (value) {
      chunks.push(value)
      done += value.byteLength
      const pct = total > 0 ? Math.min(98, Math.round((done / total) * 98)) : 50
      onProgress(done, total, pct)
    }
  }
  return Buffer.concat(chunks)
}
