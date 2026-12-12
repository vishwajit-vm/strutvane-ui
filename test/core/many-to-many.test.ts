// RFC-0011: the manifest's many-to-many relations, as the UI reads them. A relation the parser
// accepts ends up in request URLs and query keys, so everything is validated and a malformed
// entry is dropped with a warning; an older server sends none and nothing changes.
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { parseManifest } from '../../src/core/manifest-client.ts'
import {
  isSafeApiPath,
  linkKeyValue,
  linkProblemKey,
  linkSections,
  type ManyToManyRelation,
  manyToManyRelationsOf,
  parseManyToManyRelations,
} from '../../src/core/many-to-many.ts'
import { isUnknownOutcome, networkProblem } from '../../src/core/problems.ts'
import { field, resource } from '../fixtures/manifest.ts'

const tagsRelation = {
  name: 'tags',
  kind: 'manyToMany',
  label: 'Tags',
  target: 'Tag',
  titleField: 'name',
  pivot: {
    path: 'product-tag',
    foreignKey: 'product_id',
    relatedKey: 'tag_id',
    maxPerPage: 100,
    capabilities: { list: true, attach: true, detach: false },
  },
} as const

const parse = (value: unknown) => {
  const warnings: string[] = []
  const relations = parseManyToManyRelations(value, '$.resources[0]', (w) => warnings.push(w))
  return { relations, warnings }
}

/** `tagsRelation` with one member replaced (`pivot.*` paths reach into the pivot). */
function variant(path: string, value: unknown): Record<string, unknown> {
  const copy = structuredClone(tagsRelation) as unknown as Record<string, unknown>
  const parts = path.split('.')
  let target = copy
  for (const part of parts.slice(0, -1)) target = target[part] as Record<string, unknown>
  const last = parts.at(-1) ?? ''
  if (value === undefined) delete target[last]
  else target[last] = value
  return copy
}

describe('parseManyToManyRelations', () => {
  test('a well-formed relation is kept exactly, with only the members the RFC defines', () => {
    const { relations, warnings } = parse([{ ...tagsRelation, extra: '<script>' }])
    expect(warnings).toEqual([])
    expect(relations).toEqual([tagsRelation])
  })

  test('absent means none, silently (a framework before RFC-0011)', () => {
    expect(parse(undefined)).toEqual({ relations: [], warnings: [] })
  })

  test('not an array: none, with a warning', () => {
    const { relations, warnings } = parse({ tags: tagsRelation })
    expect(relations).toEqual([])
    expect(warnings).toEqual(['$.resources[0].relations is not an array; ignored'])
  })

  test('an unknown kind is a later server: ignored without a warning', () => {
    expect(parse([variant('kind', 'hasMany'), tagsRelation])).toEqual({
      relations: [tagsRelation],
      warnings: [],
    })
  })

  test.each([
    ['not an object', 'x'],
    ['no kind', variant('kind', undefined)],
    ['name with a dot', variant('name', 'tags.x')],
    ['name with a space', variant('name', 'tag s')],
    ['empty label', variant('label', ' ')],
    ['huge label', variant('label', 'x'.repeat(201))],
    ['label not text', variant('label', 3)],
    ['no target', variant('target', '')],
    ['title field not an identifier', variant('titleField', 'name;drop')],
    ['pivot missing', variant('pivot', undefined)],
    ['path escapes the API base', variant('pivot.path', '../admin')],
    ['path is a dot segment', variant('pivot.path', 'a/./b')],
    ['path is a URL', variant('pivot.path', 'https://evil.test/x')],
    ['path is protocol-relative', variant('pivot.path', '//evil.test')],
    ['path has a query', variant('pivot.path', 'product-tag?x=1')],
    ['foreign key with brackets', variant('pivot.foreignKey', 'product_id][eq')],
    ['related key missing', variant('pivot.relatedKey', undefined)],
    ['both keys the same', variant('pivot.relatedKey', 'product_id')],
    ['page size 0', variant('pivot.maxPerPage', 0)],
    ['page size 101', variant('pivot.maxPerPage', 101)],
    ['page size 2.5', variant('pivot.maxPerPage', 2.5)],
    ['page size as text', variant('pivot.maxPerPage', '100')],
    ['capabilities missing', variant('pivot.capabilities', undefined)],
    [
      'capability as text',
      variant('pivot.capabilities', { list: 'yes', attach: true, detach: true }),
    ],
    ['capability missing', variant('pivot.capabilities', { list: true, attach: true })],
  ])('malformed (%s): dropped with a warning, the rest kept', (_case, bad) => {
    const { relations, warnings } = parse([bad, { ...tagsRelation, name: 'labels' }])
    expect(relations.map((r) => r.name)).toEqual(['labels'])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/^\$\.resources\[0\]\.relations\[0\] .+; ignored$/)
  })

  test('a repeated name: the first wins, the second is reported', () => {
    const { relations, warnings } = parse([tagsRelation, { ...tagsRelation, label: 'Other' }])
    expect(relations).toEqual([tagsRelation])
    expect(warnings).toEqual(['$.resources[0].relations[1] repeats the relation "tags"; ignored'])
  })

  test('surrounding slashes on the pivot path are removed (no protocol-relative URLs)', () => {
    const { relations } = parse([variant('pivot.path', '/product-tag/')])
    expect(relations[0]?.pivot.path).toBe('product-tag')
  })

  test('fuzz: never throws, and whatever it keeps is safe to put in a URL', () => {
    const relationish = fc.record(
      {
        name: fc.oneof(fc.string(), fc.constantFrom('tags', 'a_b')),
        kind: fc.oneof(fc.string(), fc.constant('manyToMany')),
        label: fc.oneof(fc.string(), fc.constant('Tags')),
        target: fc.string(),
        titleField: fc.oneof(fc.string(), fc.constant('name')),
        pivot: fc.oneof(
          fc.anything(),
          fc.record({
            path: fc.oneof(fc.string(), fc.constantFrom('product-tag', '../x', '/a/')),
            foreignKey: fc.oneof(fc.string(), fc.constant('product_id')),
            relatedKey: fc.oneof(fc.string(), fc.constant('tag_id')),
            maxPerPage: fc.oneof(fc.integer(), fc.double(), fc.constant(50)),
            capabilities: fc.oneof(
              fc.anything(),
              fc.record({ list: fc.boolean(), attach: fc.boolean(), detach: fc.boolean() }),
            ),
          }),
        ),
      },
      { requiredKeys: [] },
    )
    fc.assert(
      fc.property(
        fc.oneof(fc.anything(), fc.array(fc.oneof(relationish, fc.anything()))),
        (value) => {
          const { relations } = parse(value)
          for (const r of relations) {
            expect(r.kind).toBe('manyToMany')
            expect(r.name).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/)
            expect(r.titleField).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/)
            expect(r.pivot.foreignKey).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/)
            expect(r.pivot.relatedKey).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/)
            expect(r.pivot.foreignKey).not.toBe(r.pivot.relatedKey)
            expect(isSafeApiPath(r.pivot.path)).toBe(true)
            expect(r.pivot.path.startsWith('/')).toBe(false)
            expect(Number.isInteger(r.pivot.maxPerPage)).toBe(true)
            expect(r.pivot.maxPerPage).toBeGreaterThanOrEqual(1)
            expect(r.pivot.maxPerPage).toBeLessThanOrEqual(100)
          }
        },
      ),
      { numRuns: 1000 },
    )
  })
})

