import type { DispatchTask } from '../../../../src/shared/dispatch/dispatch-model'
import type { GeminiHubViewMode } from '../../../../src/shared/dispatch/dispatch-gemini-hub'
import type { PickerOption } from '../../components/sheets/PickerModal'
import type { MobileDispatchTargetHost } from './use-mobile-dispatch-targets'
import type { MobileHubProbeStatus } from './use-mobile-gemini-hub-target'

type Translate = (key: string, fallback: string, vars?: Record<string, string | number>) => string

export function buildMobileSourcePickerOptions(args: {
  hosts: readonly MobileDispatchTargetHost[]
  hubMode: GeminiHubViewMode
  remoteHubHost: { hostId: string; label: string; loggedIn: boolean | null } | null
  probeByHostId: Readonly<Record<string, MobileHubProbeStatus>>
  t: Translate
}): PickerOption[] {
  const { hosts, hubMode, remoteHubHost, probeByHostId, t } = args
  const geminiWord = t('dispatch.stepGemini', 'Gemini')
  const items: PickerOption[] = hosts
    .filter((h) => h.connected)
    .map((h) => ({
      value: `hub:${h.id}`,
      label: `${h.label} ${geminiWord}`,
      subtitle: probeByHostId[h.id]?.loggedIn
        ? t('dispatch.hubSignedIn', 'signed in')
        : t('dispatch.hubSignedOut', 'signed out')
    }))
  items.push({ value: 'local', label: t('dispatch.hubLocalWebOption', 'Local Gemini web') })
  if (hubMode === 'remote') {
    items.push({ value: 'act:reload', label: t('dispatch.hubRefresh', 'Refresh') })
    if (remoteHubHost && remoteHubHost.loggedIn === false) {
      items.push({
        value: 'act:login',
        label: t('dispatch.remoteLoginBtn', 'Remote sign in to {{host}}', {
          host: remoteHubHost.label
        })
      })
    }
  } else {
    items.push(
      {
        value: 'act:bookmark',
        label: t('dispatch.bookmarkNotebookTitle', 'Save current Gemini notebook')
      },
      {
        value: 'act:external',
        label: t('dispatch.openInDefaultBrowser', 'Open in default browser')
      }
    )
  }
  return items
}

export function buildMobileTargetPickerOptions(
  activeTask: DispatchTask | null,
  t: Translate
): PickerOption[] {
  if (!activeTask) {
    return []
  }
  const items: PickerOption[] =
    activeTask.windows.length > 1
      ? activeTask.windows.map((win, idx) => ({ value: `win:${idx}`, label: win.label }))
      : []
  items.push(
    { value: 'act:replace', label: t('dispatch.switchBoundMenu', 'Switch bound window…') },
    { value: 'act:add', label: t('dispatch.addBoundMenu', 'Add sub-window…') },
    { value: 'act:compose', label: t('dispatch.manualComposeMenu', 'Compose dispatch…') }
  )
  return items
}
