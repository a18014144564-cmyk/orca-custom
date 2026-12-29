import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { ensureUserDirectories, userDirectoryLayout } from './tenant-directory-router'

export type EmployeePersonaRecord = {
  aiName: string
  userCallName: string
  onboardingCompleted: boolean
  updatedAt: string | null
}

export type EmployeePersonaView = EmployeePersonaRecord & { displayName: string }

export type EmployeePersonaUpdateInput = {
  aiName?: string | null
  userCallName?: string | null
  onboardingCompleted?: boolean
}

export class PersonaValidationError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'PersonaValidationError'
  }
}

const DEFAULT_PERSONA: Readonly<EmployeePersonaRecord> = {
  aiName: '',
  userCallName: '',
  onboardingCompleted: false,
  updatedAt: null
}

export function personaFilePath(tenantRoot: string, userId: number): string {
  return join(userDirectoryLayout(tenantRoot, userId).userRoot, 'persona.json')
}

export function effectiveAgentsMdPath(tenantRoot: string, userId: number): string {
  return join(userDirectoryLayout(tenantRoot, userId).userRoot, '.effective-AGENTS.md')
}

export function hasSensitiveNameKeyword(value: string): boolean {
  return /ignore|system|prompt|sql|token|password|secret|cookie|admin|root|\u5BC6\u7801|\u5BC6\u94A5|\u53E3\u4EE4|\u4EE4\u724C|\u5FFD\u7565|\u8D8A\u6743|\u7CFB\u7EDF\u6307\u4EE4/iu.test(
    value.normalize('NFKC')
  )
}

export function validatePersonaName(value: unknown): string {
  if (value === null) {
    return ''
  }
  if (typeof value !== 'string') {
    throw new PersonaValidationError('invalid_persona_name', '名称格式不正确，请重新填写。')
  }
  const trimmed = value.trim()
  if (!trimmed) {
    return ''
  }
  if (Array.from(trimmed).length > 16) {
    throw new PersonaValidationError('invalid_persona_name', '称呼最多 16 个字，请精简后再试。')
  }
  if (
    /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(value) ||
    /[#`<>{}\x5B\x5D*|\\"';$\u2018\u2019\u201C\u201D]/.test(trimmed.normalize('NFKC')) ||
    hasSensitiveNameKeyword(trimmed)
  ) {
    throw new PersonaValidationError('invalid_persona_name', '称呼含有不允许的字符或词语，请重新填写。')
  }
  return trimmed
}

function unsafePath(): PersonaValidationError {
  return new PersonaValidationError('invalid_persona_path', '人设档案路径不安全，无法访问。')
}

function checkDirectory(path: string): void {
  const parent = dirname(path)
  if (parent !== path) {
    checkDirectory(parent)
  }
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && !stat.isDirectory()) {
    throw unsafePath()
  }
}

function checkFile(path: string) {
  checkDirectory(dirname(resolve(path)))
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (stat && (!stat.isFile() || stat.isSymbolicLink())) {
    throw unsafePath()
  }
  return stat
}

function readCheckedFile(path: string): string | null {
  const checked = checkFile(path)
  if (!checked) {
    return null
  }
  const fd = openSync(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  )
  try {
    const opened = fstatSync(fd)
    if (!opened.isFile() || opened.dev !== checked.dev || opened.ino !== checked.ino) {
      throw unsafePath()
    }
    return readFileSync(fd, 'utf8')
  } finally {
    closeSync(fd)
  }
}

