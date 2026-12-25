import { lazy } from 'react'
import { withWorkspaceRoute } from '../../../../src/navigation/workspace-route'
import { IosSessionFallback } from '../../../../src/session/IosSessionFallback'
import HostRoute from '../../../../src/mobile-web-shell/routing/HostItemsRoute'

const LocalScreen = lazy(async () => {
  const screen = await import('../../../../src/bots/items/MobileBotItemsScreen')
  return { default: screen.MobileBotItemsScreen }
})
const LocalRoute = withWorkspaceRoute(() => <LocalScreen />)

export default function IosRoute() {
  return (
    <IosSessionFallback route="items" fallback={<HostRoute />}>
      <LocalRoute />
    </IosSessionFallback>
  )
}
