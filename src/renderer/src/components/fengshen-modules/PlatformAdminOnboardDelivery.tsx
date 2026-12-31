import {
  PLAN_TIER_LABELS,
  adminButtonClass,
  adminPrimaryClass,
  formatAdminComputePoints,
  formatQuotaAmount,
  type PageTransport
} from './PlatformAdminSections'
import type { PlatformAdminOnboardResult as OnboardResult } from './standalonePlatformAdminClient'

const reservedCodePattern =
  /^(?:root|ubuntu|postgres|fengshen|fs-staging|www-data|nobody|admin|superadmin|system|orca|opencode|agent_poc|platform|default|public|template0|template1|information_schema|guanlan|api|www)$/

const unsafeCompanyText =
  /[\p{Cc}\p{Cf}'"`‘’“”＇＂「」『』/\\]|密码|密钥|口令|fs_db_|tenant_id|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|(?:^|[^a-z0-9])(?:token|slug|uuid|pg|sql|hmac|orca|opencode|gpt|claude|deepseek|gemini|qwen|glm|kimi|llama|mistral|grok)(?=$|[^a-z0-9])/iu

export type OnboardFormFields = {
  companyName: string
  slug: string
  bossUsername: string
  bossName: string
  monthlyQuota: string
  agencyId: string
}

export function validateOnboardFields(
  fields: OnboardFormFields,
  unlimited: boolean
): string | null {
  const companyName = fields.companyName.trim()
  const bossName = fields.bossName.trim()
  const slug = fields.slug.trim().toLowerCase()
  const { bossUsername, agencyId } = fields
  const trimmedQuota = fields.monthlyQuota.trim()
  const amount = Number(trimmedQuota)
  const nameLength = Array.from(companyName).length
  if (nameLength < 2 || nameLength > 60 || unsafeCompanyText.test(fields.companyName)) {
    return '请填写 2 至 60 个字符的客户名称，不要使用引号、特殊控制字符或敏感词。'
  }
  if (
    slug !== '' &&
    (!/^[a-z][a-z0-9_]{2,28}$/.test(slug) ||
      reservedCodePattern.test(slug) ||
      /_u[0-9]|^(?:pg_|fs_db_)/.test(slug))
  ) {
    return '专属短码不合要求或已被系统保留，请换一个。'
  }
  if (
    !/^(?:1[3-9][0-9]{9}|[a-zA-Z0-9][a-zA-Z0-9_.-]{2,39})$/.test(bossUsername) ||
    bossUsername.includes('..')
  ) {
    return '老板登录账号格式不正确，请按提示填写。'
  }
  if (
    bossName &&
    (Array.from(bossName).length > 30 ||
      unsafeCompanyText.test(fields.bossName) ||
      /[$;]|\bcodex\b/i.test(bossName))
  ) {
    return '请填写 1 至 30 个常规字符的老板姓名，不要使用引号、特殊控制字符或敏感词。'
  }
  if (
    !unlimited &&
    (!/^[0-9]+(?:\.[0-9]{1,2})?$/.test(trimmedQuota) ||
      !Number.isFinite(amount) ||
      amount < 1 ||
      amount > 100_000_000)
  ) {
    return '初始月度观澜算力须为 1 至 100000000 之间的正数，或勾选不限量。'
  }
  if (agencyId && !/^[0-9]{1,32}$/.test(agencyId)) {
    return '代理商编号只能填写 1 至 32 位数字。'
  }
  return null
}

export async function submitOnboardRequest(
  transport: PageTransport,
  payload: Parameters<PageTransport['onboardTenant']>[0]
): Promise<{ ok: true; opened: OnboardResult } | { ok: false; message: string }> {
  try {
    const opened = await transport.onboardTenant(payload)
    return { ok: true, opened }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message.trim() : ''
    const safe =
      message.length <= 80 &&
      /\p{Script=Han}/u.test(message) &&
      /^[\p{Script=Han}0-9 ，。！？、：；（）「」《》～…]+$/u.test(message)
    return { ok: false, message: safe ? message : '未能开通客户空间，请检查输入后重试。' }
  }
}

export function OnboardDeliveryView({
  result,
  loginUrl,
  standaloneMode,
  copyNotice,
  onCopy,
  onClose
}: {
  result: OnboardResult
  loginUrl: string
  standaloneMode: boolean
  copyNotice: string
  onCopy: () => void
  onClose: () => void
}): React.JSX.Element {
  const hasBossName = Boolean(result.bossName?.trim())
  return (
    <>
      <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium leading-relaxed text-amber-950">
        初始密码仅显示这一次，关闭后无法再次查看，请立即复制并妥善发给客户老板。
      </p>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 break-all rounded-xl border border-[#EFECE6] bg-[#FAF8F4] p-3.5 text-sm">
        <dt className="text-[#78716C]">客户名称</dt>
        <dd>{result.companyName}</dd>
        {result.slug && (
          <>
            <dt className="text-[#78716C]">专属短码</dt>
            <dd className="font-mono">{result.slug}</dd>
          </>
        )}
        <dt className="text-[#78716C]">登录网址</dt>
        <dd>
          {standaloneMode ? (
            <a href={loginUrl} className="text-[#A6472C] underline">
              打开登录页
            </a>
          ) : (
            loginUrl
          )}
        </dd>
        <dt className="text-[#78716C]">老板账号</dt>
        <dd className="font-mono">{result.bossUsername}</dd>
        {hasBossName && (
          <>
            <dt className="text-[#78716C]">老板姓名</dt>
            <dd>{result.bossName}</dd>
          </>
        )}
        <dt className="text-[#78716C]">一次性初始密码</dt>
        <dd className="select-all font-mono font-bold text-[#A6472C]">{result.tempPassword}</dd>
        <dt className="text-[#78716C]">开通状态摘要</dt>
        <dd>
          月度观澜算力：
          {result.monthlyQuotaPoints !== undefined && result.monthlyQuotaPoints !== null
            ? `${formatAdminComputePoints(result.monthlyQuotaPoints)} 点${result.planTier ? `（${PLAN_TIER_LABELS[result.planTier]}）` : ''}`
            : result.monthlyQuota !== null
              ? formatQuotaAmount(result.monthlyQuota)
              : '不限量'}
          <br />
          {result.schedulerAdded ? '定时采集已接入' : '定时采集待接入'}
          <br />
          {result.browserReady ? '托管浏览器已就绪' : '托管浏览器尚未就绪'}
        </dd>
      </dl>
      {copyNotice && (
        <p role="status" className="mt-3 text-xs text-emerald-700">
          {copyNotice}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCopy} className={adminPrimaryClass}>
          一键复制交付信息
        </button>
        <button type="button" onClick={onClose} className={adminButtonClass}>
          我已保存并关闭
        </button>
      </div>
    </>
  )
}