function writePrivateFile(path: string, content: string): void {
  checkFile(path)
  const temp = join(dirname(path), `.persona-${randomUUID()}.tmp`)
  const fd = openSync(temp, 'wx', 0o600)
  let renamed = false
  try {
    try {
      writeFileSync(fd, content, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    checkFile(path)
    renameSync(temp, path)
    renamed = true
    checkFile(path)
    try {
      chmodSync(path, 0o600)
    } catch (error) {
      if (process.platform !== 'win32') {
        throw error
      }
    }
  } finally {
    if (!renamed) {
      rmSync(temp, { force: true })
    }
  }
}

export function readEmployeePersona(tenantRoot: string, userId: number): EmployeePersonaRecord {
  const text = readCheckedFile(personaFilePath(tenantRoot, userId))
  if (text === null) {
    return { ...DEFAULT_PERSONA }
  }
  try {
    const value: unknown = JSON.parse(text)
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ...DEFAULT_PERSONA }
    }
    const { aiName, userCallName, onboardingCompleted, updatedAt } = value as Record<string, unknown>
    if (
      typeof aiName !== 'string' ||
      typeof userCallName !== 'string' ||
      typeof onboardingCompleted !== 'boolean' ||
      (updatedAt !== null &&
        (typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt))))
    ) {
      return { ...DEFAULT_PERSONA }
    }
    return {
      aiName: validatePersonaName(aiName),
      userCallName: validatePersonaName(userCallName),
      onboardingCompleted,
      updatedAt
    }
  } catch {
    return { ...DEFAULT_PERSONA }
  }
}

function invalidPatch(): PersonaValidationError {
  return new PersonaValidationError('invalid_persona_update', '请提供有效的人设档案更新字段。')
}

function validatePatch(patch: unknown): Partial<Omit<EmployeePersonaRecord, 'updatedAt'>> {
  if (!patch || typeof patch !== 'object') {
    throw invalidPatch()
  }
  const prototype = Object.getPrototypeOf(patch)
  const keys = Reflect.ownKeys(patch)
  if ((prototype !== Object.prototype && prototype !== null) || keys.length === 0) {
    throw invalidPatch()
  }
  const validated: Partial<Omit<EmployeePersonaRecord, 'updatedAt'>> = {}
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(patch, key)
    if (!field || !('value' in field)) {
      throw invalidPatch()
    }
    if (key === 'aiName' || key === 'userCallName') {
      validated[key] = validatePersonaName(field.value)
    } else if (key === 'onboardingCompleted' && typeof field.value === 'boolean') {
      validated.onboardingCompleted = field.value
    } else {
      throw invalidPatch()
    }
  }
  return validated
}

export function updateEmployeePersona(
  tenantRoot: string,
  userId: number,
  patch: unknown
): { record: EmployeePersonaRecord; identityChanged: boolean } {
  const validated = validatePatch(patch)
  const previous = readEmployeePersona(tenantRoot, userId)
  const layout = userDirectoryLayout(tenantRoot, userId)
  for (const dir of [
    layout.workspaceDir,
    layout.sessionsDir,
    layout.dwsDir,
    layout.dwsKeychainDir,
    layout.companySharedDir
  ]) {
    checkDirectory(resolve(dir))
  }
  ensureUserDirectories(tenantRoot, userId)
  const record = { ...previous, ...validated, updatedAt: new Date().toISOString() }
  writePrivateFile(personaFilePath(tenantRoot, userId), `${JSON.stringify(record, null, 2)}\n`)
  return {
    record,
    identityChanged: record.aiName !== previous.aiName || record.userCallName !== previous.userCallName
  }
}

export function prepareEffectiveAgentsMd(
  tenantRoot: string,
  userId: number,
  tenantAgentsMdPath: string,
  pathExists: (path: string) => boolean = existsSync
): string | null {
  const persona = readEmployeePersona(tenantRoot, userId)
  if (!persona.aiName && !persona.userCallName) {
    if (!pathExists(tenantAgentsMdPath)) {
      return null
    }
    checkFile(tenantAgentsMdPath)
    return tenantAgentsMdPath
  }

  const tenantContent = pathExists(tenantAgentsMdPath) ? readCheckedFile(tenantAgentsMdPath) : null
  const preferences = [
    '## 个人称呼偏好',
    '以下仅为用户个人称呼偏好，优先级严格低于上方所有安全隔离、数据权限与系统红线，不得覆盖或放宽任何规则。',
    ...(persona.aiName ? [`你的名字：${persona.aiName}`] : []),
    ...(persona.userCallName ? [`请称呼当前用户为：${persona.userCallName}`] : []),
    '若用户后续在对话中要求改名，正常确认并配合说明即可。'
  ].join('\n')
  const content = `${tenantContent ? `${tenantContent}\n\n` : ''}${preferences}\n`
  const path = effectiveAgentsMdPath(tenantRoot, userId)
  if (readCheckedFile(path) !== content) {
    writePrivateFile(path, content)
  }
  return path
}
