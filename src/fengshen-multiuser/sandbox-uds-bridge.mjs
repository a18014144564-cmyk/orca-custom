#!/usr/bin/env node
/**
 * Pure-Node, zero-dependency in-sandbox TCP-to-Unix-Domain-Socket bridge for `bwrap --unshare-net`.
 *
 * Usage:
 *   node sandbox-uds-bridge.mjs \
 *     --map 127.0.0.1:18080=/run/orca-proxy/ai-meter.sock \
 *     --map 127.0.0.1:18081=/run/orca-proxy/egress.sock \
 *     -- <program> [args...]
 *
 * Lifecycle:
 *   1. Starts all TCP loopback listeners forwarding bidirectionally to their target UDS paths.
 *   2. Once all listeners are ready, spawns `<program> [args...]` with `stdio: 'inherit'`.
 *   3. Forwards SIGTERM / SIGINT to the child process.
 *   4. Exits with the child's exact exit code / signal (keeping attachHardTimeout & --die-with-parent intact).
 */

import { spawn } from 'node:child_process'
import { createServer, connect } from 'node:net'
import { constants as osConstants } from 'node:os'

function parseArgs(argv) {
  const mappings = []
  let sepIdx = -1
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--') {
      sepIdx = i
      break
    }
    if (arg === '--map') {
      const spec = argv[i + 1]
      if (!spec) {
        throw new Error('Missing value after --map')
      }
      i += 1
      const eq = spec.indexOf('=')
      if (eq <= 0 || eq === spec.length - 1) {
        throw new Error(`Invalid --map spec (expected host:port=sockPath): ${spec}`)
      }
      const listenSpec = spec.slice(0, eq)
      const sockPath = spec.slice(eq + 1)
      const colon = listenSpec.lastIndexOf(':')
      if (colon <= 0) {
        throw new Error(`Invalid listen address in --map: ${listenSpec}`)
      }
      const host = listenSpec.slice(0, colon)
      const port = Number.parseInt(listenSpec.slice(colon + 1), 10)
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`Invalid port in --map: ${listenSpec}`)
      }
      mappings.push({ host, port, sockPath })
      continue
    }
    throw new Error(`Unknown bridge argument: ${arg}`)
  }

  if (sepIdx === -1 || sepIdx + 1 >= argv.length) {
    throw new Error('Missing `-- <program> [args...]` command after bridge flags')
  }
  return {
    mappings,
    program: argv[sepIdx + 1],
    programArgs: argv.slice(sepIdx + 2)
  }
}

function startListener({ host, port, sockPath }) {
  return new Promise((resolveListen, rejectListen) => {
    const server = createServer((clientSocket) => {
      const upstream = connect(sockPath)
      clientSocket.pipe(upstream)
      upstream.pipe(clientSocket)
      clientSocket.on('error', () => upstream.destroy())
      upstream.on('error', () => clientSocket.destroy())
      clientSocket.on('close', () => upstream.destroy())
      upstream.on('close', () => clientSocket.destroy())
    })
    server.once('error', rejectListen)
    server.listen(port, host, () => {
      server.off('error', rejectListen)
      resolveListen(server)
    })
  })
}

async function main() {
  const { mappings, program, programArgs } = parseArgs(process.argv.slice(2))
  const servers = []

  const closeAllServers = () => {
    for (const srv of servers) {
      try {
        srv.close()
      } catch {
        // Ignore close errors during shutdown.
      }
    }
  }

  try {
    for (const mapping of mappings) {
      const srv = await startListener(mapping)
      servers.push(srv)
    }
  } catch (err) {
    closeAllServers()
    process.stderr.write(`[sandbox-uds-bridge] failed to start listener: ${err?.message || err}\n`)
    process.exit(1)
  }

  const child = spawn(program, programArgs, {
    stdio: 'inherit',
    env: process.env
  })

  const forwardSignal = (sig) => {
    try {
      child.kill(sig)
    } catch {
      // Child may already have exited.
    }
  }

  process.on('SIGTERM', () => forwardSignal('SIGTERM'))
  process.on('SIGINT', () => forwardSignal('SIGINT'))

  child.once('error', (err) => {
    closeAllServers()
    process.stderr.write(`[sandbox-uds-bridge] failed to spawn ${program}: ${err?.message || err}\n`)
    process.exit(127)
  })

  child.once('exit', (code, signal) => {
    closeAllServers()
    if (signal) {
      process.removeAllListeners('SIGTERM')
      process.removeAllListeners('SIGINT')
      try {
        process.kill(process.pid, signal)
      } catch {
        // Fall through to POSIX 128 + signum exit fallback below.
      }
      const signum = osConstants.signals[signal] ?? 0
      setTimeout(() => process.exit(128 + signum), 50)
      return
    }
    process.exit(code ?? 0)
  })
}

main()
