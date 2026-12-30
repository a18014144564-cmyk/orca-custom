import { useCallback, useMemo, useRef, useState } from 'react'
import { MANAGED_AUTH_NOTICE_STORAGE_KEY } from '../../web/runtime/client/web-runtime-session'
import ChangePasswordDialog from './ChangePasswordDialog'
import { GuanlanSealLogo } from './GuanlanBrand'
import PlatformAdminPage from './PlatformAdminPage'
import {
  changeStandalonePlatformAdminPassword,
  clearStoredStandalonePlatformAdmin,
  createStandalonePlatformAdminClient,
  logoutStandalonePlatformAdmin,
  STANDALONE_PLATFORM_ADMIN_EXPIRED_NOTICE,
  STANDALONE_PLATFORM_ADMIN_TITLE,
  type StandalonePlatformAdminUser
} from './standalonePlatformAdminClient'

type StandalonePlatformAdminShellProps = {
  user: StandalonePlatformAdminUser
  onLoggedOut: (notice?: string) => void
}

const buttonClass =
  'rounded-lg border border-[#dfd8cd] bg-white px-3 py-1.5 text-sm hover:bg-[#f6f1e9] disabled:opacity-50'

export default function StandalonePlatformAdminShell({
  user,
  onLoggedOut
}: StandalonePlatformAdminShellProps): React.JSX.Element {
  const [changingPassword, setChangingPassword] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const ended = useRef(false)
  const finish = useCallback((notice?: string) => {
    if (ended.current) return
    ended.current = true
    if (notice) {
      try {
        window.sessionStorage.setItem(MANAGED_AUTH_NOTICE_STORAGE_KEY, notice)
      } catch {
        /* ignore */
      }
    }
    onLoggedOut(notice)
  }, [onLoggedOut])
  const handleSessionExpired = useCallback(() => {
    finish(STANDALONE_PLATFORM_ADMIN_EXPIRED_NOTICE)
  }, [finish])
  const client = useMemo(() => createStandalonePlatformAdminClient({
    onUnauthorized: handleSessionExpired
  }), [handleSessionExpired])
  const relogin = useCallback((notice: string) => {
    clearStoredStandalonePlatformAdmin()
    finish(notice)
  }, [finish])

  async function logout(): Promise<void> {
    if (loggingOut) return
    setLoggingOut(true)
    await logoutStandalonePlatformAdmin()
    finish()
  }

  return (
    <div className="flex h-dvh min-h-0 flex-col bg-[#f6f4ef] text-[#18181b] [color-scheme:light]">
      <header inert={changingPassword} className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e3dfd6] bg-[#fffdf9] px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <GuanlanSealLogo size={36} className="rounded-lg" />
          <h1 className="text-lg font-semibold">{STANDALONE_PLATFORM_ADMIN_TITLE}</h1>
          <span className="rounded-full bg-[#f4e7da] px-2 py-1 text-xs text-[#783d29]">
            {user.platformRole === 'superadmin' ? '平台总管' : '运维协管'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-all text-sm">{user.displayName}</span>
          <button type="button" disabled={loggingOut} onClick={() => setChangingPassword(true)} className={buttonClass}>
            修改密码
          </button>
          <button type="button" disabled={loggingOut} onClick={() => void logout()} className={buttonClass}>
            退出登录
          </button>
        </div>
      </header>
      {user.mustChangePassword && (
        <p className="border-b border-[#ead9be] bg-[#fff3df] px-4 py-2 text-sm text-[#783d29] sm:px-6">
          当前使用的是初始密码，建议尽快点击右上角修改密码。
        </p>
      )}
      <main inert={changingPassword || loggingOut} className="flex min-h-0 flex-1 flex-col">
        <PlatformAdminPage transport={client} standaloneMode actorRole={user.platformRole} />
      </main>
      {changingPassword && (
        <ChangePasswordDialog
          onClose={() => setChangingPassword(false)}
          onSubmitPassword={(input) => changeStandalonePlatformAdminPassword(input, {
            onUnauthorized: handleSessionExpired
          })}
          onRelogin={relogin}
        />
      )}
    </div>
  )
}
