import { POLZA_DEFAULT_BASE_URL } from './contract.ts'
import type { ChatRoute } from './chat-transport.ts'

const ALTERNATE_BASE_URL = 'https://api-alt.polza.ai/api'
const CONSENT_URL = 'https://polza.ai/oauth/consent'
const PROBE_TIMEOUT_MS = 3_000
const ROUTE_TTL_MS = 30_000
const FAILURE_TTL_MS = 5_000

interface ApiChoice {
  key: string | undefined
  expires: number
  result: Promise<string>
}

/** Choose an origin before sending an operation, or after a confirmed failure to connect. */
export class PolzaEndpoints {
  private apiChoice: ApiChoice | undefined

  constructor(
    private readonly primary: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  apiBase(key?: string): Promise<string> {
    if (this.primary !== POLZA_DEFAULT_BASE_URL) return Promise.resolve(this.primary)
    const previous = this.apiChoice
    if (previous !== undefined && previous.key === key && previous.expires > this.now()) return previous.result
    const choice: ApiChoice = {
      key,
      expires: Infinity,
      result: this.choose(base => this.checkApi(base, key)),
    }
    this.apiChoice = choice
    void choice.result.then(
      () => { choice.expires = this.now() + ROUTE_TTL_MS },
      () => { choice.expires = this.now() + FAILURE_TTL_MS },
    )
    return choice.result
  }

  async chatRoute(key: string): Promise<ChatRoute> {
    const base = await this.apiBase(key)
    return {
      baseUrl: `${base}/v1`,
      ...(base !== POLZA_DEFAULT_BASE_URL || this.primary !== POLZA_DEFAULT_BASE_URL ? {} : {
        alternateAfterConnectFailure: () => {
          this.apiChoice = { key, expires: this.now() + ROUTE_TTL_MS, result: Promise.resolve(ALTERNATE_BASE_URL) }
          return `${ALTERNATE_BASE_URL}/v1`
        },
      }),
    }
  }

  loginBase(authorizeUrl: (base: string) => string, signal?: AbortSignal): Promise<string> {
    return this.choose(async (base) => {
      const url = authorizeUrl(base)
      return this.probe(url, {}, signal, async response => {
        const location = response.headers.get('location')
        if (response.status >= 300 && response.status < 400 && location !== null) {
          const target = new URL(location, url)
          return target.origin + target.pathname === CONSENT_URL
        }
        // An OAuth request rejected by Polza should keep its original error.
        return response.status === 400 && await this.hasPolzaError(response)
      })
    }, signal)
  }

  private async choose(check: (base: string) => Promise<boolean>, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted()
    if (this.primary !== POLZA_DEFAULT_BASE_URL) return this.primary
    if (await check(this.primary)) return this.primary
    signal?.throwIfAborted()
    if (await check(ALTERNATE_BASE_URL)) return ALTERNATE_BASE_URL
    signal?.throwIfAborted()
    throw new Error('Не удалось подключиться к основному и запасному адресам API Пользы.')
  }

  private async checkApi(base: string, key: string | undefined): Promise<boolean> {
    return this.probe(`${base}/v1/key`, {
      accept: 'application/json',
      ...(key === undefined ? {} : { authorization: `Bearer ${key}` }),
    }, undefined, async response => {
      if (response.ok) return this.isJson(response)
      if (response.status === 429) return true
      return [400, 401, 403].includes(response.status) && await this.hasPolzaError(response)
    })
  }

  private async probe(
    url: string,
    headers: Record<string, string>,
    signal: AbortSignal | undefined,
    isReachable: (response: Response) => Promise<boolean>,
  ): Promise<boolean> {
    const deadline = AbortSignal.timeout(PROBE_TIMEOUT_MS)
    try {
      const response = await this.fetchImpl(url, {
        headers,
        redirect: 'manual',
        signal: signal === undefined ? deadline : AbortSignal.any([deadline, signal]),
      })
      try {
        return await isReachable(response)
      } finally {
        if (!response.bodyUsed) void response.body?.cancel().catch(() => {})
      }
    } catch {
      signal?.throwIfAborted()
      return false
    }
  }

  private isJson(response: Response): boolean {
    return /\b(?:application\/json|[\w.-]+\+json)\b/iu.test(response.headers.get('content-type') ?? '')
  }

  private async hasPolzaError(response: Response): Promise<boolean> {
    if (!this.isJson(response)) return false
    const body = await response.json() as { error?: { code?: unknown } } | null
    return typeof body?.error?.code === 'string'
  }
}
