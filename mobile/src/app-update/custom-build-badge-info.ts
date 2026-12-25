import Constants from 'expo-constants'
import { parseCustomBuildTag, type CustomBuildInfo } from '../../../src/shared/custom-build-info'

export function getMobileCustomBuildInfo(): CustomBuildInfo | null {
  const fromEnv =
    typeof process !== 'undefined' ? process.env?.EXPO_PUBLIC_ORCA_CUSTOM_BUILD_TAG : undefined
  const extra = Constants.expoConfig?.extra as { customBuildTag?: unknown } | undefined
  const fromExtra = typeof extra?.customBuildTag === 'string' ? extra.customBuildTag : undefined
  const fromVersion = Constants.expoConfig?.version
  return (
    parseCustomBuildTag(fromEnv) ??
    parseCustomBuildTag(fromExtra) ??
    parseCustomBuildTag(fromVersion)
  )
}
