// Модель каталога Пользы → дескриптор pi-ai для Chat Completions Пользы.
import type { Api, Model, OpenAICompletionsCompat, ThinkingLevelMap } from '@earendil-works/pi-ai'
import type { PolzaCatalogModel, PolzaModelProvider } from './contract.ts'
import { formatPolzaPriceLabel } from './contract.ts'
import { declaredReasoningLevels, REASONING_LEVELS } from './reasoning.ts'
import type { ReasoningLevel } from './reasoning.ts'

/** Окно и потолок вывода, когда каталог их не знает. */
export const FALLBACK_CONTEXT_WINDOW = 128_000
export const FALLBACK_MAX_TOKENS = 32_000

/** MiniMax rejects larger output limits even when the Polza catalog advertises 524,288. */
export function upstreamMaxOutputTokens(modelId: string): number | undefined {
  return modelId === 'minimax/minimax-m4' ? 262_144 : undefined
}

/** Auto uses the catalog. Every explicit fallback must fit the same request. */
export function routeLimits(
  model: { id: string; contextLength?: number | null; maxCompletionTokens?: number | null },
  selected: readonly string[] = [],
  providers: readonly PolzaModelProvider[] = [],
) {
  const routes = selected.map(name => providers.find(entry => entry.name === name))
  const limit = (field: 'contextLength' | 'maxCompletionTokens', fallback: number) => {
    const value = model[field]
    // Older disk caches predate validation of these fields.
    const base = value != null && Number.isSafeInteger(value) && value > 0 ? value : fallback
    return routes.length ? Math.min(...routes.map(route => route?.[field] ?? base)) : base
  }
  const contextWindow = limit('contextLength', FALLBACK_CONTEXT_WINDOW)
  const maxTokens = Math.min(limit('maxCompletionTokens', FALLBACK_MAX_TOKENS), contextWindow, upstreamMaxOutputTokens(model.id) ?? Infinity)
  return { contextWindow, maxTokens }
}

/**
 * Chat Completions Пользы — диалект OpenRouter: `reasoning: { effort }`,
 * `max_tokens`, `cache_control` в сообщениях для моделей Anthropic,
 * без `store` и роли `developer` (её понимают не все апстримы).
 */
export function polzaCompat(modelId: string): OpenAICompletionsCompat {
  return {
    supportsStore: false,
    supportsDeveloperRole: false,
    supportsReasoningEffort: true,
    supportsUsageInStreaming: true,
    maxTokensField: 'max_tokens',
    thinkingFormat: 'openrouter',
    ...modelId.startsWith('anthropic/') ? { cacheControlFormat: 'anthropic' as const } : {},
  }
}

/**
 * Карта уровней: поддержанные каталогом идут как есть, прочие — `null`
 * (pi-ai исключает их из выбора). `off` разрешён, только если каталог
 * перечисляет `none` и модель не рассуждает принудительно; иначе при
 * невыбранном уровне в запрос ничего не уходит и действует умолчание Пользы.
 */
export function thinkingLevelMap(model: PolzaCatalogModel, providerLevels?: readonly ReasoningLevel[]): ThinkingLevelMap | undefined {
  const efforts = providerLevels ?? (model.reasoningEfforts != null
    ? declaredReasoningLevels(model.reasoningEfforts, model.reasoningMandatory)
    : [])
  if (efforts.length === 0) return undefined
  const map: ThinkingLevelMap = {}
  for (const level of REASONING_LEVELS) map[level] = efforts.includes(level) ? level === 'off' ? 'none' : level : null
  return map
}

/** «Anthropic: Claude Sonnet 5.5» → «Claude Sonnet 5.5»: вендор и так виден в id. */
export function displayName(model: PolzaCatalogModel): string {
  const short = model.name.replace(/^[^:]{1,40}:\s*/u, '').trim()
  return short.length > 0 ? short : model.id
}

/** Строка для пикера: цена за миллион токенов и окно контекста. */
export function describe(model: PolzaCatalogModel): string {
  const parts: string[] = []
  const price = formatPolzaPriceLabel(model.pricing)
  if (price !== null) parts.push(price)
  if (model.contextLength !== null) parts.push(`контекст ${model.contextLength} токенов`)
  return parts.join(' · ')
}

/** Дескриптор pi-ai для одной модели каталога. */
export function toPiModel(
  model: PolzaCatalogModel, provider: string, baseUrl: string,
  providerLevels?: readonly ReasoningLevel[], limits = routeLimits(model),
): Model<Api> {
  const levels = thinkingLevelMap(model, providerLevels)
  return {
    id: model.id,
    name: displayName(model),
    api: 'openai-completions',
    provider,
    baseUrl,
    input: model.inputModalities.includes('image') ? ['text', 'image'] : ['text'],
    // Цены каталога в рублях; pi-ai считает стоимость в своей валюте, поэтому не подставляем.
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    reasoning: levels !== undefined,
    ...levels === undefined ? {} : { thinkingLevelMap: levels },
    ...limits,
    compat: polzaCompat(model.id),
  } as Model<Api>
}

/** Бейдж в пикере: ФЗ-152 важнее «данные в РФ». */
export function modelBadge(model: PolzaCatalogModel): { text: { en: string; ru: string }; tone: 'success' | 'info' } | undefined {
  if (model.fz152Compliant) return { text: { en: '152-FZ', ru: 'ФЗ-152' }, tone: 'success' }
  if (model.storesInRussia) return { text: { en: 'RU', ru: 'РФ' }, tone: 'info' }
  return undefined
}
