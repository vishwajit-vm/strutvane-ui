// Issue #60: a detail record comes with its belongsTo titles (`?include=`) when the transport and
// the server allow it, and falls back to a plain GET (remembered) when they don't.
import type { ResourceDescriptor, ResourceManifest } from '@strutvane/framework/contracts'
import { describe, expect, test, vi } from 'vitest'
import { createHttpClient } from '../../src/core/http-client.ts'
import { ApiProblemError } from '../../src/core/problems.ts'
import {
  belongsToIncludes,
  includeNameFor,
  loadRecordWithIncludes,
  MAX_RECORD_INCLUDES,
  refusedIncludeNames,
} from '../../src/core/record-includes.ts'
import type { ResourceApi } from '../../src/core/types.ts'
import { field, resource, withCapabilities } from '../fixtures/manifest.ts'

const fk = (name: string, target: string) =>
  field({
    name,
    type: 'belongsTo',
    label: name,
    relation: { kind: 'belongsTo', target, foreignKey: name },
  })

const doctor = resource({
  name: 'Doctor',
  path: 'doctors',
  titleField: 'name',
  fields: [field({ name: 'id', type: 'id', label: 'Id' })],
})
const department = resource({
  name: 'Department',
  path: 'departments',
  titleField: 'name',
  fields: [field({ name: 'id', type: 'id', label: 'Id' })],
})
const encounter = resource({
  name: 'Encounter',
  path: 'encounters',
  fields: [
    field({ name: 'id', type: 'id', label: 'Id' }),
    fk('doctor_id', 'Doctor'),
    fk('department_id', 'Department'),
    field({ name: 'notes', type: 'text', label: 'Notes' }),
  ],
})
const manifest: Pick<ResourceManifest, 'resources'> = {
  resources: [encounter, doctor, department],
}

function problemResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ type: 'about:blank', title: 't', status, ...body }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  })
}

/**
 * A fake API server over `fetch`: answers `GET /api/encounters/12`, embedding the relations it
 * allows (`allowed`), refusing others the way the framework does, or answering `answer()` first.
 */
function server(
  opts: { allowed?: readonly string[]; answer?: (url: URL) => Response | undefined } = {},
) {
  const urls: string[] = []
  const allowed = new Set(opts.allowed ?? ['doctor', 'department'])
  const fetch = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input))
    urls.push(decodeURIComponent(`${url.pathname}${url.search}`))
    const early = opts.answer?.(url)
    if (early) return early
    const record: Record<string, unknown> = {
      id: 12,
      doctor_id: 4361,
      department_id: 1102,
      notes: 'ok',
    }
    const include = url.searchParams.get('include')
    if (include) {
      const names = include.split(',')
      const refused = names.filter((n) => !allowed.has(n))
      if (refused.length > 0)
        return problemResponse(422, {
          code: 'validation_failed',
          issues: refused.map((relation) => ({
            path: ['query', 'include'],
            code: 'include_not_allowed',
            params: { relation },
            message: 'Not allowed.',
          })),
        })
      if (names.includes('doctor')) record['doctor'] = { id: 4361, name: 'Dr Rao' }
      if (names.includes('department')) record['department'] = null
    }
    return new Response(JSON.stringify({ data: record }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  })
  const api = createHttpClient({ baseUrl: 'https://hms.test/api', fetch, readRetries: 0 })
  return { api, urls, fetch }
}

describe('includeNameFor: the framework’s relation name for a foreign key', () => {
  test.each([
    ['doctor_id', 'doctor'],
    ['from_warehouse_id', 'fromWarehouse'],
    ['authorId', 'author'],
    ['customer', undefined],
    ['id', undefined],
    ['_id', undefined],
    ['x__id', 'x'],
    ['9lives_id', undefined],
  ])('%s → %s', (name, expected) => {
    expect(includeNameFor(name)).toBe(expected)
  })
})

