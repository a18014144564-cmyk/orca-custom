import { Easing } from 'react-native-reanimated'
import { EASE_OUT } from '../../components/motion/sheet-motion-values'

export type FourZoneHomeTabId = 'bots' | 'dispatch' | 'projects' | 'usage'
export type FiveSlotHomeTabId = FourZoneHomeTabId | 'running'
export type ClassicHomeTabId = 'feed' | 'bots' | 'agents' | 'usage' | 'automations' | 'activity'
export type HomeTabId = FiveSlotHomeTabId | ClassicHomeTabId

export const FOUR_ZONE_HOME_TABS: readonly FourZoneHomeTabId[] = [
  'bots',
  'dispatch',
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

/** Inserts the live cross-device "运行中" tab right in the center C-slot: Bot · 派活 · 运行中 · 项目 · 使用情况. */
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
  return buildFiveSlotMobileTabs(fourZoneOrder)
}

/** The app's strong ease-out, as Reanimated's easing. */
export const HOME_EASE_OUT = Easing.bezier(...EASE_OUT)
