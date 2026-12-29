#!/usr/bin/env node
import { request as httpRequest } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ALLOWED_ACTIONS = ['status', 'diagnose', 'unlock_and_retry', 'trigger', 'update_schedule']
const TOOL_ACTIONS = new Map([
  ['guanlan_collection_status', 'status'],
  ['guanlan_collection_diagnose', 'diagnose'],
  ['guanlan_collection_unlock_and_retry', 'unlock_and_retry'],
  ['guanlan_collection_trigger', 'trigger'],
  ['guanlan_collection_update_schedule', 'update_schedule']
])
const UNAVAILABLE_MESSAGE = '暂时无法连接采集网关，请稍后重试。'

function failure(code, message, retryAfterSeconds) {
  return {
    ok: false,
    code,
    message,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {})
  }
}

function invokeCollection(action, params = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const token = (process.env.ORCA_LOCAL_AI_PROXY_TOKEN || '').trim()
    if (!token) {
      rejectPromise(failure('unauthorized', '缺少身份凭证，请在托管会话内使用本工具。'))
      return
    }
    const body = JSON.stringify({ action, params })
    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
      Authorization: `Bearer ${token}`
    }
    const rawUrl = (process.env.ORCA_COLLECTION_BRIDGE_URL || '').trim()
    const socketPath = (process.env.ORCA_COLLECTION_BRIDGE_SOCKET || '').trim()
    let options
    if (!rawUrl && socketPath) {
      options = { socketPath, path: '/v1/collection/invoke', method: 'POST', headers }
    } else {
      let url
      try {
        url = new URL(rawUrl || 'http://127.0.0.1:18082')
      } catch {
        rejectPromise(failure('collection_unavailable', UNAVAILABLE_MESSAGE))
        return
      }
      options = {
        hostname: url.hostname,
        port: url.port || 80,
        path: '/v1/collection/invoke',
        method: 'POST',
        headers
      }
    }
    let settled = false
    const settle = (fn, value) => {
      if (!settled) {
        settled = true
        fn(value)
      }
    }
    const req = httpRequest(options, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('error', () =>
        settle(rejectPromise, failure('collection_unavailable', UNAVAILABLE_MESSAGE))
      )
      res.on('end', () => {
        let payload = null
        try {
          payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {
          payload = null
        }
        if (res.statusCode === 200 && payload && payload.ok === true) {
          settle(resolvePromise, payload)
          return
        }
        const code = typeof payload?.code === 'string' ? payload.code : 'collection_unavailable'
        const message = typeof payload?.message === 'string' ? payload.message : UNAVAILABLE_MESSAGE
        const retryAfterSeconds =
          typeof payload?.retryAfterSeconds === 'number' ? payload.retryAfterSeconds : undefined
        settle(rejectPromise, failure(code, message, retryAfterSeconds))
      })
    })
    req.on('error', () =>
      settle(rejectPromise, failure('collection_unavailable', UNAVAILABLE_MESSAGE))
    )
    req.setTimeout(15_000, () => {
      req.destroy()
      settle(rejectPromise, failure('collection_unavailable', UNAVAILABLE_MESSAGE))
    })
    req.end(body)
  })
}

const ACTION_FLAGS = {
  status: [],
  diagnose: [],
  unlock_and_retry: ['task'],
  trigger: ['task', 'account'],
  update_schedule: ['task', 'account', 'enabled', 'interval', 'times', 'json']
}

function parseFlags(argv) {
  const flags = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) {
      throw failure('invalid_params', '无法识别的参数。')
    }
    const key = arg.slice(2)
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) {
      throw failure('invalid_params', '参数缺少取值。')
    }
    flags[key] = value
    i += 1
  }
  return flags
}

