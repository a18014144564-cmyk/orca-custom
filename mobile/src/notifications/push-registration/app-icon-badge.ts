import * as Notifications from 'expo-notifications'
import { AppState, Platform } from 'react-native'

export function clearAppIconBadge(): void {
  void Notifications.setBadgeCountAsync(0).catch(() => undefined)
}

export function startIosAppIconBadgeSync(): () => void {
  if (Platform.OS !== 'ios') {
    return () => {}
  }
  if (AppState.currentState === 'active') {
    clearAppIconBadge()
  }
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      clearAppIconBadge()
    }
  })
  return () => sub.remove()
}
