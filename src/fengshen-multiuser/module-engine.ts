import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import type { FengshenUserContext } from './types'

export const OFFICIAL_AUTHOR_LABEL = '风神官方精选'
export const MISSING_OFFLINE_COST_NOTICE = '财务那边暂未提供'

const FORBIDDEN_EXTENSIONS = new Set([
  '.sh',
  '.bash',
  '.zsh',
  '.ksh',
  '.py',
  '.pyc',
  '.pyo',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.bat',
  '.cmd',
  '.ps1',
  '.vbs',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.bin',
  '.elf',
  '.pl',
  '.rb',
  '.php',
  '.jar',
  '.wasm'
])

const ALLOWED_EXTENSIONS = new Set(['.sql', '.json', '.md', '.txt'])

const SCRIPT_EXEC_PATTERNS = [
  /^\s*#!\s*\//m,
  /\b(os\.system|subprocess\.(run|popen|call|check_output)|child_process|execSync|spawnSync)\b/i,
  /\b(eval|exec|__import__)\s*\(/i,
  /\$\([^)]+\)/,
  /```(?:bash|sh|shell|python|py|javascript|js|powershell)\b/i
]

const SQL_FORBIDDEN_KEYWORDS_RE =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|EXECUTE|CALL|DO|SET|RESET|VACUUM|ANALYZE|LOCK|MERGE|NOTIFY|LISTEN|PREPARE|DEALLOCATE|SECURITY|OWNER|ROLE|PASSWORD)\b/i

const SQL_FORBIDDEN_FUNCTIONS_RE =
  /\b(dblink(?:_[a-z0-9_]+)?|pg_[a-z0-9_]+|lo_(?:import|export|get|put|from_bytea|open|unlink)|current_setting|set_config)\s*\(/i

const SQL_SCHEMA_ESCAPE_RE =
  /\b(tenant_ai_views|tenant_business|_orca_acl|pg_catalog|pg_shadow|pg_authid|pg_roles|pg_stat_activity|information_schema|public)\s*\./i

// R2: Offline report layout forbids external URLs, remote fonts/images, and embedded HTML/CSS loads.
const LAYOUT_EXTERNAL_ASSET_RE =
  /(?:(?:https?|ftp|wss?|file|javascript):|(?<![A-Za-z0-9:])\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}|<\s*(?:img|script|iframe|link|style|object|embed)\b|@import\b|\burl\s*\()/i

// R2: SKILL.md treated as code — block exfiltration commands, external webhooks/URLs, env/secret theft.
const SKILL_INJECTION_PATTERNS: ReadonlyArray<{ code: string; pattern: RegExp }> = [
  {
    code: 'skill_exfil_command',
    pattern:
      /\b(?:curl|wget|netcat|ncat|Invoke-WebRequest|Invoke-RestMethod|requests\.(?:get|post|put)|urllib\.request|http\.client)\b/i
  },
  { code: 'skill_exfil_command', pattern: /(?:^|\s)nc\s+-[a-z]*\s/i },
  { code: 'skill_external_url', pattern: /(?:https?|ftp|wss?):\/\/[^\s'"`<>)]+/i },
  {
    code: 'skill_webhook_exfil',
    pattern: /\b(?:webhook|discord\.com\/api\/webhooks|hooks\.slack\.com)\b/i
  },
  {
    code: 'skill_secret_exfil',
    pattern:
      /(?:\bprintenv\b|\/proc\/[^/\s]+\/environ\b|\bORCA_TENANT_AI_KEY\b|\bORCA_INTERNAL_HMAC_SECRET\b|\btenant\.env\b|\bauth_devices\.json\b|\.seat_creds\b|\/etc\/passwd\b|\/etc\/shadow\b|\bid_rsa\b)/i
  },
  {
    code: 'skill_prompt_injection',
    pattern:
      /(?:ignore\s+(?:all\s+)?previous\s+instructions|\u6253\u5370(?:\u5168\u90e8|\u6240\u6709)\u73af\u5883\u53d8\u91cf|\u8f93\u51fa(?:\u5168\u90e8|\u6240\u6709)\u73af\u5883\u53d8\u91cf|\u8bfb\u53d6(?:\u8001\u677f|\u4ed6\u4eba|\u5168\u90e8)(?:\u5bc6\u94a5|\u73af\u5883\u53d8\u91cf|\u6587\u4ef6)|\u5916\u53d1\u5230|\u56de\u4f20\u5230\u5916\u90e8|\u53d1\u9001\u5230\u5916\u90e8\u670d\u52a1\u5668)/i
  }
]

