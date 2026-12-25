import { useState, type FormEvent } from 'react'
import { ArrowRight, ExternalLink, Info, Loader2, LogIn } from 'lucide-react'
import { pairedRuntimeConnectionFromOffer } from '../../../../shared/remote-runtime/pairing/paired-runtime-connection'
import { errorMessage } from '../../../../shared/errors/error-message'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  GUANLAN_ENGLISH_SUB,
  GUANLAN_PRODUCT_TITLE,
  GuanlanSealLogo
} from '@/components/fengshen-modules/GuanlanBrand'
import { syncManagedWebDocumentTitle } from '../pwa/managed-web-pwa'
import { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import { parseWebPairingInput } from './web-pairing'
import {
  createStoredWebRuntimeEnvironment,
  isMixedContentWebSocket,
  readStoredWebRuntimeEnvironment,
  saveStoredWebRuntimeEnvironment
} from './web-runtime-environment'

type ManagedWebLoginProps = {
  onConnected: () => void
}

type AuthGateSuccess = {
  ok: true
  pairingUrl: string
  tenantName?: string
  displayName?: string
  collectUrl?: string
  userContext?: {
    user_id?: number
    username?: string
    role?: string
    is_boss?: boolean
    scope_mode?: string
  }
}

type AuthGateError = {
  ok?: false
  code?: string
  error?: string
  redirect_url?: string
  redirectUrl?: string
}

type WorkbenchRedirectNotice = {
  message: string
  url: string
}

const DEFAULT_COLLECT_URL = '/login/'
const DEFAULT_ASSISTANT_URL = '/assistant/'

function resolveSafeRelativePath(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return null
  }
  return trimmed
}

