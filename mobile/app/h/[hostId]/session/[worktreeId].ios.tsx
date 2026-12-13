import { lazy } from 'react'
import { withWorkspaceRoute } from '../../../../src/navigation/workspace-route'
import { IosSessionFallback } from '../../../../src/session/IosSessionFallback'
import HostRoute from '../../../../src/mobile-web-shell/routing/HostSessionRoute'

const LocalScreen = lazy(async () => {
  const screen = await import('../../../../src/session/MobileSessionRouteScreen')
  return { default: screen.MobileSessionRouteScreen }
})
const LocalRoute = withWorkspaceRoute(() => <LocalScreen />)

export default function IosRoute() {
  return (
    <IosSessionFallback route="session" fallback={<HostRoute />}>
      <LocalRoute />
    </IosSessionFallback>
  )
}
