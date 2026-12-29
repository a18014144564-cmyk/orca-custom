// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import ts from 'typescript-api'
import type { Node } from 'typescript-api'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import { translate } from '@/i18n/i18n'
import { createWebRuntimeUnauthorizedError } from '@/web/runtime/client/web-runtime-client-error'
import type { WebRuntimeAuthFailureReason } from '@/web/runtime/client/web-runtime-client-error'
import { sanitizeUiErrorMessage } from './types'

vi.mock('@/app-shell/platform/managed-web-mode', () => ({ isManagedWebClient: vi.fn() }))

const reloginCopy = '登录状态已过期，请刷新页面重新登录观澜。'
const managedMode = vi.mocked(isManagedWebClient)

beforeEach(() => {
  managedMode.mockReturnValue(true)
})

describe('runtime authentication copy', () => {
  const cases: [WebRuntimeAuthFailureReason, string, RegExp][] = [
    ['unauthorized', reloginCopy, /^Unauthorized\..*pairing link.*Orca/],
    ['device-revoked', reloginCopy, /^Unauthorized\. Pair this web client again\.$/],
    ['device-downgraded', '登录状态已失效，请刷新页面重新登录观澜。', /^This Orca server/],
    [
      'insecure-origin',
      '当前页面连接不安全，请使用 HTTPS 重新打开观澜。',
      /^Orca refused to pair.*ORCA_ALLOW_INSECURE_WEB_PAIRING=1/
    ]
  ]

  it.each(cases)('isolates managed and standalone copy for %s', (reason, copy, legacy) => {
    const message = createWebRuntimeUnauthorizedError(reason).message
    expect(message).toBe(copy)
    expect(message).not.toMatch(/Orca|配对链接|pairing|ORCA_ALLOW_INSECURE_WEB_PAIRING/i)

    managedMode.mockReturnValue(false)
    expect(createWebRuntimeUnauthorizedError(reason).message).toMatch(legacy)
  })
})

describe('UI error sanitization', () => {
  it.each([
    '配对链接已过期',
    '配对码无效',
    'Unauthorized. This pairing link may have expired or already been used.',
    'ORCA_ALLOW_INSECURE_WEB_PAIRING=1',
    'token expired',
    'token invalid',
    'token revoked',
    'Invalid token',
    'device-revoked',
    'device_downgraded',
    '未授权',
    '令牌已失效'
  ])('normalizes authentication leaks: %s', (message) => {
    expect(sanitizeUiErrorMessage(message, '连接失败')).toBe(reloginCopy)
  })

  it.each([
    'Orca',
    'orcad',
    'OpenCode',
    'Codex',
    'Claude',
    'Antigravity',
    'TokenSwitch',
    '风神账号'
  ])('hides internal names: %s', (brand) => {
    const error = new Error(`${brand} 服务启动失败`)
    expect(sanitizeUiErrorMessage(error)).toBe('系统正在处理中，请稍后重试。')
    expect(sanitizeUiErrorMessage(error, '连接失败')).toBe('连接失败')
  })

  it.each([
    '财务那边暂未提供',
    '当前账号密码不正确。',
    '本公司当月参谋对话额度已用尽（模板广场常用报表仍可正常查询），请联系企业管理员补充额度'
  ])('preserves business copy: %s', (message) => {
    expect(sanitizeUiErrorMessage(message)).toBe(message)
  })

  it('leaves standalone sanitization unchanged', () => {
    managedMode.mockReturnValue(false)
    expect(sanitizeUiErrorMessage('Unauthorized.')).toBe('Unauthorized.')
    expect(sanitizeUiErrorMessage('Orca 服务启动失败')).toBe('Orca 服务启动失败')
    expect(sanitizeUiErrorMessage('SELECT * FROM tenant_business')).toBe(
      '系统正在处理中，请稍后重试。'
    )
  })
})

