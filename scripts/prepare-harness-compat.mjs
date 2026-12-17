import { readFileSync, writeFileSync } from 'node:fs'

const version = process.argv[2]
if (!version) throw new Error('Provide the DeepSeek Harness version to test.')

async function publishedManifest(name) {
  const url = new URL(encodeURIComponent(name) + '/' + encodeURIComponent(version), 'https://registry.npmjs.org/')
  const response = await fetch(url)
  if (!response.ok) throw new Error(name + '@' + version + ': HTTP ' + response.status)
  return response.json()
}

const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const [harness, adapter, picker] = await Promise.all([
  publishedManifest('@deepseek-ai/dsh'),
  publishedManifest('@deepseek-ai/dsh-llm-pi-ai'),
  publishedManifest('@deepseek-ai/dsh-client-ui-model-selection'),
])

for (const name of Object.keys(manifest.devDependencies)) {
  if (name.startsWith('@deepseek-ai/dsh-')) manifest.devDependencies[name] = version
}

for (const name of Object.keys(manifest.peerDependencies)) {
  if (name.startsWith('@deepseek-ai/dsh-')) manifest.peerDependencies[name] = version
}

for (const [name, range] of [
  ['@deepseek-ai/cordis', harness.dependencies['@deepseek-ai/cordis']],
  ['@deepseek-ai/cordis-plugin-loader', harness.dependencies['@deepseek-ai/cordis-plugin-loader']],
  ['@deepseek-ai/schemastery', harness.dependencies['@deepseek-ai/schemastery']],
  ['@earendil-works/pi-ai', adapter.dependencies['@earendil-works/pi-ai']],
]) {
  if (typeof range !== 'string') throw new Error('Missing published dependency ' + name)
  manifest.devDependencies[name] = range
}

// The picker references these catalog types but does not publish a dependency on them.
const settingsController = '@deepseek-ai/dsh-api-settings-controller'
if (picker.devDependencies?.[settingsController]) manifest.devDependencies[settingsController] = version

writeFileSync('package.json', JSON.stringify(manifest, null, 2) + '\n')
