import { describe, expect, it, vi } from 'vitest'
import { PolzaEndpoints } from '../src/endpoints.ts'
import { startLoopbackLogin } from '../src/oauth.ts'

const primary = 'https://polza.ai/api'
const alternate = 'https://api-alt.polza.ai/api'
const key = 'pza_test_only'
const fakeKeyEndpoint = () => Response.json({ label: 'test', limit: null })

describe('Polza endpoint selection', () => {
  it('shares a check and keeps a reachable primary', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => fakeKeyEndpoint())
    const endpoints = new PolzaEndpoints(primary, fetchImpl)
    expect(await Promise.all([endpoints.apiBase(key), endpoints.apiBase(key)])).toEqual([primary, primary])
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledWith(`${primary}/v1/key`, expect.objectContaining({
      headers: { accept: 'application/json', authorization: `Bearer ${key}` }, redirect: 'manual',
    }))
  })

  it('chooses the alternate on a connection error and eventually rechecks the primary', async () => {
    let time = 0
    const fetchImpl = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('connection reset'))
      .mockImplementation(async () => fakeKeyEndpoint())
    const endpoints = new PolzaEndpoints(primary, fetchImpl, () => time)
    expect(await endpoints.apiBase(key)).toBe(alternate)
    expect(await endpoints.apiBase(key)).toBe(alternate)
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([`${primary}/v1/key`, `${alternate}/v1/key`])
    time = 31_000
    expect(await endpoints.apiBase(key)).toBe(primary)
  })

  it('recognizes a block page with HTTP 400', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('<html>Blocked</html>', { status: 400, headers: { 'content-type': 'text/html' } }))
      .mockImplementation(async () => fakeKeyEndpoint())
    expect(await new PolzaEndpoints(primary, fetchImpl).apiBase(key)).toBe(alternate)
  })

  it('keeps using the alternate for subsequent chat turns after a connection failure', async () => {
    let time = 0
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => fakeKeyEndpoint())
    const endpoints = new PolzaEndpoints(primary, fetchImpl, () => time)
    const route = await endpoints.chatRoute(key)
    expect(route.baseUrl).toBe(`${primary}/v1`)
    expect(route.alternateAfterConnectFailure?.()).toBe(`${alternate}/v1`)
    expect(await endpoints.chatRoute(key)).toEqual({ baseUrl: `${alternate}/v1` })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    time = 31_000
    expect((await endpoints.chatRoute(key)).baseUrl).toBe(`${primary}/v1`)
  })

  it.each([400, 401, 403, 429])('keeps a structured Polza response with HTTP %i on the primary', async (status) => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ error: { code: 'ERROR' } }, { status }))
    expect(await new PolzaEndpoints(primary, fetchImpl).apiBase(key)).toBe(primary)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('reports when both endpoints are unavailable without following redirects', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => Response.redirect('https://unrelated.example/'))
    await expect(new PolzaEndpoints(primary, fetchImpl).apiBase(key)).rejects.toThrow('основному и запасному')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl.mock.calls.every(([, init]) => init?.redirect === 'manual')).toBe(true)
  })

  it('leaves an explicitly configured API alone', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
    const custom = 'https://test.example/api'
    const endpoints = new PolzaEndpoints(custom, fetchImpl)
    expect(await endpoints.apiBase(key)).toBe(custom)
    expect(await endpoints.loginBase(base => `${base}/auth/authorize`)).toBe(custom)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('starts OAuth on the working endpoint and exchanges the code there once', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('unreachable'))
      .mockResolvedValueOnce(Response.redirect('https://polza.ai/oauth/consent'))
      .mockResolvedValueOnce(Response.json({ key }))
    const endpoints = new PolzaEndpoints(primary, fetchImpl)
    const login = await startLoopbackLogin({
      baseUrl: primary, selectBase: (authorize, signal) => endpoints.loginBase(authorize, signal),
      appName: 'Harness test', fetchImpl,
    })
    try {
      const authorize = new URL(login.url)
      expect(authorize.origin).toBe('https://api-alt.polza.ai')
      const callback = new URL(authorize.searchParams.get('callback_url')!)
      callback.searchParams.set('state', authorize.searchParams.get('state')!)
      callback.searchParams.set('code', 'fixture-code')
      expect((await fetch(callback)).status).toBe(200)
      await expect(login.key).resolves.toBe(key)
      expect(fetchImpl.mock.calls.filter(([, init]) => init?.method === 'POST')).toEqual([
        [`${alternate}/auth/token`, expect.objectContaining({ redirect: 'error' })],
      ])
    } finally {
      login.close()
    }
  })
})
