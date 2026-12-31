import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FengshenMultiUserController } from './hooks'
import { lookupManagedRpcPolicy } from './rpc-policy-whitelist'
import { ensureUserDirectories, userDirectoryLayout } from './tenant-directory-router'
import { readMultiUserRuntimeConfig, type FengshenUserContext } from './types'
import {
  MAX_WORKSPACE_IMAGE_BYTES,
  WorkspaceImageReadError,
  readUserWorkspaceImageChunk
} from './workspace-image-reader'

const PNG_SAMPLE = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('IHDR-test-png-payload-0123456789', 'ascii')
])
const JPEG_SAMPLE = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.from('JFIF-test-jpeg-payload', 'ascii')
])
const WEBP_SAMPLE = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x14, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from('VP8 -test-webp-payload', 'ascii')
])

const employee: FengshenUserContext = {
  userId: 101,
  username: 'employee_a',
  displayName: '员工甲',
  tenantId: 'tenant-1',
  tenantSlug: 'demo',
  role: 'employee',
  roleCodes: ['employee'],
  isBoss: false,
  isSuperAdmin: false,
  scopeMode: 'unrestricted',
  allowedViews: [],
  scopeHash: 'unrestricted'
}

const boss: FengshenUserContext = {
  ...employee,
  userId: 202,
  username: 'boss_b',
  displayName: '老板乙',
  role: 'boss',
  roleCodes: ['boss'],
  isBoss: true,
  isSuperAdmin: true
}

const opsUser: FengshenUserContext = {
  ...employee,
  userId: 303,
  username: 'ops_ro',
  displayName: '巡检员',
  role: 'ops_readonly',
  roleCodes: ['ops_readonly']
}

let root: string
let controller: FengshenMultiUserController
let employeeBinding: ReturnType<FengshenMultiUserController['deviceStore']['bindDevice']>

function bind(user: FengshenUserContext) {
  return controller.deviceStore.bindDevice({
    deviceId: `device-${user.userId}`,
    userContext: user,
    seatDatabaseUrl: ''
  })
}

function writeWorkspaceFile(user: FengshenUserContext, relPath: string, data: Buffer | string): string {
  const layout = ensureUserDirectories(root, user.userId)
  const fullPath = join(layout.workspaceDir, ...relPath.split('/'))
  mkdirSync(join(fullPath, '..'), { recursive: true })
  writeFileSync(fullPath, data)
  return fullPath
}

function readImageRpc(
  params: Record<string, unknown>,
  binding = employeeBinding
) {
  return controller.handleBuiltinRpc(
    { id: 'img-req-1', method: 'fengshen.workspace.readImage', params },
    binding
  )
}

function expectFailure(
  response: Awaited<ReturnType<typeof readImageRpc>>,
  context?: string
): { code: string; message: string } {
  expect(response.handled, context).toBe(true)
  if (!response.handled || response.ok) {
    throw new Error(`Expected RPC failure${context ? ` for ${context}` : ''}`)
  }
  return { code: response.code, message: response.message }
}

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'orca-workspace-img-')))
  controller = new FengshenMultiUserController(
    {
      ...readMultiUserRuntimeConfig(),
      tenantRoot: root,
      enabled: true,
      bwrapEnabled: true,
      globalSlotsDir: join(root, 'slots'),
      userWorkspaceQuotaMb: 100
    },
    { statusFetcher: null }
  )
  vi.spyOn(controller.revalidator, 'ensureActive').mockResolvedValue({
    active: true,
    scopeChanged: false
  })
  employeeBinding = bind(employee)
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

