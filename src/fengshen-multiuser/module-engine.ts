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

export const OFFICIAL_AUTHOR_LABEL = '风神官方精选'
export const MISSING_OFFLINE_COST_NOTICE = '财务那边暂未提供'
export const MAX_ZERO_TOKEN_ROWS = 2000

export const SAFE_MODULE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,62}$/
const SAFE_TENANT_SLUG_RE = /^[a-z][a-z0-9_]{2,28}$/
const SLUG_UID_COLLISION_RE = /_u[0-9]+(?:_|$)/
const SAFE_PARAM_RE = /^[A-Za-z0-9_.:/\-\u4e00-\u9fff ]{0,64}$/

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
  'subscription'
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

// Common Chinese provinces, cities, and districts matched even without "市/区/县" suffix.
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

const CN_BARE_GEO_RE = new RegExp(CN_BARE_GEO_TERMS.join('|'), 'g')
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
  const resolvedBase = existsSync(baseDir) ? realpathSync.native(baseDir) : resolve(baseDir)
  const candidate = resolve(resolvedBase, `${cleanId}.json`)
  let targetToCheck = candidate
  if (existsSync(candidate)) {
    targetToCheck = realpathSync.native(candidate)
  } else {
    try {
      // Catch dangling symlinks pointing outside baseDir.
      if (lstatSync(candidate).isSymbolicLink()) {
        throw new ModulePolicyError('invalid_module_id', '模块路径禁止使用符号链接。')
      }
    } catch (err) {
      if (err instanceof ModulePolicyError) {
        throw err
      }
    }
  }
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

// ---------------------------------------------------------------------------
// State-Machine PostgreSQL SQL Lexer
// ---------------------------------------------------------------------------

type SqlTokenKind =
  | 'ws'
  | 'line_comment'
  | 'block_comment'
  | 'string'
  | 'dollar_string'
  | 'quoted_ident'
  | 'double_colon'
  | 'param'
  | 'word'
  | 'semicolon'
  | 'dot'
  | 'lparen'
  | 'rparen'
  | 'other'

type SqlToken = { kind: SqlTokenKind; value: string }

