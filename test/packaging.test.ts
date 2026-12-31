/**
 * The framework line this package is built for, read from package.json.
 *
 * Why a test: `@strutvane/framework` is a 0.x package, so every minor is a new line that may break
 * the API (0.4 changed how relations and includes work; 0.5 added pivots and add-on screens). The peer range must name exactly one
 * line, and the dev copy the tests run against must be a published version on that line, or the
 * tests would pass against a framework apps can't install next to this package.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

interface Manifest {
  readonly dependencies?: Readonly<Record<string, string>>
  readonly devDependencies?: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
}

const FRAMEWORK = '@strutvane/framework'
const pkg = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'),
) as Manifest

describe('packaging: the framework line', () => {
  it('peer-depends on framework 0.5 or 0.6 (the core train) and never bundles its own copy', () => {
    expect(pkg.dependencies?.[FRAMEWORK]).toBeUndefined()
    expect(pkg.peerDependencies?.[FRAMEWORK]).toBe('^0.5.0 || ^0.6.0')
  })

  it('tests against the exact published framework version the peer range starts at', () => {
    // The dev copy is the newest train the range accepts (framework 0.6.0, npm latest), so CI
    // proves the new half of the range; earlier 0.5.x releases already proved the 0.5 half.
    const parts = pkg.peerDependencies?.[FRAMEWORK]?.split(' || ') ?? []
    expect(`^${pkg.devDependencies?.[FRAMEWORK]}`).toBe(parts.at(-1))
  })
})