describe('parseManifest reads relations (RFC-0011)', () => {
  const raw = (relations: unknown) => ({
    manifestVersion: 1,
    app: { name: 'Shop', apiVersion: '1' },
    generatedAt: '2026-12-12T00:00:00.000Z',
    resources: [
      {
        ...resource({
          name: 'Product',
          path: 'products',
          fields: [field({ name: 'id', type: 'id', label: 'ID' })],
        }),
        ...(relations === undefined ? {} : { relations }),
      },
    ],
  })

  test('valid relations are attached as `manyToMany`; the raw member never is', () => {
    const parsed = parseManifest(raw([tagsRelation]))
    if (!parsed.ok) throw new Error(parsed.errors.join('; '))
    const product = parsed.manifest.resources[0]
    if (product === undefined) throw new Error('no product')
    expect(manyToManyRelationsOf(product)).toEqual([tagsRelation])
    expect(Object.hasOwn(product, 'relations')).toBe(false)
    expect(parsed.warnings).toEqual([])
  })

  test('a malformed relation never refuses the manifest: it is dropped with a warning', () => {
    const parsed = parseManifest(raw([variant('pivot.path', '../x'), 'junk']))
    if (!parsed.ok) throw new Error(parsed.errors.join('; '))
    const product = parsed.manifest.resources[0]
    if (product === undefined) throw new Error('no product')
    expect(manyToManyRelationsOf(product)).toEqual([])
    expect(Object.hasOwn(product, 'manyToMany')).toBe(false)
    expect(parsed.warnings).toHaveLength(2)
  })

  test('an older framework (no member): no relations, no warnings', () => {
    const parsed = parseManifest(raw(undefined))
    if (!parsed.ok) throw new Error(parsed.errors.join('; '))
    const product = parsed.manifest.resources[0]
    if (product === undefined) throw new Error('no product')
    expect(manyToManyRelationsOf(product)).toEqual([])
    expect(parsed.warnings).toEqual([])
  })

  test('fuzz: any relations value leaves the rest of the manifest usable', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const parsed = parseManifest(raw(value))
        expect(parsed.ok).toBe(true)
      }),
      { numRuns: 500 },
    )
  })
})

