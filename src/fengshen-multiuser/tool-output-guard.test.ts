import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DailyTokenQuotaGuard } from './concurrency-and-quota'
import {
  LocalAiMeteringProxy,
  type UpstreamForwardFn,
  type UpstreamForwardResponse
} from './local-ai-metering-proxy'
import {
  DEFAULT_MAX_TOOL_OUTPUT_CHARS,
  RENDER_LOOP_GUARD_MARKER,
  REPEATED_FAILURE_LOOP_GUARD_MARKER,
  SKILL_LOOP_GUARD_MARKER,
  sanitizeInferencePayloadToolOutputs,
  sanitizeToolOutputText
} from './tool-output-guard'
import type { FengshenUserContext } from './types'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
})

function makeUser(): FengshenUserContext {
  return {
    tenantId: 'tenant-1',
    tenantSlug: 'demo-co',
    userId: 12,
    username: 'jiuteng',
    role: 'owner',
    roleCodes: ['boss'],
    isBoss: true,
    isSuperAdmin: false,
    scopeMode: 'unrestricted',
    allowedViews: [],
    scopeHash: 'scope-hash'
  }
}

describe('tool-output-guard', () => {
  it('truncates oversized psql/bash tool output keeping head, tail, and LIMIT/aggregation hint', () => {
    const header = 'biz_date | station_name | orders | revenue\n'
    const filler = '2026-12-30 | station_row | 123 | 4567.89\n'.repeat(1200)
    const footer = 'TOTAL_FOOTER_ROW: 49200 rows\n'
    const huge = `${header}${filler}${footer}`
    expect(huge.length).toBeGreaterThan(45_000)

    const res = sanitizeToolOutputText(huge)
    expect(res.truncated).toBe(true)
    expect(res.omittedChars).toBeGreaterThan(30_000)
    expect(res.text.length).toBeLessThan(DEFAULT_MAX_TOOL_OUTPUT_CHARS)
    expect(res.text.startsWith(header)).toBe(true)
    expect(res.text.endsWith(footer.trimStart())).toBe(true)
    expect(res.text).toContain('LIMIT')
    expect(res.text).toContain('GROUP BY')

    // Deterministic and idempotent across turns (preserves prompt cache prefix)
    const secondPass = sanitizeToolOutputText(res.text)
    expect(secondPass.truncated).toBe(false)
    expect(secondPass.text).toBe(res.text)
  })

  it('leaves normal <=10KB tool output untouched', () => {
    const normal = 'station_name | orders\nmeiyuan | 520\n(1 row)\n'
    const res = sanitizeToolOutputText(normal)
    expect(res.truncated).toBe(false)
    expect(res.loopGuardAdded).toBe(false)
    expect(res.text).toBe(normal)
  })

  it('appends non-retryable stop-loop hint for pretty-report-renderer SIGTRAP / read-only failures', () => {
    const sigtrapOut =
      'Running ./render.sh --input /workspace/day.json\n' +
      'BrowserType.launch: Target page, context or browser has been closed\n' +
      '  - [pid=58] <process did exit: exitCode=null, signal=SIGTRAP>'
    const res = sanitizeToolOutputText(sigtrapOut)
    expect(res.loopGuardAdded).toBe(true)
    expect(res.text).toContain(RENDER_LOOP_GUARD_MARKER)
    expect(res.text).toContain('严禁再次执行 render.sh')

    // Read-only output dir failure also triggers non-retryable hint
    const roOut =
      '{"ok": false, "error": "[Errno 30] Read-only file system: \'pretty-report-output\'"}'
    const resRo = sanitizeToolOutputText(roOut)
    expect(resRo.loopGuardAdded).toBe(true)
    expect(resRo.text).toContain(RENDER_LOOP_GUARD_MARKER)

    // Idempotent on subsequent turns
    const again = sanitizeToolOutputText(res.text)
    expect(again.loopGuardAdded).toBe(false)
    expect(again.text).toBe(res.text)
  })

  it('appends non-retryable stop-loop hint for shared skill ripgrep execution failures', () => {
    const res = sanitizeToolOutputText('Error: ripgrep execution failed')
    expect(res.loopGuardAdded).toBe(true)
    expect(res.text).toContain(SKILL_LOOP_GUARD_MARKER)
    expect(res.text).not.toContain(RENDER_LOOP_GUARD_MARKER)

    // Real `skill` tool execution failing with ripgrep error must still trigger skill hint
    const resFromSkillTool = sanitizeToolOutputText('Error: ripgrep execution failed', {
      toolName: 'skill'
    })
    expect(resFromSkillTool.loopGuardAdded).toBe(true)
    expect(resFromSkillTool.text).toContain(SKILL_LOOP_GUARD_MARKER)
  })

  it('never triggers render or skill loop guard on <skill_content> docs or read-only doc tools', () => {
    const skillDoc =
      '<skill_content name="pretty-report-renderer">\n' +
      '# Skill: pretty-report-renderer\n' +
      'Call `./render.sh --input recap.json` once.\n' +
      'If JSON contains `"ok": false` / `"retryable": false` ' +
      '(`"fallback_action": "stop_and_reply_text"`), stop retrying.\n' +
      'Also mentions ripgrep execution failed in troubleshooting.\n' +
      '</skill_content>'

    const directRes = sanitizeToolOutputText(skillDoc)
    expect(directRes.loopGuardAdded).toBe(false)
    expect(directRes.text).toBe(skillDoc)
    expect(directRes.text).not.toContain(RENDER_LOOP_GUARD_MARKER)
    expect(directRes.text).not.toContain(SKILL_LOOP_GUARD_MARKER)

    // Chat Completions: skill tool doc must not trigger guard, while real bash render.sh failure must
    const realRenderFailJson =
      '{"ok": false, "error_code": "chromium_crash", "retryable": false, ' +
      '"fallback_action": "stop_and_reply_text", "script": "render.sh"}'
    const chatMessages = [
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_skill_1', type: 'function', function: { name: 'skill', arguments: '{}' } },
          { id: 'call_read_1', type: 'function', function: { name: 'read', arguments: '{}' } },
          { id: 'call_bash_1', type: 'function', function: { name: 'bash', arguments: '{}' } }
        ]
      },
      { role: 'tool', tool_call_id: 'call_skill_1', content: skillDoc },
      {
        role: 'tool',
        tool_call_id: 'call_read_1',
        content: 'SKILL.md excerpt: render.sh returns {"ok": false, "retryable": false}'
      },
      { role: 'tool', tool_call_id: 'call_bash_1', content: realRenderFailJson }
    ]
    const chatPayload: Record<string, unknown> = {
      model: 'guanlan-pro',
      messages: chatMessages
    }
    const chatSummary = sanitizeInferencePayloadToolOutputs(chatPayload)
    expect(chatSummary).toEqual({ mutated: true, truncatedCount: 0, loopGuardHintsAdded: 1 })
    expect(chatMessages[1].content).toBe(skillDoc)
    expect(chatMessages[1].content).not.toContain(RENDER_LOOP_GUARD_MARKER)
    expect(chatMessages[2].content).not.toContain(RENDER_LOOP_GUARD_MARKER)
    expect(chatMessages[3].content).toContain(RENDER_LOOP_GUARD_MARKER)

    // Responses API: skill/read function_call_output skipped, real bash SIGTRAP output guarded
    const respInput = [
      { type: 'function_call', call_id: 'fc_skill', name: 'skill', arguments: '{}' },
      { type: 'function_call', call_id: 'fc_bash', name: 'bash', arguments: '{}' },
      { type: 'function_call_output', call_id: 'fc_skill', output: skillDoc },
      {
        type: 'function_call_output',
        call_id: 'fc_bash',
        output: './render.sh failed: signal=SIGTRAP'
      }
    ]
    const respPayload: Record<string, unknown> = {
      model: 'guanlan-ultra',
      input: respInput
    }
    const respSummary = sanitizeInferencePayloadToolOutputs(respPayload)
    expect(respSummary).toEqual({ mutated: true, truncatedCount: 0, loopGuardHintsAdded: 1 })
    expect(respInput[2].output).toBe(skillDoc)
    expect(String(respInput[2].output)).not.toContain(RENDER_LOOP_GUARD_MARKER)
    expect(String(respInput[3].output)).toContain(RENDER_LOOP_GUARD_MARKER)
  })

  it('sanitizes Chat Completions messages and Responses API function_call_output without touching normal user/assistant prose', () => {
    const hugeRow = 'col1|col2|col3|col4|col5|col6|col7|col8|col9|col10\n'.repeat(350)
    const chatPayload: Record<string, unknown> = {
      model: 'guanlan-simple',
      messages: [
        { role: 'user', content: hugeRow },
        { role: 'assistant', content: hugeRow },
        { role: 'tool', tool_call_id: 'call_1', content: hugeRow },
        { role: 'tool', tool_call_id: 'call_2', content: 'ripgrep execution failed' }
      ]
    }
    const chatSummary = sanitizeInferencePayloadToolOutputs(chatPayload)
    expect(chatSummary).toEqual({ mutated: true, truncatedCount: 1, loopGuardHintsAdded: 1 })
    const msgs = chatPayload.messages as { role: string; content: string }[]
    expect(msgs[0].content).toBe(hugeRow)
    expect(msgs[1].content).toBe(hugeRow)
    expect(msgs[2].content.length).toBeLessThan(DEFAULT_MAX_TOOL_OUTPUT_CHARS)
    expect(msgs[2].content).toContain('LIMIT')
    expect(msgs[3].content).toContain(SKILL_LOOP_GUARD_MARKER)

    const respPayload: Record<string, unknown> = {
      model: 'guanlan-ultra',
      input: [
        { role: 'user', content: hugeRow },
        { type: 'function_call_output', call_id: 'fc_1', output: hugeRow },
        {
          type: 'function_call_output',
          call_id: 'fc_2',
          output: '{"ok": false, "retryable": false, "fallback_action": "stop_and_reply_text"}'
        }
      ]
    }
    const respSummary = sanitizeInferencePayloadToolOutputs(respPayload)
    expect(respSummary).toEqual({ mutated: true, truncatedCount: 1, loopGuardHintsAdded: 1 })
    const inputs = respPayload.input as Record<string, unknown>[]
    expect(inputs[0].content).toBe(hugeRow)
    expect(String(inputs[1].output).length).toBeLessThan(DEFAULT_MAX_TOOL_OUTPUT_CHARS)
    expect(String(inputs[2].output)).toContain(RENDER_LOOP_GUARD_MARKER)
  })

  it('keeps all regex literals in tool-output-guard.ts strictly pure ASCII', () => {
    const src = readFileSync(join(__dirname, 'tool-output-guard.ts'), 'utf8')
    const regexLines = src.split(/\r?\n/).filter((line) => /^\s*\/.*\/[gimsuy]*\s*$/.test(line))
    expect(regexLines.length).toBeGreaterThan(0)
    for (const line of regexLines) {
      for (let i = 0; i < line.length; i += 1) {
        expect(line.charCodeAt(i)).toBeLessThan(128)
      }
    }
  })

  it('wires tool output truncation and loop guard end-to-end inside LocalAiMeteringProxy', async () => {
    const root = mkdtempSync(join(tmpdir(), 'orca-tool-guard-'))
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))
    const forwardedBodies: Record<string, unknown>[] = []
    const forward: UpstreamForwardFn = async (args) => {
      forwardedBodies.push(JSON.parse(args.body.toString('utf8')) as Record<string, unknown>)
      const resp: UpstreamForwardResponse = {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: Buffer.from(JSON.stringify({ id: 'ok', choices: [], usage: { total_tokens: 12 } }))
      }
      return resp
    }
    const proxy = new LocalAiMeteringProxy({
      tenantAiKey: 'sk-master-test',
      upstreamBaseUrl: 'http://127.0.0.1:3010/v1',
      quotaGuard: new DailyTokenQuotaGuard(root, 5_000_000),
      upstreamForward: forward
    })
    const started = await proxy.start({ port: 0 })
    cleanups.push(() => proxy.stop())
    const user = makeUser()
    const { token } = proxy.mintUserToken(user)
    const hugePsql = `HEADER_LINE\n${'row_payload_value_1234567890\n'.repeat(800)}TAIL_LINE\n`

    const resp = await fetch(`${started.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'guanlan-simple',
        stream: false,
        messages: [
          { role: 'user', content: '查昨日盈亏并出图' },
          { role: 'tool', tool_call_id: 'c1', content: hugePsql },
          {
            role: 'tool',
            tool_call_id: 'c2',
            content: './render.sh failed: signal=SIGTRAP'
          }
        ]
      })
    })
    expect(resp.status).toBe(200)
    expect(forwardedBodies).toHaveLength(1)
    const sentMessages = forwardedBodies[0].messages as { role: string; content: string }[]
    expect(sentMessages[1].content.length).toBeLessThan(DEFAULT_MAX_TOOL_OUTPUT_CHARS)
    expect(sentMessages[1].content).toContain('HEADER_LINE')
    expect(sentMessages[1].content).toContain('TAIL_LINE')
    expect(sentMessages[1].content).toContain('LIMIT')
    expect(sentMessages[2].content).toContain(RENDER_LOOP_GUARD_MARKER)
  })

  it('guards 3 consecutive identical tool errors or retries without capping distinct deep-dive steps', () => {
    // 12 distinct SQL queries must pass with zero loop guard hints.
    const deepDiveMessages: Record<string, unknown>[] = [{ role: 'user', content: '全面经营诊断' }]
    for (let i = 1; i <= 12; i += 1) {
      deepDiveMessages.push({
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: `deep_${i}`,
            type: 'function',
            function: { name: 'bash', arguments: JSON.stringify({ command: `psql -c "SELECT ${i}"` }) }
          }
        ]
      })
      deepDiveMessages.push({
        role: 'tool',
        tool_call_id: `deep_${i}`,
        content: `row_count=${i * 10}`
      })
    }
    expect(sanitizeInferencePayloadToolOutputs({ messages: deepDiveMessages })).toEqual({
      mutated: false,
      truncatedCount: 0,
      loopGuardHintsAdded: 0
    })

    // 3 consecutive identical errors (even with slightly tweaked SQL text) trigger the hint once.
    const retryMessages: Record<string, unknown>[] = [
      { role: 'user', content: '查某张表' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'e1', type: 'function', function: { name: 'bash', arguments: '{"command":"SELECT * FROM missing_a"}' } },
          { id: 'e2', type: 'function', function: { name: 'bash', arguments: '{"command":"SELECT * FROM missing_b"}' } },
          { id: 'e3', type: 'function', function: { name: 'bash', arguments: '{"command":"SELECT * FROM missing_c"}' } }
        ]
      },
      { role: 'tool', tool_call_id: 'e1', content: 'ERROR: permission denied for view secret_x' },
      { role: 'tool', tool_call_id: 'e2', content: 'ERROR: permission denied for view secret_x' },
      { role: 'tool', tool_call_id: 'e3', content: 'ERROR: permission denied for view secret_x' }
    ]
    expect(sanitizeInferencePayloadToolOutputs({ messages: retryMessages })).toEqual({
      mutated: true,
      truncatedCount: 0,
      loopGuardHintsAdded: 1
    })
    expect(String(retryMessages[2].content)).not.toContain(REPEATED_FAILURE_LOOP_GUARD_MARKER)
    expect(String(retryMessages[3].content)).not.toContain(REPEATED_FAILURE_LOOP_GUARD_MARKER)
    expect(String(retryMessages[4].content)).toContain(REPEATED_FAILURE_LOOP_GUARD_MARKER)

    // Idempotent on subsequent request replay.
    expect(sanitizeInferencePayloadToolOutputs({ messages: retryMessages })).toEqual({
      mutated: false,
      truncatedCount: 0,
      loopGuardHintsAdded: 0
    })

    // Responses API: 3 identical command+output retries in a row trigger the hint on the latest item only.
    const respInput: Record<string, unknown>[] = [
      { role: 'user', content: '排查导出' },
      { type: 'function_call', call_id: 'r1', name: 'bash', arguments: '{"command":"cat missing.csv"}' },
      { type: 'function_call_output', call_id: 'r1', output: 'empty output' },
      { type: 'function_call', call_id: 'r2', name: 'bash', arguments: '{"command":"cat missing.csv"}' },
      { type: 'function_call_output', call_id: 'r2', output: 'empty output' },
      { type: 'function_call', call_id: 'r3', name: 'bash', arguments: '{"command":"cat missing.csv"}' },
      { type: 'function_call_output', call_id: 'r3', output: 'empty output' }
    ]
    expect(sanitizeInferencePayloadToolOutputs({ input: respInput })).toEqual({
      mutated: true,
      truncatedCount: 0,
      loopGuardHintsAdded: 1
    })
    expect(String(respInput[2].output)).not.toContain(REPEATED_FAILURE_LOOP_GUARD_MARKER)
    expect(String(respInput[4].output)).not.toContain(REPEATED_FAILURE_LOOP_GUARD_MARKER)
    expect(String(respInput[6].output)).toContain(REPEATED_FAILURE_LOOP_GUARD_MARKER)
  })
})
