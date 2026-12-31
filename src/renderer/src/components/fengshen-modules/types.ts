export {
  buildBossPromoteConfirmPayload,
  buildCronExpressionFromPreset,
  DEFAULT_DINGTALK_CAPABILITIES,
  formatScheduleLabel,
  getModuleReportFilterKeys,
  readStoredManagedUserSummary,
  resolveDataSyncBadgeState,
  sanitizeModuleRunParams,
  sanitizeUiErrorMessage,
  writeStoredManagedUserSummary,
  clearStoredManagedUserSummary
} from './types-helpers'

export type ManagedUserSummary = {
  user_id?: number
  username?: string
  role?: string
  role_codes?: string[]
  can_manage_accounts?: boolean
  canManageAccounts?: boolean
  is_boss?: boolean
  is_superadmin?: boolean
  ops_readonly?: boolean
  mustChangePassword?: boolean
  scope_mode?: string
  tenantName?: string
  displayName?: string
  collectUrl?: string
  collectStatus?: 'ok' | 'paused' | 'expired'
  lastSyncLabel?: string
}

export type UiChangePasswordInput = { currentPassword: string; newPassword: string }

export type UiChangePasswordResult = { ok: true; reloginRequired: true; accessSyncPending?: true }

export type UiTeamStationItem = {
  sourceAccount: string
  stationId: string
  stationName?: string
}

export type UiTeamMember = {
  userId: number
  username: string
  displayName: string
  roleCodes: string[]
  roleLabels: string[]
  isBoss: boolean
  isActive: boolean
  stationScopeMode: 'company' | 'stations'
  stations: UiTeamStationItem[]
  lastLoginAt: string | null
  mustChangePassword: boolean
}

export type UiTeamRoleOption = { code: string; label: string; assignableByActor: boolean }
export type UiTeamStationOption = UiTeamStationItem
export type UiTeamStationCityGroup = { city: string; stations: UiTeamStationOption[] }
export type UiTeamStationDeliveryLineGroup = { deliveryLine: string; cities: UiTeamStationCityGroup[] }

export type UiTeamMembersOverview = {
  ok: true
  members: UiTeamMember[]
  roles: UiTeamRoleOption[]
  activeSourceAccounts: (string | { sourceAccount: string })[]
  stationTree: UiTeamStationDeliveryLineGroup[]
}

export type UiTeamMemberCreateInput = Pick<
  UiTeamMember,
  'displayName' | 'username' | 'roleCodes' | 'stationScopeMode' | 'stations'
>
export type UiTeamMemberUpdateInput = Partial<Omit<UiTeamMemberCreateInput, 'username'>>
export type UiTeamMemberMutationResult = { ok: true; userId: number; accessSyncPending?: true }
export type UiTeamMemberPasswordResult = UiTeamMemberMutationResult & { tempPassword: string }

export type DataSyncBadgeState = {
  tone: 'normal' | 'warning'
  label: string
  detail: string
  actionHref: string
  actionLabel: string
}

export type UiModuleTier = 'zero_token' | 'skill'
export type UiModuleScope = 'official' | 'company' | 'private'

export type UiModuleParamProperty = {
  type?: string
  format?: string
  enum?: string[]
  maxLength?: number
  title?: string
  description?: string
}

export type UiModuleParamsSchema = {
  type?: string
  properties?: Record<string, UiModuleParamProperty>
  required?: string[]
  additionalProperties?: boolean
}

export type UiThresholdRule = {
  op: '>=' | '<=' | '>' | '<' | '='
  value: number
  color: 'green' | 'yellow' | 'red'
}

export type UiReportKpiCardConfig = {
  field: string
  title: string
  thresholds?: UiThresholdRule[]
}

type UiReportSectionBase = { title: string; dataset: string }

export type UiReportSection =
  | (UiReportSectionBase & { type: 'kpi'; cards: UiReportKpiCardConfig[] })
  | { type: 'note'; title?: string; text: string }
  | (UiReportSectionBase & { type: 'line' | 'bar'; xField: string; yFields: string[] })
  | (UiReportSectionBase & {
      type: 'table'
      columns?: string[]
      freezeFirstColumn?: boolean
      align?: string
      compact?: boolean
      groupUbDistrictRows?: boolean
    })

export type UiReportLayout = { sections?: UiReportSection[] }

export type UiZeroTokenDatasetResult = {
  columns: string[]
  rows: Record<string, unknown>[]
  rowCount: number
  truncated: boolean
}

export type UiModuleFilterOptions = {
  ok: true
  cities: string[]
  deliveryLines: string[]
  sourceAccounts: string[]
}

export type UiModuleItem = {
  id: string
  title: string
  description?: string
  tier: UiModuleTier
  scope: UiModuleScope
  sql?: string
  queries?: Record<string, string>
  requiredViews?: string[]
  columnLabels?: Record<string, string>
  paramsSchema?: UiModuleParamsSchema
  defaultParams?: Record<string, unknown>
  reportLayout?: UiReportLayout
  skillMd?: string
  requiresOfflineCost?: boolean
  ownerUserId?: number
  creatorUsername?: string
  authorLabel?: string
  runCount: number
  savedTokenRuns: number
}