describe('linkSections: deny by default', () => {
  const tag = resource({
    name: 'Tag',
    path: 'tags',
    titleField: 'name',
    fields: [
      field({ name: 'id', type: 'id', label: 'ID' }),
      field({ name: 'name', type: 'string', label: 'Name' }),
    ],
  })
  const withRelations = (relations: readonly ManyToManyRelation[]) => ({
    ...resource({ name: 'Product', path: 'products', fields: [] }),
    manyToMany: relations,
  })
  const tags = tagsRelation as ManyToManyRelation

  test('a relation whose target is in the manifest and whose links may be listed', () => {
    expect(linkSections(withRelations([tags]), { resources: [tag] })).toEqual([
      { relation: tags, target: tag },
    ])
  })

  test('no target in this manifest, or no `list`: nothing', () => {
    expect(linkSections(withRelations([tags]), { resources: [] })).toEqual([])
    const noList = {
      ...tags,
      pivot: { ...tags.pivot, capabilities: { list: false, attach: true, detach: true } },
    }
    expect(linkSections(withRelations([noList]), { resources: [tag] })).toEqual([])
  })

  test('a title field the target does not describe falls back to the id', () => {
    const secret = { ...tags, titleField: 'secret' }
    expect(
      linkSections(withRelations([secret]), { resources: [tag] })[0]?.relation.titleField,
    ).toBe('id')
  })

  test('a plain contract descriptor (no relations): nothing', () => {
    expect(
      linkSections(resource({ name: 'Product', path: 'products', fields: [] }), {
        resources: [tag],
      }),
    ).toEqual([])
  })
})

describe('linkKeyValue: each key in the JSON type of the linked resource id (RFC-0011 §1)', () => {
  const withId = (schema: Record<string, unknown> | undefined, type = 'id') =>
    resource({
      name: 'R',
      path: 'r',
      fields: [field({ name: 'id', type, label: 'ID', ...(schema ? { schema } : {}) })],
    })

  test('integer ids are numbers', () => {
    expect(linkKeyValue(withId({ type: 'integer' }), '12')).toBe(12)
  })

  test('uuid / ulid / text ids stay text', () => {
    expect(linkKeyValue(withId({ type: 'string', format: 'uuid' }, 'uuid'), '0b1c…')).toBe('0b1c…')
    expect(linkKeyValue(withId(undefined, 'ulid'), '01JABC')).toBe('01JABC')
    expect(linkKeyValue(resource({ name: 'R', path: 'r', fields: [] }), '12')).toBe('12')
  })

  test('never a changed number: beyond 2^53 or not digits, the text goes to the server', () => {
    expect(linkKeyValue(withId({ type: 'integer' }), '9007199254740993')).toBe('9007199254740993')
    expect(linkKeyValue(withId({ type: 'integer' }), '1e3')).toBe('1e3')
  })
})

describe('linkProblemKey: failures by stable code (RFC-0011 §3a)', () => {
  const problem = (status: number, code: string, issues: { code: string }[] = []) => ({
    type: 'about:blank',
    title: 'x',
    status,
    code,
    issues: issues.map((i) => ({ path: [], field: '', message: '', ...i })),
  })

  test.each([
    [problem(422, 'validation_failed', [{ code: 'unique_combination' }]), 'ui.links.duplicate'],
    [
      problem(422, 'validation_failed', [{ code: 'unique' }, { code: 'unique' }]),
      'ui.links.duplicate',
    ],
    [problem(409, 'conflict'), 'ui.links.duplicate'],
    [problem(422, 'validation_failed', [{ code: 'not_found' }]), 'ui.links.targetMissing'],
    [problem(403, 'forbidden'), 'ui.links.forbidden'],
    [problem(404, 'not_found'), 'ui.links.gone'],
    [problem(422, 'validation_failed', [{ code: 'invalid_page_size' }]), undefined],
    [problem(409, 'stale_record'), undefined],
    [problem(500, 'internal_error'), undefined],
  ])('%#', (p, key) => {
    expect(linkProblemKey(p)).toBe(key)
  })

  test('isUnknownOutcome: only no answer, 5xx and 429 keep the idempotency key', () => {
    expect(isUnknownOutcome(networkProblem())).toBe(true)
    expect(isUnknownOutcome(problem(503, 'service_unavailable'))).toBe(true)
    expect(isUnknownOutcome(problem(429, 'rate_limited'))).toBe(true)
    expect(isUnknownOutcome(problem(422, 'validation_failed'))).toBe(false)
    expect(isUnknownOutcome(problem(404, 'not_found'))).toBe(false)
  })
})
