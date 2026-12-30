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

const headerLinkClass =
  'rounded-md px-1.5 py-1 text-xs text-[#57534E] transition hover:bg-[#F5F2EB] hover:text-[#18181B] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm'

export default function StandalonePlatformAdminShell({
  user,
  onLoggedOut
}: StandalonePlatformAdminShellProps): React.JSX.Element {
  const [changingPassword, setChangingPassword] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const ended = useRef(false)
  const finish = useCallback(
    (notice?: string) => {
      if (ended.current) {
        return
      }
      ended.current = true
      if (notice) {
        try {
          window.sessionStorage.setItem(MANAGED_AUTH_NOTICE_STORAGE_KEY, notice)
        } catch {
          /* ignore */
        }
      }
      onLoggedOut(notice)
    },
    [onLoggedOut]
  )
  const handleSessionExpired = useCallback(() => {
    finish(STANDALONE_PLATFORM_ADMIN_EXPIRED_NOTICE)
  }, [finish])
  const client = useMemo(
    () =>
      createStandalonePlatformAdminClient({
        onUnauthorized: handleSessionExpired
      }),
    [handleSessionExpired]
  )
  const relogin = useCallback(
    (notice: string) => {
      clearStoredStandalonePlatformAdmin()
      finish(notice)
    },
    [finish]
  )

  async function logout(): Promise<void> {
    if (loggingOut) {
      return
    }
    setLoggingOut(true)
    await logoutStandalonePlatformAdmin()
    finish()
  }

  return (
    <div className="flex h-dvh min-h-0 flex-col bg-[#F7F5F0] text-[#18181B] [color-scheme:light]">
      <header
        inert={changingPassword}
        className="sticky top-0 z-30 border-b border-[#EAE5DC] bg-[#FFFDF9]/95 backdrop-blur"
      >
        <div className="mx-auto flex min-h-14 max-w-[1160px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-5">
          <div className="flex flex-wrap items-center gap-2.5">
            <GuanlanSealLogo size={30} className="rounded-lg" />
            <h1 className="text-[15px] font-semibold tracking-tight text-[#18181B]">
              {STANDALONE_PLATFORM_ADMIN_TITLE}
            </h1>
            <span className="rounded-full bg-[#F5EAE0] px-2.5 py-0.5 text-xs font-medium text-[#8A4126]">
              {user.platformRole === 'superadmin' ? '平台总管' : '运维协管'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs sm:gap-2.5 sm:text-sm">
            <span className="break-all text-[#78716C]">{user.displayName}</span>
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => setChangingPassword(true)}
              className={headerLinkClass}
            >
              修改密码
            </button>
            <span aria-hidden="true" className="text-[#E2DDD4]">
              |
            </span>
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => void logout()}
              className={headerLinkClass}
            >
              退出登录
            </button>
          </div>
        </div>
      </header>
      {user.mustChangePassword && (
        <div className="border-b border-[#EAD9BE] bg-[#FFF3DF]">
          <p className="mx-auto max-w-[1160px] px-4 py-2 text-xs text-[#783D29] sm:px-5 sm:text-sm">
            当前使用的是初始密码，建议尽快点击右上角修改密码。
          </p>
        </div>
      )}
      <main inert={changingPassword || loggingOut} className="flex min-h-0 flex-1 flex-col">
        <PlatformAdminPage transport={client} standaloneMode actorRole={user.platformRole} />
      </main>
      {changingPassword && (
        <ChangePasswordDialog
          onClose={() => setChangingPassword(false)}
          onSubmitPassword={(input) =>
            changeStandalonePlatformAdminPassword(input, {
              onUnauthorized: handleSessionExpired
            })
          }
          onRelogin={relogin}
        />
      )}
    </div>
  )
}
