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
import { isDispatchHostOnline } from './dispatch-target-types'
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
    const ids = ['local:1']
    for (const h of hosts) {
      if (h.kind === 'runtime') {
        ids.push(`${h.id}:${isDispatchHostOnline(h) ? '1' : '0'}`)
      }
    }
    return ids.sort().join('|')
  }, [hosts])

  const probeAll = useCallback(async () => {
    const hostIds = probeTargetsKey
      .split('|')
      .filter(Boolean)
      .filter((entry) => entry.endsWith(':1'))
      .map((entry) => entry.slice(0, -2))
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
          setProbeByHostId((prev) => {
            const cur = prev[hostId]
            if (cur && cur.available === res.available && cur.loggedIn === res.loggedIn) {
              return prev
            }
            return { ...prev, [hostId]: { available: res.available, loggedIn: res.loggedIn } }
          })
          if (res.loggedIn && res.notebooks.length > 0) {
            applyScannedDispatchNotebooks(res.notebooks)
          }
        } catch {
          setProbeByHostId((prev) => {
            const cur = prev[hostId]
            if (cur && cur.available === false && cur.loggedIn === false) {
              return prev
            }
            return { ...prev, [hostId]: { available: false, loggedIn: false } }
          })
        }
      })
    )
  }, [probeTargetsKey])

  useEffect(() => {
    void probeAll()
  }, [probeAll])

  const autoDecision = useMemo(() => {
    const localHost = hosts.find((h) => h.kind === 'local')
    const localRealCount =
      (localHost?.projects.filter((p) => p.name !== '~' && p.name !== 'home').length ?? 0) +
      (localHost?.bots.length ?? 0)
    const candidates = [
      ...(isWinDesktop
        ? [
            {
              id: 'local',
              platform: 'win' as const,
              isLocal: true,
              connected: true,
              loggedIn: probeByHostId.local?.loggedIn ?? null,
              itemCount: localRealCount
            }
          ]
        : []),
      ...hosts
        .filter((h) => h.kind === 'runtime')
        .map((h) => ({
          id: h.id,
          platform: h.platform,
          isLocal: false,
          connected: isDispatchHostOnline(h),
          loggedIn: probeByHostId[h.id]?.loggedIn ?? null,
          itemCount: h.projects.length + h.bots.length
        }))
    ]
    return pickBestGeminiHubHost({ isWinDesktop, candidates })
  }, [hosts, isWinDesktop, probeByHostId])

  const effectiveMode: GeminiHubViewMode = manualPref ? manualPref.mode : autoDecision.mode
  const effectiveRemoteHost = useMemo(() => {
    const allRuntimes = hosts.filter((h) => h.kind === 'runtime')
    const onlineRuntimes = allRuntimes.filter(isDispatchHostOnline)
    const pool = onlineRuntimes.length > 0 ? onlineRuntimes : allRuntimes
    const desiredId =
      manualPref?.mode === 'remote' && manualPref.hostId
        ? manualPref.hostId
        : autoDecision.mode === 'remote'
          ? autoDecision.hostId
          : null
    const picked =
      (desiredId ? allRuntimes.find((h) => h.id === desiredId) : undefined) ??
      pool.find((h) => probeByHostId[h.id]?.loggedIn === true) ??
      pool.find((h) => h.platform === 'win') ??
      pool[0] ??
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

  const noteHostLoginState = useCallback((hostId: string, loggedIn: boolean) => {
    setProbeByHostId((prev) => {
      const cur = prev[hostId]
      if (cur && cur.available === true && cur.loggedIn === loggedIn) {
        return prev
      }
      return { ...prev, [hostId]: { available: true, loggedIn } }
    })
  }, [])

  return {
    isWinDesktop,
    hubMode: effectiveMode,
    remoteHubHost: effectiveRemoteHost,
    localHubLoggedIn: probeByHostId.local?.loggedIn ?? null,
    probeByHostId,
    setManualHubSelection,
    noteHostLoginState,
    refreshHubStatus: probeAll
  }
}
