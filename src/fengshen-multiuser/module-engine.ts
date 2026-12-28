import { spawn } from 'node:child_process'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeSync
} from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { assertPathInsideRoot } from './tenant-directory-router'
import type { FengshenUserContext } from './types'

export const OFFICIAL_AUTHOR_LABEL = '观澜官方精选'
export const MISSING_OFFLINE_COST_NOTICE = '财务那边暂未提供'
export const MAX_ZERO_TOKEN_ROWS = 2000
export const MAX_ZERO_TOKEN_QUERIES = 4

export const SAFE_MODULE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,62}$/
export const SAFE_QUERY_KEY_RE = /^[a-z][a-z0-9_]{0,31}$/
export const SAFE_VIEW_NAME_RE = /^[a-z][a-z0-9_]{1,63}$/
const SAFE_TENANT_SLUG_RE = /^[a-z][a-z0-9_]{2,28}$/
const SLUG_UID_COLLISION_RE = /_u[0-9]+(?:_|$)/
const USER_DIR_NAME_RE = /^u_[1-9][0-9]*$/
const SAFE_PARAM_RE = /^[A-Za-z0-9_.:/\-\u4e00-\u9fff ]{0,64}$/
const HEX64_RE = /^[a-f0-9]{64}$/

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

const SQL_FORBIDDEN_KEYWORDS = new Set([
  'insert',
  'update',
  'delete',
  'drop',
  'alter',
  'create',
  'truncate',
  'grant',
  'revoke',
  'copy',
  'execute',
  'call',
  'do',
  'set',
  'reset',
  'vacuum',
  'analyze',
  'lock',
  'merge',
  'notify',
  'listen',
  'prepare',
  'deallocate',
  'security',
  'owner',
  'role',
  'password',
  'commit',
  'rollback',
  'begin',
  'savepoint',
  'release',
  'discard',
  'cluster',
  'reindex',
  'refresh',
  'checkpoint',
  'explain',
  'show',
  'import',
  'foreign',
  'extension',
  'trigger',
  'procedure',
  'publication',
  'subscription',
  'uescape'
])

const SQL_FORBIDDEN_FUNCTION_RE =
  /^(?:dblink(?:_[a-z0-9_]+)?|pg_[a-z0-9_]+|lo_(?:import|export|get|put|from_bytea|open|unlink)|current_setting|set_config|query_to_xml(?:_and_xmlschema)?|table_to_xml(?:_and_xmlschema)?|database_to_xml(?:_and_xmlschema)?|cursor_to_xml(?:schema)?|schema_to_xml(?:_and_xmlschema)?|xpath(?:_exists)?|xmlparse|xmlroot|inet_server_addr|inet_server_port|version|[a-z0-9_]*advisory[a-z0-9_]*lock[a-z0-9_]*)$/i

const SQL_FORBIDDEN_SCHEMAS = new Set([
  'tenant_ai_views',
  'tenant_business',
  '_orca_acl',
  'pg_catalog',
  'pg_shadow',
  'pg_authid',
  'pg_roles',
  'pg_stat_activity',
  'pg_temp',
  'pg_toast',
  'information_schema',
  'public'
])

const STATION_SQL_COLUMNS = new Set(['station_id', 'site_id', 'shop_id', 'org_id'])

const LAYOUT_EXTERNAL_ASSET_RE =
  /(?:(?:https?|ftp|wss?|file|javascript):|(?<![A-Za-z0-9:])\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}|<\s*(?:img|script|iframe|link|style|object|embed)\b|@import\b|\burl\s*\()/i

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

const GENERIC_CN_BUSINESS_TERMS = new Set([
  '站点', '全站', '单站', '驻站', '到站', '驿站', '站长', '站队', '各站', '本站', '同站', '分站', '子站',
  '城市', '省市', '市区', '全市', '本市', '各市', '跨市', '市场', '市民', '市级', '上市', '超市',
  '商圈', '商圈片', '区间', '区别', '区域', '地区', '大区', '片区', '分区', '校区', '园区', '社区',
  '全区', '本区', '各区', '跨区', '区县', '区级', '省区', '县级', '全省', '本省', '各省', '跨省',
  '营业部', '分部', '合理区间', '数据区间', '统计区间', '时间区间', '全站完单', '全站单量', '单站日均',
  '站点名称', '站点维度', '站点汇总', '商圈汇总'
])

const GENERIC_CN_NON_PROPER_PREFIXES = [
  '默认', '授权', '下属', '全部', '当前', '每日', '月度', '本周', '统计', '合理', '有效', '目标', '异常',
  '所在', '管辖', '全网', '公司', '全', '单', '各', '本', '同', '按', '跨'
]

const CN_BARE_GEO_TERMS = [
  '北京', '上海', '天津', '重庆', '浙江', '江苏', '广东', '山东', '四川', '湖北', '湖南',
  '河南', '河北', '福建', '安徽', '江西', '陕西', '山西', '辽宁', '吉林', '黑龙江', '云南',
  '贵州', '广西', '海南', '甘肃', '青海', '宁夏', '新疆', '西藏', '内蒙古',
  '杭州', '宁波', '温州', '嘉兴', '湖州', '绍兴', '金华', '衢州', '台州', '丽水', '舟山',
  '南京', '苏州', '无锡', '常州', '南通', '扬州', '徐州', '盐城', '泰州', '镇江', '淮安',
  '广州', '深圳', '佛山', '东莞', '珠海', '中山', '惠州', '江门', '汕头', '湛江', '茂名',
  '成都', '绵阳', '德阳', '宜宾', '南充', '泸州', '武汉', '宜昌', '襄阳', '荆州', '黄冈',
  '长沙', '株洲', '湘潭', '衡阳', '岳阳', '常德', '郑州', '洛阳', '南阳', '新乡', '安阳',
  '西安', '咸阳', '宝鸡', '榆林', '济南', '青岛', '烟台', '潍坊', '临沂', '淄博', '济宁',
  '合肥', '芜湖', '蚌埠', '阜阳', '福州', '厦门', '泉州', '漳州', '莆田', '南昌', '赣州',
  '九江', '沈阳', '大连', '鞍山', '哈尔滨', '大庆', '长春', '昆明', '曲靖', '贵阳', '遵义',
  '南宁', '柳州', '桂林', '海口', '三亚', '石家庄', '唐山', '保定', '廊坊', '太原', '兰州',
  '银川', '西宁', '乌鲁木齐', '呼和浩特', '包头', '拉萨',
  '西湖', '余杭', '拱墅', '滨江', '萧山', '上城', '临平', '钱塘', '浦东', '徐汇', '静安',
  '黄浦', '闵行', '松江', '宝山', '嘉定', '朝阳', '海淀', '丰台', '通州', '昌平', '大兴',
  '南山', '福田', '罗湖', '宝安', '龙岗', '龙华', '天河', '越秀', '海珠', '白云', '番禺',
  '武侯', '锦江', '青羊', '成华', '双流', '江汉', '武昌', '汉阳', '洪山', '江岸', '岳麓',
  '芙蓉', '雨花', '开福', '雁塔', '碑林', '未央', '鼓楼', '玄武', '秦淮', '建邺', '江宁',
  '历下', '市中', '槐荫', '天桥', '市南', '市北', '崂山', '思明', '湖里', '集美'
].sort((a, b) => b.length - a.length)

const CN_BARE_GEO_RE = new RegExp(
  `(?:${CN_BARE_GEO_TERMS.join('|')})(?:省|市|区|县|自治区|商圈片|商圈|片区|站队|站点|站|营业部|分部)?`,
  'g'
)
const ASCII_WORD_RE = /^[A-Za-z0-9_.-]+$/
const GENERIC_SHORT_ASCII_STOPWORDS = new Set([
  'op', 'st', 'id', 'to', 'by', 'as', 'in', 'on', 'or', 'is', 'of', 'at', 'ub', 'ok', 'no', 'db', 'ai'
])
const STATION_KEY_NAMES = new Set(['station_id', 'stationid', 'station_ids', 'stationids'])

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
  queries?: Record<string, string>
  requiredViews?: string[]
  columnLabels?: Record<string, string>
  skillMd?: string
  paramsSchema?: Record<string, unknown>
  defaultParams?: Record<string, unknown>
  requiresOfflineCost?: boolean
  reportLayout?: Record<string, unknown>
  files?: ModuleAttachment[]
  ownerUserId?: number
  creatorUsername?: string
  sharedByUsername?: string
  tenantSlug?: string
  tenantName?: string
  authorLabel?: string
  sanitizationLevel?: string
  previewDigest?: string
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
  datasets?: Record<string, ZeroTokenDatasetResult>
  columnLabels?: Record<string, string>
}

export type ZeroTokenDatasetResult = {
  columns: string[]
  rows: ZeroTokenRunRow[]
  rowCount: number
  truncated: boolean
}

