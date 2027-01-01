// Профиль маршрута `polza` в форме, которую ест PiAiAdapter.
import { resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'
import type { PiAiAdapterOptions, ResolvedPiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import type { Api, AuthContext, Credential, CredentialStore, Model, Provider } from '@earendil-works/pi-ai'
import { POLZA_PROVIDER_ID } from './contract.ts'
import { gatewayFetch, gatewayRequest } from './gateway-errors.ts'
import type { PolzaModelProvider } from './contract.ts'
import type { ReasoningLevel } from './reasoning.ts'
import { FALLBACK_MAX_TOKENS, polzaCompat, routeLimits } from './models.ts'

/** Учётки pi-ai этому маршруту не нужны: ключ приходит опцией запроса. */
class NoCredentials implements CredentialStore {
  read(): Promise<Credential | undefined> { return Promise.resolve(undefined) }
  list(): Promise<readonly []> { return Promise.resolve([]) }
  modify(_id: string, fn: (current: Credential | undefined) => Promise<Credential | undefined>): Promise<Credential | undefined> { return fn(undefined) }
  delete(): Promise<void> { return Promise.resolve() }
}

const NO_AMBIENT_AUTH: AuthContext = {
  env: () => Promise.resolve(undefined),
  fileExists: () => Promise.resolve(false),
}

export const POLZA_AUTH: PiAiAdapterOptions['auth'] = { credentials: new NoCredentials(), authContext: NO_AMBIENT_AUTH }

/** Ключ, который harness уже разрешил, — pi-ai только передаёт его как Bearer. */
function harnessApiKeyAuth(): Provider['auth'] {
  return {
    apiKey: {
      name: 'Polza',
      resolve: ({ credential }) => Promise.resolve({
        auth: credential?.key === undefined ? {} : { apiKey: credential.key },
        source: 'Polza',
      }),
    },
  } as Provider['auth']
}

/** Модель из белого списка, которой ещё нет в каталоге (каталог не загрузился). */
export function fallbackModel(id: string, provider: string, baseUrl: string, limits = routeLimits({ id })): Model<Api> {
  return {
    id, name: id, api: 'openai-completions', provider, baseUrl,
    input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    reasoning: false, ...limits,
    compat: polzaCompat(id),
  } as Model<Api>
}

// Keep pi-ai's existing request default (the route ceiling) when possible.
// Harness 0.3 reserves the entire default before compaction, then needs 65,536
// headroom and 16% of the remaining budget for the tail. A full-window output
// capability would disable pressure checks. Never reduce the capability itself.
function requestDefault({ contextWindow, maxTokens }: Model<Api>): number {
  const minBudget = Math.floor(65_536 / (1 - 0.16)) + 1
  if (contextWindow - maxTokens >= minBudget) return maxTokens
  // Smaller windows need a custom headroom policy in 0.3 regardless of the cap.
  const available = contextWindow > minBudget ? contextWindow - minBudget : Math.floor(contextWindow / 2)
  return Math.min(maxTokens, FALLBACK_MAX_TOKENS, Math.max(1, available))
}

// The plugin supplies a resolved profile directly, so the runtime cannot fill its defaults.
const MAX_REQUEST_IMAGE_BYTES = 20 * 1024 * 1024
const MAX_IMAGE_BYTES = 1024 * 1024
const imageRequestLimits = {
  maxRequestImageBytes: MAX_REQUEST_IMAGE_BYTES,
  maxRequestImages: 50,
  imageOffloadCountQuantum: 10,
  requestImagePixelBudget: 2048 * 2048,
  requestImageMaxBytes: MAX_IMAGE_BYTES, // Harness 0.2
  maxImageBytes: MAX_IMAGE_BYTES, // Harness 0.3
  // Allocate the same raw-byte budget after accounting for base64 expansion.
  requestImageBudgetCount: Math.floor(MAX_REQUEST_IMAGE_BYTES * 3 / (4 * MAX_IMAGE_BYTES)),
}

export interface PolzaProfileInput {
  models: readonly Model<Api>[]
  keyRef: CredentialRef
  provider?: string
  displayName?: string
  retryPath?: string
  modelProviders?: (modelId: string) => readonly string[] | undefined
  providerDetails?: (modelId: string) => readonly PolzaModelProvider[] | undefined
}

export function buildPolzaProfile(input: PolzaProfileInput): ResolvedPiAiProviderProfile {
  const provider = input.provider ?? POLZA_PROVIDER_ID
  const displayName = input.displayName ?? 'Polza'
  const api = openAICompletionsApi()
  const models = [...input.models]
  const configuredMaxTokens = new Map(models.map(model => [model.id, requestDefault(model)]))
  function withProvider<T extends { onPayload?: (payload: unknown, model: Model<Api>) => unknown; maxTokens?: number }>(
    descriptor: Model<Api>,
    options?: T,
  ): T {
    const modelId = descriptor.id
    const selected = input.modelProviders?.(modelId) ?? []
    const request = gatewayRequest()
    const entries = input.providerDetails?.(modelId)
    const requested = options?.maxTokens ?? configuredMaxTokens.get(modelId) ?? descriptor.maxTokens
    const maxTokens = Math.min(requested, descriptor.maxTokens)
    return {
      ...options,
      maxTokens,
      onPayload: async (payload: unknown, model: Model<Api>) => {
        const original = await options?.onPayload?.(payload, model) ?? payload
        const body = { ...original as Record<string, unknown> }
        // A payload hook must not undo the model or per-call ceiling.
        if (typeof body.max_tokens === 'number') body.max_tokens = Math.min(body.max_tokens, maxTokens)
        const effort = request?.reasoningEffort
        if (request !== undefined) {
          // PiAiAdapter passes both "off" and no selection as undefined to pi-ai.
          if (effort === undefined) delete body.reasoning
          else body.reasoning = { effort: effort === 'off' ? 'none' : effort }
        }
        if (selected.length > 0) body.provider = { only: selected, order: selected, allow_fallbacks: true }
        if (effort !== undefined && entries?.length) {
          const compatible = new Set(entries.filter(entry => entry.reasoningLevels.includes(effort as ReasoningLevel)).map(entry => entry.name))
          if (compatible.size === 0 || selected.some(provider => !compatible.has(provider))) {
            throw new Error(`Уровень рассуждений ${effort} недоступен для выбранных провайдеров Polza. Выберите совместимый уровень или «По умолчанию» в пикере.`)
          }
          if (selected.length === 0 && compatible.size < entries.length) {
            body.provider = { only: [...compatible], allow_fallbacks: true }
          }
        }
        return body
      },
    } as T
  }
  const routedModel = (model: Model<Api>): Model<Api> => {
    const baseUrl = gatewayRequest()?.chatRoute?.baseUrl
    return baseUrl === undefined || baseUrl === model.baseUrl ? model : { ...model, baseUrl }
  }
  const piProvider = {
    id: provider,
    name: displayName,
    ...models[0] === undefined ? {} : { baseUrl: models[0].baseUrl },
    auth: harnessApiKeyAuth(),
    getModels: () => models,
    stream: (model, context, options) => api.stream(routedModel(model), context, {
      ...withProvider(model, options),
      fetch: gatewayFetch(options?.fetch ?? globalThis.fetch, options?.apiKey),
    }),
    streamSimple: (model, context, options) => api.streamSimple(routedModel(model), context, {
      ...withProvider(model, options),
      fetch: gatewayFetch(options?.fetch ?? globalThis.fetch, options?.apiKey),
    }),
  } as Provider
  return {
    provider,
    displayName,
    apiKeyEnv: input.keyRef,
    streamIdleTimeoutMs: 300_000,
    ...imageRequestLimits,
    // The transport handles failures before sending. Harness recovery cannot tell
    // whether a POST with a missing response already reached the billing gateway.
    retryPolicy: resolveRetryPolicy({ mode: 'normal', maxRetries: 0 }, input.retryPath ?? 'llm-polza.retryPolicy'),
    piProvider,
    modelErrors: new Map(),
    configuredMaxTokens,
  }
}
