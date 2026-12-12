export interface ChatRoute {
  baseUrl: string
  alternateAfterConnectFailure?: () => string
}

/** Only errors known to occur before HTTP request transmission can move a generation. */
function failedToEstablishConnection(error: unknown): boolean {
  if (!(error instanceof Error) || error.name === 'AbortError') return false
  if (error instanceof AggregateError) {
    return error.errors.length > 0 && error.errors.every(failedToEstablishConnection)
  }
  const { code, syscall } = error as NodeJS.ErrnoException
  if (code === 'UND_ERR_CONNECT_TIMEOUT') return true
  if (syscall === 'getaddrinfo' && (code === 'ENOTFOUND' || code === 'EAI_AGAIN')) return true
  if (syscall === 'connect' && ['ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'ETIMEDOUT'].includes(code ?? '')) return true
  return error.cause !== undefined && failedToEstablishConnection(error.cause)
}

export function chatFetch(fetchImpl: typeof fetch, route: ChatRoute | undefined): typeof fetch {
  const switchToAlternate = route?.alternateAfterConnectFailure
  if (route === undefined || switchToAlternate === undefined) return fetchImpl
  const primary = new URL(`${route.baseUrl}/chat/completions`)
  let alternate: URL | undefined

  return async (input, init) => {
    // The OpenAI client submits a serialized JSON string. Do not replay streaming bodies.
    if (input instanceof Request || init?.method !== 'POST' || typeof init.body !== 'string') return fetchImpl(input, init)
    const url = new URL(input)
    if (url.origin !== primary.origin || url.pathname !== primary.pathname) return fetchImpl(input, init)
    // A connection failure while following a redirect could come after the POST was delivered.
    const options = { ...init, redirect: 'error' as const }
    if (alternate !== undefined) {
      alternate.search = url.search
      return fetchImpl(alternate, options)
    }
    try {
      return await fetchImpl(input, options)
    } catch (error) {
      if (init.signal?.aborted || !failedToEstablishConnection(error)) throw error
      alternate = new URL(`${switchToAlternate()}/chat/completions`)
      alternate.search = url.search
      return fetchImpl(alternate, options)
    }
  }
}