const DOLLAR_TAG_RE = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/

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

    // Double-quoted identifier: "..."
    if (ch === '"') {
      const start = i
      i += 1
      let closed = false
      while (i < n) {
        if (sql[i] === '"') {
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

    // Dollar-quoted string: $$...$$ or $tag$...$tag$
    if (ch === '$') {
      const m = DOLLAR_TAG_RE.exec(sql.slice(i))
      if (m) {
        const tag = m[0]
        const start = i
        const endPos = sql.indexOf(tag, i + tag.length)
        if (endPos === -1) {
          throw new ModulePolicyError('invalid_sql', 'SQL 存在未闭合的 Dollar-Quote 字符串。')
        }
        i = endPos + tag.length
        tokens.push({ kind: 'dollar_string', value: sql.slice(start, i) })
        continue
      }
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

    // Unquoted identifier / keyword
    if (isIdentStart(ch)) {
      const start = i
      i += 1
      while (i < n && (isIdentPart(sql[i]) || sql[i] === '$')) {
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

    // Block row-locking clauses: FOR UPDATE / FOR SHARE / FOR KEY SHARE / FOR NO KEY UPDATE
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

    // Forbidden function calls (normalized quoted OR unquoted ident followed by `(`)
    if (idx + 1 < sig.length && sig[idx + 1].kind === 'lparen') {
      if (SQL_FORBIDDEN_FUNCTION_RE.test(norm)) {
        throw new ModulePolicyError(
          'forbidden_sql_function',
          `检测到禁止的系统/文件/阻塞函数调用（${norm}），已拦截。`
        )
      }
    }

    // Schema escape prefixes (normalized quoted OR unquoted ident followed by `.`)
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

function scrubLevel1(text: string, isSql = false): string {
  let out = text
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
    .replace(/\bstation_id\s*=\s*(?:'[A-Za-z0-9_.:-]+'|"[A-Za-z0-9_.:-]+"|\d+)\b/gi, 'station_id = :station_id')
    .replace(/\bST_[A-Za-z0-9_-]{2,32}\b/gi, ':station_id')
    .replace(/'9\d{6,}'|\b9\d{6,}\b/g, isSql ? ':station_id' : '[已脱敏站点]')
    .replace(/(?:\u00a5|\uffe5)\s*\d[\d,]*(?:\.\d+)?|\b\d{4,}(?:\.\d+)?\s*(?:\u5143|\u4e07\u5143|\u5757)/g, '{{amount}}')
  return out
}

function scrubLevel2(text: string, fingerprints: readonly string[], isSql = false): string {
  let out = scrubLevel1(text, isSql)
  const sorted = [...new Set(fingerprints.map((s) => s.trim()).filter((s) => s.length >= 2))].sort(
    (a, b) => b.length - a.length
  )
  for (const fp of sorted) {
    out = out.split(fp).join('{{org_scope}}')
  }
  out = out
    .replace(
      /[\u4e00-\u9fffA-Za-z0-9]{2,16}(?:\u4ee3\u7406\u5546|\u79d1\u6280\u6709\u9650\u516c\u53f8|\u914d\u9001\u6709\u9650\u516c\u53f8|\u4f9b\u5e94\u94fe\u6709\u9650\u516c\u53f8|\u7269\u6d41\u6709\u9650\u516c\u53f8|\u5546\u8d38\u6709\u9650\u516c\u53f8|\u6709\u9650\u516c\u53f8|\u5206\u516c\u53f8|\u5408\u4f5c\u5546|\u914d\u9001\u4e2d\u5fc3|\u670d\u52a1\u5546)/g,
      '{{agency_name}}'
    )
    .replace(
      /[\u4e00-\u9fff]{1,8}(?:\u5e02|\u533a|\u53bf|\u7701|\u81ea\u6cbb\u533a|\u5546\u5708\u7247|\u5546\u5708|\u7247\u533a|\u7ad9\u961f|\u7ad9\u70b9|\u7ad9|\u8425\u4e1a\u90e8|\u5206\u90e8)/g,
      '{{territory}}'
    )
    .replace(CN_BARE_GEO_RE, '{{territory}}')
  if (!isSql) {
    out = out.replace(
      /(>=|<=|>|<|\u4f4e\u4e8e|\u9ad8\u4e8e|\u8d85\u8fc7|\u5c0f\u4e8e|\u5927\u4e8e)\s*\d+(?:\.\d+)?\s*(%|\u5143|\u5355|\u4eba|\u5206|\u5c0f\u65f6|\u5929)?/g,
      (_m, op: string, unit?: string) => `${op} {{threshold}}${unit ?? ''}`
    )
  }
  return out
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
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubRecursive(v, scrubFn, k)
    }
    return out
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
    skillMd: mod.skillMd ?? null,
    paramsSchema: mod.paramsSchema ?? null,
    defaultParams: mod.defaultParams ?? null,
    reportLayout: mod.reportLayout ?? null,
    requiresOfflineCost: mod.requiresOfflineCost ?? null,
    files: mod.files ?? null
  })
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

function digestsEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) {
    return false
  }
  return timingSafeEqual(ba, bb)
}

export function desensitizeForCompanyShare(
  mod: DeclarativeModuleRecord
): DeclarativeModuleRecord {
  validateNoExecutableModuleFiles(mod)
  const scrubText = (s: string): string => scrubLevel1(s, false)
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
    ...(mod.sql ? { sql: validateReadonlySelectSql(scrubLevel1(mod.sql, true)) } : {}),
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

/**
 * Allowlist-reconstructed Level-2 strong-shell desensitization for `official-modules/`.
 * Never copies arbitrary/unknown source fields; recursively scrubs all strings across
 * `title`, `description`, `sql`, `skillMd`, `paramsSchema`, `defaultParams`, `reportLayout`,
 * and `files[].content`.
 */
export function desensitizeForOfficialPromotion(
  mod: DeclarativeModuleRecord,
  extraFingerprints: readonly string[] = []
): DeclarativeModuleRecord {
  validateNoExecutableModuleFiles(mod)
  const fps = [
    ...extraFingerprints,
    mod.tenantSlug ?? '',
    mod.tenantName ?? '',
    mod.creatorUsername ?? '',
    mod.sharedByUsername ?? ''
  ]
  const scrubText = (s: string): string => scrubLevel2(s, fps, false)
  const scrubbedLayout = mod.reportLayout
    ? (scrubRecursive(mod.reportLayout, scrubText) as Record<string, unknown>)
    : undefined
  if (scrubbedLayout !== undefined) {
    validateOfflineReportLayout(scrubbedLayout)
  }
  const scrubbedFiles = sanitizeFilesList(mod.files, scrubText)
  const now = Date.now()

  // Strictly allowlisted public declarative fields ONLY (drops source tenant/author/stats/unknown keys).
  const promoted: DeclarativeModuleRecord = {
    id: `official_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
    title: scrubText(mod.title),
    ...(mod.description ? { description: scrubText(mod.description) } : {}),
    tier: mod.tier,
    scope: 'official',
    ...(mod.sql ? { sql: validateReadonlySelectSql(scrubLevel2(mod.sql, fps, true)) } : {}),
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

export function bindReadonlySqlParams(
  sql: string,
  params: Record<string, unknown> = {}
): string {
  validateReadonlySelectSql(sql)
  const tokens = tokenizeSql(sql)
  const out: string[] = []
  for (const tok of tokens) {
    if (tok.kind !== 'param') {
      out.push(tok.value)
      continue
    }
    const key = tok.value.slice(1)
    const val = params[key]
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
  return out.join('')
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
 * Parses `seatDatabaseUrl` into PG* environment variables so ZERO password ever appears in `psql` argv,
 * and wraps the query with `BEGIN READ ONLY`, `statement_timeout = '15000'`, and hard `LIMIT 2000`.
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
    "BEGIN READ ONLY; SET LOCAL statement_timeout = '15000'; " +
    `SELECT COALESCE(json_agg(row_to_json(_t)), '[]'::json) FROM (SELECT * FROM (${readonlySql.replace(/;$/, '')}) _q LIMIT ${MAX_ZERO_TOKEN_ROWS}) _t; COMMIT;\n`

  return {
    file: 'psql',
    args: ['-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1'],
    env,
    stdinSql
  }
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
      const trimmed = stdout.trim()
      if (!trimmed) {
        resolveRun([])
        return
      }
      try {
        const parsed = JSON.parse(trimmed.split(/\r?\n/).pop() || '[]') as unknown
        resolveRun(Array.isArray(parsed) ? (parsed as ZeroTokenRunRow[]) : [])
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
 * async 0-Token direct execution, boss company-wide private inspection, and superadmin curation.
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
    const cleanId = validateSafeModuleId(moduleId)
    const src = resolveSafeModuleFilePath(this.privateDir(actor.userId), cleanId)
    if (!existsSync(src)) {
      throw new ModulePolicyError('not_found', '未找到该私有模块。')
    }
    const raw = JSON.parse(readFileSync(src, 'utf8')) as DeclarativeModuleRecord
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
    const raw = JSON.parse(readFileSync(src, 'utf8')) as DeclarativeModuleRecord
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
    if (options?.expectedPreviewDigest !== undefined) {
      if (
        typeof options.expectedPreviewDigest !== 'string' ||
        !digestsEqual(cleaned.previewDigest, options.expectedPreviewDigest.trim())
      ) {
        throw new ModulePolicyError(
          'module_modified_after_preview',
          '预览后源模块内容已发生变化，请重新预览审阅后再确认提拔。'
        )
      }
    }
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
    const rawRows = await executor(args.seatDatabaseUrl, boundSql)
    const rows = rawRows.slice(0, MAX_ZERO_TOKEN_ROWS)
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
    const raw = JSON.parse(readFileSync(srcPath, 'utf8')) as DeclarativeModuleRecord
    const official = desensitizeForOfficialPromotion(raw, [
      args.sourceTenantName,
      args.sourceTenantSlug,
      ...(args.extraFingerprints ?? [])
    ])
    const previewDigest = computeModulePreviewDigest(official)
    return { ...official, previewDigest }
  }

  /**
   * Superadmin-only secondary strong-shell desensitization + atomic publish to official-modules/.
   * Requires `reviewConfirmed: true` and supports `expectedPreviewDigest` TOCTOU verification.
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
    expectedPreviewDigest?: string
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
    if (args.expectedPreviewDigest !== undefined) {
      if (
        typeof args.expectedPreviewDigest !== 'string' ||
        !digestsEqual(official.previewDigest, args.expectedPreviewDigest.trim())
      ) {
        throw new ModulePolicyError(
          'module_modified_after_preview',
          '预览后源模块内容已发生变化，请重新预览二次脱敏结果后再确认发布。'
        )
      }
    }
    if (args.officialId !== undefined) {
      official.id = validateSafeModuleId(args.officialId)
    }
    const dst = resolveSafeModuleFilePath(this.officialDir, official.id)
    atomicWriteJson(dst, official, 0o644)
    return official
  }
}
