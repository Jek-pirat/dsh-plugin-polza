// Реальный PiAiAdapter из dsh-llm-pi-ai против фейковой Пользы (SSE Chat Completions).
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type { ImageAttachmentRef, ImageRequestTarget } from '@deepseek-ai/dsh-attachment/types'
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { readFileSync } from 'node:fs'
import { parsePolzaCatalog, parsePolzaCatalogEntry } from '../src/contract.ts'
import type { PolzaModelProvider } from '../src/contract.ts'
import { toPiModel } from '../src/models.ts'
import { providerReasoningLevels } from '../src/provider-reasoning.ts'
import { buildPolzaProfile, POLZA_AUTH } from '../src/route.ts'
import { withGatewayErrors } from '../src/gateway-errors.ts'

const requests: { path: string | undefined; auth: string | undefined; body: Record<string, unknown> }[] = []
let baseUrl = ''
const balanceMessage = 'Недостаточно средств. Требуется: 1 ₽, доступно: 0,40 ₽ (баланс: 0,40 ₽)'
const keyLimitMessage = 'Достигнут дневной лимит по сумме. Доступно: 0,40 ₽'
const testApiKey = 'pza_test_key_123456'
const minimaxM4Id = 'minimax/minimax-m4'
const minimaxM4Catalog = parsePolzaCatalogEntry({
  id: minimaxM4Id, name: 'MiniMax: MiniMax M4', context_length: 1_000_000, max_completion_tokens: 524_288,
  reasoning: { mandatory: true, supported_efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
})
const gatewayFailures = [
  { name: 'validation', status: 400, payload: { error: { message: 'Поле temperature должно быть числом' } }, message: 'Поле temperature должно быть числом', code: 'INVALID_REQUEST' },
  { name: 'authentication', status: 401, payload: { message: `Ключ ${testApiKey} отозван` }, message: 'Ключ [REDACTED] отозван', code: 'POLZA_AUTH' },
  { name: 'balance', status: 402, payload: { error: { code: 'INSUFFICIENT_BALANCE', message: balanceMessage } }, message: balanceMessage, code: 'POLZA_PAYMENT_REQUIRED', billing: 'balance' },
  { name: 'key limit', status: 402, payload: { error: { code: 'INSUFFICIENT_BALANCE', message: keyLimitMessage } }, message: keyLimitMessage, code: 'POLZA_PAYMENT_REQUIRED', billing: 'key-limit' },
  { name: 'policy', status: 403, payload: { error: 'Ключу запрещён доступ к этой модели' }, message: 'Ключу запрещён доступ к этой модели', code: 'POLZA_AUTH' },
  { name: 'not found', status: 404, payload: { detail: 'Указанный маршрут модели не найден' }, message: 'Указанный маршрут модели не найден', code: 'PI_AI_ERROR' },
  { name: 'rate limit', status: 429, payload: { error: { message: 'Слишком много запросов. Повторите позже.' } }, message: 'Слишком много запросов. Повторите позже.', code: 'RATE_LIMIT' },
  { name: 'quota', status: 429, payload: { error: { code: 'QUOTA_EXCEEDED', message: 'Quota exceeded for this model' } }, message: 'Quota exceeded for this model', code: 'POLZA_QUOTA' },
  { name: 'plain text', status: 503, payload: 'Шлюз временно недоступен', message: 'Шлюз временно недоступен', code: 'SERVER' },
  { name: 'json error in success response', status: 200, payload: { error: { message: 'Модель не запустилась' } }, message: 'Модель не запустилась' },
  { name: 'sse', status: 200, stream: true, payload: { error: { message: 'Quota exhausted upstream' } }, message: 'Quota exhausted upstream', code: 'POLZA_QUOTA' },
]
const server = createServer((req, res) => {
  let raw = ''
  req.on('data', (chunk: Buffer) => { raw += chunk.toString() })
  req.on('end', () => {
    const body = JSON.parse(raw) as Record<string, unknown>
    requests.push({ path: req.url, auth: req.headers.authorization, body })
    if (body.model === minimaxM4Id && Number(body.max_tokens) > 262_144) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end('event: error\ndata: {"error":{"message":"MiniMax-M4 does not support max tokens > 262144"}}\n\n')
      return
    }
    const failure = gatewayFailures.find(({ name }) => JSON.stringify(body.messages).includes(`gateway-test:${name}:`))
    if (failure !== undefined) {
      const plain = typeof failure.payload === 'string'
      res.writeHead(failure.status, { 'content-type': failure.stream ? 'text/event-stream' : plain ? 'text/plain' : 'application/json' })
      res.end(failure.stream ? `event: error\ndata: ${JSON.stringify(failure.payload)}\n\n` : plain ? failure.payload : JSON.stringify(failure.payload))
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (data: unknown) => { res.write(`data: ${JSON.stringify(data)}\n\n`) }
    const base = { id: 'gen-1', object: 'chat.completion.chunk', created: 1, model: 'anthropic/claude-sonnet-5.5' }
    send({ ...base, choices: [{ index: 0, delta: { role: 'assistant', reasoning: 'думаю…' } }] })
    send({ ...base, choices: [{ index: 0, delta: { content: 'Привет' } }] })
    send({ ...base, choices: [{ index: 0, delta: { content: ' из Пользы' }, finish_reason: 'stop' }] })
    send({ ...base, choices: [], usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 } })
    res.end('data: [DONE]\n\n')
  })
})