export type ModuleFilterOptionsResult = {
  ok: true
  cities: string[]
  deliveryLines: string[]
  sourceAccounts: string[]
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

export function validateSafeModuleId(moduleId: string): string {
  if (typeof moduleId !== 'string' || !SAFE_MODULE_ID_RE.test(moduleId)) {
    throw new ModulePolicyError('invalid_module_id', '模块 ID 格式无效。')
  }
  return moduleId
}

export function resolveSafeModuleFilePath(baseDir: string, moduleId: string): string {
  const cleanId = validateSafeModuleId(moduleId)
  if (existsSync(baseDir)) {
    try {
      if (lstatSync(baseDir).isSymbolicLink()) {
        throw new ModulePolicyError('invalid_module_id', '模块根目录禁止使用符号链接。')
      }
    } catch (err) {
      if (err instanceof ModulePolicyError) {
        throw err
      }
    }
  }
  const resolvedBase = existsSync(baseDir) ? realpathSync.native(baseDir) : resolve(baseDir)
  const candidate = resolve(resolvedBase, `${cleanId}.json`)
  try {
    if (lstatSync(candidate).isSymbolicLink()) {
      throw new ModulePolicyError('invalid_module_id', '模块文件路径禁止使用符号链接。')
    }
  } catch (err) {
    if (err instanceof ModulePolicyError) {
      throw err
    }
  }
  const targetToCheck = existsSync(candidate) ? realpathSync.native(candidate) : candidate
  try {
    assertPathInsideRoot(resolvedBase, targetToCheck)
  } catch {
    throw new ModulePolicyError('invalid_module_id', '模块文件路径越界，已拦截。')
  }
  if (dirname(targetToCheck) !== resolvedBase) {
    throw new ModulePolicyError('invalid_module_id', '模块文件路径越界，已拦截。')
  }
  return targetToCheck
}

function normalizeLoadedModule(raw: Record<string, unknown>): DeclarativeModuleRecord {
  const skillMd =
    typeof raw.skillMd === 'string'
      ? raw.skillMd
      : typeof raw.skill_md === 'string'
        ? raw.skill_md
        : undefined
  const reportLayout =
    raw.reportLayout && typeof raw.reportLayout === 'object'
      ? (raw.reportLayout as Record<string, unknown>)
      : raw.report_layout && typeof raw.report_layout === 'object'
        ? (raw.report_layout as Record<string, unknown>)
        : undefined
  const defaultParams =
    raw.defaultParams && typeof raw.defaultParams === 'object'
      ? (raw.defaultParams as Record<string, unknown>)
      : raw.default_params && typeof raw.default_params === 'object'
        ? (raw.default_params as Record<string, unknown>)
        : undefined
  const paramsSchema =
    raw.paramsSchema && typeof raw.paramsSchema === 'object'
      ? (raw.paramsSchema as Record<string, unknown>)
      : raw.params_schema && typeof raw.params_schema === 'object'
        ? (raw.params_schema as Record<string, unknown>)
        : undefined
  const requiresOfflineCost =
    raw.requiresOfflineCost !== undefined
      ? Boolean(raw.requiresOfflineCost)
      : raw.requires_offline_cost !== undefined
        ? Boolean(raw.requires_offline_cost)
        : undefined
  const authorLabel =
    typeof raw.authorLabel === 'string'
      ? raw.authorLabel
      : typeof raw.author_label === 'string'
        ? raw.author_label
        : undefined
  const sanitizationLevel =
    typeof raw.sanitizationLevel === 'string'
      ? raw.sanitizationLevel
      : typeof raw.sanitization_level === 'string'
        ? raw.sanitization_level
        : undefined
  const ownerUserId =
    typeof raw.ownerUserId === 'number'
      ? raw.ownerUserId
      : typeof raw.owner_user_id === 'number'
        ? raw.owner_user_id
        : undefined
  const creatorUsername =
    typeof raw.creatorUsername === 'string'
      ? raw.creatorUsername
      : typeof raw.creator_username === 'string'
        ? raw.creator_username
        : undefined
  const sharedByUsername =
    typeof raw.sharedByUsername === 'string'
      ? raw.sharedByUsername
      : typeof raw.shared_by_username === 'string'
        ? raw.shared_by_username
        : undefined
  const tenantSlug =
    typeof raw.tenantSlug === 'string'
      ? raw.tenantSlug
      : typeof raw.tenant_slug === 'string'
        ? raw.tenant_slug
        : undefined
  const tenantName =
    typeof raw.tenantName === 'string'
      ? raw.tenantName
      : typeof raw.tenant_name === 'string'
        ? raw.tenant_name
        : undefined
  const queries = raw.queries as DeclarativeModuleRecord['queries']
  const requiredViews = (
    raw.requiredViews !== undefined ? raw.requiredViews : raw.required_views
  ) as DeclarativeModuleRecord['requiredViews']
  const columnLabels = (
    raw.columnLabels !== undefined ? raw.columnLabels : raw.column_labels
  ) as DeclarativeModuleRecord['columnLabels']
  const runCount = Number(raw.runCount ?? raw.run_count ?? 0) || 0
  const savedTokenRuns = Number(raw.savedTokenRuns ?? raw.saved_token_runs ?? 0) || 0
  const createdAt = Number(raw.createdAt ?? raw.created_at ?? Date.now()) || Date.now()
  const updatedAt = Number(raw.updatedAt ?? raw.updated_at ?? createdAt) || createdAt

  return {
    id: String(raw.id ?? ''),
    title: String(raw.title ?? ''),
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    tier: (raw.tier === 'skill' ? 'skill' : 'zero_token') as ModuleTier,
    scope: (raw.scope === 'official' || raw.scope === 'company' ? raw.scope : 'private') as ModuleScope,
    ...(typeof raw.sql === 'string' ? { sql: raw.sql } : {}),
    ...(queries !== undefined ? { queries } : {}),
    ...(requiredViews !== undefined ? { requiredViews } : {}),
    ...(columnLabels !== undefined ? { columnLabels } : {}),
    ...(skillMd !== undefined ? { skillMd } : {}),
    ...(paramsSchema ? { paramsSchema } : {}),
    ...(defaultParams ? { defaultParams } : {}),
    ...(requiresOfflineCost !== undefined ? { requiresOfflineCost } : {}),
    ...(reportLayout ? { reportLayout } : {}),
    ...(Array.isArray(raw.files) ? { files: raw.files as ModuleAttachment[] } : {}),
    ...(ownerUserId !== undefined ? { ownerUserId } : {}),
    ...(creatorUsername ? { creatorUsername } : {}),
    ...(sharedByUsername ? { sharedByUsername } : {}),
    ...(tenantSlug ? { tenantSlug } : {}),
    ...(tenantName ? { tenantName } : {}),
    ...(authorLabel ? { authorLabel } : {}),
    ...(sanitizationLevel ? { sanitizationLevel } : {}),
    runCount,
    savedTokenRuns,
    createdAt,
    updatedAt
  }
}

// ---------------------------------------------------------------------------
// State-Machine PostgreSQL SQL Lexer
// ---------------------------------------------------------------------------

type SqlTokenKind =
  | 'ws'
  | 'line_comment'
  | 'block_comment'
  | 'string'
  | 'quoted_ident'
  | 'double_colon'
  | 'param'
  | 'number'
  | 'word'
  | 'semicolon'
  | 'dot'
  | 'lparen'
  | 'rparen'
  | 'eq'
  | 'other'

type SqlToken = { kind: SqlTokenKind; value: string }

function isIdentStart(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_'
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9')
}

function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = []
  const n = sql.length
  let i = 0

  while (i < n) {
    const ch = sql[i]

    // Whitespace
    if (/\s/.test(ch)) {
      const start = i
      while (i < n && /\s/.test(sql[i])) {
        i += 1
      }
      tokens.push({ kind: 'ws', value: sql.slice(start, i) })
      continue
    }

    // Line comment: -- ... \n
    if (ch === '-' && i + 1 < n && sql[i + 1] === '-') {
      const start = i
      i += 2
      while (i < n && sql[i] !== '\n') {
        i += 1
      }
      tokens.push({ kind: 'line_comment', value: sql.slice(start, i) })
      continue
    }

    // Nested block comment: /* ... */
    if (ch === '/' && i + 1 < n && sql[i + 1] === '*') {
      const start = i
      i += 2
      let depth = 1
      while (i < n && depth > 0) {
        if (sql[i] === '/' && i + 1 < n && sql[i + 1] === '*') {
          depth += 1
          i += 2
        } else if (sql[i] === '*' && i + 1 < n && sql[i + 1] === '/') {
          depth -= 1
          i += 2
        } else {
          i += 1
        }
      }
      if (depth !== 0) {
        throw new ModulePolicyError('invalid_sql', 'SQL 存在未闭合的块注释。')
      }
      tokens.push({ kind: 'block_comment', value: sql.slice(start, i) })
      continue
    }

    // Forbid PG Unicode escape literals/identifiers: U&"..." or U&'...'
    if ((ch === 'U' || ch === 'u') && i + 2 < n && sql[i + 1] === '&' && (sql[i + 2] === '"' || sql[i + 2] === "'")) {
      throw new ModulePolicyError(
        'unicode_escape_sql_forbidden',
        '禁止在模块查询中使用 PostgreSQL Unicode 转义字面量或标识符（U&）。'
      )
    }

    // Forbid ANY bare `$` outside strings/quoted-idents/comments (blocks `$$`, `$tag$`, `$甲$`, `$1`)
    if (ch === '$') {
      throw new ModulePolicyError(
        'dollar_quote_or_positional_param_forbidden',
        '禁止在 0-Token 模块查询中使用 Dollar-Quote（$...$）或位置参数（$1），请使用 :param 具名参数。'
      )
    }

    // Escape string literal: E'...' / e'...'
    if ((ch === 'E' || ch === 'e') && i + 1 < n && sql[i + 1] === "'") {
      const start = i
      i += 2
      let closed = false
      while (i < n) {
        if (sql[i] === '\\') {
          i += 2
          continue
        }
        if (sql[i] === "'") {
          if (i + 1 < n && sql[i + 1] === "'") {
            i += 2
            continue
          }
          i += 1
          closed = true
          break
        }
        i += 1
      }
      if (!closed) {
        throw new ModulePolicyError('invalid_sql', 'SQL 存在未闭合的转义字符串。')
      }
      tokens.push({ kind: 'string', value: sql.slice(start, i) })
      continue
    }

    // Single-quoted string literal: '...'
    if (ch === "'") {
      const start = i
      i += 1
      let closed = false
      while (i < n) {
        if (sql[i] === "'") {
          if (i + 1 < n && sql[i + 1] === "'") {
            i += 2
            continue
          }
          i += 1
          closed = true
          break
        }
        i += 1
      }
      if (!closed) {
        throw new ModulePolicyError('invalid_sql', 'SQL 存在未闭合的字符串字面量。')
      }
      tokens.push({ kind: 'string', value: sql.slice(start, i) })
      continue
    }

    // Double-quoted identifier: "..." (reject backslash or control chars)
    if (ch === '"') {
      const start = i
      i += 1
      let closed = false
      while (i < n) {
        const c = sql[i]
        const code = sql.charCodeAt(i)
        if (c === '\\' || code < 0x20 || code === 0x7f) {
          throw new ModulePolicyError(
            'unicode_escape_sql_forbidden',
            '双引号标识符不得包含反斜杠或控制字符。'
          )
        }
        if (c === '"') {
          if (i + 1 < n && sql[i + 1] === '"') {
            i += 2
            continue
          }
          i += 1
          closed = true
          break
        }
        i += 1
      }
      if (!closed) {
        throw new ModulePolicyError('invalid_sql', 'SQL 存在未闭合的双引号标识符。')
      }
      tokens.push({ kind: 'quoted_ident', value: sql.slice(start, i) })
      continue
    }

    // PostgreSQL type cast `::`
    if (ch === ':' && i + 1 < n && sql[i + 1] === ':') {
      tokens.push({ kind: 'double_colon', value: '::' })
      i += 2
      continue
    }

    // Named parameter `:param` (guaranteed NOT preceded by `:`)
    if (ch === ':' && i + 1 < n && isIdentStart(sql[i + 1])) {
      const start = i
      i += 2
      while (i < n && isIdentPart(sql[i])) {
        i += 1
      }
      tokens.push({ kind: 'param', value: sql.slice(start, i) })
      continue
    }

    // Numeric literal
    if (ch >= '0' && ch <= '9') {
      const start = i
      i += 1
      while (i < n && ((sql[i] >= '0' && sql[i] <= '9') || sql[i] === '.')) {
        i += 1
      }
      tokens.push({ kind: 'number', value: sql.slice(start, i) })
      continue
    }

    // Unquoted identifier / keyword (do NOT swallow `$` so `$` always triggers forbid!)
    if (isIdentStart(ch)) {
      const start = i
      i += 1
      while (i < n && isIdentPart(sql[i])) {
        i += 1
      }
      tokens.push({ kind: 'word', value: sql.slice(start, i) })
      continue
    }

    if (ch === ';') {
      tokens.push({ kind: 'semicolon', value: ';' })
      i += 1
      continue
    }
    if (ch === '.') {
      tokens.push({ kind: 'dot', value: '.' })
      i += 1
      continue
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen', value: '(' })
      i += 1
      continue
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', value: ')' })
      i += 1
      continue
    }
    if (ch === '=') {
      tokens.push({ kind: 'eq', value: '=' })
      i += 1
      continue
    }

    tokens.push({ kind: 'other', value: ch })
    i += 1
  }

  return tokens
}

