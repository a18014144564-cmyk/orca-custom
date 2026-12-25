import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  pickBestGeminiHubHost,
  type GeminiHubStatusResult,
  type GeminiHubViewMode
} from '../../../../src/shared/dispatch/dispatch-gemini-hub'
import type { MobileHomeData } from '../use-mobile-home-data'
import { applyScannedMobileDispatchNotebooks } from './mobile-dispatch-store'
import type { MobileDispatchTargetsResult } from './use-mobile-dispatch-targets'

export type MobileHubProbeStatus = {
  available: boolean
  loggedIn: boolean
}

export function useMobileGeminiHubTarget(
  data: MobileHomeData,
  targets: MobileDispatchTargetsResult
) {
  const [manualPref, setManualPref] = useState<{ mode: GeminiHubViewMode; hostId?: string } | null>(
    null
  )
  const [probeByHostId, setProbeByHostId] = useState<
    Readonly<Record<string, MobileHubProbeStatus>>
  >({})

  const connectedKeys = useMemo(
    () =>
      data.allClients
        .map((c) => c.hostId)
        .sort()
        .join('|'),
    [data.allClients]
  )

  const refreshHubStatus = useCallback(async () => {
    const entries = data.allClients
    if (entries.length === 0) {
      return
    }
    await Promise.all(
      entries.map(async ({ hostId, client }) => {
        try {
          const res = await client.sendRequest('dispatch.geminiStatus', {})
          if (res.ok && res.result) {
            const payload = res.result as GeminiHubStatusResult
            setProbeByHostId((prev) => {
              const cur = prev[hostId]
              if (cur && cur.available === payload.available && cur.loggedIn === payload.loggedIn) {
                return prev
              }
              return {
                ...prev,
                [hostId]: { available: payload.available, loggedIn: payload.loggedIn }
              }
            })
            if (
              payload.loggedIn &&
              Array.isArray(payload.notebooks) &&
              payload.notebooks.length > 0
            ) {
              applyScannedMobileDispatchNotebooks(payload.notebooks)
            }
          } else {
            setProbeByHostId((prev) => {
              const cur = prev[hostId]
              if (cur && cur.available === false && cur.loggedIn === false) {
                return prev
              }
              return { ...prev, [hostId]: { available: false, loggedIn: false } }
            })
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
  }, [data.allClients])

  useEffect(() => {
    void refreshHubStatus()
  }, [connectedKeys, refreshHubStatus])

  const autoDecision = useMemo(() => {
    const candidates = targets.hosts.map((h) => ({
      id: h.id,
      platform: h.platform,
      isLocal: false,
      connected: h.connected,
      loggedIn: probeByHostId[h.id]?.loggedIn ?? null,
      itemCount: h.projects.length + h.bots.length
    }))
    return pickBestGeminiHubHost({ isWinDesktop: false, candidates })
  }, [probeByHostId, targets.hosts])

  const hubMode: GeminiHubViewMode = manualPref ? manualPref.mode : autoDecision.mode
  const remoteHubHost = useMemo(() => {
    const online = targets.hosts.filter((h) => h.connected)
    const desiredId =
      manualPref?.mode === 'remote' && manualPref.hostId ? manualPref.hostId : autoDecision.hostId
    const picked =
      (desiredId ? online.find((h) => h.id === desiredId) : undefined) ??
      online.find((h) => probeByHostId[h.id]?.loggedIn === true) ??
      online.find((h) => h.platform === 'win') ??
      online[0] ??
      null
    if (!picked) {
      return null
    }
    const client = data.allClients.find((c) => c.hostId === picked.id)?.client
    if (!client) {
      return null
    }
    return {
      hostId: picked.id,
      label: picked.label,
      client,
      loggedIn: probeByHostId[picked.id]?.loggedIn ?? null
    }
  }, [autoDecision.hostId, data.allClients, manualPref, probeByHostId, targets.hosts])

  const setManualHubSelection = useCallback((mode: GeminiHubViewMode, hostId?: string) => {
    setManualPref(hostId ? { mode, hostId } : { mode })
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
    hubMode,
    remoteHubHost,
    probeByHostId,
    setManualHubSelection,
    noteHostLoginState,
    refreshHubStatus
  }
}
