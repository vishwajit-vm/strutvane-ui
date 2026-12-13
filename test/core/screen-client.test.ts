// RFC-0016 §3.2, §3.5, §3.6: GET-only requests to the manifest's origin, typed problems with
// Retry-After, read retries, and readers that turn untrusted bodies into checked shapes.
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { isApiProblemError } from '../../src/core/problems.ts'
import {
  createLimiter,
  createScreenClient,
  MAX_RETRY_AFTER_MS,
  parseRetryAfter,
  readDetailRow,
  readGridLayout,
  readTimelinePage,
  readWidgetValue,
  retryAfterOf,
  ScreenProblemError,
  sharedPeriods,
} from '../../src/core/screen-client.ts'
import { fillEndpoint } from '../../src/core/screen-data.ts'

const MANIFEST = 'https://app.example/.well-known/strutvane.json'

function recorder(respond: (url: URL) => Response | Promise<Response> = () => json({ ok: true })) {
  const calls: { url: URL; init: RequestInit | undefined }[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push({ url, init })
    return respond(url)
  }) as typeof globalThis.fetch
  return { calls, fetch }
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

const instant = async () => undefined

describe('createScreenClient', () => {
  test('GET to the manifest origin, declared params encoded, credentials and headers', async () => {
    const r = recorder()
    const client = createScreenClient({
      manifestUrl: MANIFEST,
      fetch: r.fetch,
      credentials: 'include',
      headers: () => ({ authorization: 'Bearer t' }),
    })
    expect(client.origin).toBe('https://app.example')
    await client.get('/api/_dashboards/sales', { period: '30d', q: 'a&b=c' })
    const call = r.calls[0]
    expect(call?.url.href).toBe('https://app.example/api/_dashboards/sales?period=30d&q=a%26b%3Dc')
    expect(call?.init?.method).toBe('GET')
    expect(call?.init?.credentials).toBe('include')
    expect(call?.init?.headers).toMatchObject({ authorization: 'Bearer t' })
    expect(call?.init?.body).toBeUndefined()
    // A redirect would leave the declared path (or host): refused by fetch itself.
    expect(call?.init?.redirect).toBe('error')
  })

  test.each([
    '//evil.example/x',
    'https://evil.example/x',
    'javascript:alert(1)',
    '/\\evil.example',
    '/api/../admin',
    '/api/./x',
    '/api/%2e%2e/admin',
    '/api/x?y=1',
    '/api/{id}',
    'api/x',
    '',
  ])('refuses %j before sending anything', async (endpoint) => {
    const r = recorder()
    const client = createScreenClient({ manifestUrl: MANIFEST, fetch: r.fetch })
    const error = await client.get(endpoint).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ScreenProblemError)
    expect(r.calls).toHaveLength(0)
  })

  test('a filled detail endpoint (with %XX) is allowed; parameter names are checked', async () => {
    const r = recorder()
    const client = createScreenClient({ manifestUrl: MANIFEST, fetch: r.fetch })
    await client.get(fillEndpoint('/api/entries/{id}', 'id', 'e-1') ?? '')
    expect(r.calls[0]?.url.pathname).toBe('/api/entries/e-1')
    // An escaped segment (an app filling its own path) still has to parse back to itself.
    await client.get('/api/entries/a%2Fb%20c')
    expect(r.calls[1]?.url.pathname).toBe('/api/entries/a%2Fb%20c')
    await expect(client.get('/api/entries/%2E%2E')).rejects.toBeInstanceOf(ScreenProblemError)
    await expect(client.get('/api/x', { 'Bad Name': 'x' })).rejects.toBeInstanceOf(
      ScreenProblemError,
    )
    await expect(client.get('/api/x', { __proto__x: 'x' })).rejects.toBeInstanceOf(
      ScreenProblemError,
    )
    expect(r.calls).toHaveLength(2)
  })

  test('fuzz: whatever the endpoint, a request only ever goes to the manifest origin', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), async (endpoint) => {
        const r = recorder()
        const client = createScreenClient({ manifestUrl: MANIFEST, fetch: r.fetch, readRetries: 0 })
        await client.get(endpoint).catch(() => undefined)
        for (const call of r.calls) {
          expect(call.url.origin).toBe('https://app.example')
          expect(call.url.pathname).toBe(endpoint)
        }
      }),
      { numRuns: 500 },
    )
  })

  test('problems are typed and keep Retry-After; 429 and 503 are not retried', async () => {
    for (const status of [429, 503]) {
      const r = recorder(() =>
        json({ type: 'about:blank', title: 'x', status, code: 'rate_limited' }, status, {
          'retry-after': '7',
        }),
      )
      const client = createScreenClient({ manifestUrl: MANIFEST, fetch: r.fetch, sleep: instant })
      const error = await client.get('/api/x').catch((e: unknown) => e)
      expect(isApiProblemError(error)).toBe(true)
      expect(retryAfterOf(error)).toBe(7000)
      expect(r.calls).toHaveLength(1)
    }
  })

  test('reads are retried on 5xx and offline, at most readRetries times', async () => {
    let n = 0
    const r = recorder(() => {
      n++
      return n < 3 ? json({}, 502) : json({ data: [] })
    })
    const client = createScreenClient({ manifestUrl: MANIFEST, fetch: r.fetch, sleep: instant })
    await expect(client.get('/api/x')).resolves.toEqual({ data: [] })
    expect(r.calls).toHaveLength(3)

    const offline = createScreenClient({
      manifestUrl: MANIFEST,
      fetch: (async () => {
        throw new TypeError('offline')
      }) as typeof fetch,
      sleep: instant,
      readRetries: 1,
    })
    const error = await offline.get('/api/x').catch((e: unknown) => e)
    expect((error as ScreenProblemError).problem.code).toBe('network_error')
  })

  test('4xx is never retried; a non-JSON 2xx is internal_error; an abort is re-thrown', async () => {
    const r = recorder(() => json({}, 404))
    const client = createScreenClient({ manifestUrl: MANIFEST, fetch: r.fetch, sleep: instant })
    expect(
      ((await client.get('/api/x').catch((e) => e)) as ScreenProblemError).problem.status,
    ).toBe(404)
    expect(r.calls).toHaveLength(1)

    const html = createScreenClient({
      manifestUrl: MANIFEST,
      fetch: (async () => new Response('<html>')) as typeof fetch,
    })
    const error = (await html.get('/api/x').catch((e) => e)) as ScreenProblemError
    expect(error.problem.code).toBe('internal_error')

    const controller = new AbortController()
    const aborting = createScreenClient({
      manifestUrl: MANIFEST,
      fetch: (async () => {
        controller.abort()
        throw new DOMException('aborted', 'AbortError')
      }) as typeof fetch,
    })
    await expect(aborting.get('/api/x', {}, controller.signal)).rejects.toHaveProperty(
      'name',
      'AbortError',
    )
  })
})

