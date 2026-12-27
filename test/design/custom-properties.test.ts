// `customPropertiesFor`: the reader behind `declaredAt` / `resolveDesignTokens`, which the
// conformance kit uses to check contrast on the tokens in effect at the provider root.
// Why this file: the old regex read rules nested inside at-rules (`@media print { [root] { --x } }`),
// so a print-only or narrow-screen value leaked into the contrast check (Strata review, 22 Dec,
// item 8). The fix skips every at-rule whole; these tests cover the whole class: block at-rules of
// every kind, nested ones, statement at-rules, CSS nesting, and braces or semicolons hidden in
// strings and comments. A property test then proves that NOTHING inside any at-rule is ever read.
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { plain } from '../../src/design/plain/index.ts'
import {
  customPropertiesFor,
  designStylesheet,
  resolveDesignTokens,
} from '../../src/design/stylesheet.ts'

const R = '[data-sv-design="acme"]'
const read = (css: string, selector = R) =>
  Object.fromEntries(customPropertiesFor(css, (s) => s === selector))

describe('customPropertiesFor reads only plain top-level rules', () => {
  test('plain rules: later declarations win; values are trimmed', () => {
    expect(read(`${R}{--x:1} ${R}{--x:3;--y: 4 }`)).toEqual({ '--x': '3', '--y': '4' })
  })

  test('a value inside an at-rule AFTER the plain rule never wins (the regression)', () => {
    expect(read(`${R}{--x:1} @media print{${R}{--x:2}}`)).toEqual({ '--x': '1' })
  })

  test.each([
    ['@media print', 'media'],
    ['@media (max-width: 48rem)', 'media query'],
    ['@supports (color: oklch(0 0 0))', 'supports'],
    ['@layer acme', 'layer block'],
    ['@container (min-width: 20rem)', 'container'],
    ['@scope (.card)', 'scope'],
    ['@starting-style', 'starting-style'],
    ['@document url-prefix()', 'unknown or legacy at-rule'],
  ])('every block at-rule is skipped whole: %s (%s)', (prelude) => {
    expect(read(`${R}{--x:1} ${prelude}{${R}{--x:2;--leak:yes}}`)).toEqual({ '--x': '1' })
  })

  test('nested at-rules are skipped, and the rule after them is read again', () => {
    const css = `@supports (display:grid){@media print{${R}{--x:2}} ${R}{--x:3}} ${R}{--y:4}`
    expect(read(css)).toEqual({ '--y': '4' })
  })

  test('statement at-rules (@import, @layer a, b;) end at their semicolon', () => {
    const css = `@import url("a.css") layer(x); @layer base, acme; ${R}{--x:1}`
    expect(read(css)).toEqual({ '--x': '1' })
  })

  test('@font-face and @property blocks never count, even with a matching-looking prelude', () => {
    const css = `@font-face{--x:2;font-family:Acme} @property --x{syntax:'<color>';inherits:false} ${R}{--y:1}`
    expect(read(css)).toEqual({ '--y': '1' })
  })

  test('rules nested inside a plain rule (CSS nesting) do not apply to its selector', () => {
    const css = `${R}{--x:1; &:hover{--x:2} --y:3; @media print{--z:4}}`
    expect(read(css)).toEqual({ '--x': '1', '--y': '3' })
  })

  test('braces and semicolons inside strings and comments do not end a block', () => {
    const css = `/* ${R}{--c:1} } */ ${R}{--s:"a;b}c";--x:1} @media print{${R}{content:"}";--x:2}}`
    expect(read(css)).toEqual({ '--s': '"a;b}c"', '--x': '1' })
  })

  test('a selector list matches when any member does', () => {
    expect(read(`.a, ${R} ,.b{--x:1}`)).toEqual({ '--x': '1' })
  })

  test('a backslash escape is literal outside strings too: `\\}` never closes the at-rule (review case)', () => {
    const css = `${R}{--fg:#777} @media print{.z\\}${R}{--fg:#000}}`
    expect(read(css)).toEqual({ '--fg': '#777' })
    expect(read(`${R}{--x:1} @media print{.z\\{${R}{--x:2}} ${R}{--y:2}`)).toEqual({
      '--x': '1',
      '--y': '2',
    })
  })

  test('an unclosed string ends at a newline, as in CSS, so it cannot swallow the closing brace', () => {
    const css = `@media print{${R}{content:"oops\n;--x:2}} ${R}{--x:1}`
    expect(read(css)).toEqual({ '--x': '1' })
    expect(read(`${R}{--s:"a\n;--x:3}`)).toEqual({ '--s': '"a', '--x': '3' })
  })

  test('an unclosed block or comment reads nothing from it and does not throw', () => {
    expect(read(`${R}{--x:1} ${R}{--x:2`)).toEqual({ '--x': '1' })
    expect(read(`${R}{--x:1} /* ${R}{--x:2}`)).toEqual({ '--x': '1' })
  })
})