function normalizeIdentToken(tok: SqlToken): string {
  if (tok.kind === 'quoted_ident') {
    return tok.value.slice(1, -1).replace(/""/g, '"').toLowerCase()
  }
  return tok.value.toLowerCase()
}

export function validateReadonlySelectSql(sql: string): string {
  if (typeof sql !== 'string' || !sql.trim()) {
    throw new ModulePolicyError('empty_sql', '0-Token 直跑模块必须提供只读查询定义。')
  }
  if (sql.includes('\0')) {
    throw new ModulePolicyError('invalid_sql', '查询定义包含非法控制字符。')
  }

  const tokens = tokenizeSql(sql)
  const sig = tokens.filter(
    (t) => t.kind !== 'ws' && t.kind !== 'line_comment' && t.kind !== 'block_comment'
  )
  if (sig.length === 0) {
    throw new ModulePolicyError('empty_sql', '0-Token 直跑模块必须提供只读查询定义。')
  }

  for (const tok of sig) {
    if (tok.kind === 'semicolon') {
      throw new ModulePolicyError(
        'multi_statement_forbidden',
        '禁止在模块查询中包含分号或多条 SQL 语句。'
      )
    }
  }

  const first = sig[0]
  if (first.kind !== 'word' || (first.value.toLowerCase() !== 'select' && first.value.toLowerCase() !== 'with')) {
    throw new ModulePolicyError('readonly_select_only', '仅允许只读 SELECT 查询，禁止写库或管理指令。')
  }

  for (let idx = 0; idx < sig.length; idx += 1) {
    const tok = sig[idx]
    if (tok.kind !== 'word' && tok.kind !== 'quoted_ident') {
      continue
    }
    const norm = normalizeIdentToken(tok)

    if (SQL_FORBIDDEN_KEYWORDS.has(norm)) {
      throw new ModulePolicyError(
        'forbidden_sql_keyword',
        `检测到禁止的非只读关键字（${norm.toUpperCase()}），已拦截。`
      )
    }

    if (tok.kind === 'word' && norm === 'for' && idx + 1 < sig.length) {
      const nxt = sig[idx + 1]
      const nxtNorm =
        nxt.kind === 'word' || nxt.kind === 'quoted_ident' ? normalizeIdentToken(nxt) : ''
      if (nxtNorm === 'update' || nxtNorm === 'share') {
        throw new ModulePolicyError(
          'forbidden_sql_keyword',
          `检测到禁止的行锁子句（FOR ${nxtNorm.toUpperCase()}），已拦截。`
        )
      }
      if (nxtNorm === 'key' && idx + 2 < sig.length) {
        const nn = sig[idx + 2]
        if ((nn.kind === 'word' || nn.kind === 'quoted_ident') && normalizeIdentToken(nn) === 'share') {
          throw new ModulePolicyError('forbidden_sql_keyword', '检测到禁止的行锁子句（FOR KEY SHARE），已拦截。')
        }
      }
      if (nxtNorm === 'no' && idx + 3 < sig.length) {
        const t2 = sig[idx + 2]
        const t3 = sig[idx + 3]
        if (
          (t2.kind === 'word' || t2.kind === 'quoted_ident') &&
          normalizeIdentToken(t2) === 'key' &&
          (t3.kind === 'word' || t3.kind === 'quoted_ident') &&
          normalizeIdentToken(t3) === 'update'
        ) {
          throw new ModulePolicyError(
            'forbidden_sql_keyword',
            '检测到禁止的行锁子句（FOR NO KEY UPDATE），已拦截。'
          )
        }
      }
    }

    if (idx + 1 < sig.length && sig[idx + 1].kind === 'lparen') {
      if (SQL_FORBIDDEN_FUNCTION_RE.test(norm)) {
        throw new ModulePolicyError(
          'forbidden_sql_function',
          `检测到禁止的系统/文件/阻塞函数调用（${norm}），已拦截。`
        )
      }
    }

    if (idx + 1 < sig.length && sig[idx + 1].kind === 'dot') {
      if (SQL_FORBIDDEN_SCHEMAS.has(norm)) {
        throw new ModulePolicyError(
          'schema_escape_forbidden',
          '模块查询不得显式跨 Schema 访问底层表，必须直接查询当前授权同名视图。'
        )
      }
    }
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function validRequiredViews(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 20 &&
    [...value].every((view) => typeof view === 'string' && SAFE_VIEW_NAME_RE.test(view))
  )
}

function validateColumnLabels(labels: unknown): void {
  const invalidLabels = (): ModulePolicyError =>
    new ModulePolicyError('invalid_column_labels', '字段标签格式无效或包含不安全内容。')
  if (!isPlainObject(labels)) {
    throw invalidLabels()
  }
  const entries = Object.entries(labels)
  if (entries.length > 100) {
    throw invalidLabels()
  }
  for (const [key, value] of entries) {
    if (key.length > 100 || typeof value !== 'string' || value.length > 100) {
      throw invalidLabels()
    }
    try {
      validateOfflineReportLayout(value)
      validateSkillMdSafety(value)
    } catch {
      throw invalidLabels()
    }
    if (SCRIPT_EXEC_PATTERNS.some((pattern) => pattern.test(value))) {
      throw invalidLabels()
    }
  }
}

function validateModuleQueries(queries: unknown): void {
  const entries = isPlainObject(queries) ? Object.entries(queries) : []
  if (entries.length < 1 || entries.length > MAX_ZERO_TOKEN_QUERIES) {
    throw new ModulePolicyError(
      'invalid_queries_count',
      `模块必须包含 1 至 ${MAX_ZERO_TOKEN_QUERIES} 条命名查询。`
    )
  }
  for (const [key, sql] of entries) {
    if (!SAFE_QUERY_KEY_RE.test(key)) {
      throw new ModulePolicyError('invalid_query_key', '模块查询名称格式无效。')
    }
    validateReadonlySelectSql(sql as string)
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

  if (mod.requiredViews !== undefined && !validRequiredViews(mod.requiredViews)) {
    throw new ModulePolicyError('invalid_required_views', '模块依赖的数据视图列表格式无效。')
  }
  if (mod.columnLabels !== undefined) {
    validateColumnLabels(mod.columnLabels)
  }

  const tier = mod.tier ?? 'zero_token'
  if (tier === 'zero_token') {
    if (mod.queries !== undefined) {
      validateModuleQueries(mod.queries)
    }
    if (mod.queries === undefined || (mod.sql !== undefined && mod.sql !== '')) {
      validateReadonlySelectSql(mod.sql ?? '')
    }
  } else if (tier === 'skill') {
    if (!mod.skillMd || !mod.skillMd.trim()) {
      throw new ModulePolicyError('empty_skill_md', 'AI 专员套路模块必须包含 SKILL.md 业务口径说明。')
    }
    if (mod.queries !== undefined) {
      validateModuleQueries(mod.queries)
    }
  } else {
    throw new ModulePolicyError('invalid_tier', '模块档位仅支持 zero_token 或 skill。')
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function replaceTerritorySuffix(word: string): string {
  if (GENERIC_CN_BUSINESS_TERMS.has(word)) {
    return word
  }
  for (const prefix of GENERIC_CN_NON_PROPER_PREFIXES) {
    if (word.startsWith(prefix)) {
      return word
    }
  }
  return '{{territory}}'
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
    .replace(/\b(?:station_id|site_id|shop_id|org_id)\s+IN\s*\([^)]+\)/gi, 'station_id = ANY(:station_ids)')
    .replace(
      /\b(station_id|site_id|shop_id|org_id)\s*=\s*(?:'[A-Za-z0-9_.:-]+'|"[A-Za-z0-9_.:-]+"|\d+(?![A-Za-z0-9_]))/gi,
      (_m, col: string) => `${col} = :station_id`
    )
    .replace(/\bST_[A-Za-z0-9_-]{2,32}\b/gi, ':station_id')
    .replace(/'9\d{6,}'|\b9\d{6,}\b/g, '[已脱敏站点]')
    .replace(/(?:\u00a5|\uffe5)\s*\d[\d,]*(?:\.\d+)?|\b\d{4,}(?:\.\d+)?\s*(?:\u5143|\u4e07\u5143|\u5757)/g, '{{amount}}')
}

function applyFingerprintRedaction(
  text: string,
  fingerprints: readonly string[],
  explicitTerms: ReadonlySet<string> = new Set()
): string {
  let out = text
  const sorted = [...new Set(fingerprints.map((s) => s.trim()).filter((s) => s.length >= 2))].sort(
    (a, b) => b.length - a.length
  )
  for (const fp of sorted) {
    if (ASCII_WORD_RE.test(fp)) {
      if (GENERIC_SHORT_ASCII_STOPWORDS.has(fp.toLowerCase()) && !explicitTerms.has(fp)) {
        continue
      }
      const pat = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(fp)}(?![A-Za-z0-9_])`, 'gi')
      out = out.replace(pat, '{{org_scope}}')
    } else {
      out = out.split(fp).join('{{org_scope}}')
    }
  }
  return out
}

function scrubLevel2(
  text: string,
  fingerprints: readonly string[],
  explicitTerms: ReadonlySet<string> = new Set()
): string {
  let out = scrubLevel1(text)
  out = applyFingerprintRedaction(out, fingerprints, explicitTerms)
  out = out
    .replace(
      /[\u4e00-\u9fffA-Za-z0-9]{2,16}(?:\u4ee3\u7406\u5546|\u79d1\u6280\u6709\u9650\u516c\u53f8|\u914d\u9001\u6709\u9650\u516c\u53f8|\u4f9b\u5e94\u94fe\u6709\u9650\u516c\u53f8|\u7269\u6d41\u6709\u9650\u516c\u53f8|\u5546\u8d38\u6709\u9650\u516c\u53f8|\u6709\u9650\u516c\u53f8|\u5206\u516c\u53f8|\u5408\u4f5c\u5546|\u914d\u9001\u4e2d\u5fc3|\u670d\u52a1\u5546)/g,
      '{{agency_name}}'
    )
    .replace(
      /[\u4e00-\u9fff]{2,4}(?:\u5546\u5708\u7247|\u5546\u5708|\u7247\u533a|\u7ad9\u961f|\u7ad9\u70b9|\u8425\u4e1a\u90e8|\u5206\u90e8)/g,
      (m) => replaceTerritorySuffix(m)
    )
    .replace(CN_BARE_GEO_RE, '{{territory}}')
    .replace(
      /(>=|<=|>|<|\u4f4e\u4e8e|\u9ad8\u4e8e|\u8d85\u8fc7|\u5c0f\u4e8e|\u5927\u4e8e)\s*\d+(?:\.\d+)?\s*(%|\u5143|\u5355|\u4eba|\u5206|\u5c0f\u65f6|\u5929)?/g,
      (_m, op: string, unit?: string) => `${op} {{threshold}}${unit ?? ''}`
    )
  return out
}

/**
 * Token-aware SQL desensitization:
 * - NEVER modifies SQL keywords, table names, column names, aliases, or unquoted identifiers.
 * - Replaces `<station_col> = <literal>` -> `<station_col> = :station_id`.
 * - Replaces `<station_col> IN (<literals>)` -> `<station_col> = ANY(:station_ids)`.
 * - Scrubs ONLY inside single-quoted string literals `'...'`.
 */
function scrubSqlTokens(
  sql: string,
  level: 1 | 2,
  fingerprints: readonly string[] = [],
  explicitTerms: ReadonlySet<string> = new Set()
): string {
  validateReadonlySelectSql(sql)
  const tokens = tokenizeSql(sql)
  const n = tokens.length
  const out: string[] = []

  const nextSig = (startIdx: number): number | null => {
    let j = startIdx
    while (
      j < n &&
      (tokens[j].kind === 'ws' ||
        tokens[j].kind === 'line_comment' ||
        tokens[j].kind === 'block_comment')
    ) {
      j += 1
    }
    return j < n ? j : null
  }

  let i = 0
  while (i < n) {
    const tok = tokens[i]
    if (tok.kind === 'line_comment' || tok.kind === 'block_comment') {
      out.push(' ')
      i += 1
      continue
    }

    if (
      (tok.kind === 'word' || tok.kind === 'quoted_ident') &&
      STATION_SQL_COLUMNS.has(normalizeIdentToken(tok))
    ) {
      const jOp = nextSig(i + 1)
      if (jOp !== null) {
        const op = tokens[jOp]
        if (op.kind === 'eq') {
          const jRhs = nextSig(jOp + 1)
          if (jRhs !== null && (tokens[jRhs].kind === 'string' || tokens[jRhs].kind === 'number')) {
            out.push(tok.value, ' = :station_id')
            i = jRhs + 1
            continue
          }
        }
        if (op.kind === 'word' && op.value.toLowerCase() === 'in') {
          const jLp = nextSig(jOp + 1)
          if (jLp !== null && tokens[jLp].kind === 'lparen') {
            let depth = 1
            let k = jLp + 1
            while (k < n && depth > 0) {
              if (tokens[k].kind === 'lparen') depth += 1
              else if (tokens[k].kind === 'rparen') depth -= 1
              k += 1
            }
            if (depth === 0) {
              out.push(tok.value, ' = ANY(:station_ids)')
              i = k
              continue
            }
          }
        }
      }
    }

    if (tok.kind === 'string') {
      const prefix = tok.value[0] === 'E' || tok.value[0] === 'e' ? tok.value[0] : ''
      const innerStart = prefix ? 2 : 1
      const inner = tok.value.slice(innerStart, -1).replace(/''/g, "'")
      const scrubbedInner =
        level === 2 ? scrubLevel2(inner, fingerprints, explicitTerms) : scrubLevel1(inner)
      out.push(`${prefix}'${scrubbedInner.replace(/'/g, "''")}'`)
      i += 1
      continue
    }

    out.push(tok.value)
    i += 1
  }

  return validateReadonlySelectSql(out.join('').trim())
}

