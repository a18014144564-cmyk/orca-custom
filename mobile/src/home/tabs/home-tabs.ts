import { Easing } from 'react-native-reanimated'
import { EASE_OUT } from '../../components/motion/sheet-motion-values'

export type FourZoneHomeTabId = 'teams' | 'bots' | 'projects' | 'usage'
export type FiveSlotHomeTabId = FourZoneHomeTabId | 'running'
export type ClassicHomeTabId = 'feed' | 'bots' | 'agents' | 'usage' | 'automations' | 'activity'
export type HomeTabId = FiveSlotHomeTabId | ClassicHomeTabId | 'dispatch'

export const FOUR_ZONE_HOME_TABS: readonly FourZoneHomeTabId[] = [
  'teams',
  'bots',
  'projects',
  'usage'
]
export const CLASSIC_HOME_TABS: readonly ClassicHomeTabId[] = [
  'feed',
  'bots',
  'agents',
  'usage',
  'automations',
  'activity'
]
export const HOME_TABS: readonly HomeTabId[] = FOUR_ZONE_HOME_TABS

/** Inserts the live cross-device "运行中" tab right in the center C-slot of the 4 customizable tabs. */
export function buildFiveSlotMobileTabs(
  fourZoneOrder: readonly FourZoneHomeTabId[]
): readonly FiveSlotHomeTabId[] {
  const firstTwo = fourZoneOrder.slice(0, 2)
  const rest = fourZoneOrder.slice(2)
  return [...firstTwo, 'running', ...rest]
}

export function buildMobileHomeTabs(
  fourZoneOrder: readonly FourZoneHomeTabId[]
): readonly HomeTabId[] {
  const firstTwo = fourZoneOrder.slice(0, 2)
  const rest = fourZoneOrder.slice(2)
  return [...firstTwo, 'running', 'dispatch', ...rest]
}

/** The app's strong ease-out, as Reanimated's easing. */
export const HOME_EASE_OUT = Easing.bezier(...EASE_OUT)