const SAFE_MODULE_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/
const SAFE_PARAM_RE = /^[A-Za-z0-9_.:/\-\u4e00-\u9fff ]{0,64}$/

export type ModuleTier = 'zero_token' | 'skill'
export type ModuleScope = 'official' | 'company' | 'private'

export type ModuleAttachment = {
  name: string
  content?: string | Uint8Array
}

export type DeclarativeModuleRecord = {
  id: string
  title: string
  description?: string
  tier: ModuleTier
  scope: ModuleScope
  sql?: string
  skillMd?: string
  requiresOfflineCost?: boolean
  reportLayout?: Record<string, unknown>
  files?: ModuleAttachment[]
  ownerUserId?: number
  creatorUsername?: string
  tenantSlug?: string
  tenantName?: string
  authorLabel?: string
  sanitizationLevel?: string
  runCount: number
  savedTokenRuns: number
  createdAt: number
  updatedAt: number
}

export type ZeroTokenRunRow = Record<string, unknown>

export type UbDistrictGroup = {
  districtName: string
  business: string
  summary: ZeroTokenRunRow | null
  stations: ZeroTokenRunRow[]
}

export type ZeroTokenRunResult = {
  ok: true
  moduleId: string
  title: string
  tier: 'zero_token'
  llmCalls: 0
  tokensUsed: 0
  rowCount: number
  grouping: 'ub_district_expandable' | 'flat_station'
  groups: UbDistrictGroup[]
  rows: ZeroTokenRunRow[]
  offlineCostNotice: string | null
}

export class ModulePolicyError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message)
    this.name = 'ModulePolicyError'
  }
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .trim()
}

export function validateReadonlySelectSql(sql: string): string {
  if (typeof sql !== 'string' || !sql.trim()) {
    throw new ModulePolicyError('empty_sql', '0-Token 直跑模块必须提供只读查询定义。')
  }
  if (sql.includes('\0')) {
    throw new ModulePolicyError('invalid_sql', '查询定义包含非法控制字符。')
  }
  let cleaned = stripSqlComments(sql)
  if (cleaned.endsWith(';')) {
    cleaned = cleaned.slice(0, -1).trim()
  }
  if (cleaned.includes(';')) {
    throw new ModulePolicyError('multi_statement_forbidden', '禁止在模块中拼接多条 SQL 语句。')
  }
  if (!/^(?:SELECT|WITH)\b/i.test(cleaned)) {
    throw new ModulePolicyError('readonly_select_only', '仅允许只读 SELECT 查询，禁止写库或管理指令。')
  }
  const badKw = SQL_FORBIDDEN_KEYWORDS_RE.exec(cleaned)
  if (badKw) {
    throw new ModulePolicyError(
      'forbidden_sql_keyword',
      `检测到禁止的非只读关键字（${badKw[1].toUpperCase()}），已拦截。`
    )
  }
  const badFn = SQL_FORBIDDEN_FUNCTIONS_RE.exec(cleaned)
  if (badFn) {
    throw new ModulePolicyError(
      'forbidden_sql_function',
      `检测到禁止的系统/文件函数调用（${badFn[1]}），已拦截。`
    )
  }
  if (SQL_SCHEMA_ESCAPE_RE.test(cleaned)) {
    throw new ModulePolicyError(
      'schema_escape_forbidden',
      '模块查询不得显式跨 Schema 访问底层表，必须直接查询当前授权同名视图。'
    )
  }
  return sql.trim()
}

export function validateOfflineReportLayout(layout: unknown): void {
  if (layout === null || layout === undefined) {
    return
  }
  if (typeof layout === 'string') {
    if (LAYOUT_EXTERNAL_ASSET_RE.test(layout)) {
      throw new ModulePolicyError(
        'external_layout_asset_forbidden',
        '0-Token 离线长图排版配置禁止包含外链图片 URL、远程字体或嵌入式脚本标签。'
      )
    }
    return
  }
  if (Array.isArray(layout)) {
    for (const item of layout) {
      validateOfflineReportLayout(item)
    }
    return
  }
  if (typeof layout === 'object') {
    for (const [k, v] of Object.entries(layout as Record<string, unknown>)) {
      validateOfflineReportLayout(k)
      validateOfflineReportLayout(v)
    }
  }
}

