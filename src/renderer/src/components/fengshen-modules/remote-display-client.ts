const VIEWER_PATH = '/orca-auth/remote-viewer/ws'
const MAX_PIXELS = 16_777_216
const MAX_TEXT_BYTES = 1_048_576
const MAX_BUFFER_BYTES = MAX_PIXELS * 4 + MAX_TEXT_BYTES
const STARTUP_TIMEOUT_MS = 20_000

export function translateRemoteDisconnectCode(code: number, userInitiated: boolean): string {
  if (userInitiated) {
    return ''
  }
  switch (code) {
    case 4403:
      return '登录通道已超时，请点重新连接'
    case 4409:
      return '当前已有其他管理员正在远程登录，请稍后再试'
    case 1000:
      return '连接已自动断开，如需继续请点击重新连接'
    default:
      return '画面连接暂时中断，请点击重新连接重试'
  }
}

type DisplayCallbacks = { onReady: () => void; onDisconnect: (message: string) => void }
type ReceiveStep =
  | 'version'
  | 'security33'
  | 'securityTypes'
  | 'securityResult'
  | 'serverInit'
  | 'message'
  | 'rectangle'
  | 'pixels'
type Rectangle = { x: number; y: number; width: number; height: number; encoding: number }

const KEY_SYMS: Readonly<Record<string, number>> = {
  Backspace: 0xff08,
  Tab: 0xff09,
  Enter: 0xff0d,
  Pause: 0xff13,
  ScrollLock: 0xff14,
  Escape: 0xff1b,
  Home: 0xff50,
  ArrowLeft: 0xff51,
  ArrowUp: 0xff52,
  ArrowRight: 0xff53,
  ArrowDown: 0xff54,
  PageUp: 0xff55,
  PageDown: 0xff56,
  End: 0xff57,
  PrintScreen: 0xff61,
  Insert: 0xff63,
  ContextMenu: 0xff67,
  NumLock: 0xff7f,
  CapsLock: 0xffe5,
  AltGraph: 0xfe03,
  Delete: 0xffff
}

function toKeySym(event: KeyboardEvent): number | null {
  const right = event.location === KeyboardEvent.DOM_KEY_LOCATION_RIGHT ? 1 : 0
  switch (event.key) {
    case 'Shift':
      return 0xffe1 + right
    case 'Control':
      return 0xffe3 + right
    case 'Meta':
      return 0xffeb + right
    case 'Alt':
      return 0xffe9 + right
  }
  if (Object.hasOwn(KEY_SYMS, event.key)) {
    return KEY_SYMS[event.key] ?? null
  }
  if (/^F(?:[1-9]|1\d|2[0-4])$/.test(event.key)) {
    return 0xffbd + Number(event.key.slice(1))
  }
  const code = event.key.codePointAt(0)
  if (code !== undefined && event.key.length === (code > 0xffff ? 2 : 1)) {
    return code <= 0xff ? code : 0x01000000 | code
  }
  return null
}

export class RemoteDisplayClient {
  private readonly listeners = new AbortController()
  private socket: WebSocket | null = null
  private canvas: HTMLCanvasElement | null = null
  private context: CanvasRenderingContext2D | null = null
  private callbacks: DisplayCallbacks | null = null
  private startupTimer: number | undefined
  private userInitiated = false
  private ready = false
  private step: ReceiveStep = 'version'
  private version = 8
  private incoming = new Uint8Array(0)
  private start = 0
  private end = 0
  private rectanglesRemaining = 0
  private rectangle: Rectangle | null = null
  private pointer = { x: 0, y: 0, mask: 0 }
  private readonly pressedKeys = new Map<string, number>()

