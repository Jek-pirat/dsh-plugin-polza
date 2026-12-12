import { describe, expect, it, vi } from 'vitest'
import { chatFetch } from '../src/chat-transport.ts'

const primary = 'https://polza.ai/api/v1'
const alternate = 'https://api-alt.polza.ai/api/v1'
const request = { method: 'POST', body: '{"stream":true}', headers: { authorization: 'Bearer pza_fixture' } }
const completion = '/chat/completions'
const withCause = (code: string, syscall?: string) => new TypeError('fetch failed', {
  cause: Object.assign(new Error(code), { code, syscall }),
})

describe('Polza chat connection fallback', () => {
  it.each([
    withCause('UND_ERR_CONNECT_TIMEOUT'),
    withCause('ENOTFOUND', 'getaddrinfo'),
    withCause('ECONNREFUSED', 'connect'),
  ])('switches the same POST only after a confirmed connection failure', async (error) => {
    const send = vi.fn<typeof fetch>().mockRejectedValueOnce(error).mockResolvedValueOnce(new Response('SSE fixture'))
    const selectAlternate = vi.fn(() => alternate)
    const wrapped = chatFetch(send, { baseUrl: primary, alternateAfterConnectFailure: selectAlternate })
    expect(await (await wrapped(`${primary}${completion}?q=1`, request)).text()).toBe('SSE fixture')
    expect(send.mock.calls.map(([url]) => String(url))).toEqual([
      `${primary}${completion}?q=1`, `${alternate}${completion}?q=1`,
    ])
    expect(send.mock.calls[1]?.[1]).toEqual({ ...request, redirect: 'error' })
    expect(selectAlternate).toHaveBeenCalledTimes(1)
  })

  it.each([
    withCause('UND_ERR_SOCKET'),
    withCause('UND_ERR_HEADERS_TIMEOUT'),
    withCause('ECONNRESET', 'read'),
    withCause('ETIMEDOUT'),
    new DOMException('request cancelled', 'AbortError'),
    new AggregateError([withCause('ECONNREFUSED', 'connect'), withCause('UND_ERR_SOCKET')]),
  ])('does not repeat a POST if the error could occur after submission', async (error) => {
    const send = vi.fn<typeof fetch>().mockRejectedValue(error)
    const selectAlternate = vi.fn(() => alternate)
    await expect(chatFetch(send, { baseUrl: primary, alternateAfterConnectFailure: selectAlternate })(
      `${primary}${completion}`, request,
    )).rejects.toBe(error)
    expect(send).toHaveBeenCalledTimes(1)
    expect(selectAlternate).not.toHaveBeenCalled()
  })

  it('has no retry on an HTTP response or an already cancelled request', async () => {
    const send = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: { code: 'BAD_REQUEST' } }, { status: 400 }))
      .mockRejectedValueOnce(withCause('UND_ERR_CONNECT_TIMEOUT'))
    const selectAlternate = vi.fn(() => alternate)
    const wrapped = chatFetch(send, { baseUrl: primary, alternateAfterConnectFailure: selectAlternate })
    expect((await wrapped(`${primary}${completion}`, request)).status).toBe(400)
    await expect(wrapped(`${primary}${completion}`, { ...request, signal: AbortSignal.abort() })).rejects.toThrow()
    expect(send).toHaveBeenCalledTimes(2)
    expect(selectAlternate).not.toHaveBeenCalled()
  })

  it('does not try the primary again if the alternate also fails', async () => {
    const failure = withCause('ECONNREFUSED', 'connect')
    const send = vi.fn<typeof fetch>().mockRejectedValue(failure)
    await expect(chatFetch(send, { baseUrl: primary, alternateAfterConnectFailure: () => alternate })(
      `${primary}${completion}`, request,
    )).rejects.toBe(failure)
    expect(send.mock.calls.map(([url]) => String(url))).toEqual([
      `${primary}${completion}`, `${alternate}${completion}`,
    ])
  })
})
