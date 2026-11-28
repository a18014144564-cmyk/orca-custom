const path = require('node:path')

const expoDir = path.dirname(require.resolve('expo/package.json'))
const babelPresetExpo = require.resolve('babel-preset-expo', { paths: [expoDir] })

module.exports = function (api) {
  api.cache(true)
  return {
    presets: [babelPresetExpo],
    plugins: ['./scripts/babel-plugin-lucide-direct-imports.cjs']
  }
}