describe('belongsToIncludes', () => {
  test('one entry per guessable belongsTo whose target this actor may list', () => {
    expect(belongsToIncludes(encounter, manifest).map((i) => [i.field.name, i.name])).toEqual([
      ['doctor_id', 'doctor'],
      ['department_id', 'department'],
    ])
    const hidden = { resources: [encounter, withCapabilities(doctor, { list: false })] }
    // No Department in the manifest, Doctor not listable: nothing to include.
    expect(belongsToIncludes(encounter, hidden)).toEqual([])
  })

  test('skips refused names, names that are also fields, and stops at the include cap', () => {
    expect(belongsToIncludes(encounter, manifest, new Set(['doctor'])).map((i) => i.name)).toEqual([
      'department',
    ])
    const clash = resource({
      name: 'Clash',
      path: 'clashes',
      fields: [fk('doctor_id', 'Doctor'), field({ name: 'doctor', type: 'string', label: 'D' })],
    })
    expect(belongsToIncludes(clash, manifest)).toEqual([])
    const many = resource({
      name: 'Many',
      path: 'many',
      fields: Array.from({ length: 8 }, (_, i) => fk(`doc${i}_id`, 'Doctor')),
    })
    expect(belongsToIncludes(many, manifest)).toHaveLength(MAX_RECORD_INCLUDES)
  })
})

describe('refusedIncludeNames', () => {
  const problem = (status: number, issues?: unknown[]) =>
    new ApiProblemError({
      type: 't',
      title: 't',
      status,
      code: 'x',
      ...(issues ? { issues: issues as never } : {}),
    })
  test('names from include_not_allowed issues; [] when the server doesn’t say which', () => {
    const named = problem(422, [
      {
        path: ['query', 'include'],
        field: 'query.include',
        code: 'include_not_allowed',
        params: { relation: 'doctor' },
        message: 'm',
      },
    ])
    expect(refusedIncludeNames(named, ['doctor', 'department'])).toEqual(['doctor'])
    expect(refusedIncludeNames(problem(422), ['doctor'])).toEqual([])
    expect(refusedIncludeNames(problem(400), ['doctor'])).toEqual([])
    expect(refusedIncludeNames(problem(403), ['doctor'])).toEqual([])
    // A name we never asked for, or another issue code: not trusted, drop them all.
    const other = problem(422, [
      {
        path: ['query', 'include'],
        field: 'query.include',
        code: 'unknown_parameter',
        message: 'm',
      },
    ])
    expect(refusedIncludeNames(other, ['doctor'])).toEqual([])
  })
  test('not a refusal: 404, 5xx, 429 and non-problem errors are the page’s to show', () => {
    expect(refusedIncludeNames(problem(404), ['doctor'])).toBeUndefined()
    expect(refusedIncludeNames(problem(500), ['doctor'])).toBeUndefined()
    expect(refusedIncludeNames(problem(429), ['doctor'])).toBeUndefined()
    expect(refusedIncludeNames(new Error('x'), ['doctor'])).toBeUndefined()
  })
})

