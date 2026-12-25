import { describe, expect, it } from 'vitest'
import { isAllowedGoogleUrl } from './dispatch-gemini-scripts'
import {
  aggregateProjectWindows,
  pickBestGeminiHubHost,
  pickDefaultDispatchHostId
} from './dispatch-gemini-hub'

describe('dispatch b73 helpers', () => {
  it('allows Gemini/auth/static hosts and blocks other Google apps', () => {
    expect(isAllowedGoogleUrl('https://gemini.google.com/app')).toBe(true)
    expect(isAllowedGoogleUrl('https://accounts.google.com/ServiceLogin')).toBe(true)
    expect(isAllowedGoogleUrl('https://accounts.youtube.com/accounts/SetSID')).toBe(true)
    expect(isAllowedGoogleUrl('https://myaccount.google.com/')).toBe(true)
    expect(isAllowedGoogleUrl('https://gds.google.com/web/recoveryoptions')).toBe(true)
    expect(isAllowedGoogleUrl('https://consent.google.com/')).toBe(true)
    expect(isAllowedGoogleUrl('https://ogs.google.com/u/0/widget')).toBe(true)
    expect(isAllowedGoogleUrl('https://ssl.gstatic.com/ui/v1/x.js')).toBe(true)
    expect(isAllowedGoogleUrl('https://lh3.googleusercontent.com/a/avatar')).toBe(true)

    expect(isAllowedGoogleUrl('https://one.google.com/home')).toBe(false)
    expect(isAllowedGoogleUrl('https://drive.google.com/')).toBe(false)
    expect(isAllowedGoogleUrl('https://mail.google.com/')).toBe(false)
    expect(isAllowedGoogleUrl('https://www.google.com/')).toBe(false)
    expect(isAllowedGoogleUrl('https://example.com/')).toBe(false)
  })

  it('prefers logged-in remote win over unlogged-in local Win desktop', () => {
    const decision = pickBestGeminiHubHost({
      isWinDesktop: true,
      candidates: [
        {
          id: 'local',
          platform: 'win',
          isLocal: true,
          connected: true,
          loggedIn: false,
          itemCount: 1
        },
        {
          id: 'runtime:win-home',
          platform: 'win',
          isLocal: false,
          connected: true,
          loggedIn: true,
          itemCount: 14
        },
        {
          id: 'runtime:mac',
          platform: 'mac',
          isLocal: false,
          connected: true,
          loggedIn: true,
          itemCount: 24
        }
      ]
    })
    expect(decision).toEqual({ mode: 'remote', hostId: 'runtime:win-home' })
  })

  it('prefers remote win with real projects over empty local host', () => {
    const hostId = pickDefaultDispatchHostId([
      { id: 'local', itemCount: 0, connected: true, isLocal: true },
      { id: 'runtime:win', itemCount: 14, connected: true, isLocal: false },
      { id: 'runtime:mac', itemCount: 24, connected: false, isLocal: false }
    ])
    expect(hostId).toBe('runtime:win')
  })

  it('aggregates open windows across all worktrees and strips refs/heads/', () => {
    const aggregated = aggregateProjectWindows([
      {
        id: 'wt-1',
        name: 'main-wt',
        branch: 'refs/heads/main',
        windows: [{ id: 'w1', paneKey: 'p1' }]
      },
      {
        id: 'wt-2',
        name: 'feat-wt',
        branch: 'refs/remotes/origin/feat/dispatch',
        windows: [
          { id: 'w2', paneKey: 'p2' },
          { id: 'w3', paneKey: 'p3' }
        ]
      }
    ])
    expect(aggregated).toEqual([
      { window: { id: 'w1', paneKey: 'p1' }, worktreeId: 'wt-1', worktreeLabel: 'main' },
      { window: { id: 'w2', paneKey: 'p2' }, worktreeId: 'wt-2', worktreeLabel: 'feat/dispatch' },
      { window: { id: 'w3', paneKey: 'p3' }, worktreeId: 'wt-2', worktreeLabel: 'feat/dispatch' }
    ])
  })
})