function scrubRecursive(value: unknown, scrubFn: (s: string) => string, keyHint = ''): unknown {
  const lowKey = keyHint.trim().toLowerCase()
  if (STATION_KEY_NAMES.has(lowKey)) {
    if (typeof value === 'number' || typeof value === 'string') {
      return '[已脱敏站点]'
    }
    if (Array.isArray(value)) {
      return value.map(() => '[已脱敏站点]')
    }
  }
  if (typeof value === 'string') {
    return scrubFn(value)
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubRecursive(item, scrubFn, keyHint))
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, scrubRecursive(item, scrubFn, key)])
    )
  }
  return value
}

function sanitizeFilesList(
  files: ModuleAttachment[] | undefined,
  scrubFn: (s: string) => string
): ModuleAttachment[] | undefined {
  if (!Array.isArray(files) || files.length === 0) {
    return undefined
  }
  const out: ModuleAttachment[] = []
  for (const f of files) {
    if (f && typeof f.name === 'string' && typeof f.content === 'string') {
      out.push({ name: f.name.trim(), content: scrubFn(f.content) })
    }
  }
  return out.length > 0 ? out : undefined
}

function canonicalJsonForDigest(val: unknown): string {
  if (val === null || typeof val !== 'object') {
    return JSON.stringify(val)
  }
  if (Array.isArray(val)) {
    return `[${val.map((v) => canonicalJsonForDigest(v)).join(',')}]`
  }
  const rec = val as Record<string, unknown>
  const keys = Object.keys(rec)
    .filter((k) => rec[k] !== undefined)
    .sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonForDigest(rec[k])}`).join(',')}}`
}

