import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { readStoredManagedUserSummary } from './types'
import type { ManagedUserSummary } from './types'

const subjectSuffixes = (
  '股份有限公司 有限责任公司 集团有限公司 集团公司 有限公司 总公司 分公司 办事处 工作室 ' +
  '经营部 服务部 服务中心 企业管理中心 商行 集团 公司 控股 企业'
).split(' ')
const industrySuffixes = (
  '供应链管理 信息技术 网络科技 信息科技 智能科技 电子科技 数字科技 数据科技 企业管理 企业服务 ' +
  '商务服务 配送服务 物流配送 物流服务 快递服务 人力资源 劳务派遣 餐饮管理 品牌管理 商业管理 ' +
  '物业管理 电子商务 国际贸易 商贸 贸易 科技 物流 速递 快递 配送 运力 供应链 网络 信息 电子 ' +
  '软件 数据 智能 电商 实业 发展 投资 咨询 传媒 文化 服务 管理 商旅 出行'
).split(' ')
const suffixes = [...subjectSuffixes, ...industrySuffixes].sort((a, b) => b.length - a.length)

const provinces = (
  '中国 全国 华东 苏皖 北京 天津 上海 重庆 河北 山西 辽宁 吉林 黑龙江 江苏 浙江 安徽 福建 江西 ' +
  '山东 河南 湖北 湖南 广东 海南 四川 贵州 云南 陕西 甘肃 青海 台湾 内蒙古 广西 西藏 宁夏 新疆 香港 澳门 ' +
  '广西壮族自治区 宁夏回族自治区 新疆维吾尔自治区'
).split(' ')
const cities = (
  '淮安 无锡 苏州 南京 常州 南通 扬州 镇江 泰州 盐城 徐州 连云港 宿迁 昆山 江阴 张家港 常熟 太仓 ' +
  '宜兴 吴江 合肥 芜湖 蚌埠 马鞍山 淮南 淮北 铜陵 安庆 黄山 滁州 阜阳 宿州 六安 亳州 池州 宣城 ' +
  '杭州 宁波 温州 嘉兴 湖州 绍兴 金华 衢州 舟山 台州 丽水 义乌 广州 深圳 佛山 东莞 中山 珠海 惠州 ' +
  '江门 湛江 成都 武汉 长沙 郑州 西安 济南 青岛 烟台 潍坊 临沂 福州 厦门 泉州 南昌 沈阳 大连 长春 ' +
  '哈尔滨 石家庄 唐山 保定 太原 昆明 贵阳 南宁 海口 三亚 兰州 银川 西宁 乌鲁木齐 拉萨 呼和浩特 包头'
).split(' ')
const prefixes = [
  ...provinces.flatMap((name) => ['', '省', '市', '自治区', '特别行政区'].map((end) => name + end)),
  ...cities.flatMap((name) =>
    ['', '市', '区', '县', '新区', '高新区', '开发区', '经开区'].map((end) => name + end)
  )
].sort((a, b) => b.length - a.length)
const genericDistrict =
  /^(?:[\u4e00-\u9fff]{2,4}?(?:省|自治区|特别行政区|自治州)|[\u4e00-\u9fff]{2,3}?(?:市|新区|高新区|开发区|经开区|区|县))/
const trimCompanyEdges = (text: string): string => text.replace(/^[\s·_—/-]+|[\s·_—/-]+$/g, '')
const hasTwoCharacters = (text: string): boolean => /[\p{L}\p{N}].*[\p{L}\p{N}]/su.test(text)

export function extractCompanyShortName(
  companyName?: string | null,
  fallbackName?: string | null
): string {
  let name = companyName ?? ''
  const notes =
    /\([^()[\]（）【】]*\)|（[^()[\]（）【】]*）|\[[^()[\]（）【】]*\]|【[^()[\]（）【】]*】/g
  while (true) {
    const cleaned = name.replace(notes, '')
    if (cleaned === name) {
      break
    }
    name = cleaned
  }
  name = trimCompanyEdges(name)
  while (true) {
    const suffix = suffixes.find((candidate) => name.endsWith(candidate))
    if (!suffix) {
      break
    }
    const rest = trimCompanyEdges(name.slice(0, -suffix.length))
    if (!hasTwoCharacters(rest)) {
      break
    }
    name = rest
  }
  while (true) {
    const prefix =
      prefixes.find((candidate) => name.startsWith(candidate)) ?? name.match(genericDistrict)?.[0]
    if (!prefix) {
      break
    }
    const rest = trimCompanyEdges(name.slice(prefix.length))
    if (!hasTwoCharacters(rest)) {
      break
    }
    name = rest
  }
  return (
    name
      .match(/\p{Script=Han}/gu)
      ?.slice(0, 2)
      .join('') ||
    fallbackName?.match(/\p{Script=Han}/u)?.[0] ||
    '我'
  )
}

export function normalizeCustomCompanyShortName(raw: string): string {
  const compact = raw.replace(/\s+/g, '')
  return (compact.match(/\p{Script=Han}/gu) ?? Array.from(compact)).slice(0, 2).join('')
}

type AvatarPreference = { custom?: string; aiCached?: string; sourceCompanyName?: string }
type AvatarState = { label: string; autoLabel: string; isCustom: boolean; companyName: string }
type AvatarUserFields = {
  tenant_id?: string | number | null
  tenant_slug?: string | null
  tenantId?: string | number | null
  tenantSlug?: string | null
  tenantName?: string | null
  tenant_name?: string | null
  companyName?: string | null
  company_name?: string | null
}

const storagePrefix = 'guanlan.companyAvatar.v1.'
const listeners = new Set<() => void>()
const volatilePreferences = new Map<string, string>()

