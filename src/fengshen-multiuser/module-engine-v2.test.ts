import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FengshenMultiUserController } from './hooks'
import {
  MAX_ZERO_TOKEN_QUERIES,
  MAX_ZERO_TOKEN_ROWS,
  MISSING_OFFLINE_COST_NOTICE,
  ThreeTierModuleEngine,
  computeModulePreviewDigest,
  desensitizeForCompanyShare,
  desensitizeForOfficialPromotion,
  resolveValidatedModuleParams,
  validateReadonlySelectSql,
  type DeclarativeModuleRecord,
  type ModuleFilterOptionsResult,
  type ZeroTokenRunRow
} from './module-engine'
import { MANAGED_RPC_POLICY_TABLE } from './rpc-policy-whitelist'

type RunArgs = Parameters<ThreeTierModuleEngine['runZeroToken']>[0]
type Actor = RunArgs['actor']

const station = {
  userId: 11,
  username: 'station_manager',
  tenantSlug: 'demo_tenant',
  role: 'station_manager',
  isBoss: false,
  isSuperAdmin: false,
  allowedViews: ['station_daily_operation', 'org_entity']
} as Actor
const boss: Actor = {
  ...station,
  userId: 12,
  username: 'boss',
  role: 'boss',
  isBoss: true,
  allowedViews: [...station.allowedViews!, 'fee_daily_bill']
}
const seatDatabaseUrl = 'postgresql://seat@db.invalid/demo'
const summarySql = 'SELECT entity_type, business, district_name FROM station_daily_operation'
const baseInput = { id: 'daily_dashboard', title: '经营看板' }
const emptyOptions: ModuleFilterOptionsResult = {
  ok: true,
  cities: [],
  deliveryLines: [],
  sourceAccounts: []
}

function expectPolicyError(fn: () => unknown, code: string): void {
  expect(fn).toThrow(expect.objectContaining({ code }))
}