export function computeModulePreviewDigest(mod: Partial<DeclarativeModuleRecord>): string {
  const canonical = canonicalJsonForDigest({
    title: mod.title ?? null,
    description: mod.description ?? null,
    tier: mod.tier ?? null,
    sql: mod.sql ?? null,
    ...(mod.queries !== undefined ? { queries: Object.entries(mod.queries) } : {}),
    ...(mod.requiredViews !== undefined ? { requiredViews: mod.requiredViews } : {}),
    ...(mod.columnLabels !== undefined ? { columnLabels: mod.columnLabels } : {}),
    skillMd: mod.skillMd ?? null,
    paramsSchema: mod.paramsSchema ?? null,
    defaultParams: mod.defaultParams ?? null,
    reportLayout: mod.reportLayout ?? null,
    requiresOfflineCost: mod.requiresOfflineCost ?? null,
    files: mod.files ?? null
  })
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

function assertMatchingPreviewDigest(actualDigest: string, expectedDigest: unknown): void {
  if (typeof expectedDigest !== 'string' || !HEX64_RE.test(expectedDigest.trim())) {
    throw new ModulePolicyError(
      'missing_preview_digest',
      '正式提拔或发布前必须先预览审阅并传入有效的 64 位 previewDigest 摘要。'
    )
  }
  const ba = Buffer.from(actualDigest, 'utf8')
  const bb = Buffer.from(expectedDigest.trim(), 'utf8')
  if (ba.length !== bb.length || !timingSafeEqual(ba, bb)) {
    throw new ModulePolicyError(
      'module_modified_after_preview',
      '预览后源模块内容已发生变化，请重新预览审阅后再确认。'
    )
  }
}

function scrubColumnLabels(
  labels: Record<string, string>,
  scrubText: (value: string) => string
): Record<string, string> {
  const scrubbed = scrubRecursive(labels, scrubText) as Record<string, string>
  validateColumnLabels(scrubbed)
  return scrubbed
}

export function desensitizeForCompanyShare(
  mod: DeclarativeModuleRecord
): DeclarativeModuleRecord {
  validateNoExecutableModuleFiles(mod)
  const scrubText = (s: string): string => scrubLevel1(s)
  const scrubbedLayout = mod.reportLayout
    ? (scrubRecursive(mod.reportLayout, scrubText) as Record<string, unknown>)
    : undefined
  if (scrubbedLayout !== undefined) {
    validateOfflineReportLayout(scrubbedLayout)
  }
  const scrubbedFiles = sanitizeFilesList(mod.files, scrubText)
  const cleaned: DeclarativeModuleRecord = {
    id: mod.id,
    title: scrubText(mod.title),
    ...(mod.description ? { description: scrubText(mod.description) } : {}),
    tier: mod.tier,
    scope: 'company',
    ...(mod.sql ? { sql: scrubSqlTokens(mod.sql, 1) } : {}),
    ...(mod.queries
      ? {
          queries: Object.fromEntries(
            Object.entries(mod.queries).map(([key, sql]) => [key, scrubSqlTokens(sql, 1)])
          )
        }
      : {}),
    ...(mod.requiredViews ? { requiredViews: [...mod.requiredViews] } : {}),
    ...(mod.columnLabels ? { columnLabels: scrubColumnLabels(mod.columnLabels, scrubText) } : {}),
    ...(mod.skillMd ? { skillMd: scrubText(mod.skillMd) } : {}),
    ...(mod.paramsSchema
      ? { paramsSchema: scrubRecursive(mod.paramsSchema, scrubText) as Record<string, unknown> }
      : {}),
    ...(mod.defaultParams
      ? { defaultParams: scrubRecursive(mod.defaultParams, scrubText) as Record<string, unknown> }
      : {}),
    ...(mod.requiresOfflineCost !== undefined
      ? { requiresOfflineCost: Boolean(mod.requiresOfflineCost) }
      : {}),
    ...(scrubbedLayout ? { reportLayout: scrubbedLayout } : {}),
    ...(scrubbedFiles ? { files: scrubbedFiles } : {}),
    sanitizationLevel: 'company_shell_v1',
    runCount: mod.runCount ?? 0,
    savedTokenRuns: mod.savedTokenRuns ?? 0,
    createdAt: mod.createdAt ?? Date.now(),
    updatedAt: Date.now()
  }
  return cleaned
}

export function desensitizeForOfficialPromotion(
  mod: DeclarativeModuleRecord,
  extraFingerprints: readonly string[] = []
): DeclarativeModuleRecord {
  validateNoExecutableModuleFiles(mod)
  const explicitSet = new Set(extraFingerprints.map((s) => s.trim()).filter((s) => s.length >= 2))
  const fps = [
    ...extraFingerprints,
    mod.tenantSlug ?? '',
    mod.tenantName ?? '',
    mod.creatorUsername ?? '',
    mod.sharedByUsername ?? ''
  ]
  const scrubText = (s: string): string => scrubLevel2(s, fps, explicitSet)
  const scrubbedLayout = mod.reportLayout
    ? (scrubRecursive(mod.reportLayout, scrubText) as Record<string, unknown>)
    : undefined
  if (scrubbedLayout !== undefined) {
    validateOfflineReportLayout(scrubbedLayout)
  }
  const scrubbedFiles = sanitizeFilesList(mod.files, scrubText)
  const now = Date.now()

  const promoted: DeclarativeModuleRecord = {
    id: `official_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    title: scrubText(mod.title),
    ...(mod.description ? { description: scrubText(mod.description) } : {}),
    tier: mod.tier,
    scope: 'official',
    ...(mod.sql ? { sql: scrubSqlTokens(mod.sql, 2, fps, explicitSet) } : {}),
    ...(mod.queries
      ? {
          queries: Object.fromEntries(
            Object.entries(mod.queries).map(([key, sql]) => [key, scrubSqlTokens(sql, 2, fps, explicitSet)])
          )
        }
      : {}),
    ...(mod.requiredViews ? { requiredViews: [...mod.requiredViews] } : {}),
    ...(mod.columnLabels ? { columnLabels: scrubColumnLabels(mod.columnLabels, scrubText) } : {}),
    ...(mod.skillMd ? { skillMd: scrubText(mod.skillMd) } : {}),
    ...(mod.paramsSchema
      ? { paramsSchema: scrubRecursive(mod.paramsSchema, scrubText) as Record<string, unknown> }
      : {}),
    ...(mod.defaultParams
      ? { defaultParams: scrubRecursive(mod.defaultParams, scrubText) as Record<string, unknown> }
      : {}),
    ...(mod.requiresOfflineCost !== undefined
      ? { requiresOfflineCost: Boolean(mod.requiresOfflineCost) }
      : {}),
    ...(scrubbedLayout ? { reportLayout: scrubbedLayout } : {}),
    ...(scrubbedFiles ? { files: scrubbedFiles } : {}),
    authorLabel: OFFICIAL_AUTHOR_LABEL,
    sanitizationLevel: 'official_strong_shell_v2',
    runCount: 0,
    savedTokenRuns: 0,
    createdAt: now,
    updatedAt: now
  }
  return promoted
}

export const desensitizeForOfficialPublish = desensitizeForOfficialPromotion

function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) {
    return false
  }
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function resolveValidatedModuleParams(
  mod: Pick<DeclarativeModuleRecord, 'paramsSchema' | 'defaultParams'>,
  callerParams?: Record<string, unknown>
): Record<string, unknown> {
  const merged = {
    ...mod.defaultParams,
    ...Object.fromEntries(
      Object.entries(callerParams ?? {}).filter(([, value]) => value !== undefined)
    )
  }
  const schema = mod.paramsSchema
  if (!isPlainObject(schema)) {
    return merged
  }

  const properties = isPlainObject(schema.properties) ? schema.properties : undefined
  if (properties && schema.additionalProperties !== true) {
    for (const key of Object.keys(merged)) {
      if (!Object.prototype.hasOwnProperty.call(properties, key)) {
        throw new ModulePolicyError('invalid_param_key', `未声明的模块参数：${key}。`)
      }
    }
  }
  if (Array.isArray(schema.required)) {
    for (const key of schema.required) {
      if (typeof key !== 'string') {
        continue
      }
      const value = Object.prototype.hasOwnProperty.call(merged, key) ? merged[key] : undefined
      if (value === undefined || value === null || value === '') {
        throw new ModulePolicyError('missing_required_param', `缺少必填模块参数：${key}。`)
      }
    }
  }

  for (const [key, rule] of Object.entries(properties ?? {})) {
    const value = Object.prototype.hasOwnProperty.call(merged, key) ? merged[key] : undefined
    if (value === undefined || value === null || !isPlainObject(rule)) {
      continue
    }
    const invalid = (): ModulePolicyError =>
      new ModulePolicyError('invalid_param_value', `模块参数 ${key} 的值不符合定义。`)
    switch (rule.type) {
      case 'string':
        if (
          typeof value !== 'string' ||
          (rule.format === 'date' && !isValidCalendarDate(value)) ||
          (typeof rule.maxLength === 'number' && value.length > rule.maxLength)
        ) {
          throw invalid()
        }
        break
      case 'integer':
      case 'number':
        if (
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          (rule.type === 'integer' && !Number.isInteger(value)) ||
          (typeof rule.minimum === 'number' && value < rule.minimum) ||
          (typeof rule.maximum === 'number' && value > rule.maximum)
        ) {
          throw invalid()
        }
        break
      case 'boolean':
        if (typeof value !== 'boolean') {
          throw invalid()
        }
        break
      case 'array':
        if (
          !Array.isArray(value) ||
          value.length > 100 ||
          ![...value].every(
            (item) => typeof item === 'string' || (typeof item === 'number' && Number.isFinite(item))
          )
        ) {
          throw invalid()
        }
        break
    }
    if (
      Array.isArray(rule.enum) &&
      !rule.enum.some(
        (choice) =>
          choice === value ||
          (Array.isArray(choice) &&
            Array.isArray(value) &&
            choice.length === value.length &&
            [...value].every((item, index) => item === choice[index]))
      )
    ) {
      throw invalid()
    }
  }
  return merged
}

export function bindReadonlySqlParams(
  sql: string,
  params: Record<string, unknown> = {}
): string {
  validateReadonlySelectSql(sql)
  const tokens = tokenizeSql(sql)
  const out: string[] = []
  for (const tok of tokens) {
    // Strip all comments cleanly to eliminate comment-splicing & trailing `--` ambiguity.
    if (tok.kind === 'line_comment' || tok.kind === 'block_comment') {
      out.push(' ')
      continue
    }
    if (tok.kind !== 'param') {
      out.push(tok.value)
      continue
    }
    const key = tok.value.slice(1)
    const val = Object.prototype.hasOwnProperty.call(params, key) ? params[key] : undefined
    if (val === undefined || val === null) {
      out.push('NULL')
    } else if (typeof val === 'boolean') {
      out.push(val ? 'TRUE' : 'FALSE')
    } else if (typeof val === 'number') {
      if (!Number.isFinite(val)) {
        throw new ModulePolicyError('unsafe_param', `参数 ${key} 数值无效。`)
      }
      out.push(String(val))
    } else if (Array.isArray(val)) {
      const items = val.map((item) => {
        const s = String(item).trim()
        if (!SAFE_PARAM_RE.test(s)) {
          throw new ModulePolicyError('unsafe_param', `参数 ${key} 包含非法字符。`)
        }
        return `'${s.replace(/'/g, "''")}'`
      })
      out.push(`ARRAY[${items.join(',')}]::text[]`)
    } else {
      const s = String(val).trim()
      if (!SAFE_PARAM_RE.test(s)) {
        throw new ModulePolicyError('unsafe_param', `参数 ${key} 包含非法字符。`)
      }
      out.push(`'${s.replace(/'/g, "''")}'`)
    }
  }
  return out.join('').trim()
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
) => ZeroTokenRunRow[] | Promise<ZeroTokenRunRow[]>

