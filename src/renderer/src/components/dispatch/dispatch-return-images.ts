import type { DispatchGeminiImageAttachment } from '../../../../shared/dispatch/dispatch-gemini-fill-script'

const MAX_RETURN_IMAGES = 6
const MAX_RAW_IMAGE_BYTES = 2_400_000
const MAX_SCALED_DIMENSION = 1600

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const comma = result.indexOf(',')
      resolve(comma !== -1 ? result.slice(comma + 1) : '')
    }
    reader.onerror = () => reject(new Error('Failed to read image blob'))
    reader.readAsDataURL(blob)
  })
}

function encodeImageElement(
  img: HTMLImageElement,
  fallbackName: string
): DispatchGeminiImageAttachment | null {
  const w = img.naturalWidth
  const h = img.naturalHeight
  if (!w || !h) {
    return null
  }
  const scale = Math.min(1, MAX_SCALED_DIMENSION / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return null
  }
  try {
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const dataUrl = canvas.toDataURL('image/png')
    const comma = dataUrl.indexOf(',')
    if (comma === -1) {
      return null
    }
    return { name: fallbackName, mimeType: 'image/png', base64: dataUrl.slice(comma + 1) }
  } catch {
    return null
  }
}

async function loadImageAttachment(
  src: string,
  imgEl: HTMLImageElement | null,
  index: number
): Promise<DispatchGeminiImageAttachment | null> {
  const name = `screenshot-${index + 1}.png`
  try {
    const res = await fetch(src)
    if (res.ok) {
      const blob = await res.blob()
      const mime = blob.type.split(';', 1)[0] || 'image/png'
      if (mime.startsWith('image/') && blob.size > 0 && blob.size <= MAX_RAW_IMAGE_BYTES) {
        const base64 = await blobToBase64(blob)
        if (base64) {
          const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png'
          return { name: `screenshot-${index + 1}.${ext}`, mimeType: mime, base64 }
        }
      }
    }
  } catch {
    // Fall back to canvas encoding from rendered image element below.
  }
  return imgEl ? encodeImageElement(imgEl, name) : null
}

/** Extracts rendered screenshots from the clicked assistant message row for pasting into Gemini. */
export async function extractMessageImagesForGemini(
  triggerEl: Element | null
): Promise<DispatchGeminiImageAttachment[]> {
  const row = triggerEl?.closest('[data-native-chat-message-author="agent"], .group')
  if (!row) {
    return []
  }
  const seen = new Set<string>()
  const candidates: { src: string; imgEl: HTMLImageElement | null }[] = []

  row.querySelectorAll('[data-native-chat-copy-image-src]').forEach((node) => {
    const src = node.getAttribute('data-native-chat-copy-image-src')?.trim()
    if (!src || seen.has(src)) {
      return
    }
    seen.add(src)
    const imgEl =
      node instanceof HTMLImageElement ? node : node.querySelector<HTMLImageElement>('img')
    candidates.push({ src, imgEl })
  })

  row.querySelectorAll<HTMLImageElement>('img[src]').forEach((img) => {
    const src = img.currentSrc || img.getAttribute('src')?.trim() || ''
    if (!src || seen.has(src)) {
      return
    }
    if (img.naturalWidth > 0 && Math.max(img.naturalWidth, img.naturalHeight) < 48) {
      return
    }
    seen.add(src)
    candidates.push({ src, imgEl: img })
  })

  const out: DispatchGeminiImageAttachment[] = []
  for (const cand of candidates.slice(0, MAX_RETURN_IMAGES)) {
    const encoded = await loadImageAttachment(cand.src, cand.imgEl, out.length)
    if (encoded) {
      out.push(encoded)
    }
  }
  return out
}