test('a body larger than a screen reads is refused, declared or not', async () => {
  const big = createScreenClient({
    manifestUrl: MANIFEST,
    fetch: (async () =>
      new Response('[]', { headers: { 'content-length': '999999999' } })) as typeof fetch,
  })
  expect(((await big.get('/api/x').catch((e) => e)) as ScreenProblemError).problem.code).toBe(
    'internal_error',
  )
  const huge = createScreenClient({
    manifestUrl: MANIFEST,
    fetch: (async () => new Response(`"${'x'.repeat(5_000_001)}"`)) as typeof fetch,
  })
  expect(((await huge.get('/api/x').catch((e) => e)) as ScreenProblemError).local).toBe(true)
})

describe('parseRetryAfter', () => {
  test('seconds, dates, caps and garbage', () => {
    const now = Date.parse('2026-12-13T12:00:00Z')
    expect(parseRetryAfter('30', now)).toBe(30_000)
    expect(parseRetryAfter('999999999', now)).toBe(MAX_RETRY_AFTER_MS)
    expect(parseRetryAfter('Sun, 13 Dec 2026 12:00:10 GMT', now)).toBe(10_000)
    expect(parseRetryAfter('Sun, 13 Dec 2026 11:00:00 GMT', now)).toBe(0)
    expect(parseRetryAfter('soon', now)).toBeUndefined()
    expect(parseRetryAfter(null, now)).toBeUndefined()
    expect(retryAfterOf(new Error('x'))).toBeUndefined()
  })
})