function buildParams(action, flags) {
  for (const key of Object.keys(flags)) {
    if (!ACTION_FLAGS[action].includes(key)) {
      throw failure('invalid_params', '无法识别的参数。')
    }
  }
  const params = {}
  if (flags.task !== undefined) {
    params.taskKey = flags.task
  }
  if (flags.account !== undefined) {
    params.accountId = flags.account
  }
  if (action === 'update_schedule') {
    if (flags.json !== undefined) {
      let extra
      try {
        extra = JSON.parse(flags.json)
      } catch {
        throw failure('invalid_json', '请求参数格式无效。')
      }
      if (!extra || typeof extra !== 'object' || Array.isArray(extra)) {
        throw failure('invalid_json', '请求参数格式无效。')
      }
      Object.assign(params, extra)
    }
    if (flags.enabled !== undefined) {
      if (flags.enabled !== 'true' && flags.enabled !== 'false') {
        throw failure('invalid_params', 'enabled 仅支持 true 或 false。')
      }
      params.enabled = flags.enabled === 'true'
    }
    if (flags.interval !== undefined) {
      const interval = Number(flags.interval)
      if (!Number.isInteger(interval) || interval <= 0) {
        throw failure('invalid_params', 'interval 必须为正整数分钟。')
      }
      params.intervalMinutes = interval
    }
    if (flags.times !== undefined) {
      params.scheduledTimes = flags.times
        .split(',')
        .map((time) => time.trim())
        .filter(Boolean)
    }
    const taskKey = params.taskKey ?? params.task_key
    if (typeof taskKey !== 'string' || taskKey.length === 0) {
      throw failure('invalid_task_key', '请使用 --task 指定采集任务。')
    }
  }
  return params
}