describe('loadRecordWithIncludes (real HTTP client)', () => {
  test('one request: the titles come with the record, and the record keeps its plain shape', async () => {
    const { api, urls } = server()
    const loaded = await loadRecordWithIncludes(api, encounter, manifest, '12')
    expect(urls).toEqual(['/api/encounters/12?include=doctor,department'])
    expect(loaded.record).toEqual({ id: '12', doctor_id: 4361, department_id: 1102, notes: 'ok' })
    expect(loaded.included.get('doctor_id')).toEqual({
      target: doctor,
      record: { id: '4361', name: 'Dr Rao' },
    })
    // Embedded as null: the server shows nothing for that key (hidden or deleted).
    expect(loaded.included.get('department_id')).toEqual({ target: department, record: null })
  })

  test('a refused name is dropped, the rest retried once, and the refusal remembered', async () => {
    const { api, urls } = server({ allowed: ['department'] })
    const first = await loadRecordWithIncludes(api, encounter, manifest, '12')
    expect(urls).toEqual([
      '/api/encounters/12?include=doctor,department',
      '/api/encounters/12?include=department',
    ])
    expect([...first.included.keys()]).toEqual(['department_id'])
    urls.length = 0
    await loadRecordWithIncludes(api, encounter, manifest, '12')
    expect(urls).toEqual(['/api/encounters/12?include=department'])
  })

  test('a server without includes (422 without names): a plain GET, remembered for the resource', async () => {
    const { api, urls } = server({
      answer: (url) =>
        url.searchParams.has('include')
          ? problemResponse(422, {
              code: 'validation_failed',
              issues: [{ path: ['query', 'include'], code: 'unknown_parameter', message: 'm' }],
            })
          : undefined,
    })
    const loaded = await loadRecordWithIncludes(api, encounter, manifest, '12')
    expect(loaded.included.size).toBe(0)
    expect(loaded.record['doctor_id']).toBe(4361)
    expect(urls).toEqual(['/api/encounters/12?include=doctor,department', '/api/encounters/12'])
    urls.length = 0
    await loadRecordWithIncludes(api, encounter, manifest, '12')
    expect(urls).toEqual(['/api/encounters/12'])
  })

  test('a 403 for the includes falls back to a plain GET', async () => {
    const { api, urls } = server({
      answer: (url) =>
        url.searchParams.has('include') ? problemResponse(403, { code: 'forbidden' }) : undefined,
    })
    const loaded = await loadRecordWithIncludes(api, encounter, manifest, '12')
    expect(loaded.record.id).toBe('12')
    expect(urls).toEqual(['/api/encounters/12?include=doctor,department', '/api/encounters/12'])
  })

  test('a 404 is the page’s answer: thrown, with no second request', async () => {
    const { api, urls } = server({
      answer: () => problemResponse(404, { code: 'not_found' }),
    })
    await expect(loadRecordWithIncludes(api, encounter, manifest, '12')).rejects.toMatchObject({
      problem: { status: 404 },
    })
    expect(urls).toHaveLength(1)
  })

  test('twice refused: no third include attempt, a plain GET instead', async () => {
    let calls = 0
    const { api, urls } = server({
      answer: (url) => {
        if (!url.searchParams.has('include')) return undefined
        calls++
        const relation = calls === 1 ? 'doctor' : 'department'
        return problemResponse(422, {
          code: 'validation_failed',
          issues: [
            {
              path: ['query', 'include'],
              code: 'include_not_allowed',
              params: { relation },
              message: 'm',
            },
          ],
        })
      },
    })
    await loadRecordWithIncludes(api, encounter, manifest, '12')
    expect(urls).toEqual([
      '/api/encounters/12?include=doctor,department',
      '/api/encounters/12?include=department',
      '/api/encounters/12',
    ])
  })

  test('a custom ResourceApi (no include reader) gets one plain get, nothing assumed', async () => {
    const get = vi.fn(async () => ({ id: '12', doctor_id: 4361 }))
    const custom = { get, list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() }
    const loaded = await loadRecordWithIncludes(
      custom as unknown as ResourceApi,
      encounter,
      manifest,
      '12',
    )
    expect(get).toHaveBeenCalledWith('encounters', '12', undefined)
    expect(loaded.included.size).toBe(0)
  })

  test('a resource with nothing to include sends no include parameter', async () => {
    const { api, urls } = server()
    const plainResource: ResourceDescriptor = resource({
      name: 'Encounter',
      path: 'encounters',
      fields: [field({ name: 'id', type: 'id', label: 'Id' })],
    })
    await loadRecordWithIncludes(api, plainResource, manifest, '12')
    expect(urls).toEqual(['/api/encounters/12'])
  })

  test('an abort during the include request is passed through, never read as a refusal', async () => {
    const controller = new AbortController()
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      controller.abort()
      throw init?.signal?.reason ?? new Error('aborted')
    })
    const api = createHttpClient({ baseUrl: 'https://hms.test/api', fetch, readRetries: 0 })
    await expect(
      loadRecordWithIncludes(api, encounter, manifest, '12', controller.signal),
    ).rejects.toBeDefined()
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
