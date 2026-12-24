// ============================================================================
//  把分享图送出去：SVG → canvas → PNG → 剪贴板 / 保存 / 打开 X
//  每一步都看真实结果说话：没复制成就说没复制成，不替用户乐观
// ============================================================================
import { L } from '../../shared/i18n.js'
import { CARD, cardSvg, shareData } from './card.js'
import { shareText } from './dialog.js'

const SCALE = 2
const PIECE = 48_000 // 面板一次请求最多 64 KB
const INTENT = 'https://x.com/intent/post?text='

async function png(svg) {
  const img = new Image()
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = CARD.w * SCALE
  canvas.height = CARD.h * SCALE
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  return blob.arrayBuffer()
}

function base64(buffer) {
  const bytes = new Uint8Array(buffer)
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}

// 面板没有剪贴板权限，交给 worker；分片送，最后一片的应答才是结果
async function copy(request, buffer) {
  const all = base64(buffer)
  const n = Math.ceil(all.length / PIECE)
  const id = String(Date.now())
  let res = { copied: false }
  for (let i = 0; i < n; i++) res = await request('clipboard.image', { id, i, n, part: all.slice(i * PIECE, (i + 1) * PIECE) })
  return res.copied === true
}

const imageOf = (R, S, keys, P) => png(cardSvg(R, shareData(R, keys, P, S.share.kind), { cost: S.share.cost, name: S.shareName.trim() }))
const pasteKey = () => (/Mac/.test(navigator.platform) ? '⌘V' : 'Ctrl+V')

export async function sendToX({ R, S, keys, P, host, request }) {
  const text = S.share.text ?? shareText(R, shareData(R, keys, P, S.share.kind), S.share)
  const copied = await imageOf(R, S, keys, P).then((b) => copy(request, b)).catch(() => false)
  const opened = await Promise.resolve().then(() => host.shell.openExternal(INTENT + encodeURIComponent(text))).then((r) => r.opened === true, () => false)
  const say = copied ? (opened ? L.share.copied(pasteKey()) : L.share.copiedOnly) : opened ? L.share.openedOnly : L.share.failed
  return { ok: copied && opened, text: say }
}

export async function saveImage({ R, S, keys, P, host }) {
  const suggestedName = `multi-machine-usage-${R.today}.png`
  const status = await imageOf(R, S, keys, P).then((data) => host.files.saveAs({ suggestedName, mimeType: 'image/png', data })).then((r) => r.status, () => 'failed')
  return { ok: status === 'saved', text: { saved: L.share.saved, cancelled: L.share.notSaved }[status] || L.share.saveFailed }
}