describe('global translation gate', () => {
  it('separates plain translation caches across mode changes', () => {
    expect(translate('test.brand', 'Connect to Orca')).toBe('Connect to 观澜')
    managedMode.mockReturnValue(false)
    expect(translate('test.brand', 'Connect to Orca')).toBe('Connect to Orca')
    managedMode.mockReturnValue(true)
    expect(translate('test.brand', 'Connect to Orca')).toBe('Connect to 观澜')
  })

  it('sanitizes after interpolation and leaves standalone interpolation unchanged', () => {
    expect(translate('test.opts', 'Orca {{name}}', { name: '服务' })).toBe('观澜 服务')
    managedMode.mockReturnValue(false)
    expect(translate('test.opts', 'Orca {{name}}', { name: '服务' })).toBe('Orca 服务')
  })

  it.each(['配对链接已过期', 'Open the pairing URL', 'ORCA_ALLOW_INSECURE_WEB_PAIRING=1'])(
    'replaces pairing copy: %s',
    (message) => {
      expect(translate('test.pairing', message)).toBe(reloginCopy)
    }
  )

  it('protects technical fragments even when replacing a brand in the same string', () => {
    const technical =
      '访问 https://example.com/orca 或 orca://pair 与 orca.managedUserContext /orca/web-index.html orca-custom ORCA_FOO orcad'
    expect(translate('test.technical', technical)).toBe(technical)
    expect(translate('test.technical', `Orca：${technical}`)).toBe(`观澜：${technical}`)
  })
})

const VISIBLE_LEAK_RE = /\b(?:orcad?|opencode|codex|claude)\b|配对链接|风神账号/i
const TECHNICAL_LITERAL_RE =
  /^(?:VITE_ORCA_MANAGED|ORCA_[A-Z0-9_]+|orca\.managed[\w.-]*|\/orca[\w./-]*)$/

function listProductionSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      return listProductionSources(path)
    }
    return entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.')
      ? [path]
      : []
  })
}

function findVisibleLeaks(path: string, content: string): string[] {
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true)
  const violations: string[] = []
  const visit = (node: Node): void => {
    if (
      ts.isImportDeclaration(node) ||
      ts.isImportEqualsDeclaration(node) ||
      ts.isImportTypeNode(node) ||
      (ts.isExportDeclaration(node) && node.moduleSpecifier)
    ) {
      return
    }
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      const text = node.text
      const parent = node.parent
      const internalEngine =
        ts.isStringLiteral(node) &&
        text === 'opencode' &&
        (!ts.isJsxAttribute(parent) || parent.name.getText(source) === 'agent') &&
        !(ts.isJsxExpression(parent) && !ts.isJsxAttribute(parent.parent))
      const technical = !ts.isJsxText(node) && TECHNICAL_LITERAL_RE.test(text)
      if (!internalEngine && !technical && VISIBLE_LEAK_RE.test(text)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
        violations.push(`${path}:${line + 1}: ${text.trim()}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return violations
}

describe('static white-label audit', () => {
  it('ignores technical syntax without hiding visible literals or JSX', () => {
    const source = [
      "import { names } from './Orca'",
      '/* 配对链接 */',
      '// 风神账号',
      'const re = /Codex|配对链接|风神账号/i',
      "const keys = ['VITE_ORCA_MANAGED', 'ORCA_CONFIG', 'orca.managedUserContext', '/orca-auth/login']",
      "const engine = 'opencode'",
      'const panel = <Panel agent="opencode" title="OpenCode">风神账号{`Orca ${engine}`}</Panel>'
    ].join('\n')
    expect(findVisibleLeaks('fixture.tsx', source)).toEqual([
      'fixture.tsx:7: OpenCode',
      'fixture.tsx:7: 风神账号',
      'fixture.tsx:7: Orca'
    ])
  })

  it('finds no branded or pairing copy in managed production sources', () => {
    const rendererSource = resolve(process.cwd(), 'src/renderer/src')
    const files = [
      ...listProductionSources(join(rendererSource, 'components/fengshen-modules')),
      join(rendererSource, 'web/pairing/ManagedWebLogin.tsx')
    ]
    const violations = files.flatMap((path) =>
      findVisibleLeaks(relative(rendererSource, path), readFileSync(path, 'utf8'))
    )
    expect(violations).toEqual([])
  })
})
