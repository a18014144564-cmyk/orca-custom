import { requireOptionalNativeModule } from 'expo-modules-core'

export type OrcaOtaActiveInfo = {
  activeBuildTag: string
  activeOtaSeq: number
  nativeVersionCode: number
  otaRootDir: string
}

export type OrcaOtaBundleNativeModule = {
  getActiveInfo(): OrcaOtaActiveInfo
  stageBundle(activeJson: string): void
  clearActiveBundle(): void
  markBootHealthy(): void
  reloadApp(): { reloaded: boolean }
}

export const OrcaOtaBundle = requireOptionalNativeModule<OrcaOtaBundleNativeModule>('OrcaOtaBundle')