export type PsqlSpawnConfig = {
  file: 'psql'
  args: string[]
  env: Record<string, string | undefined>
  stdinSql: string
}

/**
 * Parses `seatDatabaseUrl` into PG* env vars (ZERO password in `psql` argv) and wraps the query
 * with compact `jsonb_agg(to_jsonb(_t))` + newline-safe subquery boundaries + hard `LIMIT 2000`.
 */
export function buildPsqlSpawnConfig(
  seatDatabaseUrl: string,
  readonlySql: string,
  baseEnv: NodeJS.ProcessEnv = process.env
): PsqlSpawnConfig {
  let parsed: URL
  try {
    parsed = new URL(seatDatabaseUrl)
  } catch {
    throw new ModulePolicyError('invalid_seat_db', '员工只读数据库连接格式无效。')
  }
  if ((parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') || !parsed.pathname || parsed.pathname === '/') {
    throw new ModulePolicyError('invalid_seat_db', '员工只读数据库连接格式无效。')
  }
  const env: Record<string, string | undefined> = {
    ...baseEnv,
    PGCONNECT_TIMEOUT: '5',
    PGHOST: parsed.hostname || '127.0.0.1',
    PGPORT: parsed.port || '5432',
    PGDATABASE: decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))
  }
  if (parsed.username) {
    env.PGUSER = decodeURIComponent(parsed.username)
  }
  if (parsed.password) {
    env.PGPASSWORD = decodeURIComponent(parsed.password)
  }

  const stdinSql =
    'BEGIN READ ONLY;\n' +
    "SET LOCAL statement_timeout = '15000';\n" +
    "SELECT COALESCE(jsonb_agg(to_jsonb(_t)), '[]'::jsonb)::text FROM (\n" +
    '  SELECT * FROM (\n' +
    `${readonlySql.replace(/;$/, '')}\n` +
    `  ) _q LIMIT ${MAX_ZERO_TOKEN_ROWS}\n` +
    ') _t;\n' +
    'COMMIT;\n'

  return {
    file: 'psql',
    args: ['-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1'],
    env,
    stdinSql
  }
}

/**
 * Parses full `psql -X -A -t -q` JSON/JSONB array output (handles BOTH single-line `jsonb_agg`
 * AND multi-line `json_agg` pretty output `[{"a":1},\n {"a":2}]`).
 */
export function parsePsqlJsonArrayOutput(stdout: string): ZeroTokenRunRow[] {
  const trimmed = (stdout || '').trim()
  if (!trimmed) {
    return []
  }
  const parsed = JSON.parse(trimmed) as unknown
  return Array.isArray(parsed) ? (parsed as ZeroTokenRunRow[]) : []
}