function writeJsonLine(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`)
}

async function runCli(argv) {
  const action = argv[0]
  if (!ALLOWED_ACTIONS.includes(action)) {
    writeJsonLine(failure('forbidden_collection_action', '不支持该采集操作。'))
    process.exitCode = 1
    return
  }
  let params
  try {
    params = buildParams(action, parseFlags(argv.slice(1)))
  } catch (error) {
    writeJsonLine(
      error && error.ok === false ? error : failure('invalid_params', '请求参数格式无效。')
    )
    process.exitCode = 1
    return
  }
  try {
    const result = await invokeCollection(action, params)
    writeJsonLine(result)
    process.exitCode = 0
  } catch (error) {
    writeJsonLine(
      error && error.ok === false ? error : failure('collection_unavailable', UNAVAILABLE_MESSAGE)
    )
    process.exitCode = 1
  }
}

const MCP_TOOLS = [
  {
    name: 'guanlan_collection_status',
    description: '查看观澜数据采集总体状态、各城市进度与采集计划。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'guanlan_collection_diagnose',
    description: '诊断观澜数据采集异常原因并给出处理建议。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'guanlan_collection_unlock_and_retry',
    description: '解除采集保护并重试（仅企业老板、操盘手或采集管理员）。',
    inputSchema: {
      type: 'object',
      properties: { taskKey: { type: 'string', description: '可选，指定采集任务。' } },
      additionalProperties: false
    }
  },
  {
    name: 'guanlan_collection_trigger',
    description: '立即触发一次数据采集（仅企业老板、操盘手或采集管理员）。',
    inputSchema: {
      type: 'object',
      properties: {
        taskKey: { type: 'string', description: '可选，指定采集任务。' },
        accountId: { type: 'string', description: '可选，指定城市企业账号。' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'guanlan_collection_update_schedule',
    description: '调整采集开关、采集间隔或固定时间点（仅企业老板、操盘手或采集管理员）。',
    inputSchema: {
      type: 'object',
      properties: {
        taskKey: { type: 'string', description: '必填，采集任务标识。' },
        accountId: { type: 'string', description: '可选，指定城市企业账号。' },
        enabled: { type: 'boolean', description: '可选，开启或关闭采集。' },
        intervalMinutes: { type: 'number', description: '可选，按间隔采集的分钟数。' },
        scheduledTimes: {
          type: 'array',
          items: { type: 'string' },
          description: '可选，每天固定采集时间点，如 09:00。'
        }
      },
      required: ['taskKey'],
      additionalProperties: false
    }
  }
]

function toolFailureResult(id, payload) {
  return {
    jsonrpc: '2.0',
    id,
    result: { content: [{ type: 'text', text: JSON.stringify(payload) }], isError: true }
  }
}

async function handleRpc(message) {
  if (
    !message ||
    typeof message !== 'object' ||
    Array.isArray(message) ||
    message.jsonrpc !== '2.0' ||
    typeof message.method !== 'string'
  ) {
    return {
      jsonrpc: '2.0',
      id: message && typeof message === 'object' ? (message.id ?? null) : null,
      error: { code: -32600, message: 'Invalid Request' }
    }
  }
  const { id, method, params } = message
  if (method.startsWith('notifications/')) {
    return null
  }
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion:
          typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'guanlan-collection', version: '1.0.0' }
      }
    }
  }
  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} }
  }
  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } }
  }
  if (method === 'tools/call') {
    const name = params?.name
    const action = typeof name === 'string' ? TOOL_ACTIONS.get(name) : undefined
    if (!action) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown tool' } }
    }
    const args =
      params?.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? params.arguments
        : {}
    if (action === 'update_schedule' && (typeof args.taskKey !== 'string' || !args.taskKey)) {
      return toolFailureResult(id, failure('invalid_task_key', '请指定采集任务 taskKey。'))
    }
    try {
      const result = await invokeCollection(action, args)
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(result) }] }
      }
    } catch (error) {
      return toolFailureResult(
        id,
        error && error.ok === false ? error : failure('collection_unavailable', UNAVAILABLE_MESSAGE)
      )
    }
  }
  if (id === undefined || id === null) {
    return null
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } }
}

function runMcp() {
  let buffer = Buffer.alloc(0)
  let pending = 0
  let stdinEnded = false
  const maybeExit = () => {
    if (stdinEnded && pending === 0) {
      process.exit(0)
    }
  }
  const send = (payload, framing) => {
    const text = JSON.stringify(payload)
    if (framing === 'frame') {
      process.stdout.write(`Content-Length: ${Buffer.byteLength(text, 'utf8')}\r\n\r\n${text}`)
    } else {
      process.stdout.write(`${text}\n`)
    }
  }
  const handleText = async (text, framing) => {
    pending += 1
    try {
      let message
      try {
        message = JSON.parse(text)
      } catch {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, framing)
        return
      }
      const response = await handleRpc(message)
      if (response) {
        send(response, framing)
      }
    } finally {
      pending -= 1
      maybeExit()
    }
  }
  const drain = () => {
    for (;;) {
      if (buffer.length === 0) {
        return
      }
      const head = buffer.toString('utf8', 0, Math.min(buffer.length, 512))
      const frame = /^Content-Length:\s*(\d+)\s*\r?\n\r?\n/i.exec(head)
      if (frame) {
        const headerBytes = Buffer.byteLength(frame[0], 'utf8')
        const length = Number(frame[1])
        if (buffer.length < headerBytes + length) {
          return
        }
        const text = buffer.toString('utf8', headerBytes, headerBytes + length)
        buffer = buffer.subarray(headerBytes + length)
        void handleText(text, 'frame')
        continue
      }
      if (/^Content-Length:/i.test(head) && !/\r?\n\r?\n/.test(head)) {
        return
      }
      const newline = buffer.indexOf(0x0a)
      if (newline === -1) {
        return
      }
      const line = buffer.toString('utf8', 0, newline).trim()
      buffer = buffer.subarray(newline + 1)
      if (line) {
        void handleText(line, 'line')
      }
    }
  }
  process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk])
    drain()
  })
  process.stdin.on('end', () => {
    stdinEnded = true
    maybeExit()
  })
  process.stdin.resume()
}

const isMainModule =
  Boolean(process.argv[1]) && pathToFileURL(resolve(process.argv[1])).href === import.meta.url

if (isMainModule) {
  if (process.argv[2] === '--mcp') {
    runMcp()
  } else {
    void runCli(process.argv.slice(2))
  }
}
