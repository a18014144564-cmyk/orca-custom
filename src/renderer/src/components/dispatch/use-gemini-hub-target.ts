import { useCallback, useEffect, useMemo, useState } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import {
  GEMINI_HUB_LOCAL_MODE_KEY,
  pickBestGeminiHubHost,
  type GeminiHubStatusResult,
  type GeminiHubViewMode
} from '../../../../shared/dispatch/dispatch-gemini-hub'
import { applyScannedDispatchNotebooks } from './dispatch-model'
import type { DispatchTargetHost } from './use-dispatch-targets'

export type HubProbeStatus = {
  available: boolean
  loggedIn: boolean
}

type SavedHubPref = { mode: GeminiHubViewMode; hostId?: string }

function readSavedHubPref(): SavedHubPref | null {
  try {
    const raw = window.localStorage.getItem(GEMINI_HUB_LOCAL_MODE_KEY)
    if (!raw) {
      return null
    }
    if (raw === 'local' || raw === 'remote') {
      return { mode: raw }
    }
    const parsed: unknown = JSON.parse(raw)
    if (
      parsed &&
      typeof parsed === 'object' &&
      'mode' in parsed &&
      (parsed.mode === 'local' || parsed.mode === 'remote')
    ) {
      return {
        mode: parsed.mode,
        hostId: 'hostId' in parsed && typeof parsed.hostId === 'string' ? parsed.hostId : undefined
      }
    }
  } catch {
    // Ignore storage read errors.
  }
  return null
}

/** Probes Gemini login status across local and paired hosts and picks the best active Hub. */
export function useGeminiHubTarget(hosts: readonly DispatchTargetHost[]) {
  const isWinDesktop = getRendererAppPlatform() === 'win32'
  const [manualPref, setManualPref] = useState<SavedHubPref | null>(() => readSavedHubPref())
  const [probeByHostId, setProbeByHostId] = useState<Readonly<Record<string, HubProbeStatus>>>({})

  const probeTargetsKey = useMemo(() => {
    const ids = ['local']
    for (const h of hosts) {
      if (h.kind === 'runtime' && (h.health === 'ready' || h.health === 'connected')) {
        ids.push(h.id)
      }
    }
    return ids.join('|')
  }, [hosts])

  const probeAll = useCallback(async () => {
    const hostIds = probeTargetsKey.split('|').filter(Boolean)
    const nextEntries: [string, HubProbeStatus][] = []
    await Promise.all(
      hostIds.map(async (hostId) => {
        const target =
          hostId === 'local'
            ? { kind: 'local' as const }
            : { kind: 'environment' as const, environmentId: hostId.slice('runtime:'.length) }
        try {
          const res = await callRuntimeRpc<GeminiHubStatusResult>(
            target,
            'dispatch.geminiStatus',
            {},
            { background: true }
          )
          nextEntries.push([hostId, { available: res.available, loggedIn: res.loggedIn }])
          if (res.loggedIn && res.notebooks.length > 0) {
            applyScannedDispatchNotebooks(res.notebooks)
          }
        } catch {
          nextEntries.push([hostId, { available: false, loggedIn: false }])
        }
      })
    )
    if (nextEntries.length > 0) {
      setProbeByHostId((prev) => ({ ...prev, ...Object.fromEntries(nextEntries) }))
    }
  }, [probeTargetsKey])

  useEffect(() => {
    void probeAll()
  }, [probeAll])

  const autoDecision = useMemo(() => {
    const candidates = [
      ...(isWinDesktop
        ? [
            {
              id: 'local',
              platform: 'win' as const,
              isLocal: true,
              connected: true,
              loggedIn: probeByHostId.local?.loggedIn ?? null,
              itemCount: 0
            }
          ]
        : []),
      ...hosts
        .filter((h) => h.kind === 'runtime')
        .map((h) => ({
          id: h.id,
          platform: h.platform,
          isLocal: false,
          connected: h.health === 'ready' || h.health === 'connected',
          loggedIn: probeByHostId[h.id]?.loggedIn ?? null,
          itemCount: h.projects.length + h.bots.length
        }))
    ]
    return pickBestGeminiHubHost({ isWinDesktop, candidates })
  }, [hosts, isWinDesktop, probeByHostId])

  const effectiveMode: GeminiHubViewMode = manualPref ? manualPref.mode : autoDecision.mode
  const effectiveRemoteHost = useMemo(() => {
    const onlineRuntimes = hosts.filter(
      (h) => h.kind === 'runtime' && (h.health === 'ready' || h.health === 'connected')
    )
    const desiredId =
      manualPref?.mode === 'remote' && manualPref.hostId
        ? manualPref.hostId
        : autoDecision.mode === 'remote'
          ? autoDecision.hostId
          : null
    const picked =
      (desiredId ? onlineRuntimes.find((h) => h.id === desiredId) : undefined) ??
      onlineRuntimes.find((h) => probeByHostId[h.id]?.loggedIn === true) ??
      onlineRuntimes.find((h) => h.platform === 'win') ??
      onlineRuntimes[0] ??
      null
    if (!picked) {
      return null
    }
    return {
      hostId: picked.id,
      environmentId: picked.id.slice('runtime:'.length),
      label: picked.label,
      loggedIn: probeByHostId[picked.id]?.loggedIn ?? null
    }
  }, [autoDecision.hostId, autoDecision.mode, hosts, manualPref, probeByHostId])

  const setManualHubSelection = useCallback((mode: GeminiHubViewMode, hostId?: string) => {
    const next: SavedHubPref = hostId ? { mode, hostId } : { mode }
    setManualPref(next)
    try {
      window.localStorage.setItem(GEMINI_HUB_LOCAL_MODE_KEY, JSON.stringify(next))
    } catch {
      // Ignore storage errors.
    }
  }, [])

  return {
    isWinDesktop,
    hubMode: effectiveMode,
    remoteHubHost: effectiveRemoteHost,
    localHubLoggedIn: probeByHostId.local?.loggedIn ?? null,
    probeByHostId,
    setManualHubSelection,
    refreshHubStatus: probeAll
  }
}
