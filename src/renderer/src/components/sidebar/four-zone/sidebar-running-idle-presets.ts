import { translate } from '@/i18n/i18n'
export const DESKTOP_IDLE_HIDE_PRESETS: readonly {
  readonly ms: number | null
  readonly label: string
  readonly shortLabel: string
}[] = [
  {
    ms: 0,
    get label() {
      return translate('fourZone.hideOnCompletion', 'Hide on completion')
    },
    shortLabel: '跑完即隐'
  },
  {
    ms: 5 * 60_000,
    get label() {
      return translate(
        'fourZone.hideAfter5MinutesOfInactivity',
        'Hide after 5 minutes of inactivity'
      )
    },
    shortLabel: '5m'
  },
  {
    ms: 15 * 60_000,
    get label() {
      return translate(
        'fourZone.hideAfter15MinutesOfInactivity',
        'Hide after 15 minutes of inactivity'
      )
    },
    shortLabel: '15m'
  },
  {
    ms: 30 * 60_000,
    get label() {
      return translate(
        'fourZone.hideAfter30MinutesOfInactivityDefault',
        'Hide after 30 minutes of inactivity (default)'
      )
    },
    shortLabel: '30m'
  },
  {
    ms: 60 * 60_000,
    get label() {
      return translate('fourZone.hideAfter1HourOfInactivity', 'Hide after 1 hour of inactivity')
    },
    shortLabel: '1h'
  },
  {
    ms: 120 * 60_000,
    get label() {
      return translate('fourZone.hideAfter2HoursOfInactivity', 'Hide after 2 hours of inactivity')
    },
    shortLabel: '2h'
  },
  {
    ms: null,
    get label() {
      return translate(
        'fourZone.keepVisibleUntilManuallyCleared',
        'Keep visible until manually cleared'
      )
    },
    shortLabel: '常驻'
  }
]
