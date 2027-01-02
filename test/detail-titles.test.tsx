// @vitest-environment jsdom
// Issue #60: a detail page with several foreign keys and a related list, on the real HTTP client.
// Titles come with the record (one request, not one per title), a lookup refused with 429 is
// retried after Retry-After, and one that gives up says so: never the bare id as if it were the
// title.
import type { ResourceManifest } from '@strutvane/framework/contracts'
import { QueryClient } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, test } from 'vitest'
import { createHttpClient } from '../src/core/http-client.ts'
import { ResourceDetail } from '../src/react/ResourceDetail.tsx'
import {
  MAX_TITLE_RETRY_WAIT_MS,
  relationTitleKey,
  seedRelationTitles,
  titleRetryWait,
} from '../src/react/relations.ts'
import { field, resource } from './fixtures/manifest.ts'
import { renderWithUI } from './helpers.tsx'

const fk = (name: string, label: string, target: string, filterable = false) =>
  field({
    name,
    type: 'belongsTo',
    label,
    relation: { kind: 'belongsTo', target, foreignKey: name },
    filterOperators: filterable ? ['eq'] : [],
  })
const idField = field({ name: 'id', type: 'id', label: 'Id' })
const nameField = field({ name: 'name', type: 'string', label: 'Name' })

const patient = resource({
  name: 'Patient',
  path: 'patients',
  titleField: 'name',
  fields: [idField, nameField],
})
const doctor = resource({
  name: 'Doctor',
  path: 'doctors',
  titleField: 'name',
  fields: [idField, nameField],
})
const department = resource({
  name: 'Department',
  path: 'departments',
  titleField: 'name',
  fields: [idField, nameField],
})
const encounter = resource({
  name: 'Encounter',
  path: 'encounters',
  label: 'Encounter',
  titleField: 'code',
  fields: [
    idField,
    field({ name: 'code', type: 'string', label: 'Code' }),
    fk('patient_id', 'Patient', 'Patient'),
    fk('doctor_id', 'Doctor', 'Doctor'),
    fk('department_id', 'Department', 'Department'),
  ],
})
const caseNote = resource({
  name: 'CaseNote',
  path: 'case-notes',
  pluralLabel: 'Case notes',
  titleField: 'text',
  fields: [
    idField,
    field({ name: 'text', type: 'string', label: 'Text' }),
    fk('encounter_id', 'Encounter', 'Encounter', true),
  ],
  ui: { listColumns: ['text', 'encounter_id'] },
})
const manifest: ResourceManifest = {
  manifestVersion: 1,
  app: { name: 'hms', apiVersion: 'v1' },
  generatedAt: '2027-01-02T00:00:00.000Z',
  resources: [encounter, patient, doctor, department, caseNote],
}

const rows: Record<string, Record<string, Record<string, unknown>>> = {
  encounters: {
    '12': { id: 12, code: 'ENC-12', patient_id: 7, doctor_id: 4361, department_id: 1102 },
  },
  patients: { '7': { id: 7, name: 'Asha Verma' } },
  doctors: { '4361': { id: 4361, name: 'Dr Rao' } },
  departments: { '1102': { id: 1102, name: 'Cardiology' } },
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

/**
 * A fake framework API over `fetch`. `includable` lists the relation names `?include=` accepts
 * (others get 422 `include_not_allowed`); `throttle(url)` may answer 429 first.
 */
function hmsServer(
  opts: { includable?: readonly string[]; throttle?: (url: URL) => Response | undefined } = {},
) {
  const urls: string[] = []
  const includable = new Set(opts.includable ?? ['patient', 'doctor', 'department'])
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input))
    urls.push(decodeURIComponent(`${url.pathname}${url.search}`))
    const throttled = opts.throttle?.(url)
    if (throttled) return throttled
    const [, , path = '', id] = url.pathname.split('/')
    if (path === 'case-notes')
      return json(200, {
        data: [
          { id: 1, text: 'Chest pain', encounter_id: 12 },
          { id: 2, text: 'ECG normal', encounter_id: 12 },
        ],
        meta: { page: { size: 25, number: 1, total: 2, hasMore: false } },
      })
    const row = id === undefined ? undefined : rows[path]?.[id]
    if (!row)
      return json(404, { type: 'about:blank', title: 'Not found', status: 404, code: 'not_found' })
    const include = url.searchParams.get('include')
    if (!include) return json(200, { data: row })
    const names = include.split(',')
    const refused = names.filter((n) => !includable.has(n))
    if (refused.length > 0)
      return json(422, {
        type: 'about:blank',
        title: 'Invalid',
        status: 422,
        code: 'validation_failed',
        issues: refused.map((relation) => ({
          path: ['query', 'include'],
          code: 'include_not_allowed',
          params: { relation },
          message: `Including "${relation}" is not allowed.`,
        })),
      })
    const embedded: Record<string, unknown> = { ...row }
    for (const name of names) embedded[name] = rows[`${name}s`]?.[String(row[`${name}_id`])] ?? null
    return json(200, { data: embedded })
  }
  const api = createHttpClient({ baseUrl: 'https://hms.test/api', fetch, xsrf: false })
  return { api, urls }
}

function renderEncounter(api: ReturnType<typeof hmsServer>['api']) {
  return renderWithUI(<ResourceDetail resource={encounter} recordId="12" />, { api, manifest })
}

