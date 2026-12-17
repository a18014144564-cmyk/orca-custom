import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { useEffect, useRef, useState } from 'react'
import type { AgentSessionModelCatalogResult } from '../../../../../../src/shared/agent-session/agent-session-wire'
import { usesModelSpecificAcpEfforts } from '../../../../../../src/shared/agent-session/options/model-catalog/agent-model-catalog-ownership'
import { parseStructuredLaunchSeedOptions } from '../../../../../../src/shared/native-chat/input/session-options/native-chat-session-option-defaults'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { callAgentSession } from '../../agent-session/mobile-structured-agent-session-rpc'
import {
  buildTargetAgentOptionDescriptors,
  type TargetAgentHostCatalog
} from './mobile-agent-switch-catalog'
import type { MobileAgentSwitch } from './use-mobile-agent-switch'

// Past the host's own 30s listing wait so an active CLI probe can settle.
const CATALOG_WAIT_MS = 35_000
const CATALOG_WAITS = 3

const catalogCache = new Map<string, TargetAgentHostCatalog>()

export function clearTargetAgentCatalogCache(): void {
  catalogCache.clear()
}

async function readTargetAgentCatalog(
  client: RpcClient,
  agent: string,
  sessionId: string,
  selectedModel?: string
): Promise<AgentSessionModelCatalogResult> {
  const read = (waitForListing: boolean) =>
    callAgentSession<AgentSessionModelCatalogResult>(
      client,
      'agentSession.modelCatalog',
      {
        agent,
        sessionId,
        ...(selectedModel ? { selectedModel } : {}),
        ...(waitForListing ? { waitForListing } : {})
      },
      CATALOG_WAIT_MS
    )
  let catalog = await read(false)
  for (let wait = 0; catalog.listingInProgress && wait < CATALOG_WAITS; wait += 1) {
    catalog = await read(true)
  }
  return catalog
}

async function readTargetAgentHostChoices(
  client: RpcClient,
  agent: string,
  sessionId: string,
  worktreeId: string,
  selectedModel?: string
): Promise<TargetAgentHostCatalog> {
  const worktree = worktreeId && !worktreeId.startsWith('shared:') ? `id:${worktreeId}` : undefined
  const [catalog, support] = await Promise.all([
    readTargetAgentCatalog(client, agent, sessionId, selectedModel),
    worktree
      ? callAgentSession<{ seedOptions?: Record<string, string> }>(
          client,
          'agentSession.createSupport',
          { worktree, agent }
        ).catch(() => undefined)
      : Promise.resolve(undefined)
  ])
  return { catalog, seed: parseStructuredLaunchSeedOptions(support?.seedOptions) }
}

/** Loads the target agent's model catalog and produces SessionOptionDescriptor rows for the options sheet. */
export function useMobileTargetAgentOptions(
  agentPicker: MobileAgentSwitch | undefined,
  open: boolean
) {
  const t = useMobileTranslation()
  const target = agentPicker?.target ?? null
  const hostId = agentPicker?.source.hostId ?? ''
  const worktreeId = agentPicker?.source.worktreeId ?? ''
  const sessionId = agentPicker?.sessionId ?? null
  const client = agentPicker?.source.client ?? null
  const connState = agentPicker?.source.connState ?? 'disconnected'
  const targetAgent = target?.agent ?? null
  const cacheKey = targetAgent ? `${hostId}\0${worktreeId}\0${targetAgent}` : null

  const [state, setState] = useState<{
    key: string
    host: TargetAgentHostCatalog | null
    loading: boolean
  } | null>(() => {
    if (!cacheKey) {
      return null
    }
    const cached = catalogCache.get(cacheKey)
    return cached ? { key: cacheKey, host: cached, loading: false } : null
  })
  const cachedHost = cacheKey ? (catalogCache.get(cacheKey) ?? null) : null
  const host = state?.key === cacheKey ? state.host : cachedHost
  const loading =
    state?.key === cacheKey ? state.loading : Boolean(open && targetAgent && !cachedHost)

  const canDiscoverModelEfforts =
    agentPicker?.supportsEffortDiscovery === true &&
    targetAgent !== null &&
    usesModelSpecificAcpEfforts(targetAgent)
  const effectiveModel =
    target?.options?.model ??
    host?.seed?.model ??
    (host && host.catalog.origin !== 'unknown'
      ? host.catalog.models.find((candidate) => candidate.isDefault)?.id
      : undefined)
  const initialSelectedModel = canDiscoverModelEfforts ? effectiveModel : undefined
  const selectedModelRef = useRef<string | undefined>(initialSelectedModel)
  useEffect(() => {
    selectedModelRef.current = initialSelectedModel
  }, [initialSelectedModel])
  const probeRef = useRef<{ loading: boolean; attempted: Set<string> }>({
    loading: false,
    attempted: new Set()
  })

  useEffect(() => {
    if (!open || !targetAgent || !cacheKey || !client || !sessionId || connState !== 'connected') {
      return
    }
    let live = true
    const probe = { loading: true, attempted: new Set<string>() }
    probeRef.current = probe
    const initialModel = selectedModelRef.current
    const existing = catalogCache.get(cacheKey) ?? null
    setState({ key: cacheKey, host: existing, loading: existing === null })
    void readTargetAgentHostChoices(client, targetAgent, sessionId, worktreeId, initialModel).then(
      (nextHost) => {
        if (!live) {
          return
        }
        probe.loading = false
        if (initialModel) {
          probe.attempted.add(initialModel)
        }
        if (nextHost.catalog.origin !== 'unknown' || nextHost.seed) {
          catalogCache.set(cacheKey, nextHost)
        }
        setState({ key: cacheKey, host: nextHost, loading: false })
      },
      () => {
        if (!live) {
          return
        }
        probe.loading = false
        setState((held) =>
          held?.key === cacheKey && held.host
            ? { ...held, loading: false }
            : { key: cacheKey, host: null, loading: false }
        )
      }
    )
    return () => {
      live = false
    }
  }, [open, targetAgent, cacheKey, client, sessionId, worktreeId, connState])

  // On-demand effort discovery for ACP models whose efforts were not yet probed.
  const demandedModel =
    open &&
    canDiscoverModelEfforts &&
    effectiveModel &&
    host &&
    host.catalog.origin !== 'unknown' &&
    host.catalog.models.some((row) => row.id === effectiveModel && row.effortsKnown === false)
      ? effectiveModel
      : undefined
  useEffect(() => {
    if (
      !demandedModel ||
      !targetAgent ||
      !cacheKey ||
      !client ||
      !sessionId ||
      connState !== 'connected' ||
      !host
    ) {
      return
    }
    const probe = probeRef.current
    if (probe.loading || probe.attempted.has(demandedModel)) {
      return
    }
    let live = true
    void readTargetAgentCatalog(client, targetAgent, sessionId, demandedModel).then(
      (catalog) => {
        if (!live) {
          return
        }
        probe.attempted.add(demandedModel)
        if (catalog.origin === 'unknown') {
          return
        }
        const nextHost = { ...host, catalog }
        catalogCache.set(cacheKey, nextHost)
        setState((held) =>
          held?.key === cacheKey ? { key: cacheKey, host: nextHost, loading: false } : held
        )
      },
      () => {
        if (live) {
          probe.attempted.add(demandedModel)
        }
      }
    )
    return () => {
      live = false
    }
  }, [demandedModel, targetAgent, cacheKey, client, sessionId, connState, host])

  const built = target
    ? buildTargetAgentOptionDescriptors({
        t,
        agent: target.agent,
        host,
        pickedOptions: target.options,
        loading
      })
    : null
  return { host, loading, built }
}