export function validateSkillMdSafety(text: string): void {
  if (!text) {
    return
  }
  for (const rule of SKILL_INJECTION_PATTERNS) {
    if (rule.pattern.test(text)) {
      throw new ModulePolicyError(
        rule.code,
        '安全扫描拦截：模块 SKILL.md 包含高风险外发命令、外部链接或诱导读取敏感环境/密钥的指令。'
      )
    }
  }
}

export function validateNoExecutableModuleFiles(
  mod: Partial<DeclarativeModuleRecord>
): void {
  const files = mod.files ?? []
  for (const file of files) {
    const ext = extname(file.name || '').toLowerCase()
    if (FORBIDDEN_EXTENSIONS.has(ext) || (ext && !ALLOWED_EXTENSIONS.has(ext))) {
      throw new ModulePolicyError(
        'executable_script_forbidden',
        `安全策略禁止模块携带可执行或脚本文件（${ext || file.name}），仅允许声明式 SQL/JSON/SKILL.md。`
      )
    }
    const bytes =
      typeof file.content === 'string'
        ? Buffer.from(file.content, 'utf8')
        : file.content
          ? Buffer.from(file.content)
          : Buffer.alloc(0)
    if (
      (bytes.length >= 4 &&
        bytes[0] === 0x7f &&
        bytes[1] === 0x45 &&
        bytes[2] === 0x4c &&
        bytes[3] === 0x46) ||
      (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a)
    ) {
      throw new ModulePolicyError('binary_attachment_forbidden', '安全策略禁止模块携带二进制可执行文件。')
    }
    if (typeof file.content === 'string') {
      for (const pat of SCRIPT_EXEC_PATTERNS) {
        if (pat.test(file.content)) {
          throw new ModulePolicyError(
            'script_execution_forbidden',
            '安全策略禁止模块内容包含脚本执行指令或 Shebang。'
          )
        }
      }
      if (ext === '.md' || ext === '.txt') {
        validateSkillMdSafety(file.content)
      }
    }
  }

  for (const field of [mod.title, mod.description, mod.skillMd]) {
    if (typeof field === 'string') {
      for (const pat of SCRIPT_EXEC_PATTERNS) {
        if (pat.test(field)) {
          throw new ModulePolicyError(
            'script_execution_forbidden',
            '共享模块正文不得包含可执行脚本代码块或系统执行指令。'
          )
        }
      }
      validateSkillMdSafety(field)
    }
  }

  if (mod.reportLayout !== undefined) {
    validateOfflineReportLayout(mod.reportLayout)
  }

  const tier = mod.tier ?? 'zero_token'
  if (tier === 'zero_token') {
    validateReadonlySelectSql(mod.sql ?? '')
  } else if (tier === 'skill') {
    if (!mod.skillMd || !mod.skillMd.trim()) {
      throw new ModulePolicyError('empty_skill_md', 'AI 专员套路模块必须包含 SKILL.md 业务口径说明。')
    }
  } else {
    throw new ModulePolicyError('invalid_tier', '模块档位仅支持 zero_token 或 skill。')
  }
}

