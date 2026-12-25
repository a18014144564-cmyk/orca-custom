const fs = require('node:fs')
const path = require('node:path')
const { withDangerousMod } = require('expo/config-plugins')

const MARKER = 'orca: OTA bundleURL override'

const IOS_IMPORT = 'internal import OrcaOtaBundle'
const IOS_BUNDLE_URL_RETURN = 'Bundle.main.url(forResource: "main", withExtension: "jsbundle")'

function patchAppDelegate(contents) {
  if (contents.includes(MARKER)) {
    return contents
  }
  const eol = contents.includes('\r\n') ? '\r\n' : '\n'
  let next = contents
  if (!next.includes(IOS_IMPORT)) {
    if (next.includes(`internal import Expo${eol}`)) {
      next = next.replace(
        `internal import Expo${eol}`,
        `internal import Expo${eol}${IOS_IMPORT}${eol}`
      )
    } else if (next.includes(`import Expo${eol}`)) {
      next = next.replace(`import Expo${eol}`, `import Expo${eol}${IOS_IMPORT}${eol}`)
    } else {
      throw new Error('mobile-ota-prebuild: expected "import Expo" in AppDelegate.swift')
    }
  }
  if (!next.includes(IOS_BUNDLE_URL_RETURN)) {
    throw new Error(
      `mobile-ota-prebuild: Expo AppDelegate template changed (missing ${IOS_BUNDLE_URL_RETURN})`
    )
  }
  const replacement = `/* ${MARKER} */ OrcaOtaBundleStore.consumeBundleURLForBoot() ?? ${IOS_BUNDLE_URL_RETURN}`
  next = next.replace(IOS_BUNDLE_URL_RETURN, replacement)
  return next
}

module.exports = function withMobileOtaPrebuild(config) {
  return withDangerousMod(config, [
    'ios',
    (cfg) => {
      const { platformProjectRoot, projectName } = cfg.modRequest
      const file = path.join(platformProjectRoot, projectName, 'AppDelegate.swift')
      if (!fs.existsSync(file)) {
        throw new Error(`mobile-ota-prebuild: AppDelegate.swift not found at ${file}`)
      }
      fs.writeFileSync(file, patchAppDelegate(fs.readFileSync(file, 'utf8')))
      return cfg
    }
  ])
}
