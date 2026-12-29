import type RFB from '@novnc/novnc'

const VIEWER_PATH = '/orca-auth/remote-viewer/ws'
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
    case 1001:
      return '连接已自动断开，如需继续请点击重新连接'
    default:
      return '画面连接暂时中断，请点击重新连接重试'
  }
}

type DisplayCallbacks = { onReady: () => void; onDisconnect: (message: string) => void }

export class RemoteDisplayClient {
  private readonly socket: WebSocket
  private rfb: RFB | null = null
  private startupTimer: number | undefined
  private focusFrame: number | undefined
  private closeCode: number | null = null
  private userInitiated = false
  private finished = false

  constructor(
    private readonly container: HTMLElement,
    { wsPath, ticket }: { wsPath: string; ticket: string },
    private readonly callbacks: DisplayCallbacks,
    RfbClass: typeof RFB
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
    const origin = `${scheme}//${host}`
    if (!URL.canParse(origin) || new URL(origin).origin !== origin) {
      throw new Error(translateRemoteDisconnectCode(1006, false))
    }

    const socket = new WebSocket(
      `${scheme}//${host}${wsPath}?ticket=${encodeURIComponent(ticket)}`,
      ['binary']
    )
    this.socket = socket
    socket.binaryType = 'arraybuffer'
    socket.addEventListener('close', this.onSocketClose)

    try {
      const rfb = new RfbClass(
        container,
        socket as unknown as ConstructorParameters<typeof RFB>[1],
        { shared: false }
      )
      this.rfb = rfb
      rfb.scaleViewport = true
      rfb.clipViewport = false
      rfb.qualityLevel = 6
      rfb.compressionLevel = 2
      rfb.resizeSession = false
      rfb.background = '#171412'
      rfb.showDotCursor = true
      rfb.addEventListener('connect', this.onConnect)
      rfb.addEventListener('disconnect', this.onDisconnect)
      rfb.addEventListener('securityfailure', this.onSecurityFailure)
      rfb.addEventListener('credentialsrequired', this.onSecurityFailure)
      this.startupTimer = window.setTimeout(() => {
        this.closeCode = 1006
        this.disconnectRfb()
        this.finish(1006)
      }, STARTUP_TIMEOUT_MS)
    } catch {
      this.disconnect()
      throw new Error(translateRemoteDisconnectCode(1006, false))
    }
  }

  disconnect(): void {
    if (this.finished) {
      return
    }
    this.userInitiated = true
    this.clearStartupTimer()
    this.disconnectRfb()
    this.finish(1000)
  }

  private onSocketClose = (event: CloseEvent): void => {
    this.closeCode ??= event.code
  }

  private onConnect = (): void => {
    if (this.startupTimer === undefined || this.closeCode !== null || this.userInitiated) {
      return
    }
    this.clearStartupTimer()
    this.callbacks.onReady()
    if (this.finished) {
      return
    }
    this.focusFrame = window.requestAnimationFrame(() => {
      this.focusFrame = undefined
      try {
        this.rfb?.focus()
      } catch {
        return
      }
    })
  }

  private onDisconnect = (event: Event): void => {
    const { detail } = event as CustomEvent<{ clean?: boolean }>
    this.finish(this.closeCode ?? (detail?.clean ? 1000 : 1006))
  }

  private onSecurityFailure = (): void => {
    this.closeCode = 4403
    this.clearStartupTimer()
    queueMicrotask(() => {
      if (!this.finished && !this.disconnectRfb()) {
        this.finish(4403)
      }
    })
  }

  private disconnectRfb(): boolean {
    try {
      this.rfb?.disconnect()
      return true
    } catch {
      return false
    }
  }

  private clearStartupTimer(): void {
    window.clearTimeout(this.startupTimer)
    this.startupTimer = undefined
  }

  private finish(code: number): void {
    if (this.finished) {
      return
    }
    this.finished = true
    this.clearStartupTimer()
    if (this.focusFrame !== undefined) {
      window.cancelAnimationFrame(this.focusFrame)
      this.focusFrame = undefined
    }
    this.socket.removeEventListener('close', this.onSocketClose)
    const rfb = this.rfb
    this.rfb = null
    rfb?.removeEventListener('connect', this.onConnect)
    rfb?.removeEventListener('disconnect', this.onDisconnect)
    rfb?.removeEventListener('securityfailure', this.onSecurityFailure)
    rfb?.removeEventListener('credentialsrequired', this.onSecurityFailure)
    if (this.socket.readyState < WebSocket.CLOSING) {
      this.socket.close()
    }
    this.container.replaceChildren()
    if (!this.userInitiated) {
      this.callbacks.onDisconnect(translateRemoteDisconnectCode(code, false))
    }
  }
}

export async function createRemoteDisplayClient(
  container: HTMLElement,
  credential: { wsPath: string; ticket: string },
  callbacks: DisplayCallbacks
): Promise<RemoteDisplayClient> {
  const { default: RfbClass } = await import('@novnc/novnc')
  return new RemoteDisplayClient(container, credential, callbacks, RfbClass)
}