describe('workspace image reader RPC', () => {
  it('registers fengshen.workspace.readImage in whitelist and reads valid png/jpg/webp images including chunked reads', async () => {
    expect(lookupManagedRpcPolicy('fengshen.workspace.readImage')).toEqual({
      kind: 'fengshen_custom'
    })

    writeWorkspaceFile(employee, 'pretty-report-output/pretty-report-20261231.png', PNG_SAMPLE)
    writeWorkspaceFile(employee, 'charts/daily.jpg', JPEG_SAMPLE)
    writeWorkspaceFile(employee, 'charts/summary.webp', WEBP_SAMPLE)

    const pngRes = await readImageRpc({
      path: '/workspace/pretty-report-output/pretty-report-20261231.png'
    })
    expect(pngRes).toMatchObject({
      handled: true,
      ok: true,
      result: {
        path: '/workspace/pretty-report-output/pretty-report-20261231.png',
        name: 'pretty-report-20261231.png',
        mimeType: 'image/png',
        totalSize: PNG_SAMPLE.length,
        offset: 0,
        bytesRead: PNG_SAMPLE.length,
        eof: true,
        contentBase64: PNG_SAMPLE.toString('base64')
      }
    })

    const chunk1 = readUserWorkspaceImageChunk(root, employee.userId, {
      path: '/workspace/pretty-report-output/pretty-report-20261231.png',
      offset: 0,
      length: 16
    })
    const chunk2 = readUserWorkspaceImageChunk(root, employee.userId, {
      path: '/workspace/pretty-report-output/pretty-report-20261231.png',
      offset: 16,
      length: 64
    })
    expect(chunk1.eof).toBe(false)
    expect(chunk2.eof).toBe(true)
    const reassembled = Buffer.concat([
      Buffer.from(chunk1.contentBase64, 'base64'),
      Buffer.from(chunk2.contentBase64, 'base64')
    ])
    expect(reassembled.equals(PNG_SAMPLE)).toBe(true)

    const jpgRes = await readImageRpc({ path: '/workspace/charts/daily.jpg' })
    expect(jpgRes).toMatchObject({
      ok: true,
      result: { mimeType: 'image/jpeg', name: 'daily.jpg', eof: true }
    })

    const webpRes = await readImageRpc({ path: '/workspace/charts/summary.webp' })
    expect(webpRes).toMatchObject({
      ok: true,
      result: { mimeType: 'image/webp', name: 'summary.webp', eof: true }
    })
  })

  it('enforces strict per-user isolation even against tenant boss and rejects ops_readonly or inactive users', async () => {
    writeWorkspaceFile(employee, 'private/report.png', PNG_SAMPLE)
    ensureUserDirectories(root, boss.userId)
    const bossBinding = bind(boss)
    const opsBinding = bind(opsUser)

    const bossRead = expectFailure(
      await readImageRpc(
        {
          path: '/workspace/private/report.png',
          userId: employee.userId,
          targetUserId: employee.userId,
          tenantId: 'other-tenant'
        },
        bossBinding
      )
    )
    expect(bossRead.code).toBe('not_found')
    expect(bossRead.message).not.toContain(root)
    expect(bossRead.message).not.toContain(`u_${employee.userId}`)

    const opsRead = expectFailure(
      await readImageRpc({ path: '/workspace/private/report.png' }, opsBinding)
    )
    expect(opsRead.code).toBe('ops_readonly_forbidden')

    vi.spyOn(controller.revalidator, 'ensureActive').mockResolvedValueOnce({
      active: false,
      reason: 'user_deactivated'
    })
    const inactiveRead = expectFailure(
      await readImageRpc({ path: '/workspace/private/report.png' })
    )
    expect(inactiveRead.code).toBeTruthy()
  })

  it('rejects path traversal, non-workspace paths, dotfiles, and non-regular files without leaking host paths', async () => {
    writeWorkspaceFile(employee, 'ok.png', PNG_SAMPLE)
    const layout = userDirectoryLayout(root, employee.userId)
    mkdirSync(join(layout.workspaceDir, 'folder.png'), { recursive: true })
    writeWorkspaceFile(boss, 'secret.png', PNG_SAMPLE)

    const forbiddenPaths = [
      '/workspace/../sessions/ok.png',
      `/workspace/../../u_${boss.userId}/workspace/secret.png`,
      '/workspace/sub/../../ok.png',
      '/workspace/.env',
      '/workspace/.hidden/ok.png',
      '/etc/passwd',
      join(layout.workspaceDir, 'ok.png'),
      'workspace/ok.png',
      'ok.png',
      '/workspace/ok.png\0.png',
      '/workspace/sub\\ok.png',
      '/workspace/folder.png'
    ]

    for (const badPath of forbiddenPaths) {
      const failure = expectFailure(await readImageRpc({ path: badPath }), badPath)
      expect(failure.message).not.toContain(root)
      expect(failure.message).not.toContain(`u_${employee.userId}`)
    }
  })

  it('rejects symlinked files, symlinked directories, and hardlinked files', async () => {
    const outsideDir = join(root, 'outside')
    mkdirSync(outsideDir, { recursive: true })
    const outsidePng = join(outsideDir, 'leak.png')
    writeFileSync(outsidePng, PNG_SAMPLE)

    const layout = ensureUserDirectories(root, employee.userId)
    const insidePng = writeWorkspaceFile(employee, 'real.png', PNG_SAMPLE)
    symlinkSync(outsideDir, join(layout.workspaceDir, 'link-dir'), 'junction')

    const resDir = expectFailure(await readImageRpc({ path: '/workspace/link-dir/leak.png' }))
    expect(resDir.code).toBe('forbidden_symlink')
    expect(resDir.message).not.toContain(root)

    if (process.platform !== 'win32') {
      symlinkSync(outsidePng, join(layout.workspaceDir, 'outside-link.png'), 'file')
      symlinkSync(insidePng, join(layout.workspaceDir, 'inside-link.png'), 'file')

      const resOutside = expectFailure(await readImageRpc({ path: '/workspace/outside-link.png' }))
      expect(resOutside.code).toBe('forbidden_symlink')
      expect(resOutside.message).not.toContain(root)

      const resInside = expectFailure(await readImageRpc({ path: '/workspace/inside-link.png' }))
      expect(resInside.code).toBe('forbidden_symlink')
    }

    const hardlinkPath = join(layout.workspaceDir, 'hardlink.png')
    linkSync(outsidePng, hardlinkPath)
    const resHardlink = expectFailure(await readImageRpc({ path: '/workspace/hardlink.png' }))
    expect(resHardlink.code).toBe('forbidden_path')
  })

  it('blocks svg/html/json/env extensions, spoofed magic headers, empty files, and >20MB images', async () => {
    writeWorkspaceFile(employee, 'xss.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    writeWorkspaceFile(employee, 'page.html', '<html><body>hi</body></html>')
    writeWorkspaceFile(employee, 'data.json', '{"secret":true}')
    writeWorkspaceFile(employee, 'fake.png', '<svg>not a real png</svg>')
    writeWorkspaceFile(employee, 'empty.png', Buffer.alloc(0))

    for (const disallowed of ['/workspace/xss.svg', '/workspace/page.html', '/workspace/data.json']) {
      const failure = expectFailure(await readImageRpc({ path: disallowed }), disallowed)
      expect(failure.code).toBe('unsupported_image_type')
    }

    const fakeRes = expectFailure(await readImageRpc({ path: '/workspace/fake.png' }))
    expect(fakeRes.code).toBe('invalid_image')

    const emptyRes = expectFailure(await readImageRpc({ path: '/workspace/empty.png' }))
    expect(emptyRes.code).toBe('invalid_image')

    const hugePath = writeWorkspaceFile(employee, 'huge.png', PNG_SAMPLE)
    truncateSync(hugePath, MAX_WORKSPACE_IMAGE_BYTES + 1)
    const hugeRes = expectFailure(await readImageRpc({ path: '/workspace/huge.png' }))
    expect(hugeRes.code).toBe('file_too_large')
    expect(hugeRes.message).toContain('20 MB')
    expect(hugeRes.message).not.toContain(root)

    expect(() =>
      readUserWorkspaceImageChunk(root, employee.userId, {
        path: '/workspace/xss.svg'
      })
    ).toThrow(WorkspaceImageReadError)
  })
})
