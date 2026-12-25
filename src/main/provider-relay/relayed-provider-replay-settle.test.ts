import { describe, expect, it, vi } from 'vitest'
import type { ProviderRelayChannel, ProviderRelaySink } from './provider-relay-channel'
import { RelayedProviderChild } from './relayed-provider-child'
import type { ProviderRelayAckFloor } from './relayed-provider-output'
import { AcpKeptSession } from '../acp/process/acp-kept-session'
import { AcpRelayTurns } from '../acp/process/acp-relay-turns'
import { AcpPendingCalls } from '../acp/transport/acp-pending-calls'

const line = (message: Record<string, unknown>): string =>
  JSON.stringify({ jsonrpc: '2.0', ...message })

const update = (sessionUpdate: string, rest: Record<string, unknown>): string =>
  line({
    method: 'session/update',
    params: { sessionId: 's1', update: { sessionUpdate, ...rest } }
  })

function createChildWithRetainedFloor(options?: {
  durable?: (force: boolean) => Promise<boolean>
}) {
  let sink: ProviderRelaySink | null = null
  let retainedFloor: number | null = 2
  const released = vi.fn((seq: number) => {
    if (retainedFloor !== null && seq >= retainedFloor) {
      retainedFloor = null
    }
  })
  const ackCalls: { seq: number; keepFrom: number | undefined }[] = []
  const ackFloor: ProviderRelayAckFloor = {
    observe: () => undefined,
    floor: () => retainedFloor,
    released
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the relayed child invokes only these channel members.
  const channel = {
    bind: (_relayId: string, bound: ProviderRelaySink) => {
      sink = bound
      return () => {}
    },
    attach: async () => {
      sink?.line('relayInitialize', 0, line({ id: 1, result: { protocolVersion: 1 } }))
      sink?.line('relayKept', 1, line({ id: 2, result: { sessionId: 's1', configOptions: [] } }))
      sink?.line(
        'relayData',
        2,
        update('agent_message_chunk', {
          content: { type: 'text', text: 'subagent chunk kept by ackFloor' }
        })
      )
      return {
        replayThroughSeq: 2,
        pending: [],
        maxClientRequestId: 2,
        initializeResultSent: true,
        stderrTail: '',
        exit: null,
        kept: [{ seq: 1, name: 'a:session/new' }]
      }
    },
    write: async () => ({}),
    ack: async (_relayId: string, seq: number, keepFrom?: number) => {
      ackCalls.push({ seq, keepFrom })
      return { ackedThrough: keepFrom === undefined ? seq : keepFrom - 1 }
    },
    scheduleAck: (run: () => void) => {
      const timer = setTimeout(run, 1_000)
      return () => clearTimeout(timer)
    },
    close: async () => ({}),
    detach: async () => ({})
  } as unknown as ProviderRelayChannel

  const child = new RelayedProviderChild({
    channel,
    relayId: 'r-floor',
    pid: 99,
    policy: () => ({ idleStopMs: null, markers: [] }),
    passWhileHeld: () => false,
    ackFloor,
    ...(options?.durable ? { durable: options.durable } : {})
  })
  return { child, released, ackCalls }
}

describe('settleRelayedReplay ackFloor release', () => {
  it('releases a retained ackFloor after replay lines are consumed so freshOwed settles immediately', async () => {
    const { child, released, ackCalls } = createChildWithRetainedFloor()
    await child.start(0)
    const kept = new AcpKeptSession(
      { child, turns: new AcpRelayTurns(), freshOwed: true },
      new AcpPendingCalls(() => undefined),
      () => undefined
    )

    expect(kept.launchOutgrown).toBe('pending')

    child.stdout.on('data', () => {
      child.stdout.relayRecords.claim()
      child.stdout.relayRecords.taken()
    })
    await child.drainOutput()

    const startedAt = Date.now()
    await kept.replaySettled()
    expect(Date.now() - startedAt).toBeLessThan(2_000)
    expect(child.replayAcked()).toBe(true)
    expect(kept.launchOutgrown).toBe(true)
    expect(released).toHaveBeenCalledWith(2)
    expect(ackCalls.some((call) => call.keepFrom === undefined && call.seq >= 2)).toBe(true)
  })

  it('keeps replay unacked when the reader has not consumed replay lines', async () => {
    const { child, released } = createChildWithRetainedFloor()
    await child.start(0)
    // Simulate a claiming reader that has not yet called taken() for the replay line.
    child.stdout.relayRecords.claim()
    await child.drainOutput()

    await child.settleReplay(60)
    expect(child.replayAcked()).toBe(false)
    expect(released).not.toHaveBeenCalled()
  })

  it('keeps replay unacked when durability barrier returns false', async () => {
    const { child, released } = createChildWithRetainedFloor({
      durable: async () => false
    })
    await child.start(0)
    child.stdout.on('data', () => {
      child.stdout.relayRecords.claim()
      child.stdout.relayRecords.taken()
    })
    await child.drainOutput()

    await child.settleReplay(60)
    expect(child.replayAcked()).toBe(false)
    expect(released).not.toHaveBeenCalled()
  })
})