export type UiEmployeePrivateShell = {
  id: string
  title: string
  description?: string
  tier: UiModuleTier
  ownerUserId?: number
  creatorUsername?: string
  runCount: number
  savedTokenRuns: number
}

export type UiSuperadminGlobalItem = {
  id: string
  title: string
  tier: UiModuleTier
  sourceScope: 'company' | 'private'
  sourceTenantSlug: string
  sourceTenantName: string
  ownerUserId?: number
  runCount: number
  savedTokenRuns: number
}

export type UiUbDistrictGroup = {
  districtName: string
  business: string
  summary: Record<string, unknown> | null
  stations: Record<string, unknown>[]
}

export type UiZeroTokenRunResult = {
  moduleId: string
  title: string
  llmCalls: number
  tokensUsed: number
  rowCount: number
  grouping: 'ub_district_expandable' | 'flat_station'
  groups: UiUbDistrictGroup[]
  rows: Record<string, unknown>[]
  offlineCostNotice: string | null
  datasets?: Record<string, UiZeroTokenDatasetResult>
  columnLabels?: Record<string, string>
}

export type UiBossPromotionPreview = {
  targetUserId: number
  moduleId: string
  title: string
  tier: UiModuleTier
  description?: string
  sql?: string
  skillMd?: string
  previewDigest: string
}

export type UiBossPromoteConfirmPayload = {
  targetUserId: number
  moduleId: string
  reviewConfirmed: true
  expectedPreviewDigest: string
}

export type UiDingTalkConnectionState = 'connected' | 'not_bound' | 'expired' | 'unavailable'

export type UiDingTalkCapabilityId = 'contact' | 'im' | 'todo' | 'oa' | 'drive'

export type UiDingTalkCapability = {
  id: UiDingTalkCapabilityId
  label: string
  ready: boolean
  hint: string
}

export type UiDingTalkConnectionStatus = {
  status: UiDingTalkConnectionState
  accountName: string | null
  orgName: string | null
  checkedAt: string
  message: string | null
  capabilities: UiDingTalkCapability[]
}

export type UiDingTalkDeviceBindChallenge = {
  verificationUrl: string
  userCode: string | null
  expiresInSeconds: number
}

export type UiDingTalkQuotaStatus = {
  month?: string
  used?: number
  monthlyLimit?: number
  limit?: number
  remaining?: number
  bossReserved?: number
  bossReserve?: number
  employeePollingPaused?: boolean
  employeeQuotaPaused?: boolean
  watermarkLevel?: 'normal' | 'warn_70' | 'breaker_90' | 'exhausted_100'
  status?: string
}

export type CronTaskMode = 'zero_token' | 'dws_poll'
export type CronFrequency = 'daily' | 'workday' | 'interval'

export type SchedulePreset = {
  mode: CronTaskMode
  frequency: CronFrequency
  /** HH:mm for daily/workday report schedules */
  time: string
  /** Interval in minutes for DingTalk sync or interval reports */
  intervalMinutes: number
}

export type ManagedCronRunRecord = {
  id: string
  ranAt: string
  ok: boolean
  summary: string
  broadcastSummary?: string
  reportModuleId?: string
  reportScope?: UiModuleScope
  reportTitle?: string
  runResult?: UiZeroTokenRunResult
}

export type ManagedCronJob = {
  id: string
  name: string
  mode: CronTaskMode
  cronExpr: string
  preset: SchedulePreset
  moduleId?: string
  moduleScope?: UiModuleScope
  moduleTitle: string
  broadcastChannelIds?: string[]
  enabled: boolean
  lastStatus: 'idle' | 'ok' | 'error'
  runs: ManagedCronRunRecord[]
}

export type UiBroadcastChannelSummary = {
  id: string
  name: string
  remark: string
  enabled: boolean
  webhookMasked: string
  hasSecret: boolean
  createdAt: string
  updatedAt: string
  lastSentAt: string | null
  lastStatus: 'idle' | 'ok' | 'error'
  lastError: string | null
}

export type UiBroadcastAuditLogEntry = {
  id: string
  sentAt: string
  source: 'cron' | 'manual' | 'test'
  triggerLabel: string
  channelId: string
  channelName: string
  ok: boolean
  errorMessage: string | null
}

export type UiBroadcastSendOutcome = {
  ok: boolean
  channelId: string
  channelName: string
  sentAt: string
  message: string
  errorCode?: string
}

export type UiCronBroadcastChannelResult = {
  channelId: string
  channelName: string
  status: 'sent' | 'failed' | 'skipped'
  message: string
}

export type UiCronBroadcastSummary = {
  attempted: number
  succeeded: number
  failed: number
  skipped: number
  results: UiCronBroadcastChannelResult[]
}