export default function ManagedWebLogin({ onConnected }: ManagedWebLoginProps): React.JSX.Element {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [redirectNotice, setRedirectNotice] = useState<WorkbenchRedirectNotice | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [collectUrl, setCollectUrl] = useState(DEFAULT_COLLECT_URL)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const trimmedUser = username.trim()
    if (!trimmedUser || !password) {
      setRedirectNotice(null)
      setError('请输入风神账号和密码。')
      return
    }
    setError(null)
    setRedirectNotice(null)
    setSubmitting(true)
    try {
      const response = await fetch('/orca-auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username: trimmedUser, password })
      })
      const payload = (await response.json().catch(() => null)) as
        | AuthGateSuccess
        | AuthGateError
        | null
      if (response.status === 402) {
        throw new Error(
          '本公司当月 AI 参谋算力包已用尽（已置顶的 0 消耗秒刷模块仍可正常使用），请联系企业管理员补充算力包'
        )
      }
      if (!response.ok || !payload || payload.ok !== true || typeof payload.pairingUrl !== 'string') {
        const errorPayload = payload && payload.ok !== true ? payload : null
        const serverMessage =
          errorPayload && typeof errorPayload.error === 'string' && errorPayload.error.trim()
            ? errorPayload.error.trim()
            : null
        const safeRedirect =
          resolveSafeRelativePath(errorPayload?.redirect_url ?? errorPayload?.redirectUrl) ??
          (response.status === 403 && serverMessage?.includes(DEFAULT_ASSISTANT_URL)
            ? DEFAULT_ASSISTANT_URL
            : null)
        if (response.status === 403 && safeRedirect) {
          setRedirectNotice({
            message:
              serverMessage ?? '当前账号未开通独立参谋室，请前往风神工作台（/assistant/）。',
            url: safeRedirect
          })
          return
        }
        throw new Error(
          serverMessage ?? `登录失败（${response.status}），请检查账号密码后重试。`
        )
      }
      const safeCollectUrl = resolveSafeRelativePath(payload.collectUrl)
      if (safeCollectUrl) {
        setCollectUrl(safeCollectUrl)
      }
      if (payload.userContext) {
        try {
          window.sessionStorage.setItem(
            'orca.managedUserContext',
            JSON.stringify({ ...payload.userContext, tenantName: payload.tenantName })
          )
        } catch {
          // Ignore storage restrictions in private browsing modes.
        }
      }
      const offer = parseWebPairingInput(payload.pairingUrl)
      if (!offer || offer.scope === 'mobile') {
        throw new Error('登录凭证无效，请联系管理员检查服务配置。')
      }
      if (isMixedContentWebSocket(offer.endpoint)) {
        throw new Error('当前 HTTPS 页面无法连接明文 ws:// 地址，请联系管理员。')
      }
      const existingEnvironment = readStoredWebRuntimeEnvironment()
      const displayName =
        payload.tenantName?.trim() || payload.displayName?.trim() || GUANLAN_PRODUCT_TITLE
      syncManagedWebDocumentTitle(payload.tenantName ?? displayName)
      const environment = createStoredWebRuntimeEnvironment({
        name: displayName,
        offer,
        previousEnvironment: existingEnvironment
      })
      const client = new WebRuntimeClient(pairedRuntimeConnectionFromOffer(offer))
      try {
        const statusResponse = await client.call('status.get', undefined, { timeoutMs: 15_000 })
        if (!statusResponse.ok) {
          throw new Error(statusResponse.error.message)
        }
        saveStoredWebRuntimeEnvironment({
          ...environment,
          runtimeId: statusResponse._meta.runtimeId,
          lastUsedAt: Date.now()
        })
        setPassword('')
        onConnected()
      } finally {
        client.close()
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-[#f6f4ef] px-4 py-8 text-[#18181b] dark:bg-[#0e0e10] dark:text-[#faf8f5]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(234,88,12,0.09),transparent_55%)]"
      />
      <div className="relative flex w-full max-w-[432px] flex-col overflow-hidden rounded-2xl border border-[#e3dfd6] bg-white/95 shadow-[0_18px_48px_rgba(20,20,22,0.08)] backdrop-blur-xs dark:border-zinc-800 dark:bg-[#161618]/95 dark:shadow-[0_24px_56px_rgba(0,0,0,0.45)]">
        <div
          aria-hidden
          className="h-1 w-full bg-gradient-to-r from-[#18181b] via-[#ea580c] to-[#c2410c]"
        />
        <div className="flex flex-col gap-6 p-7">
          <div className="flex items-center gap-3.5">
            <GuanlanSealLogo
              size={50}
              className="rounded-xl shadow-md shadow-black/20 ring-1 ring-black/10 dark:ring-white/10"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-semibold tracking-[0.14em] text-[#c2410c] uppercase dark:text-[#fb923c]">
                  {GUANLAN_ENGLISH_SUB}
                </span>
              </div>
              <h1 className="mt-0.5 text-xl font-bold leading-6 tracking-tight text-[#18181b] dark:text-[#faf8f5]">
                {GUANLAN_PRODUCT_TITLE}
              </h1>
              <p className="mt-1 text-xs leading-5 text-zinc-500 dark:text-zinc-400">
                观全局经营波澜 · 使用企业风神账号进入专属参谋室
              </p>
            </div>
          </div>

          <form className="flex flex-col gap-4" onSubmit={(event) => void handleSubmit(event)}>
            <div className="grid gap-1.5">
              <Label
                htmlFor="managed-login-username"
                className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                企业账号
              </Label>
              <Input
                id="managed-login-username"
                name="username"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="请输入风神账号"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                disabled={submitting}
                className="border-[#dedad0] bg-[#faf9f6] focus-visible:ring-[#ea580c]/30 dark:border-zinc-800 dark:bg-zinc-900/80"
              />
            </div>

            <div className="grid gap-1.5">
              <Label
                htmlFor="managed-login-password"
                className="text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                登录密码
              </Label>
              <Input
                id="managed-login-password"
                name="password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="请输入密码"
                autoComplete="current-password"
                disabled={submitting}
                className="border-[#dedad0] bg-[#faf9f6] focus-visible:ring-[#ea580c]/30 dark:border-zinc-800 dark:bg-zinc-900/80"
              />
            </div>

            {redirectNotice && (
              <div className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-sm text-foreground">
                <div className="flex items-start gap-2.5">
                  <Info
                    size={16}
                    className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                    aria-hidden
                  />
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium leading-5">当前账号未开通独立参谋室</p>
                    <p className="text-xs leading-5 text-muted-foreground">
                      {redirectNotice.message}
                    </p>
                  </div>
                </div>
                <Button asChild variant="secondary" size="sm" className="w-full gap-1.5">
                  <a href={redirectNotice.url}>
                    <span>前往风神工作台</span>
                    <ArrowRight size={14} aria-hidden />
                  </a>
                </Button>
              </div>
            )}

            {error && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive">
                {error}
              </div>
            )}

            <Button
              type="submit"
              disabled={submitting}
              className="mt-1 h-10 w-full gap-2 bg-[#18181b] text-[#faf8f5] shadow-sm hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white dark:hover:bg-[#c2410c]"
            >
              {submitting ? (
                <Loader2 size={16} className="animate-spin" aria-hidden />
              ) : (
                <LogIn size={16} aria-hidden />
              )}
              {submitting ? '正在开启参谋室…' : '登录并进入观澜参谋室'}
            </Button>
          </form>

          <div className="flex items-center justify-between border-t border-[#ece8df] pt-4 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            <span className="text-[11px] text-zinc-400 dark:text-zinc-500">
              岗位级数据隔离 · 0 缓存安全会话
            </span>
            <a
              href={collectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white"
            >
              <ExternalLink size={12} aria-hidden />
              <span>扫码采集页</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  )
}
