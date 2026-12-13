import { Component, Suspense, type ReactNode } from 'react'
import { ActivityIndicator } from 'react-native'
import { recordNativeRenderError } from '../diagnostics/native-render-log'

type Props = {
  route: 'session' | 'items'
  children: ReactNode
  fallback: ReactNode
}

// Session and Items share the same in-memory panel registry.
let useHostRoutes = false

export class IosSessionFallback extends Component<Props, { failed: boolean }> {
  override state = { failed: useHostRoutes }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override componentDidCatch(error: Error) {
    useHostRoutes = true
    recordNativeRenderError(error, this.props.route)
  }

  override render() {
    if (this.state.failed) {
      return this.props.fallback
    }
    return <Suspense fallback={<ActivityIndicator />}>{this.props.children}</Suspense>
  }
}
