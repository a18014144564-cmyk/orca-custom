// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NativeChatMarkdown } from '../native-chat/markdown/NativeChatMarkdown'
import { readFengshenWorkspaceImageChunk } from './fengshen-rpc-client'
import {
  clearWorkspaceImageCacheForTest,
  normalizeManagedWorkspaceImagePath,
  sanitizeWorkspaceImageCaption
} from './workspace-image-client'

vi.mock('./fengshen-rpc-client', () => ({
  readFengshenWorkspaceImageChunk: vi.fn()
}))

const readChunkMock = vi.mocked(readFengshenWorkspaceImageChunk)

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const PNG_BASE64 = btoa(String.fromCharCode(...PNG_BYTES))

let blobUrlSeq = 0

function makeChunkResponse(path: string, name: string, mimeType = 'image/png') {
  return {
    path,
    name,
    mimeType,
    totalSize: PNG_BYTES.length,
    offset: 0,
    bytesRead: PNG_BYTES.length,
    eof: true,
    contentBase64: PNG_BASE64
  }
}

function installImmediateIntersectionObserver(): void {
  class ImmediateIntersectionObserver implements IntersectionObserver {
    readonly root = null
    readonly rootMargin = '300px 0px'
    readonly scrollMargin = '0px'
    readonly thresholds = [0]
    constructor(private readonly cb: IntersectionObserverCallback) {}
    observe(element: Element): void {
      const rect = new DOMRect()
      this.cb(
        [
          {
            boundingClientRect: rect,
            intersectionRatio: 1,
            intersectionRect: rect,
            isIntersecting: true,
            rootBounds: null,
            target: element,
            time: 0
          }
        ],
        this
      )
    }
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] {
      return []
    }
  }
  vi.stubGlobal('IntersectionObserver', ImmediateIntersectionObserver)
}

beforeEach(() => {
  vi.stubEnv('VITE_ORCA_MANAGED', '1')
  blobUrlSeq = 0
  installImmediateIntersectionObserver()
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:guanlan-test-${++blobUrlSeq}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  readChunkMock.mockReset()
})