async function defaultPsqlExecutor(
  seatDatabaseUrl: string,
  readonlySql: string
): Promise<ZeroTokenRunRow[]> {
  const cfg = buildPsqlSpawnConfig(seatDatabaseUrl, readonlySql)
  return new Promise<ZeroTokenRunRow[]>((resolveRun, rejectRun) => {
    const child = spawn(cfg.file, cfg.args, {
      env: cfg.env,
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let stdout = ''
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        try {
          child.kill('SIGKILL')
        } catch {
          // Ignore kill error.
        }
        rejectRun(new ModulePolicyError('pg_query_timeout', '数据查询超时，请缩小查询时间范围后重试。'))
      }
    }, 15_000)

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.on('error', () => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        rejectRun(new ModulePolicyError('pg_query_failed', '经营数据查询执行失败，请稍后重试。'))
      }
    })
    child.on('close', (code) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      if (code !== 0) {
        rejectRun(new ModulePolicyError('pg_query_failed', '经营数据查询未通过校验或超时。'))
        return
      }
      try {
        resolveRun(parsePsqlJsonArrayOutput(stdout))
      } catch {
        rejectRun(new ModulePolicyError('pg_query_parse_failed', '经营数据结果解析失败。'))
      }
    })

    child.stdin.end(cfg.stdinSql, 'utf8')
  })
}