/** The `<dd>` of one field on the detail page. */
async function value(label: string): Promise<HTMLElement> {
  const details = await screen.findByRole('region', { name: 'Details' }).catch(() => document.body)
  const term = await within(details).findByText(label, { selector: 'dt' })
  return term.nextElementSibling as HTMLElement
}

describe('<ResourceDetail> relation titles (issue #60)', () => {
  test('the titles come with the record: one request for the record, none per title', async () => {
    const { api, urls } = hmsServer()
    renderEncounter(api)
    expect(await screen.findByText('Dr Rao')).toBeInTheDocument()
    expect(screen.getByText('Cardiology')).toBeInTheDocument()
    expect(screen.getByText('Asha Verma')).toBeInTheDocument()
    // The related list loads its rows once (it hides the column pointing back at this record).
    const notes = await screen.findByRole('region', { name: 'Case notes' })
    expect(await within(notes).findByText('Chest pain')).toBeInTheDocument()
    expect(urls.filter((u) => !u.startsWith('/api/case-notes'))).toEqual([
      '/api/encounters/12?include=patient,doctor,department',
    ])
    expect(urls.filter((u) => u.startsWith('/api/case-notes'))).toHaveLength(1)
    expect(screen.queryByText('4361')).toBeNull()
  })

  test('a relation the server won’t include is looked up instead, after one refused attempt', async () => {
    const { api, urls } = hmsServer({ includable: ['patient', 'department'] })
    renderEncounter(api)
    expect(await screen.findByText('Dr Rao')).toBeInTheDocument()
    expect(screen.getByText('Cardiology')).toBeInTheDocument()
    expect(urls.filter((u) => !u.startsWith('/api/case-notes'))).toEqual([
      '/api/encounters/12?include=patient,doctor,department',
      '/api/encounters/12?include=patient,department',
      '/api/doctors/4361',
    ])
  })

  test('a title lookup answered 429 is retried after Retry-After and then shows the name', async () => {
    let throttled = 0
    const { api, urls } = hmsServer({
      includable: [],
      throttle: (url) =>
        url.pathname === '/api/doctors/4361' && throttled++ === 0
          ? json(
              429,
              { type: 'about:blank', title: 'Too many', status: 429, code: 'too_many_requests' },
              { 'retry-after': '1' },
            )
          : undefined,
    })
    renderEncounter(api)
    const cell = await value('Doctor')
    expect(within(cell).getByText('Loading…')).toHaveAttribute('aria-busy', 'true')
    expect(await within(cell).findByText('Dr Rao', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(urls.filter((u) => u === '/api/doctors/4361')).toHaveLength(2)
  })

  test('a title that keeps failing says it could not load: the id is secondary, never the title', async () => {
    const { api, urls } = hmsServer({
      includable: [],
      throttle: (url) =>
        url.pathname === '/api/doctors/4361'
          ? json(
              429,
              { type: 'about:blank', title: 'Too many', status: 429, code: 'too_many_requests' },
              { 'retry-after': '0' },
            )
          : undefined,
    })
    renderEncounter(api)
    const cell = await value('Doctor')
    const failed = await within(cell).findByText(
      '#4361 (name could not load)',
      {},
      { timeout: 8000 },
    )
    expect(failed).toHaveAttribute('data-sv-state', 'failed')
    expect(within(cell).queryByText('4361')).toBeNull()
    // The first try and two bounded retries, then it gives up.
    expect(urls.filter((u) => u === '/api/doctors/4361')).toHaveLength(3)
    // The other titles are unaffected.
    await waitFor(() => expect(screen.getByText('Cardiology')).toBeInTheDocument())
  }, 15_000)
})

describe('titleRetryWait: bounded back-off for a rate-limited title', () => {
  test.each([
    [0, undefined, 2_000],
    [1, undefined, 4_000],
    [0, '7', 7_000],
    [0, '0', 1_000], // never a request loop
    [1, '90', MAX_TITLE_RETRY_WAIT_MS], // never longer than the cap
    [0, 'soon', 2_000], // a malformed header is ignored
  ])('attempt %i, Retry-After %s → %i ms', (attempt, header, expected) => {
    expect(titleRetryWait(attempt, header)).toBe(expected)
  })
})

describe('seedRelationTitles', () => {
  test('caches the record and matching embedded titles; a mismatched id is never used', () => {
    const client = new QueryClient()
    seedRelationTitles(client, encounter, {
      record: { id: '12', code: 'ENC-12', doctor_id: 4361, department_id: 1102, patient_id: 7 },
      included: new Map([
        ['doctor_id', { target: doctor, record: { id: '4361', name: 'Dr Rao' } }],
        ['department_id', { target: department, record: null }],
        ['patient_id', { target: patient, record: { id: '8', name: 'Someone else' } }],
      ]),
    })
    expect(client.getQueryData(relationTitleKey('encounters', '12'))).toMatchObject({
      code: 'ENC-12',
    })
    expect(client.getQueryData(relationTitleKey('doctors', '4361'))).toEqual({
      id: '4361',
      name: 'Dr Rao',
    })
    expect(client.getQueryData(relationTitleKey('departments', '1102'))).toBeNull()
    expect(client.getQueryData(relationTitleKey('patients', '7'))).toBeUndefined()
  })
})