describe('readers', () => {
  test('readTimelinePage: rows, cursor, hasMore only with a cursor', () => {
    expect(
      readTimelinePage(
        {
          data: [{ id: 'a' }, { id: 2 }],
          meta: { page: { size: 2, hasMore: true, nextCursor: 'c' } },
        },
        'id',
      ),
    ).toEqual({ rows: [{ id: 'a' }, { id: 2 }], dropped: 0, hasMore: true, nextCursor: 'c' })
    expect(readTimelinePage({ data: [], meta: { page: { hasMore: true } } }, 'id')).toEqual({
      rows: [],
      dropped: 0,
      hasMore: false,
    })
    expect(
      readTimelinePage({ data: [{ id: '..' }, { id: null }, {}, { id: '' }, { id: 'ok' }] }, 'id'),
    ).toEqual({ rows: [{ id: 'ok' }], dropped: 4, hasMore: false })
    expect(readTimelinePage({ data: [], next_cursor: 'x' }, 'id').hasMore).toBe(false)
  })

  test.each([[null], [{}], [{ data: {} }], [{ data: ['x'] }]])(
    'readTimelinePage refuses %j',
    (body) => {
      expect(() => readTimelinePage(body, 'id')).toThrow(ScreenProblemError)
    },
  )

  test('readDetailRow', () => {
    expect(readDetailRow({ data: { id: 'a' } })).toEqual({ id: 'a' })
    expect(() => readDetailRow({ id: 'a' })).toThrow(ScreenProblemError)
  })

  const widget = {
    name: 'revenue',
    kind: 'stat',
    label: 'Revenue',
    description: null,
    span: 4,
    fn: 'sum',
    periods: ['30d', '7d'],
    interval: null,
    format: 'currency',
    href: '/api/_dashboards/sales/widgets/revenue',
  }

  test('readGridLayout: display from kind (dashboards 0.1) or display; bad widgets dropped', () => {
    const layout = readGridLayout({
      version: 1,
      dashboard: { name: 'sales' },
      widgets: [
        widget,
        { ...widget, name: 'trend', kind: 'trend', display: 'bar' },
        { ...widget, name: 'top', kind: 'table' },
        { ...widget, name: 'evil', href: '//evil.example' },
        { ...widget, name: 'evil2', href: '/api/x?y=1' },
        { ...widget, name: 'wide', span: 13 },
        { ...widget, name: 'pie', kind: 'pie' },
        { ...widget, name: 'pie2', display: 'pie' },
        { ...widget, name: 'badp', periods: ['30 days'] },
        { ...widget, name: 'Bad' },
        { ...widget, name: 'nolabel', label: '‮' },
        { ...widget, name: 'fmt', format: 'html' },
        widget,
      ],
    })
    expect(layout.widgets.map((w) => [w.name, w.display])).toEqual([
      ['revenue', 'stat'],
      ['trend', 'bar'],
      ['top', 'table'],
    ])
    expect(layout.dropped).toBe(10)
    expect(() => readGridLayout({ version: 2, widgets: [] })).toThrow(ScreenProblemError)
    expect(() => readGridLayout({ version: 1 })).toThrow(ScreenProblemError)
  })

  test('readWidgetValue checks the kind against the display', () => {
    const base = {
      version: 1,
      dashboard: 'sales',
      widget: 'w',
      fn: 'sum',
      period: '30d',
      window: null,
      computedAt: 'x',
    }
    expect(
      readWidgetValue(
        { ...base, kind: 'stat', value: 1, previous: null, previousWindow: null, change: null },
        'stat',
      ),
    ).toEqual({
      kind: 'stat',
      value: 1,
      previous: null,
      change: null,
    })
    expect(
      readWidgetValue(
        {
          ...base,
          kind: 'trend',
          interval: 'day',
          points: [{ start: '2026-12-01T00:00:00.000Z', value: null }],
        },
        'bar',
      ),
    ).toEqual({ kind: 'trend', points: [{ start: '2026-12-01T00:00:00.000Z', value: null }] })
    expect(
      readWidgetValue(
        { ...base, kind: 'table', groupBy: 'x', rows: [{ key: null, value: 2 }], truncated: true },
        'table',
      ),
    ).toEqual({
      kind: 'table',
      rows: [{ key: null, value: 2 }],
      truncated: true,
    })
    for (const [body, display] of [
      [{ ...base, kind: 'stat', value: 1 }, 'line'],
      [{ ...base, kind: 'stat', value: '1' }, 'stat'],
      [{ ...base, kind: 'trend', points: [{ start: 1, value: 1 }] }, 'line'],
      [{ ...base, kind: 'trend', points: 'x' }, 'line'],
      [{ ...base, kind: 'table', rows: [{ key: 1, value: 1 }], truncated: false }, 'table'],
      [{ ...base, kind: 'table', rows: [] }, 'table'],
      [{ ...base, version: 2, kind: 'stat', value: 1 }, 'stat'],
      ['x', 'stat'],
    ] as const)
      expect(() => readWidgetValue(body, display)).toThrow(ScreenProblemError)
  })

  test('sharedPeriods: periods every widget with periods lists, in the first one’s order', () => {
    expect(
      sharedPeriods([
        { periods: ['30d', '7d'] },
        { periods: [] },
        { periods: ['7d', '1y', '30d'] },
      ]),
    ).toEqual(['30d', '7d'])
    expect(sharedPeriods([{ periods: ['30d'] }, { periods: ['7d'] }])).toEqual([])
    expect(sharedPeriods([{ periods: [] }])).toEqual([])
  })
})

describe('createLimiter', () => {
  test('never more than max at once, everything runs, failures free their slot', async () => {
    const limiter = createLimiter(4)
    let peak = 0
    const tasks = Array.from({ length: 20 }, (_, i) =>
      limiter.run(async () => {
        peak = Math.max(peak, limiter.active)
        await new Promise((r) => setTimeout(r, 2))
        if (i % 5 === 0) throw new Error('boom')
        return i
      }),
    )
    const results = await Promise.allSettled(tasks)
    expect(peak).toBeLessThanOrEqual(4)
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(16)
    expect(limiter.active).toBe(0)
  })
})