afterEach(() => {
  clearWorkspaceImageCacheForTest()
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('Managed chat workspace image preview', () => {
  it('renders standard markdown workspace images, hides raw /workspace paths, supports zoom lightbox and download', async () => {
    const path = '/workspace/pretty-report-output/pretty-report-20261231.png'
    readChunkMock.mockResolvedValue(makeChunkResponse(path, 'pretty-report-20261231.png'))

    const { container } = render(
      <NativeChatMarkdown
        variant="document"
        content={`昨日经营看板已生成：\n\n![昨日经营看板](${path})`}
      />
    )

    const img = await screen.findByRole('img', { name: '昨日经营看板' })
    expect(img.getAttribute('src')).toBe('blob:guanlan-test-1')
    expect(readChunkMock).toHaveBeenCalledWith({
      path,
      offset: 0,
      length: 1024 * 1024
    })
    expect(container.textContent).not.toContain('/workspace/')
    expect(container.textContent).not.toContain('pretty-report-20261231.png')

    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    let createdDownloadName: string | null = null
    let createdDownloadHref: string | null = null
    anchorClickSpy.mockImplementation(function (this: HTMLAnchorElement) {
      createdDownloadName = this.download
      createdDownloadHref = this.getAttribute('href')
    })

    fireEvent.click(screen.getByRole('button', { name: '下载图片' }))
    expect(anchorClickSpy).toHaveBeenCalledTimes(1)
    expect(createdDownloadName).toBe('pretty-report-20261231.png')
    expect(createdDownloadHref).toBe('blob:guanlan-test-1')

    fireEvent.click(screen.getByRole('button', { name: '查看大图：昨日经营看板' }))
    const dialog = await screen.findByRole('dialog', { name: '大图预览：昨日经营看板' })
    expect(within(dialog).getByRole('img', { name: '昨日经营看板' })).toBeTruthy()
    expect(dialog.textContent).not.toContain('/workspace/')

    fireEvent.click(within(dialog).getByRole('button', { name: '放大图片' }))
    expect(dialog.textContent).toContain('125%')

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    fireEvent.click(screen.getByRole('button', { name: '查看大图' }))
    const reopened = await screen.findByRole('dialog')
    const backdrop = reopened.querySelector('[data-guanlan-workspace-lightbox-backdrop="true"]')
    expect(backdrop).toBeTruthy()
    fireEvent.click(backdrop!)
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('replaces inline code, plain text, bracketed paths, and markdown links with embedded image cards while skipping fenced code', async () => {
    const inlinePath = '/workspace/pretty-report-output/pretty-report-inline.png'
    const textPath = '/workspace/charts/daily-trend.webp'
    const bracketPath = '/workspace/charts/store-rank.jpg'
    const linkPath = '/workspace/charts/summary.png'

    readChunkMock.mockImplementation(async ({ path }) => {
      const name = path.split('/').at(-1) ?? 'image.png'
      const mimeType = name.endsWith('.webp')
        ? 'image/webp'
        : name.endsWith('.jpg')
          ? 'image/jpeg'
          : 'image/png'
      return makeChunkResponse(path, name, mimeType)
    })

    const markdown = [
      `行内代码路径：\`${inlinePath}\``,
      '',
      `纯文本路径：${textPath}，请查收。`,
      '',
      `[${bracketPath}]`,
      '',
      `[月度经营汇总](${linkPath})`,
      '',
      '```bash',
      'echo /workspace/charts/ignored-in-code-block.png',
      '```'
    ].join('\n')

    const { container } = render(<NativeChatMarkdown variant="document" content={markdown} />)

    await waitFor(() => {
      expect(screen.getAllByRole('img')).toHaveLength(4)
    })

    const calledPaths = readChunkMock.mock.calls.map(([arg]) => arg.path)
    expect(calledPaths).toEqual([inlinePath, textPath, bracketPath, linkPath])
    expect(calledPaths).not.toContain('/workspace/charts/ignored-in-code-block.png')
    expect(screen.getByRole('img', { name: '月度经营汇总' })).toBeTruthy()
    expect(container.textContent).not.toContain(inlinePath)
    expect(container.textContent).not.toContain(textPath)
    expect(container.textContent).not.toContain(bracketPath)
    expect(container.textContent).not.toContain(linkPath)
    expect(container.textContent).toContain('请查收。')
  })

  it('reassembles multi-chunk RPC responses into a single preview image', async () => {
    const path = '/workspace/pretty-report-output/long-report.png'
    const part1 = PNG_BYTES.slice(0, 6)
    const part2 = PNG_BYTES.slice(6)

    readChunkMock
      .mockResolvedValueOnce({
        path,
        name: 'long-report.png',
        mimeType: 'image/png',
        totalSize: PNG_BYTES.length,
        offset: 0,
        bytesRead: part1.length,
        eof: false,
        contentBase64: btoa(String.fromCharCode(...part1))
      })
      .mockResolvedValueOnce({
        path,
        name: 'long-report.png',
        mimeType: 'image/png',
        totalSize: PNG_BYTES.length,
        offset: part1.length,
        bytesRead: part2.length,
        eof: true,
        contentBase64: btoa(String.fromCharCode(...part2))
      })

    render(<NativeChatMarkdown variant="document" content={`![高清长图](${path})`} />)

    const img = await screen.findByRole('img', { name: '高清长图' })
    expect(img.getAttribute('src')).toBe('blob:guanlan-test-1')
    expect(readChunkMock).toHaveBeenCalledTimes(2)
    expect(readChunkMock).toHaveBeenNthCalledWith(2, {
      path,
      offset: 6,
      length: 1024 * 1024
    })
  })

  it('shows polite Chinese fallback on error, blocks svg without RPC call, and supports retry', async () => {
    const path = '/workspace/pretty-report-output/fail-once.png'
    readChunkMock
      .mockRejectedValueOnce(new Error('图片体积超过 20 MB 上限，无法预览。'))
      .mockResolvedValueOnce(makeChunkResponse(path, 'fail-once.png'))

    const { container } = render(
      <NativeChatMarkdown
        variant="document"
        content={`![超大图](${path})\n\n![矢量图](/workspace/unsafe.svg)`}
      />
    )

    expect(await screen.findByText('图片体积超过 20 MB 上限，无法预览。')).toBeTruthy()
    expect(screen.getByText('当前图片格式暂不支持预览。')).toBeTruthy()
    expect(container.textContent).not.toContain('/workspace/')
    expect(readChunkMock).toHaveBeenCalledTimes(1)

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '重新加载' }))
    })
    expect(await screen.findByRole('img', { name: '超大图' })).toBeTruthy()
    expect(readChunkMock).toHaveBeenCalledTimes(2)
  })

  it('does not intercept workspace image paths in standalone desktop mode', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '0')
    render(
      <NativeChatMarkdown
        variant="document"
        content="`/workspace/pretty-report-output/desktop-only.png`"
      />
    )
    expect(readChunkMock).not.toHaveBeenCalled()
    expect(screen.getByText('/workspace/pretty-report-output/desktop-only.png')).toBeTruthy()
  })

  it('defers RPC loading until IntersectionObserver reports near viewport and caps concurrent fetches to 2', async () => {
    const triggerAll: (() => void)[] = []
    class FakeIntersectionObserver implements IntersectionObserver {
      readonly root = null
      readonly rootMargin = '300px 0px'
      readonly scrollMargin = '0px'
      readonly thresholds = [0]
      private target: Element | null = null
      constructor(private readonly cb: IntersectionObserverCallback) {
        triggerAll.push(() => {
          const rect = new DOMRect()
          const entry: IntersectionObserverEntry = {
            boundingClientRect: rect,
            intersectionRatio: 1,
            intersectionRect: rect,
            isIntersecting: true,
            rootBounds: null,
            target: this.target ?? document.body,
            time: 0
          }
          this.cb([entry], this)
        })
      }
      observe(element: Element): void {
        this.target = element
      }
      unobserve(): void {}
      disconnect(): void {}
      takeRecords(): IntersectionObserverEntry[] {
        return []
      }
    }
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)

    const resolvers = new Map<string, () => void>()
    readChunkMock.mockImplementation(({ path }) => {
      const name = path.split('/').at(-1) ?? 'image.png'
      return new Promise((resolve) => {
        resolvers.set(path, () => resolve(makeChunkResponse(path, name)))
      })
    })

    const paths = [
      '/workspace/charts/lazy-1.png',
      '/workspace/charts/lazy-2.png',
      '/workspace/charts/lazy-3.png'
    ]
    render(
      <NativeChatMarkdown
        variant="document"
        content={paths.map((p, i) => `![图${i + 1}](${p})`).join('\n\n')}
      />
    )

    expect(readChunkMock).not.toHaveBeenCalled()
    expect(triggerAll).toHaveLength(3)

    act(() => {
      for (const trigger of triggerAll) {
        trigger()
      }
    })

    await waitFor(() => {
      expect(readChunkMock).toHaveBeenCalledTimes(2)
    })
    expect(readChunkMock.mock.calls.map(([arg]) => arg.path)).toEqual([paths[0], paths[1]])

    act(() => {
      resolvers.get(paths[0])?.()
    })
    await waitFor(() => {
      expect(readChunkMock).toHaveBeenCalledTimes(3)
    })
    expect(readChunkMock.mock.calls[2]?.[0].path).toBe(paths[2])

    act(() => {
      resolvers.get(paths[1])?.()
      resolvers.get(paths[2])?.()
    })
    await waitFor(() => {
      expect(screen.getAllByRole('img')).toHaveLength(3)
    })
  })

  it('keeps shared in-flight fetch alive when one duplicate image card unmounts and cancels only when all callers abort', async () => {
    const sharedPath = '/workspace/charts/shared-report.png'
    let resolveShared: (() => void) | null = null
    readChunkMock.mockImplementation(({ path }) => {
      const name = path.split('/').at(-1) ?? 'image.png'
      return new Promise((resolve) => {
        if (path === sharedPath) {
          resolveShared = () => resolve(makeChunkResponse(path, name))
        }
      })
    })

    const first = render(<NativeChatMarkdown variant="document" content={`![副本A](${sharedPath})`} />)
    const second = render(<NativeChatMarkdown variant="document" content={`![副本B](${sharedPath})`} />)

    await waitFor(() => {
      expect(readChunkMock).toHaveBeenCalledTimes(1)
    })

    first.unmount()

    act(() => {
      resolveShared?.()
    })

    const imgB = await within(second.container).findByRole('img', { name: '副本B' })
    expect(imgB.getAttribute('src')).toBe('blob:guanlan-test-1')
    expect(readChunkMock).toHaveBeenCalledTimes(1)
    second.unmount()

    // Verify a queued fetch IS cancelled before making an RPC when all callers unmount.
    const blockers: (() => void)[] = []
    readChunkMock.mockReset()
    readChunkMock.mockImplementation(({ path }) => {
      const name = path.split('/').at(-1) ?? 'image.png'
      return new Promise((resolve) => {
        blockers.push(() => resolve(makeChunkResponse(path, name)))
      })
    })

    const hold1 = render(<NativeChatMarkdown variant="document" content="![占位1](/workspace/charts/hold-1.png)" />)
    const hold2 = render(<NativeChatMarkdown variant="document" content="![占位2](/workspace/charts/hold-2.png)" />)
    const queued = render(<NativeChatMarkdown variant="document" content="![排队图](/workspace/charts/queued-cancel.png)" />)

    await waitFor(() => {
      expect(readChunkMock).toHaveBeenCalledTimes(2)
    })

    queued.unmount()

    act(() => {
      for (const unblock of blockers) {
        unblock()
      }
    })
    await waitFor(() => {
      expect(within(hold1.container).getByRole('img', { name: '占位1' })).toBeTruthy()
      expect(within(hold2.container).getByRole('img', { name: '占位2' })).toBeTruthy()
    })
    expect(readChunkMock).toHaveBeenCalledTimes(2)
    expect(readChunkMock.mock.calls.map(([arg]) => arg.path)).not.toContain(
      '/workspace/charts/queued-cancel.png'
    )
  })

  it('renders relative workspace image paths and links by normalizing them to /workspace with Chinese captions', async () => {
    readChunkMock.mockImplementation(async ({ path }) => {
      const name = path.split('/').at(-1) ?? 'image.png'
      const mimeType = name.endsWith('.webp')
        ? 'image/webp'
        : name.endsWith('.jpg')
          ? 'image/jpeg'
          : 'image/png'
      return makeChunkResponse(path, name, mimeType)
    })

    const markdown = [
      '![月度经营诊断长图](pretty-report-output/monthly-diagnosis-20270102.png)',
      '',
      '![经营总览](./pretty-report-output/overview.webp)',
      '',
      '[查看图表](charts/summary.jpg)'
    ].join('\n')

    const { container } = render(<NativeChatMarkdown variant="document" content={markdown} />)

    await waitFor(() => {
      expect(screen.getAllByRole('img')).toHaveLength(3)
    })

    expect(readChunkMock.mock.calls.map(([arg]) => arg.path)).toEqual([
      '/workspace/pretty-report-output/monthly-diagnosis-20270102.png',
      '/workspace/pretty-report-output/overview.webp',
      '/workspace/charts/summary.jpg'
    ])
    expect(
      screen.getByRole('img', { name: '月度经营诊断长图' }).getAttribute('src')
    ).toMatch(/^blob:guanlan-test-/)
    expect(screen.getByRole('img', { name: '经营总览' }).getAttribute('src')).toMatch(
      /^blob:guanlan-test-/
    )
    expect(screen.getByRole('img', { name: '查看图表' }).getAttribute('src')).toMatch(
      /^blob:guanlan-test-/
    )
    expect(container.textContent).not.toContain('/workspace/')
    expect(container.textContent).not.toContain('pretty-report-output')
    expect(container.textContent).not.toContain('charts/summary.jpg')
  })

  it('normalizeManagedWorkspaceImagePath keeps explicit workspace forms and accepts safe relative paths', () => {
    expect(normalizeManagedWorkspaceImagePath('/workspace/charts/daily.webp')).toBe(
      '/workspace/charts/daily.webp'
    )
    expect(normalizeManagedWorkspaceImagePath('file:///workspace/charts/daily.webp')).toBe(
      '/workspace/charts/daily.webp'
    )
    expect(normalizeManagedWorkspaceImagePath('sandbox:/workspace/charts/daily.webp')).toBe(
      '/workspace/charts/daily.webp'
    )
    expect(
      normalizeManagedWorkspaceImagePath('pretty-report-output/monthly-diagnosis-20270102.png')
    ).toBe('/workspace/pretty-report-output/monthly-diagnosis-20270102.png')
    expect(
      normalizeManagedWorkspaceImagePath('./pretty-report-output/monthly-diagnosis-20270102.png')
    ).toBe('/workspace/pretty-report-output/monthly-diagnosis-20270102.png')
    expect(normalizeManagedWorkspaceImagePath('charts/daily.webp')).toBe('/workspace/charts/daily.webp')
    expect(normalizeManagedWorkspaceImagePath('report.png')).toBe('/workspace/report.png')
    expect(normalizeManagedWorkspaceImagePath('REPORT.PNG')).toBe('/workspace/REPORT.PNG')
  })

  it('normalizeManagedWorkspaceImagePath rejects traversal, schemes, site-root paths and unsafe names', () => {
    const rejected: (string | undefined)[] = [
      undefined,
      '',
      '   ',
      '../secret.png',
      'pretty-report-output/../secret.png',
      './../a.png',
      '././a.png',
      'pretty-report-output\\a.png',
      '..\\a.png',
      'https://example.com/a.png',
      'http://example.com/a.png',
      'data:image/png;base64,abc.png',
      'javascript:alert(1).png',
      'file:///etc/passwd.png',
      'file://pretty-report-output/a.png',
      'blob:https://example.com/a.png',
      'ftp://example.com/a.png',
      'C:/a.png',
      '//cdn.example.com/a.png',
      'pretty-report-output//a.png',
      '/orca/assets/logo.png',
      '/etc/passwd.png',
      'pretty-report-output/a.svg',
      'pretty-report-output/a.html',
      'pretty-report-output/a.js',
      '.hidden/a.png',
      'pretty-report-output/.secret.png',
      '.env.png',
      'pretty-report-output/a.png?token=1',
      'pretty-report-output/a.png#hash',
      'pretty-report-output/a\nb.png',
      'pretty-report-output/a\tb.png',
      'pretty-report-output/a.png/',
      './',
      '/workspace/',
      '/workspace/../secret.png',
      `${'a'.repeat(2049)}.png`
    ]
    for (const raw of rejected) {
      expect(normalizeManagedWorkspaceImagePath(raw)).toBeNull()
    }
  })

  it('sanitizeWorkspaceImageCaption keeps Chinese alt text but falls back for path-like alts', () => {
    expect(sanitizeWorkspaceImageCaption('月度经营诊断长图')).toBe('月度经营诊断长图')
    expect(
      sanitizeWorkspaceImageCaption('pretty-report-output/monthly-diagnosis-20270102.png')
    ).toBe('经营报表图片')
    expect(sanitizeWorkspaceImageCaption('./charts/daily.webp')).toBe('经营报表图片')
    expect(sanitizeWorkspaceImageCaption('/workspace/charts/daily.webp')).toBe('经营报表图片')
    expect(sanitizeWorkspaceImageCaption(undefined)).toBe('经营报表图片')
  })

  it('does not fetch or hijack unsafe relative, site-root or external image targets in markdown', () => {
    const markdown = [
      '![越界](../secret.png)',
      '![嵌套越界](pretty-report-output/../secret.png)',
      '![前导越界](./../a.png)',
      '![反斜杠](pretty-report-output\\\\a.png)',
      '![外链](https://example.com/a.png)',
      '![协议](file:///etc/passwd.png)',
      '![双斜杠](//cdn.example.com/a.png)',
      '![站内双斜杠](pretty-report-output//a.png)',
      '![站点根](/orca/assets/logo.png)',
      '![系统路径](/etc/passwd.png)',
      '![隐藏目录](.hidden/a.png)',
      '![隐藏文件](pretty-report-output/.secret.png)',
      '![查询串](pretty-report-output/a.png?token=1)',
      '![锚点](pretty-report-output/a.png#hash)',
      '![矢量](pretty-report-output/a.svg)',
      '![网页](pretty-report-output/a.html)',
      '[外链链接](https://example.com/a.png)'
    ].join('\n\n')

    const { container } = render(<NativeChatMarkdown variant="document" content={markdown} />)

    expect(readChunkMock).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '下载图片' })).toBeNull()
    expect(
      container.querySelectorAll('a[href="https://example.com/a.png"]').length
    ).toBeGreaterThan(0)
  })

  it('keeps plain relative filenames in text and inline code untouched', () => {
    const { container } = render(
      <NativeChatMarkdown
        variant="document"
        content="正文提到 report.png 与 `charts/daily.webp`，不应变成图片卡片。"
      />
    )
    expect(readChunkMock).not.toHaveBeenCalled()
    expect(container.textContent).toContain('report.png')
    expect(container.textContent).toContain('charts/daily.webp')
  })

  it('does not intercept relative workspace image paths in standalone desktop mode', () => {
    vi.stubEnv('VITE_ORCA_MANAGED', '0')
    const { container } = render(
      <NativeChatMarkdown
        variant="document"
        content="![相对路径图](pretty-report-output/desktop-relative.png)"
      />
    )
    expect(readChunkMock).not.toHaveBeenCalled()
    expect(container.querySelector('[data-guanlan-workspace-image-card="true"]')).toBeNull()
    expect(container.querySelector('[data-guanlan-workspace-image-state]')).toBeNull()
    expect(container.textContent).toContain('相对路径图')
  })
})