  constructor(
    canvas: HTMLCanvasElement,
    { wsPath, ticket }: { wsPath: string; ticket: string },
    callbacks: DisplayCallbacks
  ) {
    const { protocol, host } = window.location
    const scheme =
      protocol === 'https:' ? 'wss:' : protocol === 'http:' && import.meta.env.DEV ? 'ws:' : null
    if (
      !scheme ||
      !host ||
      wsPath !== VIEWER_PATH ||
      typeof ticket !== 'string' ||
      ticket.length < 16 ||
      ticket.length > 256 ||
      /[^A-Za-z0-9_-]/.test(ticket)
    ) {
      throw new Error(translateRemoteDisconnectCode(1006, false))
    }
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) {
      throw new Error(translateRemoteDisconnectCode(1006, false))
    }
    const socket = new WebSocket(
      `${scheme}//${host}${wsPath}?ticket=${encodeURIComponent(ticket)}`,
      ['binary']
    )
    socket.binaryType = 'arraybuffer'
    this.context = context
    this.canvas = canvas
    this.callbacks = callbacks
    this.socket = socket
    const { signal } = this.listeners
    socket.addEventListener('message', this.onMessage, { signal })
    socket.addEventListener('close', (event) => this.dispose(event.code, false), { signal })
    canvas.addEventListener('pointerdown', this.onPointerDown, { signal })
    canvas.addEventListener('pointermove', this.onPointer, { signal })
    canvas.addEventListener('pointerup', this.onPointer, { signal })
    canvas.addEventListener('pointercancel', this.releasePointer, { signal })
    canvas.addEventListener('lostpointercapture', this.releasePointer, { signal })
    canvas.addEventListener('wheel', this.onWheel, { passive: false, signal })
    canvas.addEventListener('contextmenu', this.onContextMenu, { signal })
    canvas.addEventListener('keydown', this.onKeyDown, { signal })
    canvas.addEventListener('keyup', this.onKeyUp, { signal })
    canvas.addEventListener('blur', this.releaseInput, { signal })
    window.addEventListener('blur', this.releaseInput, { signal })
    this.startupTimer = window.setTimeout(() => this.dispose(1006, true), STARTUP_TIMEOUT_MS)
  }

  disconnect(): void {
    this.userInitiated = true
    this.releaseInput()
    this.dispose(1000, true)
  }

  private dispose(code: number, closeSocket: boolean): void {
    const socket = this.socket
    const callbacks = this.callbacks
    if (!socket) {
      return
    }
    this.socket = null
    this.callbacks = null
    this.listeners.abort()
    window.clearTimeout(this.startupTimer)
    this.startupTimer = undefined
    this.context?.clearRect(0, 0, this.canvas?.width ?? 0, this.canvas?.height ?? 0)
    this.canvas = null
    this.context = null
    this.rectangle = null
    this.ready = false
    this.incoming = new Uint8Array(0)
    this.start = this.end = 0
    this.pressedKeys.clear()
    this.pointer.mask = 0
    if (closeSocket && socket.readyState < WebSocket.CLOSING) {
      socket.close(1000)
    }
    if (!this.userInitiated) {
      callbacks?.onDisconnect(translateRemoteDisconnectCode(code, false))
    }
  }

  private invalidFrame(): never {
    throw new Error(translateRemoteDisconnectCode(1006, false))
  }

  private appendIncoming(bytes: Uint8Array): void {
    const length = this.end - this.start
    const required = length + bytes.length
    if (required > MAX_BUFFER_BYTES) {
      this.invalidFrame()
    }
    if (required > this.incoming.length) {
      const capacity = Math.min(
        MAX_BUFFER_BYTES,
        Math.max(required, this.incoming.length * 2, 4096)
      )
      const larger = new Uint8Array(capacity)
      larger.set(this.incoming.subarray(this.start, this.end))
      this.incoming = larger
      this.start = 0
      this.end = length
    } else if (this.end + bytes.length > this.incoming.length) {
      this.incoming.copyWithin(0, this.start, this.end)
      this.start = 0
      this.end = length
    }
    this.incoming.set(bytes, this.end)
    this.end += bytes.length
  }

  private onMessage = ({ data }: MessageEvent<unknown>): void => {
    try {
      if (!(data instanceof ArrayBuffer)) {
        this.invalidFrame()
      }
      this.appendIncoming(new Uint8Array(data))
      while (this.socket && this.start < this.end) {
        const view = new DataView(this.incoming.buffer, this.start, this.end - this.start)
        const consumed = this.readNext(view)
        if (consumed === 0) {
          return
        }
        this.start += consumed
      }
      this.start = this.end = 0
    } catch {
      this.dispose(1006, true)
    }
  }

  private readNext(view: DataView): number {
    switch (this.step) {
      case 'version': {
        if (view.byteLength < 12) {
          return 0
        }
        const version = /^RFB 003\.(\d{3})\n$/.exec(
          new TextDecoder().decode(new Uint8Array(view.buffer, view.byteOffset, 12))
        )
        const minor = Number(version?.[1])
        if (!version || minor < 3) {
          this.invalidFrame()
        }
        this.version = minor >= 8 ? 8 : minor >= 7 ? 7 : 3
        this.send(new TextEncoder().encode(`RFB 003.00${this.version}\n`))
        this.step = this.version === 3 ? 'security33' : 'securityTypes'
        return 12
      }
      case 'security33':
        if (view.byteLength < 4) {
          return 0
        }
        if (view.getUint32(0) !== 1) {
          this.invalidFrame()
        }
        this.initializeSession()
        return 4
      case 'securityTypes': {
        const count = view.getUint8(0)
        if (view.byteLength < count + 1) {
          return 0
        }
        if (!new Uint8Array(view.buffer, view.byteOffset + 1, count).includes(1)) {
          this.invalidFrame()
        }
        this.send(new Uint8Array([1]))
        if (this.version >= 8) {
          this.step = 'securityResult'
        } else {
          this.initializeSession()
        }
        return count + 1
      }
      case 'securityResult':
        if (view.byteLength < 4) {
          return 0
        }
        if (view.getUint32(0) !== 0) {
          this.invalidFrame()
        }
        this.initializeSession()
        return 4
      case 'serverInit':
        return this.readServerInit(view)
      case 'message':
        return this.readServerMessage(view)
      case 'rectangle':
        return this.readRectangle(view)
      case 'pixels':
        return this.readPixels(view)
    }
  }

  private initializeSession(): void {
    this.send(new Uint8Array([1]))
    this.step = 'serverInit'
  }

  private readServerInit(view: DataView): number {
    if (view.byteLength < 24) {
      return 0
    }
    const width = view.getUint16(0)
    const height = view.getUint16(2)
    const nameLength = view.getUint32(20)
    const canvas = this.canvas
    if (
      !canvas ||
      !width ||
      !height ||
      width > 8192 ||
      height > 8192 ||
      width * height > MAX_PIXELS ||
      nameLength > MAX_TEXT_BYTES
    ) {
      this.invalidFrame()
    }
    if (view.byteLength < 24 + nameLength) {
      return 0
    }
    canvas.width = width
    canvas.height = height
    this.send(new Uint8Array([0, 0, 0, 0, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0]))
    this.send(new Uint8Array([2, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0]))
    this.requestUpdate(false)
    this.step = 'message'
    return 24 + nameLength
  }

  private requestUpdate(incremental: boolean): void {
    const canvas = this.canvas
    if (!canvas) {
      return
    }
    const message = new Uint8Array(10)
    const view = new DataView(message.buffer)
    message[0] = 3
    message[1] = incremental ? 1 : 0
    view.setUint16(6, canvas.width)
    view.setUint16(8, canvas.height)
    this.send(message)
  }

  private readServerMessage(view: DataView): number {
    switch (view.getUint8(0)) {
      case 0:
        if (view.byteLength < 4) {
          return 0
        }
        this.rectanglesRemaining = view.getUint16(2)
        if (this.rectanglesRemaining > 0) {
          this.step = 'rectangle'
        } else {
          this.requestUpdate(this.ready)
        }
        return 4
      case 1: {
        if (view.byteLength < 6) {
          return 0
        }
        const length = 6 + view.getUint16(4) * 6
        return view.byteLength < length ? 0 : length
      }
      case 2:
        return 1
      case 3: {
        if (view.byteLength < 8) {
          return 0
        }
        const textLength = view.getUint32(4)
        if (textLength > MAX_TEXT_BYTES) {
          this.invalidFrame()
        }
        return view.byteLength < 8 + textLength ? 0 : 8 + textLength
      }
      default:
        return this.invalidFrame()
    }
  }

  private readRectangle(view: DataView): number {
    if (view.byteLength < 12) {
      return 0
    }
    const rectangle = {
      x: view.getUint16(0),
      y: view.getUint16(2),
      width: view.getUint16(4),
      height: view.getUint16(6),
      encoding: view.getInt32(8)
    }
    if (
      !this.fitsCanvas(rectangle.x, rectangle.y, rectangle.width, rectangle.height) ||
      (rectangle.encoding !== 0 && rectangle.encoding !== 1)
    ) {
      this.invalidFrame()
    }
    this.rectangle = rectangle
    this.step = 'pixels'
    return 12
  }

  private fitsCanvas(x: number, y: number, width: number, height: number): boolean {
    const canvas = this.canvas
    return (
      canvas !== null &&
      width > 0 &&
      height > 0 &&
      x + width <= canvas.width &&
      y + height <= canvas.height
    )
  }

  private readPixels(view: DataView): number {
    const rectangle = this.rectangle
    const context = this.context
    const canvas = this.canvas
    if (!rectangle || !context || !canvas) {
      this.invalidFrame()
    }
    const { x, y, width, height, encoding } = rectangle
    const length = encoding === 1 ? 4 : width * height * 4
    if (view.byteLength < length) {
      return 0
    }
    if (encoding === 1) {
      const srcX = view.getUint16(0)
      const srcY = view.getUint16(2)
      if (!this.fitsCanvas(srcX, srcY, width, height)) {
        this.invalidFrame()
      }
      context.drawImage(canvas, srcX, srcY, width, height, x, y, width, height)
    } else {
      const pixels = new Uint8Array(view.buffer, view.byteOffset, length)
      const image = context.createImageData(width, height)
      for (let index = 0; index < length; index += 4) {
        image.data[index] = pixels[index + 2]!
        image.data[index + 1] = pixels[index + 1]!
        image.data[index + 2] = pixels[index]!
        image.data[index + 3] = 255
      }
      context.putImageData(image, x, y)
    }
    this.rectangle = null
    this.rectanglesRemaining -= 1
    this.step = this.rectanglesRemaining ? 'rectangle' : 'message'
    if (this.rectanglesRemaining === 0) {
      this.requestUpdate(true)
      if (!this.ready) {
        this.ready = true
        window.clearTimeout(this.startupTimer)
        this.startupTimer = undefined
        this.callbacks?.onReady()
      }
    }
    return length
  }

  private send({ buffer, byteOffset, byteLength }: Uint8Array): void {
    if (this.socket?.readyState === WebSocket.OPEN && buffer instanceof ArrayBuffer) {
      this.socket.send(new DataView(buffer, byteOffset, byteLength))
    }
  }

  private updatePointer(event: MouseEvent): boolean {
    const canvas = this.canvas
    if (!canvas || !this.ready) {
      return false
    }
    const bounds = canvas.getBoundingClientRect()
    if (!bounds.width || !bounds.height) {
      return false
    }
    const x = Math.floor(((event.clientX - bounds.left) * canvas.width) / bounds.width)
    const y = Math.floor(((event.clientY - bounds.top) * canvas.height) / bounds.height)
    this.pointer = {
      x: Math.max(0, Math.min(canvas.width - 1, x)),
      y: Math.max(0, Math.min(canvas.height - 1, y)),
      mask: (event.buttons & 1) | ((event.buttons & 4) >> 1) | ((event.buttons & 2) << 1)
    }
    return true
  }

  private sendPointer(mask: number): void {
    const message = new Uint8Array([5, mask, 0, 0, 0, 0])
    const view = new DataView(message.buffer)
    view.setUint16(2, this.pointer.x)
    view.setUint16(4, this.pointer.y)
    this.send(message)
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (event.isPrimary && this.canvas && this.updatePointer(event)) {
      event.preventDefault()
      this.canvas.focus({ preventScroll: true })
      this.canvas.setPointerCapture(event.pointerId)
      this.sendPointer(this.pointer.mask)
    }
  }

  private onPointer = (event: PointerEvent): void => {
    if (event.isPrimary && this.updatePointer(event)) {
      this.sendPointer(this.pointer.mask)
    }
  }

  private onWheel = (event: WheelEvent): void => {
    if (!this.updatePointer(event)) {
      return
    }
    event.preventDefault()
    for (const bit of [
      event.deltaY < 0 ? 8 : event.deltaY > 0 ? 16 : 0,
      event.deltaX < 0 ? 32 : event.deltaX > 0 ? 64 : 0
    ]) {
      if (bit) {
        this.sendPointer(this.pointer.mask | bit)
        this.sendPointer(this.pointer.mask)
      }
    }
  }

  private onContextMenu = (event: MouseEvent): void => {
    if (this.ready) {
      event.preventDefault()
    }
  }

  private sendKey(keySym: number, down: boolean): void {
    const message = new Uint8Array([4, down ? 1 : 0, 0, 0, 0, 0, 0, 0])
    new DataView(message.buffer).setUint32(4, keySym)
    this.send(message)
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    const id = event.code || event.key
    const key = this.pressedKeys.get(id) ?? toKeySym(event)
    if (!this.ready || key === null || (event.key === 'Tab' && event.shiftKey)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    this.pressedKeys.set(id, key)
    this.sendKey(key, true)
  }

  private onKeyUp = (event: KeyboardEvent): void => {
    const id = event.code || event.key
    const key = this.pressedKeys.get(id)
    if (key !== undefined) {
      event.preventDefault()
      event.stopPropagation()
      this.sendKey(key, false)
      this.pressedKeys.delete(id)
    }
  }

  private releasePointer = (): void => {
    if (this.pointer.mask) {
      this.pointer.mask = 0
      this.sendPointer(0)
    }
  }

  private releaseInput = (): void => {
    this.releasePointer()
    for (const key of this.pressedKeys.values()) {
      this.sendKey(key, false)
    }
    this.pressedKeys.clear()
  }
}
