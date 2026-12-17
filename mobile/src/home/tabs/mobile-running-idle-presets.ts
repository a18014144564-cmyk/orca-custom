import type { Translate } from '../../i18n/mobile-i18n'
export const IDLE_HIDE_PRESETS: readonly {
  readonly ms: number | null
  readonly label: (t: Translate) => string
  readonly shortLabel: string
}[] = [
  {
    ms: 0,
    label(t) {
      return t('fourZone.hideOnCompletion', 'Hide on completion')
    },
    shortLabel: '跑完即隐'
  },
  {
    ms: 5 * 60_000,
    label(t) {
      return t('fourZone.hideAfter5MinutesOfInactivity', 'Hide after 5 minutes of inactivity')
    },
    shortLabel: '5m'
  },
  {
    ms: 15 * 60_000,
    label(t) {
      return t('fourZone.hideAfter15MinutesOfInactivity', 'Hide after 15 minutes of inactivity')
    },
    shortLabel: '15m'
  },
  {
    ms: 30 * 60_000,
    label(t) {
      return t(
        'fourZone.hideAfter30MinutesOfInactivityDefault',
        'Hide after 30 minutes of inactivity (default)'
      )
    },
    shortLabel: '30m'
  },
  {
    ms: 60 * 60_000,
    label(t) {
      return t('fourZone.hideAfter1HourOfInactivity', 'Hide after 1 hour of inactivity')
    },
    shortLabel: '1h'
  },
  {
    ms: 120 * 60_000,
    label(t) {
      return t('fourZone.hideAfter2HoursOfInactivity', 'Hide after 2 hours of inactivity')
    },
    shortLabel: '2h'
  },
  {
    ms: null,
    label(t) {
      return t('fourZone.keepVisibleUntilManuallyCleared', 'Keep visible until manually cleared')
    },
    shortLabel: '常驻'
  }
]