function avatarIdentity(user: ManagedUserSummary): { key: string; companyName: string } {
  const fields: AvatarUserFields = user as ManagedUserSummary & AvatarUserFields
  const tenantName = fields.tenantName?.trim() || fields.tenant_name?.trim()
  const tenantId = String(fields.tenant_id ?? fields.tenantId ?? '').trim()
  const tenantSlug = fields.tenant_slug?.trim() || fields.tenantSlug?.trim()
  const tenantKey = tenantId || tenantSlug || tenantName || 'default'
  return {
    key:
      storagePrefix +
      tenantKey.replace(/[^\p{L}\p{N}_.-]/gu, (char) => `~${char.codePointAt(0)?.toString(16)}~`),
    companyName: fields.companyName?.trim() || fields.company_name?.trim() || tenantName || ''
  }
}

function readSnapshot(key: string): string | null {
  if (typeof window === 'undefined') {
    return null
  }
  try {
    return volatilePreferences.get(key) ?? window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function readPreference(raw: string | null): AvatarPreference {
  try {
    const parsed = JSON.parse(raw ?? '{}') as AvatarPreference | null
    return {
      ...(typeof parsed?.custom === 'string'
        ? { custom: normalizeCustomCompanyShortName(parsed.custom) }
        : {}),
      ...(typeof parsed?.aiCached === 'string'
        ? { aiCached: normalizeCustomCompanyShortName(parsed.aiCached) }
        : {}),
      ...(typeof parsed?.sourceCompanyName === 'string'
        ? { sourceCompanyName: parsed.sourceCompanyName }
        : {})
    }
  } catch {
    return {}
  }
}

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

function writePreference(key: string, preference: AvatarPreference): void {
  const raw = JSON.stringify(preference)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(key, raw)
      volatilePreferences.delete(key)
    } catch {
      volatilePreferences.set(key, raw)
    }
  }
  notify()
}

function onStorage(event: StorageEvent): void {
  if (event.key === null || event.key.startsWith(storagePrefix)) {
    notify()
  }
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0 && typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage)
    }
  }
}

function resolveState(
  companyName: string,
  displayName: string | null | undefined,
  raw: string | null
): AvatarState {
  const { custom, aiCached, sourceCompanyName } = readPreference(raw)
  const autoLabel =
    (companyName === sourceCompanyName && aiCached) ||
    extractCompanyShortName(companyName, displayName)
  return { label: custom || autoLabel, autoLabel, isCustom: Boolean(custom), companyName }
}

export function resolveCompanyAvatarState(user: ManagedUserSummary): AvatarState {
  const { key, companyName } = avatarIdentity(user)
  return resolveState(companyName, user.displayName, readSnapshot(key))
}

export function saveCustomCompanyShortName(user: ManagedUserSummary, value: string): string {
  const { key } = avatarIdentity(user)
  const custom = normalizeCustomCompanyShortName(value)
  if (custom) {
    writePreference(key, { ...readPreference(readSnapshot(key)), custom })
  }
  return custom
}

export function restoreAutoCompanyShortName(user: ManagedUserSummary): void {
  const { key } = avatarIdentity(user)
  const preference = readPreference(readSnapshot(key))
  delete preference.custom
  writePreference(key, preference)
}

export type CompanyAvatarAiResolver = (companyName: string) => Promise<string | null>
let aiResolver: CompanyAvatarAiResolver | null = null
const pendingByTenant = new Map<string, { companyName: string; result: Promise<string | null> }>()

export function registerCompanyAvatarAiResolver(resolver: CompanyAvatarAiResolver | null): void {
  aiResolver = resolver
  pendingByTenant.clear()
}

export async function calibrateCompanyAvatarWithAi(
  user: ManagedUserSummary
): Promise<string | null> {
  const resolver = aiResolver
  if (!resolver) {
    return null
  }
  const { key, companyName } = avatarIdentity(user)
  const { custom, aiCached, sourceCompanyName } = readPreference(readSnapshot(key))
  if (!companyName || custom) {
    return null
  }
  if (aiCached && sourceCompanyName === companyName) {
    return aiCached
  }
  const pending = pendingByTenant.get(key)
  if (pending?.companyName === companyName) {
    return pending.result
  }
  const result: Promise<string | null> = Promise.resolve().then(async () => {
    try {
      const value = normalizeCustomCompanyShortName((await resolver(companyName)) ?? '')
      const latest = readPreference(readSnapshot(key))
      if (!value || latest.custom || pendingByTenant.get(key)?.result !== result) {
        return null
      }
      writePreference(key, { ...latest, aiCached: value, sourceCompanyName: companyName })
      return value
    } catch {
      return null
    } finally {
      if (pendingByTenant.get(key)?.result === result) {
        pendingByTenant.delete(key)
      }
    }
  })
  pendingByTenant.set(key, { companyName, result })
  return result
}

const serverSnapshot = (): null => null

export function useGuanlanCompanyAvatar(user?: ManagedUserSummary): AvatarState & {
  saveCustom: (value: string) => void
  restoreAuto: () => void
} {
  const summary = useMemo(() => user ?? readStoredManagedUserSummary(), [user])
  const { key, companyName } = avatarIdentity(summary)
  const raw = useSyncExternalStore(subscribe, () => readSnapshot(key), serverSnapshot)
  useEffect(() => {
    void calibrateCompanyAvatarWithAi(summary)
  }, [summary])
  return {
    ...resolveState(companyName, summary.displayName, raw),
    saveCustom: (value) => {
      saveCustomCompanyShortName(summary, value)
    },
    restoreAuto: () => restoreAutoCompanyShortName(summary)
  }
}
