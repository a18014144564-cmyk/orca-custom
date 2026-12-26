import { useEffect } from 'react'
import type { FiveSlotHomeTabId } from './tabs/home-tabs'
import { registerMobileOpenDispatchTab } from './dispatch/mobile-dispatch-return-bridge'

export function useRegisterMobileDispatchTab(
  navigateHome: () => void,
  selectTab: (tab: FiveSlotHomeTabId) => void
): void {
  useEffect(() => {
    registerMobileOpenDispatchTab(() => {
      navigateHome()
      selectTab('dispatch')
    })
    return () => registerMobileOpenDispatchTab(null)
  }, [navigateHome, selectTab])
}