beforeAll(async () => {
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`
})
afterAll(() => { server.close() })

type ResolveAttachments = NonNullable<ConstructorParameters<typeof PiAiAdapter>[0]['resolveAttachments']>

function adapter(
  modelProviders?: (id: string) => readonly string[] | undefined,
  details?: readonly PolzaModelProvider[],
  resolveAttachments?: ResolveAttachments,
) {
  const catalog = parsePolzaCatalog(JSON.parse(readFileSync(new URL('./fixtures/catalog.json', import.meta.url), 'utf8')))
  const levels = details === undefined ? undefined : providerReasoningLevels(new Map(details.map(({ name, reasoningLevels }) => [name, reasoningLevels])))
  if (minimaxM4Catalog === null) throw new Error('Invalid MiniMax M4 catalog fixture')
  const models = [...catalog, minimaxM4Catalog].map(model => toPiModel(model, 'polza', baseUrl, levels))
  const profiles = new Map([['polza', buildPolzaProfile({ models, keyRef: credentialRef('POLZA_API_KEY'), modelProviders, providerDetails: () => details })]])
  return new PiAiAdapter({ profiles: () => profiles, resolveApiKey: () => Promise.resolve(testApiKey), auth: POLZA_AUTH, resolveAttachments })
}

describe('polza route on PiAiAdapter', () => {
  it('applies the MiniMax M4 output limit without reducing the context window', async () => {
    if (minimaxM4Catalog === null) throw new Error('Invalid MiniMax M4 catalog fixture')
    const descriptor = toPiModel(minimaxM4Catalog, 'polza', baseUrl)
    expect.soft(descriptor).toMatchObject({ contextWindow: 1_000_000, maxTokens: 262_144 })
    expect(toPiModel({ ...minimaxM4Catalog, maxCompletionTokens: 8192 }, 'polza', baseUrl).maxTokens).toBe(8192)
    expect(toPiModel({ ...minimaxM4Catalog, id: 'example/other' }, 'polza', baseUrl).maxTokens).toBe(524_288)
    const call = await adapter().prepareCall('polza', minimaxM4Id)
    for (const [requested, expected] of [[524_288, 262_144], [4096, 4096]]) {
      const chunks: StreamChunk[] = []
      for await (const chunk of call.stream({
        provider: 'polza', model: minimaxM4Id, maxTokens: requested,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'MiniMax wire test' }] }],
      } as never)) chunks.push(chunk)
      expect(requests.at(-1)?.body).toMatchObject({ model: minimaxM4Id, max_tokens: expected })
      expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
    }
  })

  it('preserves a finite 1 MiB image budget on both Harness adapter contracts', () => {
    const profile = buildPolzaProfile({ models: [], keyRef: credentialRef('POLZA_API_KEY') })
    expect(profile).toMatchObject({
      requestImageMaxBytes: 1024 * 1024,
      maxImageBytes: 1024 * 1024,
      requestImageBudgetCount: 15,
      maxRequestImageBytes: 20 * 1024 * 1024,
    })
  })

  it('sends an admitted chat image as inline image data to the model gateway', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAd0lEQVR4XrXCB5ECAAADwRMRsXR4en06mIsYVNzOkkHVZFg1GVVNxlWTSdVkWjWZVU3mVZNF1eSvarKsmqyqJuuqyaZqsq2a7Kom+6rJoWpyrJqcqibnqsmlavJfNblWTW5Vk3vV5FE1eVZNXlWTd9XkUzX5Vv0DpQHeTHLj1yYAAAAASUVORK5CYII='
    const data = Buffer.from(png, 'base64')
    const attachment: ImageAttachmentRef = {
      attachmentId: 'fixture' as ImageAttachmentRef['attachmentId'],
      mediaType: 'image/png', bytes: data.length, width: 32, height: 32,
    }
    const readImageRequest = vi.fn(async (_ref: ImageAttachmentRef, _target: ImageRequestTarget) => ({
      attachment, data, bytes: data.length, mediaType: 'image/png', width: 32, height: 32,
      depth: 'uchar', space: 'srgb', hasAlpha: false, variantId: 'fixture',
    }))
    const model = 'anthropic/claude-sonnet-5.5'
    const attachmentStore = { readImageRequest } as unknown as ReturnType<ResolveAttachments>
    const call = await adapter(undefined, undefined, () => attachmentStore).prepareCall('polza', model)
    const before = requests.length
    const chunks: StreamChunk[] = []
    for await (const chunk of call.stream({
      provider: 'polza', model,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'fixture' }, { type: 'image', attachment }] }],
    } as never)) chunks.push(chunk)
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
    expect(readImageRequest).toHaveBeenCalledTimes(1)
    const target: { maxImageBytes?: number; maxBytes?: number } | undefined = readImageRequest.mock.calls[0]?.[1]
    expect(target).toMatchObject({ width: 32, height: 32 })
    const byteLimit = target?.maxImageBytes ?? target?.maxBytes
    // Newer Harness versions round the per-image base64 allocation down to a full group.
    expect([1024 * 1024, 1024 * 1024 - 1]).toContain(byteLimit)
    expect(requests.slice(before)).toHaveLength(1)
    expect(requests.at(-1)?.body.messages).toEqual(expect.arrayContaining([expect.objectContaining({
      role: 'user', content: expect.arrayContaining([{ type: 'image_url', image_url: { url: 'data:image/png;base64,' + png } }]),
    })]))
  })

  it('disables Harness retries for Polza after an ambiguous failure', () => {
    expect(adapter().providerRetryPolicy('polza')).toMatchObject({ mode: 'normal', maxRetries: 0 })
  })

  it('sends a prepared generation to the chosen API URL once', async () => {
    const model = 'anthropic/claude-sonnet-5.5'
    const call = await adapter().prepareCall('polza', model)
    const before = requests.length
    const chunks: StreamChunk[] = []
    for await (const chunk of withGatewayErrors(() => call.stream({
      provider: 'polza', model,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'fixture' }] }],
    } as never), () => {}, undefined, { baseUrl: `${baseUrl}/alternate` })) chunks.push(chunk)
    expect(chunks.at(-1)).toMatchObject({ type: 'finish' })
    expect(requests.slice(before)).toMatchObject([
      { path: '/api/v1/alternate/chat/completions', auth: `Bearer ${testApiKey}` },
    ])
  })

  it('recovers the next turn of the same chat when the primary stops accepting connections', async () => {
    const primary = createServer()
    await new Promise<void>(resolve => { primary.listen(0, '127.0.0.1', resolve) })
    const offlineUrl = `http://127.0.0.1:${(primary.address() as AddressInfo).port}/api/v1`
    await new Promise<void>((resolve, reject) => primary.close(error => { if (error) reject(error); else resolve() }))

    const model = 'anthropic/claude-sonnet-5.5'
    const call = await adapter().prepareCall('polza', model)
    const run = async (base: string, alternateAfterConnectFailure?: () => string) => {
      const chunks: StreamChunk[] = []
      for await (const chunk of withGatewayErrors(() => call.stream({
        provider: 'polza', model,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'test turn' }] }],
      } as never), () => {}, undefined, { baseUrl: base, alternateAfterConnectFailure })) chunks.push(chunk)
      expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
    }

    const before = requests.length
    await run(baseUrl)
    let switched = 0
    await run(offlineUrl, () => { switched++; return `${baseUrl}/alternate` })
    expect(switched).toBe(1)
    expect(requests.slice(before).map(request => request.path)).toEqual([
      '/api/v1/chat/completions', '/api/v1/alternate/chat/completions',
    ])
  })

  it('sends explicit levels only to compatible routes and distinguishes Off from provider default', async () => {
    let selected: string[] = []
    const llm = adapter(() => selected, [
      { name: 'fast', price: null, unofficial: false, reasoningLevels: ['off', 'low', 'high', 'max'] },
      { name: 'strict', price: null, unofficial: false, reasoningLevels: ['high', 'xhigh'] },
    ])
    const model = 'anthropic/claude-sonnet-5.5'
    const run = async (reasoningEffort?: string) => {
      const chunks: StreamChunk[] = []
      const call = await llm.prepareCall('polza', model)
      for await (const chunk of withGatewayErrors(() => call.stream({
        provider: 'polza', model, reasoningEffort,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Привет' }] }],
      } as never), () => {}, reasoningEffort)) chunks.push(chunk)
      return chunks.at(-1)
    }
    await run('max')
    expect(requests.at(-1)?.body).toMatchObject({ reasoning: { effort: 'max' }, provider: { only: ['fast'] } })
    await run('xhigh')
    expect(requests.at(-1)?.body).toMatchObject({ reasoning: { effort: 'xhigh' }, provider: { only: ['strict'] } })
    await run('off')
    expect(requests.at(-1)?.body).toMatchObject({ reasoning: { effort: 'none' }, provider: { only: ['fast'] } })
    await run()
    expect(requests.at(-1)?.body).not.toHaveProperty('reasoning')
    expect(requests.at(-1)?.body).not.toHaveProperty('provider')
    selected = ['strict', 'fast']
    await run('high')
    expect(requests.at(-1)?.body).toMatchObject({ reasoning: { effort: 'high' }, provider: { only: selected, order: selected } })
    const before = requests.length
    expect(await run('max')).toMatchObject({ type: 'finish', reason: { kind: 'error' } })
    expect(requests).toHaveLength(before)
  })
  it('keeps each concurrent call’s gateway message and failure type', async () => {
    const model = 'anthropic/claude-sonnet-5.5'
    const call = await adapter().prepareCall('polza', model)
    await Promise.all(gatewayFailures.map(async ({ name, status, message, code, billing }) => {
      const alerts: unknown[] = []
      const chunks: StreamChunk[] = []
      for await (const chunk of withGatewayErrors(() => call.stream({
        provider: 'polza', model,
        messages: [{ role: 'user', content: [{ type: 'text', text: `gateway-test:${name}:` }] }],
      } as never), alert => { alerts.push(alert) })) chunks.push(chunk)
      expect(chunks.at(-1), name).toMatchObject({ type: 'finish', reason: { kind: 'error', failure: {
        message, ...(status >= 400 ? { status } : {}), ...(code === undefined ? {} : { code }),
      } } })
      expect(alerts, name).toEqual(billing === undefined ? [] : [{ kind: billing, message, at: expect.any(Number) }])
    }))
  })

  it('lists the configured models and resolves reasoning efforts', async () => {
    const llm = adapter()
    const listed = await llm.listModels('polza')
    expect(listed.map(model => model.id)).toContain('anthropic/claude-sonnet-5.5')
    const info = await llm.resolveModel('polza', 'anthropic/claude-sonnet-5.5')
    expect(info.reasoning?.efforts.map(effort => effort.id)).toEqual(['low', 'medium', 'high'])
    expect(info.context?.contextWindow).toBe(1_000_000)
  })

  it('preserves upstream priority for prepared calls and drops routing in auto mode', async () => {
    const model = 'anthropic/claude-sonnet-5.5'
    let selected = ['amazon-bedrock/eu-west-1', 'anthropic']
    const call = await adapter(id => id === model ? selected : undefined).prepareCall('polza', model)
    const run = async () => {
      const chunks: StreamChunk[] = []
      for await (const chunk of call.stream({
        provider: 'polza',
        model,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Привет' }] }],
      } as never)) chunks.push(chunk)
      expect(chunks.at(-1)?.type).toBe('finish')
      return requests.at(-1)?.body
    }
    expect((await run())?.provider).toEqual({
      only: ['amazon-bedrock/eu-west-1', 'anthropic'],
      order: ['amazon-bedrock/eu-west-1', 'anthropic'],
      allow_fallbacks: true,
    })
    selected = ['anthropic', 'amazon-bedrock/eu-west-1']
    expect((await run())?.provider).toMatchObject({ order: ['anthropic', 'amazon-bedrock/eu-west-1'] })
    selected = []
    expect(await run()).not.toHaveProperty('provider')
  })

  it('streams text and usage with the Polza wire dialect', async () => {
    const chunks: StreamChunk[] = []
    for await (const chunk of adapter().stream({
      provider: 'polza',
      model: 'anthropic/claude-sonnet-5.5',
      reasoningEffort: 'high',
      maxTokens: 1000,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Привет' }] }],
    } as never)) chunks.push(chunk)

    const request = requests.at(-1)
    expect(request?.auth).toBe('Bearer pza_test_key_123456')
    expect(request?.body).toMatchObject({ model: 'anthropic/claude-sonnet-5.5', stream: true, max_tokens: 1000, reasoning: { effort: 'high' } })
    expect(request?.body).not.toHaveProperty('store')
    expect(request?.body).not.toHaveProperty('provider')

    const text = chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => (chunk as { text: string }).text).join('')
    expect(text).toBe('Привет из Пользы')
    const types = chunks.map(chunk => chunk.type)
    expect(types.at(-1)).toBe('finish')
    expect(types.indexOf('usage')).toBeLessThan(types.indexOf('finish'))
  })
})