function atomicWriteJson(filePath: string, data: unknown, mode = 0o640): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}.${randomUUID().slice(0, 6)}`
  const fd = openSync(tmp, 'w', mode)
  try {
    writeSync(fd, JSON.stringify(data, null, 2), undefined, 'utf8')
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    chmodSync(tmp, mode)
  } catch {
    // Best-effort on Windows.
  }
  renameSync(tmp, filePath)
}

function iterSafeUserDirs(usersRoot: string): string[] {
  if (!existsSync(usersRoot)) {
    return []
  }
  try {
    if (lstatSync(usersRoot).isSymbolicLink()) {
      return []
    }
  } catch {
    return []
  }
  const canonicalUsersRoot = realpathSync.native(usersRoot)
  const valid: string[] = []
  for (const entry of readdirSync(usersRoot, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    if (entry.isSymbolicLink() || !entry.isDirectory() || !USER_DIR_NAME_RE.test(entry.name)) {
      continue
    }
    const candidate = join(canonicalUsersRoot, entry.name)
    try {
      if (lstatSync(candidate).isSymbolicLink()) {
        continue
      }
      const realEntry = realpathSync.native(candidate)
      assertPathInsideRoot(canonicalUsersRoot, realEntry)
      if (dirname(realEntry) !== canonicalUsersRoot) {
        continue
      }
      valid.push(realEntry)
    } catch {
      continue
    }
  }
  return valid
}

function readModulesDir(dirPath: string): DeclarativeModuleRecord[] {
  if (!existsSync(dirPath)) {
    return []
  }
  try {
    if (lstatSync(dirPath).isSymbolicLink()) {
      return []
    }
  } catch {
    return []
  }
  const results: DeclarativeModuleRecord[] = []
  for (const name of readdirSync(dirPath).sort()) {
    if (!name.endsWith('.json')) {
      continue
    }
    const stem = name.slice(0, -5)
    try {
      const safePath = resolveSafeModuleFilePath(dirPath, stem)
      const parsed = JSON.parse(readFileSync(safePath, 'utf8')) as Record<string, unknown>
      if (parsed && typeof parsed === 'object' && parsed.id) {
        const mod = normalizeLoadedModule(parsed)
        if (mod.requiredViews !== undefined && !validRequiredViews(mod.requiredViews)) {
          continue
        }
        if (mod.columnLabels !== undefined) {
          validateColumnLabels(mod.columnLabels)
        }
        results.push(mod)
      }
    } catch {
      // Skip symlinks, escaping entries, invalid moduleIds, or unreadable files without breaking listing.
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

export function hasRequiredViewsAccess(
  actor: Pick<FengshenUserContext, 'allowedViews'>,
  requiredViews?: readonly string[]
): boolean {
  if (!requiredViews || requiredViews.length === 0) {
    return true
  }
  const allowed = new Set(
    (actor.allowedViews ?? []).map((view) => String(view).trim().toLowerCase()).filter(Boolean)
  )
  return requiredViews.every((view) => allowed.has(view))
}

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
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new ModulePolicyError('invalid_user_id', '员工标识无效。')
    }
    return join(this.tenantRoot, 'users', `u_${userId}`, 'my_modules')
  }

  savePrivateModule(
    actor: FengshenUserContext,
    input: Partial<DeclarativeModuleRecord>
  ): DeclarativeModuleRecord {
    assertNotOpsReadonly(actor)
    validateNoExecutableModuleFiles(input)
    const id = validateSafeModuleId(
      input.id?.trim() || `mod_${randomUUID().replace(/-/g, '').slice(0, 12)}`
    )
    const now = Date.now()
    const record: DeclarativeModuleRecord = {
      id,
      title: String(input.title || '未命名模块').trim(),
      ...(input.description ? { description: input.description } : {}),
      tier: input.tier ?? 'zero_token',
      scope: 'private',
      ...(input.sql ? { sql: input.sql } : {}),
      ...(input.queries !== undefined ? { queries: input.queries } : {}),
      ...(input.requiredViews !== undefined ? { requiredViews: input.requiredViews } : {}),
      ...(input.columnLabels !== undefined ? { columnLabels: input.columnLabels } : {}),
      ...(input.skillMd ? { skillMd: input.skillMd } : {}),
      ...(input.paramsSchema ? { paramsSchema: input.paramsSchema } : {}),
      ...(input.defaultParams ? { defaultParams: input.defaultParams } : {}),
      ...(input.requiresOfflineCost !== undefined
        ? { requiresOfflineCost: input.requiresOfflineCost }
        : {}),
      ...(input.reportLayout ? { reportLayout: input.reportLayout } : {}),
      ...(input.files ? { files: input.files } : {}),
      ownerUserId: actor.userId,
      creatorUsername: actor.username,
      tenantSlug: actor.tenantSlug,
      runCount: input.runCount ?? 0,
      savedTokenRuns: input.savedTokenRuns ?? 0,
      createdAt: input.createdAt ?? now,
      updatedAt: now
    }
    const dst = resolveSafeModuleFilePath(this.privateDir(actor.userId), id)
    atomicWriteJson(dst, record, 0o600)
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
    const visible = (mod: DeclarativeModuleRecord): boolean =>
      hasRequiredViewsAccess(actor, mod.requiredViews)
    const official = readModulesDir(this.officialDir).filter(visible)
    const company = readModulesDir(this.companyDir).filter(visible)
    const mine = readModulesDir(this.privateDir(actor.userId)).filter(visible)

    if (!actor.isBoss) {
      return { official, company, private: mine }
    }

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
    for (const userDir of iterSafeUserDirs(join(this.tenantRoot, 'users'))) {
      for (const mod of readModulesDir(join(userDir, 'my_modules')).filter(visible)) {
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
    employeePrivate.sort((a, b) => b.runCount - a.runCount)
    return { official, company, private: mine, companyEmployeePrivate: employeePrivate }
  }

  sharePrivateToCompany(actor: FengshenUserContext, moduleId: string): DeclarativeModuleRecord {
    assertNotOpsReadonly(actor)
    const cleanId = validateSafeModuleId(moduleId)
    const src = resolveSafeModuleFilePath(this.privateDir(actor.userId), cleanId)
    if (!existsSync(src)) {
      throw new ModulePolicyError('not_found', '未找到该私有模块。')
    }
    const raw = normalizeLoadedModule(JSON.parse(readFileSync(src, 'utf8')) as Record<string, unknown>)
    const cleaned = desensitizeForCompanyShare({ ...raw, id: cleanId })
    const dst = resolveSafeModuleFilePath(this.companyDir, cleanId)
    atomicWriteJson(dst, cleaned, 0o640)
    return cleaned
  }

  previewBossPromoteToCompany(
    actor: FengshenUserContext,
    targetUserId: number,
    moduleId: string
  ): DeclarativeModuleRecord & { previewDigest: string } {
    assertNotOpsReadonly(actor)
    if (!actor.isBoss) {
      throw new ModulePolicyError('forbidden', '仅企业老板可预览并提拔员工私有模块至本公司共享。')
    }
    const cleanId = validateSafeModuleId(moduleId)
    const src = resolveSafeModuleFilePath(this.privateDir(targetUserId), cleanId)
    if (!existsSync(src)) {
      throw new ModulePolicyError('not_found', '未找到目标员工的私有模块。')
    }
    const raw = normalizeLoadedModule(JSON.parse(readFileSync(src, 'utf8')) as Record<string, unknown>)
    const cleaned = desensitizeForCompanyShare({ ...raw, id: cleanId })
    const previewDigest = computeModulePreviewDigest(cleaned)
    return { ...cleaned, previewDigest }
  }

  bossPromoteToCompany(
    actor: FengshenUserContext,
    targetUserId: number,
    moduleId: string,
    options?: { reviewConfirmed?: boolean; expectedPreviewDigest?: string }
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
    const cleanId = validateSafeModuleId(moduleId)
    const cleaned = this.previewBossPromoteToCompany(actor, targetUserId, cleanId)
    assertMatchingPreviewDigest(cleaned.previewDigest, options?.expectedPreviewDigest)
    const dst = resolveSafeModuleFilePath(this.companyDir, cleanId)
    atomicWriteJson(dst, cleaned, 0o640)
    return cleaned
  }

  async runZeroToken(args: {
    actor: FengshenUserContext
    scope: ModuleScope
    moduleId: string
    seatDatabaseUrl: string
    params?: Record<string, unknown>
    sqlExecutor?: ReadonlySqlExecutor
  }): Promise<ZeroTokenRunResult> {
    assertNotOpsReadonly(args.actor)
    const cleanId = validateSafeModuleId(args.moduleId)
    const filePath =
      args.scope === 'official'
        ? resolveSafeModuleFilePath(this.officialDir, cleanId)
        : args.scope === 'company'
          ? resolveSafeModuleFilePath(this.companyDir, cleanId)
          : resolveSafeModuleFilePath(this.privateDir(args.actor.userId), cleanId)

    if (!existsSync(filePath)) {
      throw new ModulePolicyError('not_found', '未找到要运行的模块。')
    }
    const mod = normalizeLoadedModule(
      JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>
    )
    validateNoExecutableModuleFiles(mod)
    if (mod.tier !== 'zero_token') {
      throw new ModulePolicyError('not_zero_token', '该模块不是 0-Token 秒刷直跑模块。')
    }
    if (!hasRequiredViewsAccess(args.actor, mod.requiredViews)) {
      throw new ModulePolicyError(
        'view_access_forbidden',
        '当前岗位无权查看该报表所需的数据视图，已拦截运行。'
      )
    }
    if (!args.seatDatabaseUrl) {
      throw new ModulePolicyError('missing_seat_db', '缺少当前员工的只读数据连接。')
    }

    const mergedParams = resolveValidatedModuleParams(mod, args.params)
    const executor = args.sqlExecutor ?? defaultPsqlExecutor
    let rows: ZeroTokenRunRow[]
    let datasets: Record<string, ZeroTokenDatasetResult> | undefined
    if (mod.queries !== undefined) {
      const boundQueries = Object.entries(mod.queries).map(
        ([key, sql]) => [key, bindReadonlySqlParams(sql, mergedParams)] as const
      )
      datasets = {}
      for (const [key, boundSql] of boundQueries) {
        const rawRows = await executor(args.seatDatabaseUrl, boundSql)
        const datasetRows = rawRows.slice(0, MAX_ZERO_TOKEN_ROWS)
        const columns = new Set<string>()
        for (const row of datasetRows) {
          for (const column of Object.keys(row)) {
            columns.add(column)
          }
        }
        datasets[key] = {
          columns: [...columns],
          rows: datasetRows,
          rowCount: datasetRows.length,
          truncated: rawRows.length >= MAX_ZERO_TOKEN_ROWS
        }
      }
      rows = datasets[boundQueries[0]![0]]!.rows
    } else {
      const boundSql = bindReadonlySqlParams(mod.sql ?? '', mergedParams)
      const rawRows = await executor(args.seatDatabaseUrl, boundSql)
      rows = rawRows.slice(0, MAX_ZERO_TOKEN_ROWS)
    }
    const { grouping, groups } = groupUbDistrictRows(rows)
    const hasMissingCost = (row: ZeroTokenRunRow): boolean =>
      row.offline_cost === null || row.offline_cost_missing === true
    const missingCost = datasets
      ? Object.values(datasets).some((dataset) => dataset.rows.some(hasMissingCost))
      : (Boolean(mod.requiresOfflineCost) || rows.some((r) => 'offline_cost' in r || 'net_profit' in r)) &&
        rows.some(hasMissingCost)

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
      offlineCostNotice: missingCost ? MISSING_OFFLINE_COST_NOTICE : null,
      ...(datasets ? { datasets } : {}),
      ...(mod.columnLabels ? { columnLabels: mod.columnLabels } : {})
    }
  }

  async getFilterOptions(args: {
    actor: FengshenUserContext
    seatDatabaseUrl: string
    sqlExecutor?: ReadonlySqlExecutor
  }): Promise<ModuleFilterOptionsResult> {
    assertNotOpsReadonly(args.actor)
    if (!hasRequiredViewsAccess(args.actor, ['org_entity'])) {
      return { ok: true, cities: [], deliveryLines: [], sourceAccounts: [] }
    }
    if (!args.seatDatabaseUrl) {
      throw new ModulePolicyError('missing_seat_db', '缺少当前员工的只读数据连接。')
    }

    const sql = validateReadonlySelectSql(`SELECT DISTINCT
      COALESCE(NULLIF(BTRIM(city_name::text), ''), '') AS city_name,
      COALESCE(NULLIF(LOWER(BTRIM(business::text)), ''), '') AS business,
      COALESCE(NULLIF(BTRIM(source_account::text), ''), '') AS source_account
    FROM org_entity
    ORDER BY city_name, business, source_account`)
    const executor = args.sqlExecutor ?? defaultPsqlExecutor
    const rows = await executor(args.seatDatabaseUrl, sql)
    const optionsFor = (key: 'city_name' | 'business' | 'source_account'): string[] => {
      const options = new Set<string>()
      for (const row of rows) {
        const value = row[key]
        if (typeof value === 'string' && value.trim()) {
          options.add(key === 'business' ? value.trim().toLowerCase() : value.trim())
        }
      }
      return [...options].sort()
    }
    return {
      ok: true,
      cities: optionsFor('city_name'),
      deliveryLines: optionsFor('business'),
      sourceAccounts: optionsFor('source_account')
    }
  }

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
      for (const userDir of iterSafeUserDirs(join(t.home, 'users'))) {
        for (const mod of readModulesDir(join(userDir, 'my_modules'))) {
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
    items.sort((a, b) => b.runCount - a.runCount)
    return items
  }

  superadminPreviewOfficial(args: {
    actor: FengshenUserContext
    sourceTenantHome: string
    sourceTenantName: string
    sourceTenantSlug: string
    sourceScope: 'company' | 'private'
    moduleId: string
    ownerUserId?: number
    extraFingerprints?: readonly string[]
  }): DeclarativeModuleRecord & { previewDigest: string } {
    assertNotOpsReadonly(args.actor)
    if (!args.actor.isSuperAdmin) {
      throw new ModulePolicyError('superadmin_required', '仅平台最高总管可预览官方精选模块。')
    }
    if (
      !SAFE_TENANT_SLUG_RE.test(args.sourceTenantSlug) ||
      SLUG_UID_COLLISION_RE.test(args.sourceTenantSlug)
    ) {
      throw new ModulePolicyError('invalid_tenant_slug', '来源租户标识格式无效。')
    }
    const cleanId = validateSafeModuleId(args.moduleId)
    const baseDir =
      args.sourceScope === 'company'
        ? join(args.sourceTenantHome, 'company_modules')
        : (() => {
            if (!Number.isInteger(args.ownerUserId) || (args.ownerUserId ?? 0) <= 0) {
              throw new ModulePolicyError('invalid_user_id', '缺少有效的来源员工标识。')
            }
            return join(args.sourceTenantHome, 'users', `u_${args.ownerUserId}`, 'my_modules')
          })()
    const srcPath = resolveSafeModuleFilePath(baseDir, cleanId)
    if (!existsSync(srcPath)) {
      throw new ModulePolicyError('not_found', '未找到目标来源模块。')
    }
    const raw = normalizeLoadedModule(
      JSON.parse(readFileSync(srcPath, 'utf8')) as Record<string, unknown>
    )
    const official = desensitizeForOfficialPromotion(raw, [
      args.sourceTenantName,
      args.sourceTenantSlug,
      ...(args.extraFingerprints ?? [])
    ])
    const previewDigest = computeModulePreviewDigest(official)
    return { ...official, previewDigest }
  }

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
    expectedPreviewDigest?: string
  }): DeclarativeModuleRecord {
    assertNotOpsReadonly(args.actor)
    if (!args.actor.isSuperAdmin) {
      throw new ModulePolicyError('superadmin_required', '仅平台最高总管可发布官方精选模块。')
    }
    if (args.reviewConfirmed !== true) {
      throw new ModulePolicyError(
        'review_confirmation_required',
        '晋升为观澜官方精选前，必须先预览审阅二次强脱敏全文并显式传入 reviewConfirmed=true 确认。'
      )
    }
    const official = this.superadminPreviewOfficial({
      actor: args.actor,
      sourceTenantHome: args.sourceTenantHome,
      sourceTenantName: args.sourceTenantName,
      sourceTenantSlug: args.sourceTenantSlug,
      sourceScope: args.sourceScope,
      moduleId: args.moduleId,
      ownerUserId: args.ownerUserId,
      extraFingerprints: args.extraFingerprints
    })
    assertMatchingPreviewDigest(official.previewDigest, args.expectedPreviewDigest)
    if (args.officialId !== undefined) {
      official.id = validateSafeModuleId(args.officialId)
    }
    const dst = resolveSafeModuleFilePath(this.officialDir, official.id)
    atomicWriteJson(dst, official, 0o644)
    return official
  }
}