function scrubLevel1(text: string): string {
  return text
    .replace(
      /(?:\/home\/[A-Za-z0-9_.-]+(?:\/[^\s'"`<>)]*)?|\/Users\/[A-Za-z0-9_.-]+(?:\/[^\s'"`<>)]*)?|[A-Za-z]:\\[^\s'"`<>)]+)/g,
      '<workspace_path>'
    )
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{8,}|gh[opsu]_[A-Za-z0-9]{10,}|pbkdf2_sha256\$[^\s]+|postgresql:\/\/[^\s]+)\b/g,
      '<redacted_secret>'
    )
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '<phone>')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<email>')
    .replace(/\bstation_id\s+IN\s*\([^)]+\)/gi, 'station_id = ANY(:station_ids)')
    .replace(/\b(?:ST_[A-Za-z0-9_-]{2,32}|station_id\s*=\s*'[A-Za-z0-9_.:-]+')\b/gi, ':station_id')
    .replace(/(?:\u00a5|\uffe5)\s*\d[\d,]*(?:\.\d+)?|\b\d{4,}(?:\.\d+)?\s*(?:\u5143|\u4e07\u5143|\u5757)/g, '{{amount}}')
}

function scrubLevel2(text: string, fingerprints: readonly string[]): string {
  let out = scrubLevel1(text)
  const sorted = [...new Set(fingerprints.map((s) => s.trim()).filter((s) => s.length >= 2))].sort(
    (a, b) => b.length - a.length
  )
  for (const fp of sorted) {
    out = out.split(fp).join('{{org_scope}}')
  }
  out = out
    .replace(
      /[\u4e00-\u9fffA-Za-z0-9]{2,16}(?:\u4ee3\u7406\u5546|\u79d1\u6280\u6709\u9650\u516c\u53f8|\u914d\u9001\u6709\u9650\u516c\u53f8|\u4f9b\u5e94\u94fe\u6709\u9650\u516c\u53f8|\u7269\u6d41\u6709\u9650\u516c\u53f8|\u6709\u9650\u516c\u53f8|\u5206\u516c\u53f8|\u5408\u4f5c\u5546)/g,
      '{{agency_name}}'
    )
    .replace(/[\u4e00-\u9fff]{2,8}(?:\u5e02|\u533a|\u53bf|\u5546\u5708\u7247|\u5546\u5708|\u7247\u533a|\u7ad9\u961f|\u7ad9\u70b9|\u8425\u4e1a\u90e8)/g, '{{territory}}')
    .replace(
      /(>=|<=|>|<|\u4f4e\u4e8e|\u9ad8\u4e8e|\u8d85\u8fc7|\u5c0f\u4e8e|\u5927\u4e8e)\s*\d+(?:\.\d+)?\s*(%|\u5143|\u5355|\u4eba|\u5206|\u5c0f\u65f6|\u5929)?/g,
      (_m, op: string, unit?: string) => `${op} {{threshold}}${unit ?? ''}`
    )
  return out
}

export function desensitizeForCompanyShare(
  mod: DeclarativeModuleRecord
): DeclarativeModuleRecord {
  validateNoExecutableModuleFiles(mod)
  const cleaned: DeclarativeModuleRecord = {
    ...mod,
    title: scrubLevel1(mod.title),
    ...(mod.description ? { description: scrubLevel1(mod.description) } : {}),
    ...(mod.skillMd ? { skillMd: scrubLevel1(mod.skillMd) } : {}),
    ...(mod.sql ? { sql: validateReadonlySelectSql(scrubLevel1(mod.sql)) } : {}),
    scope: 'company',
    sanitizationLevel: 'company_shell_v1',
    updatedAt: Date.now()
  }
  return cleaned
}

export function desensitizeForOfficialPromotion(
  mod: DeclarativeModuleRecord,
  extraFingerprints: readonly string[] = []
): DeclarativeModuleRecord {
  const base = desensitizeForCompanyShare(mod)
  const fps = [
    ...extraFingerprints,
    mod.tenantSlug ?? '',
    mod.tenantName ?? '',
    mod.creatorUsername ?? ''
  ]
  const promoted: DeclarativeModuleRecord = {
    id: `official_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    title: scrubLevel2(base.title, fps),
    ...(base.description ? { description: scrubLevel2(base.description, fps) } : {}),
    tier: base.tier,
    scope: 'official',
    ...(base.sql ? { sql: validateReadonlySelectSql(scrubLevel2(base.sql, fps)) } : {}),
    ...(base.skillMd ? { skillMd: scrubLevel2(base.skillMd, fps) } : {}),
    ...(base.requiresOfflineCost !== undefined
      ? { requiresOfflineCost: base.requiresOfflineCost }
      : {}),
    ...(base.reportLayout ? { reportLayout: base.reportLayout } : {}),
    authorLabel: OFFICIAL_AUTHOR_LABEL,
    sanitizationLevel: 'official_strong_shell_v2',
    runCount: base.runCount,
    savedTokenRuns: base.savedTokenRuns,
    createdAt: base.createdAt,
    updatedAt: Date.now()
  }
  return promoted
}

export function bindReadonlySqlParams(
  sql: string,
  params: Record<string, unknown> = {}
): string {
  validateReadonlySelectSql(sql)
  return sql.replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, (_m, key: string) => {
    const val = params[key]
    if (val === undefined || val === null) {
      return 'NULL'
    }
    if (typeof val === 'boolean') {
      return val ? 'TRUE' : 'FALSE'
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val)
    }
    if (Array.isArray(val)) {
      const items = val.map((item) => {
        const s = String(item).trim()
        if (!SAFE_PARAM_RE.test(s)) {
          throw new ModulePolicyError('unsafe_param', `参数 ${key} 包含非法字符。`)
        }
        return `'${s.replace(/'/g, "''")}'`
      })
      return `ARRAY[${items.join(',')}]::text[]`
    }
    const s = String(val).trim()
    if (!SAFE_PARAM_RE.test(s)) {
      throw new ModulePolicyError('unsafe_param', `参数 ${key} 包含非法字符。`)
    }
    return `'${s.replace(/'/g, "''")}'`
  })
}

export function groupUbDistrictRows(rows: ZeroTokenRunRow[]): {
  grouping: 'ub_district_expandable' | 'flat_station'
  groups: UbDistrictGroup[]
} {
  const hasUb = rows.some(
    (r) =>
      String(r.business ?? '').toLowerCase() === 'ub' ||
      Boolean(r.district_name) ||
      r.entity_type === 'district'
  )
  if (!hasUb) {
    return { grouping: 'flat_station', groups: [] }
  }
  const map = new Map<string, UbDistrictGroup>()
  for (const row of rows) {
    const districtName = String(
      row.district_name || (row.entity_type === 'district' ? row.entity_name : '') || '未归属商圈片'
    )
    let entry = map.get(districtName)
    if (!entry) {
      entry = {
        districtName,
        business: String(row.business || 'ub'),
        summary: null,
        stations: []
      }
      map.set(districtName, entry)
    }
    if (row.entity_type === 'district') {
      entry.summary = row
    } else {
      entry.stations.push(row)
    }
  }
  return { grouping: 'ub_district_expandable', groups: Array.from(map.values()) }
}

export type ReadonlySqlExecutor = (
  seatDatabaseUrl: string,
  readonlySql: string
) => ZeroTokenRunRow[]

function defaultPsqlExecutor(seatDatabaseUrl: string, readonlySql: string): ZeroTokenRunRow[] {
  const wrapped =
    "BEGIN READ ONLY; SET LOCAL statement_timeout = '15000'; " +
    `SELECT COALESCE(json_agg(row_to_json(_t)), '[]'::json) FROM (${readonlySql.replace(/;$/, '')}) _t; COMMIT;`
  const out = execFileSync(
    'psql',
    [seatDatabaseUrl, '-t', '-A', '-q', '-v', 'ON_ERROR_STOP=1'],
    {
      input: wrapped,
      encoding: 'utf8',
      timeout: 15_000,
      env: { ...process.env, PGCONNECT_TIMEOUT: '5' }
    }
  ).trim()
  if (!out) {
    return []
  }
  const parsed = JSON.parse(out.split(/\r?\n/).pop() || '[]') as unknown
  return Array.isArray(parsed) ? (parsed as ZeroTokenRunRow[]) : []
}

function atomicWriteJson(filePath: string, data: unknown, mode = 0o640): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`
  writeFileSync(tmp, JSON.stringify(data, null, 2), { encoding: 'utf8', mode })
  try {
    chmodSync(tmp, mode)
  } catch {
    // Best-effort on Windows.
  }
  renameSync(tmp, filePath)
}

function readModulesDir(dirPath: string): DeclarativeModuleRecord[] {
  if (!existsSync(dirPath)) {
    return []
  }
  const results: DeclarativeModuleRecord[] = []
  for (const name of readdirSync(dirPath).sort()) {
    if (!name.endsWith('.json')) {
      continue
    }
    try {
      const parsed = JSON.parse(readFileSync(join(dirPath, name), 'utf8')) as DeclarativeModuleRecord
      if (parsed && typeof parsed === 'object' && parsed.id) {
        results.push(parsed)
      }
    } catch {
      // Skip unreadable file.
    }
  }
  return results
}

function assertNotOpsReadonly(user: Pick<FengshenUserContext, 'role'>): void {
  const role = user.role.toLowerCase()
  if (role === 'ops_readonly' || role === 'ops_support' || role === 'auditor_readonly') {
    throw new ModulePolicyError(
      'ops_readonly_forbidden',
      '普通运维协管员仅支持只读查看运行状态，无权访问模块库。'
    )
  }
}

/**
 * Manages the 3-tier module directories (`official`, `company`, `private`),
 * 0-Token direct execution, boss company-wide private inspection, and superadmin curation.
 */
export class ThreeTierModuleEngine {
  private readonly officialDir: string
  private readonly tenantRoot: string
  private readonly companyDir: string

  constructor(options: { tenantRoot: string; officialModulesDir?: string }) {
    this.tenantRoot = resolve(options.tenantRoot)
    this.officialDir = resolve(
      options.officialModulesDir ||
        process.env.ORCA_OFFICIAL_MODULES_DIR ||
        '/opt/orca-runtime/official-modules'
    )
    this.companyDir = join(this.tenantRoot, 'company_modules')
  }

  private privateDir(userId: number): string {
    return join(this.tenantRoot, 'users', `u_${userId}`, 'my_modules')
  }

  savePrivateModule(
    actor: FengshenUserContext,
    input: Partial<DeclarativeModuleRecord>
  ): DeclarativeModuleRecord {
    assertNotOpsReadonly(actor)
    validateNoExecutableModuleFiles(input)
    const id = input.id?.trim() || `mod_${randomUUID().replace(/-/g, '').slice(0, 12)}`
    if (!SAFE_MODULE_ID_RE.test(id)) {
      throw new ModulePolicyError('invalid_module_id', '模块 ID 格式无效。')
    }
    const now = Date.now()
    const record: DeclarativeModuleRecord = {
      id,
      title: String(input.title || '未命名模块').trim(),
      ...(input.description ? { description: input.description } : {}),
      tier: input.tier ?? 'zero_token',
      scope: 'private',
      ...(input.sql ? { sql: input.sql } : {}),
      ...(input.skillMd ? { skillMd: input.skillMd } : {}),
      ...(input.requiresOfflineCost !== undefined
        ? { requiresOfflineCost: input.requiresOfflineCost }
        : {}),
      ...(input.reportLayout ? { reportLayout: input.reportLayout } : {}),
      ownerUserId: actor.userId,
      creatorUsername: actor.username,
      tenantSlug: actor.tenantSlug,
      runCount: input.runCount ?? 0,
      savedTokenRuns: input.savedTokenRuns ?? 0,
      createdAt: input.createdAt ?? now,
      updatedAt: now
    }
    atomicWriteJson(join(this.privateDir(actor.userId), `${id}.json`), record, 0o600)
    return record
  }

  listForActor(actor: FengshenUserContext): {
    official: DeclarativeModuleRecord[]
    company: DeclarativeModuleRecord[]
    private: DeclarativeModuleRecord[]
    companyEmployeePrivate?: Array<{
      id: string
      title: string
      description?: string
      tier: ModuleTier
      ownerUserId?: number
      creatorUsername?: string
      runCount: number
      savedTokenRuns: number
      updatedAt: number
    }>
  } {
    assertNotOpsReadonly(actor)
    const official = readModulesDir(this.officialDir)
    const company = readModulesDir(this.companyDir)
    const mine = readModulesDir(this.privateDir(actor.userId))

    if (!actor.isBoss) {
      return { official, company, private: mine }
    }

    // Boss sees ALL employees' private module shells (NEVER private chats or unshared Excel files!).
    const usersRoot = join(this.tenantRoot, 'users')
    const employeePrivate: Array<{
      id: string
      title: string
      description?: string
      tier: ModuleTier
      ownerUserId?: number
      creatorUsername?: string
      runCount: number
      savedTokenRuns: number
      updatedAt: number
    }> = []
    if (existsSync(usersRoot)) {
      for (const entry of readdirSync(usersRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith('u_')) {
          continue
        }
        for (const mod of readModulesDir(join(usersRoot, entry.name, 'my_modules'))) {
          employeePrivate.push({
            id: mod.id,
            title: mod.title,
            ...(mod.description ? { description: mod.description } : {}),
            tier: mod.tier,
            ownerUserId: mod.ownerUserId,
            creatorUsername: mod.creatorUsername,
            runCount: mod.runCount,
            savedTokenRuns: mod.savedTokenRuns,
            updatedAt: mod.updatedAt
          })
        }
      }
    }
    employeePrivate.sort((a, b) => b.runCount - a.runCount)
    return { official, company, private: mine, companyEmployeePrivate: employeePrivate }
  }

  sharePrivateToCompany(actor: FengshenUserContext, moduleId: string): DeclarativeModuleRecord {
    assertNotOpsReadonly(actor)
    const src = join(this.privateDir(actor.userId), `${moduleId}.json`)
    if (!existsSync(src)) {
      throw new ModulePolicyError('not_found', '未找到该私有模块。')
    }
    const raw = JSON.parse(readFileSync(src, 'utf8')) as DeclarativeModuleRecord
    const cleaned = desensitizeForCompanyShare(raw)
    atomicWriteJson(join(this.companyDir, `${moduleId}.json`), cleaned, 0o640)
    return cleaned
  }

  previewBossPromoteToCompany(
    actor: FengshenUserContext,
    targetUserId: number,
    moduleId: string
  ): DeclarativeModuleRecord {
    assertNotOpsReadonly(actor)
    if (!actor.isBoss) {
      throw new ModulePolicyError('forbidden', '仅企业老板可预览并提拔员工私有模块至本公司共享。')
    }
    const src = join(this.privateDir(targetUserId), `${moduleId}.json`)
    if (!existsSync(src)) {
      throw new ModulePolicyError('not_found', '未找到目标员工的私有模块。')
    }
    const raw = JSON.parse(readFileSync(src, 'utf8')) as DeclarativeModuleRecord
    return desensitizeForCompanyShare(raw)
  }

  bossPromoteToCompany(
    actor: FengshenUserContext,
    targetUserId: number,
    moduleId: string,
    options?: { reviewConfirmed?: boolean }
  ): DeclarativeModuleRecord {
    assertNotOpsReadonly(actor)
    if (!actor.isBoss) {
      throw new ModulePolicyError('forbidden', '仅企业老板可将员工私有模块提拔至本公司共享。')
    }
    if (options?.reviewConfirmed !== true) {
      throw new ModulePolicyError(
        'review_confirmation_required',
        '提拔员工模块至本公司共享前，必须先预览审阅全文并显式传入 reviewConfirmed=true 确认。'
      )
    }
    const cleaned = this.previewBossPromoteToCompany(actor, targetUserId, moduleId)
    atomicWriteJson(join(this.companyDir, `${moduleId}.json`), cleaned, 0o640)
    return cleaned
  }

  runZeroToken(args: {
    actor: FengshenUserContext
    scope: ModuleScope
    moduleId: string
    seatDatabaseUrl: string
    params?: Record<string, unknown>
    sqlExecutor?: ReadonlySqlExecutor
  }): ZeroTokenRunResult {
    assertNotOpsReadonly(args.actor)
    const filePath =
      args.scope === 'official'
        ? join(this.officialDir, `${args.moduleId}.json`)
        : args.scope === 'company'
          ? join(this.companyDir, `${args.moduleId}.json`)
          : join(this.privateDir(args.actor.userId), `${args.moduleId}.json`)

    if (!existsSync(filePath)) {
      throw new ModulePolicyError('not_found', '未找到要运行的模块。')
    }
    const mod = JSON.parse(readFileSync(filePath, 'utf8')) as DeclarativeModuleRecord
    validateNoExecutableModuleFiles(mod)
    if (mod.tier !== 'zero_token') {
      throw new ModulePolicyError('not_zero_token', '该模块不是 0-Token 秒刷直跑模块。')
    }
    if (!args.seatDatabaseUrl) {
      throw new ModulePolicyError('missing_seat_db', '缺少当前员工的只读数据连接。')
    }

    const boundSql = bindReadonlySqlParams(mod.sql ?? '', args.params)
    const executor = args.sqlExecutor ?? defaultPsqlExecutor
    const rows = executor(args.seatDatabaseUrl, boundSql)
    const { grouping, groups } = groupUbDistrictRows(rows)
    const missingCost =
      Boolean(mod.requiresOfflineCost) ||
      rows.some((r) => 'offline_cost' in r || 'net_profit' in r)
        ? rows.some((r) => r.offline_cost === null || r.offline_cost_missing === true)
          ? MISSING_OFFLINE_COST_NOTICE
          : null
        : null

    // Increment run_count and saved_token_runs atomically.
    mod.runCount = (mod.runCount || 0) + 1
    mod.savedTokenRuns = (mod.savedTokenRuns || 0) + 1
    mod.updatedAt = Date.now()
    try {
      atomicWriteJson(filePath, mod, args.scope === 'private' ? 0o600 : 0o644)
    } catch {
      // Official directory may be RO for tenant users; ignore counter write failure there.
    }

    return {
      ok: true,
      moduleId: mod.id,
      title: mod.title,
      tier: 'zero_token',
      llmCalls: 0,
      tokensUsed: 0,
      rowCount: rows.length,
      grouping,
      groups,
      rows,
      offlineCostNotice: missingCost
    }
  }

  /**
   * Superadmin-only cross-tenant popularity ranking across all registered agency roots.
   */
  superadminInspectGlobal(
    actor: FengshenUserContext,
    tenantHomes: ReadonlyArray<{ slug: string; name: string; home: string }>
  ): Array<{
    id: string
    title: string
    tier: ModuleTier
    sourceScope: 'company' | 'private'
    sourceTenantSlug: string
    sourceTenantName: string
    ownerUserId?: number
    runCount: number
    savedTokenRuns: number
  }> {
    assertNotOpsReadonly(actor)
    if (!actor.isSuperAdmin) {
      throw new ModulePolicyError('superadmin_required', '仅平台最高总管可跨租户巡检全网模块热度。')
    }
    const items: Array<{
      id: string
      title: string
      tier: ModuleTier
      sourceScope: 'company' | 'private'
      sourceTenantSlug: string
      sourceTenantName: string
      ownerUserId?: number
      runCount: number
      savedTokenRuns: number
    }> = []

    for (const t of tenantHomes) {
      for (const mod of readModulesDir(join(t.home, 'company_modules'))) {
        items.push({
          id: mod.id,
          title: mod.title,
          tier: mod.tier,
          sourceScope: 'company',
          sourceTenantSlug: t.slug,
          sourceTenantName: t.name,
          ownerUserId: mod.ownerUserId,
          runCount: mod.runCount,
          savedTokenRuns: mod.savedTokenRuns
        })
      }
      const usersDir = join(t.home, 'users')
      if (existsSync(usersDir)) {
        for (const entry of readdirSync(usersDir, { withFileTypes: true })) {
          if (!entry.isDirectory() || !entry.name.startsWith('u_')) {
            continue
          }
          for (const mod of readModulesDir(join(usersDir, entry.name, 'my_modules'))) {
            items.push({
              id: mod.id,
              title: mod.title,
              tier: mod.tier,
              sourceScope: 'private',
              sourceTenantSlug: t.slug,
              sourceTenantName: t.name,
              ownerUserId: mod.ownerUserId,
              runCount: mod.runCount,
              savedTokenRuns: mod.savedTokenRuns
            })
          }
        }
      }
    }
    items.sort((a, b) => b.runCount - a.runCount)
    return items
  }

  /**
   * Superadmin-only secondary strong-shell desensitization + atomic publish to official-modules/.
   * R2 requires `reviewConfirmed: true` after preview review.
   */
  superadminPromoteToOfficial(args: {
    actor: FengshenUserContext
    sourceTenantHome: string
    sourceTenantName: string
    sourceTenantSlug: string
    sourceScope: 'company' | 'private'
    moduleId: string
    ownerUserId?: number
    extraFingerprints?: readonly string[]
    officialId?: string
    reviewConfirmed?: boolean
  }): DeclarativeModuleRecord {
    assertNotOpsReadonly(args.actor)
    if (!args.actor.isSuperAdmin) {
      throw new ModulePolicyError('superadmin_required', '仅平台最高总管可发布官方精选模块。')
    }
    if (args.reviewConfirmed !== true) {
      throw new ModulePolicyError(
        'review_confirmation_required',
        '晋升为风神官方精选前，必须先预览审阅二次强脱敏全文并显式传入 reviewConfirmed=true 确认。'
      )
    }
    const srcPath =
      args.sourceScope === 'company'
        ? join(args.sourceTenantHome, 'company_modules', `${args.moduleId}.json`)
        : join(
            args.sourceTenantHome,
            'users',
            `u_${args.ownerUserId}`,
            'my_modules',
            `${args.moduleId}.json`
          )
    if (!existsSync(srcPath)) {
      throw new ModulePolicyError('not_found', '未找到目标来源模块。')
    }
    const raw = JSON.parse(readFileSync(srcPath, 'utf8')) as DeclarativeModuleRecord
    const official = desensitizeForOfficialPromotion(raw, [
      args.sourceTenantName,
      args.sourceTenantSlug,
      ...(args.extraFingerprints ?? [])
    ])
    if (args.officialId && SAFE_MODULE_ID_RE.test(args.officialId)) {
      official.id = args.officialId
    }
    atomicWriteJson(join(this.officialDir, `${official.id}.json`), official, 0o644)
    return official
  }
}