describe('the generated stylesheet resolves only what applies on screen', () => {
  test("a design's print-only root value never reaches the resolved tokens", () => {
    const printOnly = `@media print{[data-sv-design="plain"][data-sv-theme="light"]{--sv-fg:#ffffff}}`
    const design = { ...plain, stylesheet: `${plain.stylesheet}\n${printOnly}` }
    const css = designStylesheet(design)
    expect(css).toContain(printOnly)
    expect(resolveDesignTokens(design, 'light').get('--sv-fg')).toBe(plain.tokens.light.color.fg)
  })
})

// Random at-rules with random bodies (including braces in strings, nested blocks and plain-looking
// rules that match the selector) never contribute a declaration.
const atName = fc.constantFrom(
  'media',
  'supports',
  'layer',
  'container',
  'scope',
  'starting-style',
  'x-custom',
)
const ident = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}$/)
const quoted = fc.string({ maxLength: 8 }).map((s) => `"${s.replace(/["\\\n\r\f]/g, '')}"`)
// Escapes (`\}` `\{` `\;`) and bad strings (an unclosed string ended by a newline) are where a
// naive reader loses count of the braces; a browser never does.
const escaped = fc.constantFrom('\\}', '\\{', '\\;', '\\\\', '\\"')
const badString = ident.map((t) => `"${t}\n`)
const leakValue = fc.oneof(
  ident,
  quoted,
  escaped.map((e) => `a${e}b`),
  badString,
)
const leakDecl = fc.tuple(ident, leakValue).map(([n, v]) => `--leak-${n}:${v};`)
const selectorPrefix = fc.oneof(
  fc.constant(''),
  escaped.map((e) => `.z${e}`),
)
const innerRule = fc
  .tuple(selectorPrefix, fc.array(leakDecl, { maxLength: 4 }))
  .map(([prefix, ds]) => `${prefix}${R}{${ds.join('')}}`)
const atBody: fc.Arbitrary<string> = fc.letrec<{ body: string }>((tie) => ({
  body: fc.oneof(
    { depthSize: 'small' },
    fc.array(innerRule, { maxLength: 3 }).map((rs) => rs.join(' ')),
    fc.tuple(atName, ident, tie('body')).map(([n, p, b]) => `@${n} ${p}{${b}}`),
  ),
})).body

describe('property: nothing inside an at-rule is ever read', () => {
  test('random nested at-rules around and between plain rules', () => {
    fc.assert(
      fc.property(
        atName,
        ident,
        atBody,
        fc.integer({ min: 0, max: 99 }),
        (name, prelude, body, n) => {
          const css = `${R}{--keep:${n}} @${name} ${prelude}{${body}} ${R}{--after:1}`
          const found = read(css)
          expect(found).toEqual({ '--keep': String(n), '--after': '1' })
        },
      ),
      { numRuns: 300 },
    )
  })
})