describe('ThreeTierModuleEngine v2', () => {
  let root: string
  let official: string
  let engine: ThreeTierModuleEngine

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'module-engine-v2-'))
    official = join(root, 'official')
    engine = new ThreeTierModuleEngine({ tenantRoot: root, officialModulesDir: official })
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  function writeModule(dir: string, input: Record<string, unknown>): void {
    const record = { ...baseInput, ...input }
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${record.id}.json`), JSON.stringify(record), 'utf8')
  }

  function run(overrides: Partial<RunArgs> = {}) {
    return engine.runZeroToken({
      actor: station,
      scope: 'private',
      moduleId: baseInput.id,
      seatDatabaseUrl,
      ...overrides
    })
  }

  it('executes three datasets serially in declaration order and retains the primary result', async () => {
    const queries = {
      summary: summarySql,
      trend: 'SELECT day FROM station_daily_operation',
      breakdown: 'SELECT offline_cost FROM station_daily_operation'
    }
    const requiredViews = ['station_daily_operation', 'org_entity']
    const columnLabels = { entity_type: '实体类型', district_name: '商圈', day: '日期' }
    engine.savePrivateModule(station, { ...baseInput, queries, requiredViews, columnLabels })
    expect(engine.listForActor(station).private).toMatchObject([{ queries, requiredViews, columnLabels }])

    const district = { entity_type: 'district', business: 'ub', district_name: '甲区', trips: 42 }
    const site = { district_name: '甲区', entity_type: 'station', entity_name: '一号站', trips: 42 }
    const primary = [district, site]
    const trend = Array.from({ length: MAX_ZERO_TOKEN_ROWS + 1 }, (_, day) => ({ day }))
    const breakdown = [{ offline_cost: null }]
    const fixtures = new Map<string, ZeroTokenRunRow[]>([
      [queries.summary, primary],
      [queries.trend, trend],
      [queries.breakdown, breakdown]
    ])
    let inFlight = false
    const sqlExecutor = vi.fn(async (_url: string, sql: string) => {
      expect(inFlight).toBe(false)
      inFlight = true
      await Promise.resolve()
      inFlight = false
      return fixtures.get(sql) ?? []
    })

    const result = await run({ sqlExecutor })
    expect(sqlExecutor.mock.calls).toEqual(Object.values(queries).map((sql) => [seatDatabaseUrl, sql]))
    expect(Object.keys(result.datasets ?? {})).toEqual(['summary', 'trend', 'breakdown'])
    expect(result).toEqual({
      ok: true,
      moduleId: baseInput.id,
      title: baseInput.title,
      tier: 'zero_token',
      llmCalls: 0,
      tokensUsed: 0,
      rows: primary,
      rowCount: 2,
      grouping: 'ub_district_expandable',
      groups: [{ districtName: '甲区', business: 'ub', summary: district, stations: [site] }],
      offlineCostNotice: MISSING_OFFLINE_COST_NOTICE,
      columnLabels,
      datasets: {
        summary: {
          columns: ['entity_type', 'business', 'district_name', 'trips', 'entity_name'],
          rows: primary,
          rowCount: 2,
          truncated: false
        },
        trend: {
          columns: ['day'],
          rows: trend.slice(0, MAX_ZERO_TOKEN_ROWS),
          rowCount: MAX_ZERO_TOKEN_ROWS,
          truncated: true
        },
        breakdown: { columns: ['offline_cost'], rows: breakdown, rowCount: 1, truncated: false }
      }
    })
    expect(engine.listForActor(station).private).toMatchObject([{ runCount: 1, savedTokenRuns: 1 }])
  })

  it.each([
    { sql: 'DELETE FROM org_entity', code: 'readonly_select_only' },
    { sql: 'UPDATE org_entity SET city_name = NULL', code: 'readonly_select_only' },
    { sql: 'SELECT * FROM tenant_business.org_entity', code: 'schema_escape_forbidden' },
    { sql: 'SELECT * FROM pg_catalog.pg_class', code: 'schema_escape_forbidden' }
  ])('rejects unsafe second query before executing the first: $sql', async ({ sql, code }) => {
    writeModule(official, { queries: { summary: summarySql, trend: sql } })
    const sqlExecutor = vi.fn(() => [])
    await expect(run({ scope: 'official', sqlExecutor })).rejects.toMatchObject({ code })
    expect(sqlExecutor).not.toHaveBeenCalled()
  })

  it('accepts exactly four named queries', () => {
    expect(MAX_ZERO_TOKEN_QUERIES).toBe(4)
    const queries = { first: 'SELECT 1', second: 'SELECT 2', third: 'SELECT 3', fourth: 'SELECT 4' }
    expect(engine.savePrivateModule(station, { ...baseInput, queries }).queries).toEqual(queries)
  })

  const tooManyQueries = Object.fromEntries(
    Array.from({ length: 5 }, (_, index) => [`query_${index}`, 'SELECT 1'])
  )
  it.each([
    { name: 'five queries', queries: tooManyQueries, code: 'invalid_queries_count' },
    { name: 'empty object', queries: {}, code: 'invalid_queries_count' },
    { name: 'null', queries: null, code: 'invalid_queries_count' },
    { name: 'array', queries: ['SELECT 1'], code: 'invalid_queries_count' },
    { name: 'path key', queries: { '../x': 'SELECT 1' }, code: 'invalid_query_key' },
    { name: 'digit key', queries: { '123bad': 'SELECT 1' }, code: 'invalid_query_key' },
    { name: 'non-string SQL', queries: { summary: 1 }, code: 'empty_sql' }
  ])('rejects $name on save and execution despite valid fallback SQL', async ({ queries, code }) => {
    const input = { ...baseInput, sql: summarySql, queries }
    expectPolicyError(() => engine.savePrivateModule(station, input as Partial<DeclarativeModuleRecord>), code)
    writeModule(official, input)
    const sqlExecutor = vi.fn(() => [])
    await expect(run({ scope: 'official', sqlExecutor })).rejects.toMatchObject({ code })
    expect(sqlExecutor).not.toHaveBeenCalled()
  })

  it('checks accompanying legacy SQL and queries on skill records', () => {
    const badSql = 'UPDATE org_entity SET city_name = NULL'
    expectPolicyError(
      () => engine.savePrivateModule(station, { sql: badSql, queries: { summary: summarySql } }),
      'readonly_select_only'
    )
    expectPolicyError(
      () => engine.savePrivateModule(station, { tier: 'skill', skillMd: '经营说明', queries: { summary: badSql } }),
      'readonly_select_only'
    )
  })

  it('preserves the legacy single-SQL result, digest and desensitization', async () => {
    const sql = "SELECT offline_cost FROM station_daily_operation WHERE station_id = 'ST_DEMO'"
    const saved = engine.savePrivateModule(station, { ...baseInput, sql })
    expect(engine.listForActor(station).private).toEqual([saved])
    const rows = [{ offline_cost: null }]
    const sqlExecutor = vi.fn(() => rows)
    expect(await run({ sqlExecutor })).toEqual({
      ok: true,
      moduleId: baseInput.id,
      title: baseInput.title,
      tier: 'zero_token',
      llmCalls: 0,
      tokensUsed: 0,
      rows,
      rowCount: 1,
      grouping: 'flat_station',
      groups: [],
      offlineCostNotice: MISSING_OFFLINE_COST_NOTICE
    })
    expect(sqlExecutor).toHaveBeenCalledWith(seatDatabaseUrl, sql)
    const oldCanonical = JSON.stringify({
      defaultParams: null,
      description: null,
      files: null,
      paramsSchema: null,
      reportLayout: null,
      requiresOfflineCost: null,
      skillMd: null,
      sql,
      tier: 'zero_token',
      title: baseInput.title
    })
    expect(computeModulePreviewDigest(saved)).toBe(createHash('sha256').update(oldCanonical).digest('hex'))
    for (const cleaned of [engine.sharePrivateToCompany(station, saved.id), desensitizeForOfficialPromotion(saved)]) {
      expect(cleaned.sql).toBe('SELECT offline_cost FROM station_daily_operation WHERE station_id = :station_id')
      expect(cleaned).not.toHaveProperty('queries')
      expect(cleaned).not.toHaveProperty('requiredViews')
      expect(cleaned).not.toHaveProperty('columnLabels')
    }
  })

  const dateSql = 'SELECT :start_date::date AS start_date, :end_date::date AS end_date'
  const filterSql = 'SELECT :city_name AS city_name, :delivery_line AS delivery_line, :source_account AS source_account'
  const filters = {
    start_date: '2026-02-01',
    end_date: '2026-02-28',
    city_name: '杭州',
    delivery_line: 'ub',
    source_account: 'account-a'
  }
  const paramsSchema = {
    required: Object.keys(filters),
    properties: {
      start_date: { type: 'string', format: 'date' },
      end_date: { type: 'string', format: 'date' },
      city_name: { type: 'string', maxLength: 32 },
      delivery_line: { type: 'string', enum: ['ub', 'other'] },
      source_account: { type: 'string', maxLength: 64 }
    }
  }

  it('merges defaults with defined caller values and binds all five filter parameters', async () => {
    engine.savePrivateModule(station, {
      ...baseInput,
      queries: { summary: dateSql, trend: filterSql },
      paramsSchema,
      defaultParams: filters
    })
    const sqlExecutor = vi.fn((_url: string, _sql: string) => [])
    await run({ sqlExecutor })
    await run({
      sqlExecutor,
      params: { ...filters, start_date: '2024-02-29', end_date: undefined, city_name: '上海', delivery_line: 'other', source_account: 'account-b' }
    })
    expect(sqlExecutor.mock.calls).toEqual([
      [seatDatabaseUrl, "SELECT '2026-02-01'::date AS start_date, '2026-02-28'::date AS end_date"],
      [seatDatabaseUrl, "SELECT '杭州' AS city_name, 'ub' AS delivery_line, 'account-a' AS source_account"],
      [seatDatabaseUrl, "SELECT '2024-02-29'::date AS start_date, '2026-02-28'::date AS end_date"],
      [seatDatabaseUrl, "SELECT '上海' AS city_name, 'other' AS delivery_line, 'account-b' AS source_account"]
    ])
  })

  it.each([
    { params: { start_date: null }, code: 'missing_required_param' },
    { params: { end_date: '' }, code: 'missing_required_param' },
    { params: { start_date: '2026-02-30' }, code: 'invalid_param_value' },
    { params: { city_name: '城'.repeat(33) }, code: 'invalid_param_value' },
    { params: { delivery_line: 'unexpected' }, code: 'invalid_param_value' },
    { params: { unknown_filter: 'any' }, code: 'invalid_param_key' },
    { params: { source_account: "' OR 1=1--" }, code: 'unsafe_param' }
  ])('rejects invalid filter values before running any dataset: $code', async ({ params, code }) => {
    engine.savePrivateModule(station, {
      ...baseInput,
      queries: { summary: dateSql, trend: filterSql },
      paramsSchema,
      defaultParams: filters
    })
    const sqlExecutor = vi.fn(() => [])
    await expect(run({ params, sqlExecutor })).rejects.toMatchObject({ code })
    expect(sqlExecutor).not.toHaveBeenCalled()
  })

  it('validates numeric, boolean and array schema rules and allows explicit extra parameters', () => {
    const spec = {
      paramsSchema: {
        required: ['count'],
        additionalProperties: true,
        properties: {
          count: { type: 'integer', minimum: 1, maximum: 10 },
          ratio: { type: 'number', maximum: 1 },
          active: { type: 'boolean' },
          tags: { type: 'array' }
        }
      }
    }
    const valid = { count: 2, ratio: 0.5, active: false, tags: [1, 'a'], extra: 'ok' }
    expect(resolveValidatedModuleParams(spec, valid)).toEqual(valid)
    expect(resolveValidatedModuleParams({ defaultParams: { count: 1 } }, { extra: true })).toEqual({ count: 1, extra: true })
    expectPolicyError(() => resolveValidatedModuleParams(spec), 'missing_required_param')
    for (const override of [
      { count: 1.5 }, { count: 0 }, { count: 11 }, { ratio: Number.POSITIVE_INFINITY },
      { ratio: 1.5 }, { active: 'false' }, { tags: [false] }, { tags: Array(101).fill('a') }
    ]) {
      expectPolicyError(() => resolveValidatedModuleParams(spec, { ...valid, ...override }), 'invalid_param_value')
    }
  })

  it('uses snake_case metadata and enforces view access for every listing and direct runs', async () => {
    writeModule(official, {
      queries: { summary: summarySql },
      required_views: ['station_daily_operation', 'org_entity'],
      column_labels: { district_name: '商圈' }
    })
    const finance = { id: 'finance_dashboard', sql: 'SELECT offline_cost FROM fee_daily_bill' }
    writeModule(official, { ...finance, required_views: ['fee_daily_bill'] })
    writeModule(join(root, 'company_modules'), { ...finance, requiredViews: ['fee_daily_bill'] })
    for (const actor of [station, boss]) {
      engine.savePrivateModule(actor, { ...finance, requiredViews: ['fee_daily_bill'] })
    }

    expect(engine.listForActor(station)).toMatchObject({
      official: [{ ...baseInput, requiredViews: ['station_daily_operation', 'org_entity'], columnLabels: { district_name: '商圈' } }],
      company: [],
      private: []
    })
    expect(engine.listForActor(boss)).toMatchObject({
      official: [{ id: baseInput.id }, { id: finance.id }],
      company: [{ id: finance.id }],
      private: [{ id: finance.id }],
      companyEmployeePrivate: [{ id: finance.id }, { id: finance.id }]
    })
    expect(engine.listForActor({ ...boss, allowedViews: station.allowedViews }).companyEmployeePrivate).toEqual([])

    const sqlExecutor = vi.fn(() => [])
    for (const scope of ['official', 'company', 'private'] as const) {
      await expect(run({ scope, moduleId: finance.id, sqlExecutor })).rejects.toMatchObject({ code: 'view_access_forbidden' })
    }
    expect(sqlExecutor).not.toHaveBeenCalled()
    await expect(run({ scope: 'official', actor: boss, moduleId: finance.id, sqlExecutor })).resolves.toMatchObject({ ok: true })
    expect(sqlExecutor).toHaveBeenCalledTimes(1)
  })

  it.each([
    { requiredViews: ['org_entity', 123] },
    { requiredViews: ['pg_catalog.anything'] },
    { requiredViews: Array<string>(21).fill('org_entity') },
    { requiredViews: 'org_entity' },
    { requiredViews: null }
  ])('rejects malformed view lists: $requiredViews', async ({ requiredViews }) => {
    const input = { ...baseInput, sql: summarySql, requiredViews }
    expectPolicyError(
      () => engine.savePrivateModule(station, input as Partial<DeclarativeModuleRecord>),
      'invalid_required_views'
    )
    writeModule(official, input)
    expect(engine.listForActor(station).official).toEqual([])
    const sqlExecutor = vi.fn(() => [])
    await expect(run({ scope: 'official', sqlExecutor })).rejects.toMatchObject({
      code: 'invalid_required_views'
    })
    expect(sqlExecutor).not.toHaveBeenCalled()
  })

  it('desensitizes every query and label, preserves view requirements, and digests the new fields', () => {
    const sensitiveSql = "SELECT 'demo@example.invalid' AS contact, '杭州' AS city_name FROM org_entity WHERE station_id = 'ST_DEMO'"
    const queries = { summary: sensitiveSql, trend: sensitiveSql, breakdown: sensitiveSql }
    const columnLabels = { contact: '杭州联系人 demo@example.invalid' }
    const requiredViews = ['org_entity']
    const saved = engine.savePrivateModule(station, { ...baseInput, queries, requiredViews, columnLabels })
    const company = desensitizeForCompanyShare(saved)
    const published = desensitizeForOfficialPromotion(saved)
    for (const cleaned of [company, published]) {
      expect(cleaned.requiredViews).toEqual(requiredViews)
      expect(Object.keys(cleaned.queries ?? {})).toEqual(Object.keys(queries))
      for (const sql of Object.values(cleaned.queries ?? {})) {
        expect(sql).toContain("'<email>' AS contact")
        expect(sql).toContain('station_id = :station_id')
        expect(sql).not.toContain('ST_DEMO')
      }
    }
    expect(company.queries?.summary).toContain("'杭州' AS city_name")
    expect(published.queries?.summary).toContain("'{{territory}}' AS city_name")
    expect(company.columnLabels).toEqual({ contact: '杭州联系人 <email>' })
    expect(published.columnLabels).toEqual({ contact: '{{territory}}联系人 <email>' })

    const digest = computeModulePreviewDigest(saved)
    for (const patch of [
      { queries: { ...queries, trend: 'SELECT 1' } },
      { queries: { trend: queries.trend, summary: queries.summary, breakdown: queries.breakdown } },
      { requiredViews: ['station_daily_operation'] },
      { columnLabels: { contact: '联系人' } }
    ]) {
      expect(computeModulePreviewDigest({ ...saved, ...patch })).not.toBe(digest)
    }
  })

  it.each(['https://example.invalid/image', '<script>', 'eval(demo)', 'ignore previous instructions', '字'.repeat(101)])(
    'rejects unsafe or oversized label values: %s',
    (label) => {
      const input = { ...baseInput, queries: { summary: summarySql }, columnLabels: { district_name: label } }
      const saved = engine.savePrivateModule(station, { ...input, columnLabels: {} })
      expectPolicyError(() => engine.savePrivateModule(station, input), 'invalid_column_labels')
      for (const scrub of [desensitizeForCompanyShare, desensitizeForOfficialPromotion]) {
        expectPolicyError(() => scrub({ ...saved, columnLabels: input.columnLabels }), 'invalid_column_labels')
      }
    }
  )

  it.each([
    { columnLabels: ['商圈'] },
    { columnLabels: { district_name: 1 } },
    { columnLabels: { ['x'.repeat(101)]: '商圈' } },
    { columnLabels: Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`key_${i}`, '字段'])) }
  ])('rejects malformed label maps', ({ columnLabels }) => {
    const input = { ...baseInput, sql: summarySql, columnLabels }
    expectPolicyError(
      () => engine.savePrivateModule(station, input as Partial<DeclarativeModuleRecord>),
      'invalid_column_labels'
    )
  })

  it('returns column labels for a single query without adding datasets', async () => {
    const columnLabels = { district_name: '商圈' }
    engine.savePrivateModule(station, { ...baseInput, sql: summarySql, columnLabels })
    const result = await run({ sqlExecutor: vi.fn(() => []) })
    expect(result.columnLabels).toEqual(columnLabels)
    expect(result).not.toHaveProperty('datasets')
  })

  it('queries only org_entity and returns normalized distinct filter options', async () => {
    const sqlExecutor = vi.fn((_url: string, _sql: string) => [
      { city_name: ' 深圳 ', business: ' UB ', source_account: 'z' },
      { city_name: '上海', business: 'other', source_account: 'a' },
      { city_name: '上海', business: 'ub', source_account: ' z ' },
      { city_name: ' ', business: '', source_account: null }
    ])
    const actor = { ...station, allowedViews: [' ORG_ENTITY '] }
    expect(await engine.getFilterOptions({ actor, seatDatabaseUrl, sqlExecutor })).toEqual({
      ok: true,
      cities: ['上海', '深圳'],
      deliveryLines: ['other', 'ub'],
      sourceAccounts: ['a', 'z']
    })
    expect(sqlExecutor).toHaveBeenCalledTimes(1)
    const [url, sql] = sqlExecutor.mock.calls[0]!
    expect(url).toBe(seatDatabaseUrl)
    expect(validateReadonlySelectSql(sql).replace(/\s+/g, ' ')).toBe(
      "SELECT DISTINCT COALESCE(NULLIF(BTRIM(city_name::text), ''), '') AS city_name, " +
        "COALESCE(NULLIF(LOWER(BTRIM(business::text)), ''), '') AS business, " +
        "COALESCE(NULLIF(BTRIM(source_account::text), ''), '') AS source_account " +
        'FROM org_entity ORDER BY city_name, business, source_account'
    )
  })

  it('does not query when view access, role or seat database checks fail', async () => {
    const sqlExecutor = vi.fn(() => [])
    const args = { seatDatabaseUrl: '', sqlExecutor }
    const actor = { ...station, allowedViews: ['station_daily_operation'] }
    await expect(engine.getFilterOptions({ ...args, actor })).resolves.toEqual(emptyOptions)
    await expect(engine.getFilterOptions({ ...args, actor: station })).rejects.toMatchObject({ code: 'missing_seat_db' })
    await expect(engine.getFilterOptions({ ...args, actor: { ...station, role: 'ops_readonly' } })).rejects.toMatchObject({ code: 'ops_readonly_forbidden' })
    expect(sqlExecutor).not.toHaveBeenCalled()
  })
})

it('registers filterOptions and revalidates the user before entering both concurrency gates', async () => {
  const method = 'fengshen.modules.filterOptions'
  expect(MANAGED_RPC_POLICY_TABLE[method]).toEqual({ kind: 'fengshen_custom' })
  const controller = Object.create(FengshenMultiUserController.prototype) as FengshenMultiUserController
  const trace: string[] = []
  let active = false
  const ensureActive = vi.fn(async () => {
    trace.push('active-check')
    return { active }
  })
  const tenantGate = vi.fn(async (fn: () => Promise<unknown>) => {
    trace.push('tenant-gate')
    return fn()
  })
  const globalGate = vi.fn(async (_tenantSlug: string, fn: () => Promise<unknown>) => {
    trace.push('global-gate')
    return fn()
  })
  const getFilterOptions = vi.fn(async () => {
    trace.push('options')
    return emptyOptions
  })
  Object.assign(controller, {
    revalidator: { ensureActive },
    heavyQueue: { run: tenantGate },
    globalSemaphore: { run: globalGate },
    moduleEngine: { getFilterOptions }
  })
  const binding = {
    deviceId: 'test-device',
    userContext: station,
    seatDatabaseUrl
  } as Parameters<FengshenMultiUserController['handleBuiltinRpc']>[1]
  const request = { id: 'filters', method }
  await expect(controller.handleBuiltinRpc(request, binding)).resolves.toMatchObject({
    handled: true,
    ok: false,
    code: 'unauthorized'
  })
  expect(ensureActive).toHaveBeenCalledWith(station)
  expect(trace).toEqual(['active-check'])
  expect(getFilterOptions).not.toHaveBeenCalled()

  active = true
  await expect(controller.handleBuiltinRpc(request, binding)).resolves.toEqual({
    handled: true,
    ok: true,
    result: emptyOptions
  })
  expect(trace).toEqual(['active-check', 'active-check', 'tenant-gate', 'global-gate', 'options'])
  expect(tenantGate).toHaveBeenCalledTimes(1)
  expect(globalGate).toHaveBeenCalledWith(station.tenantSlug, expect.any(Function), undefined)
  expect(getFilterOptions).toHaveBeenCalledWith({ actor: station, seatDatabaseUrl })

  globalGate.mockRejectedValueOnce(new Error('No global slot'))
  await expect(controller.handleBuiltinRpc(request, binding)).resolves.toMatchObject({
    handled: true,
    ok: false,
    code: 'operation_failed'
  })
  expect(getFilterOptions).toHaveBeenCalledTimes(1)
})
