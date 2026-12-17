import { describe, expect, it, vi } from 'vitest'
import { updatePolza } from '../src/startup-update.ts'

const name = '@polza-ai/dsh-plugin-polza'

function pluginManager(update: { updatable: boolean } | { update?: 'registry' | 'git' }) {
  const mocks = {
    listBundles: vi.fn(async () => [{ name, enabled: true, ...update }]),
    listVersions: vi.fn(async () => ({
      status: 'ok',
      versions: [{ version: '0.3.10', bundle: true, prerelease: false }],
      registry: 'https://registry.npmjs.org/',
    })),
    updateBundle: vi.fn(async () => ({ result: { application: 'applied' } })),
  }
  return { ...mocks, manager: mocks as unknown as Parameters<typeof updatePolza>[0] }
}

describe('startup update across Harness versions', () => {
  it.each([{ updatable: true }, { update: 'registry' as const }])(
    'updates a registry install described by %j',
    async (bundle) => {
      const { manager, updateBundle } = pluginManager(bundle)
      const result = await updatePolza(manager, true, () => true, new AbortController().signal)
      expect(result).toEqual({ status: 'updated' })
      expect(updateBundle).toHaveBeenCalledWith(name, '0.3.10', { registry: 'https://registry.npmjs.org/' })
    },
  )

  it.each([{ updatable: false }, {}, { update: 'git' as const }])(
    'keeps auto-update disabled for non-registry installs described by %j',
    async (bundle) => {
      const { manager, listVersions, updateBundle } = pluginManager(bundle)
      const result = await updatePolza(manager, true, () => true, new AbortController().signal)
      expect(result).toEqual({ status: 'unsupported' })
      expect(listVersions).not.toHaveBeenCalled()
      expect(updateBundle).not.toHaveBeenCalled()
    },
  )
})
