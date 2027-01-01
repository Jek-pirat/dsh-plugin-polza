import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parsePolzaCatalog, parsePolzaCatalogEntry, parsePolzaModelProviders } from '../src/contract.ts'
import { polzaCompat, routeLimits, thinkingLevelMap, toPiModel } from '../src/models.ts'

const catalog = parsePolzaCatalog(JSON.parse(readFileSync(new URL('./fixtures/catalog.json', import.meta.url), 'utf8')))
const byId = (id: string) => {
  const model = catalog.find(entry => entry.id === id)
  if (model === undefined) throw new Error(`fixture has no ${id}`)
  return model
}

describe('catalog → pi-ai model', () => {
  it('resolves each limit independently and keeps the safe intersection of explicit fallbacks', () => {
    const model = parsePolzaCatalogEntry({
      id: 'vendor/model', context_length: 0, max_completion_tokens: 1.5,
      top_provider: { context_length: 300_003, max_completion_tokens: 45_001 },
    })!
    const providers = parsePolzaModelProviders([
      { name: 'a', context_length: 400_007, max_completion_tokens: null },
      { name: 'a', context_length: 500_000, max_completion_tokens: 40_005 },
      { name: 'b', context_length: 100_003, max_completion_tokens: -1 },
      { name: 'c', context_length: 1.2, max_completion_tokens: 55_003 },
      { name: 'invalid', context_length: 0, max_completion_tokens: Number.MAX_SAFE_INTEGER + 1 },
    ])
    expect(routeLimits(model, ['a'], providers)).toEqual({ contextWindow: 400_007, maxTokens: 40_005 })
    expect(routeLimits(model, ['b'], providers)).toEqual({ contextWindow: 100_003, maxTokens: 45_001 })
    expect(routeLimits(model, ['c'], providers)).toEqual({ contextWindow: 300_003, maxTokens: 55_003 })
    expect(routeLimits(model, ['a', 'b'], providers)).toEqual({ contextWindow: 100_003, maxTokens: 40_005 })
    expect(routeLimits(model, ['a', 'missing'], providers)).toEqual({ contextWindow: 300_003, maxTokens: 40_005 })
    expect(routeLimits(model, ['invalid'], providers)).toEqual({ contextWindow: 300_003, maxTokens: 45_001 })
    expect(routeLimits({ id: model.id, contextLength: null, maxCompletionTokens: null })).toEqual({ contextWindow: 128_000, maxTokens: 32_000 })
  })

  it('uses the top provider levels when the model list has no root reasoning object', () => {
    const model = parsePolzaCatalogEntry({
      id: 'deepseek/fixture', name: 'DeepSeek',
      top_provider: { supported_parameters: ['reasoning'], reasoning: { supported_efforts: ['max', 'high', 'low', 'none'] } },
    })
    expect(model && thinkingLevelMap(model)).toMatchObject({ off: 'none', low: 'low', medium: null, max: 'max' })
  })
  it('leaves reasoning without an explicit effort list on the provider default', () => {
    const model = toPiModel(byId('anthropic/claude-sonnet-5.5'), 'polza', 'https://polza.ai/api/v1')
    expect(model.reasoning).toBe(false)
    expect(model.thinkingLevelMap).toBeUndefined()
    expect(model.input).toEqual(['text', 'image'])
    expect(model.contextWindow).toBe(1_000_000)
    expect(model.compat).toMatchObject({ thinkingFormat: 'openrouter', maxTokensField: 'max_tokens', cacheControlFormat: 'anthropic' })
  })

  it('does not expose model levels when loaded providers have no known levels', () => {
    const model = toPiModel(byId('openai/gpt-6.1-terra'), 'polza', 'https://polza.ai/api/v1', [])
    expect(model.reasoning).toBe(false)
    expect(model.thinkingLevelMap).toBeUndefined()
  })

  it('keeps explicit model-wide mandatory reasoning when only the provider lists levels', () => {
    const model = parsePolzaCatalogEntry({
      id: 'vendor/fixture',
      reasoning: { mandatory: true },
      top_provider: { capabilities: { reasoning_effort: { status: 'supported', values: ['none', 'low'] } } },
    })
    expect(model && thinkingLevelMap(model)).toMatchObject({ off: null, low: 'low' })
  })

  it('keeps xhigh/max when the catalog lists them and refuses off on mandatory reasoning', () => {
    const map = thinkingLevelMap(byId('anthropic/claude-fable-5.2'))
    expect(map).toMatchObject({ off: null, xhigh: 'xhigh', max: 'max' })
  })

  it('allows off only when the catalog lists none', () => {
    expect(thinkingLevelMap(byId('openai/gpt-6.1-terra'))?.off).toBe('none')
  })

  it('marks a model without reasoning parameters as non-reasoning', () => {
    const model = toPiModel(byId('qwen/qwen3-coder-next'), 'polza', 'https://polza.ai/api/v1')
    expect(model.reasoning).toBe(false)
    expect(model.thinkingLevelMap).toBeUndefined()
    expect(model.input).toEqual(['text'])
  })

  it('sends cache_control only to Anthropic models', () => {
    expect(polzaCompat('openai/gpt-5.4')).not.toHaveProperty('cacheControlFormat')
  })
})
