// The token-value sanitiser (`isSafeCssValue`) behind every public override and design token.
// Why: a value written into the generated stylesheet must stay inside its own declaration. An
// open bracket or quote makes a browser read on past the `;` and `}` that end it, swallowing the
// rest of the rule and the rules after it. These tests refuse every dangerous class by example,
// then prove with random input that any value the sanitiser accepts parses, under a CSS tokenizer
// written here independently of the sanitiser, as exactly the expected declarations.
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  type Design,
  defineDesign,
  isLengthValue,
  isSafeCssValue,
  overrideProblems,
  safeOverrides,
  validateDesign,
} from '../../src/design/define-design.ts'
import { plain } from '../../src/design/plain/index.ts'
import { designStylesheet } from '../../src/design/stylesheet.ts'
import type { PublicOverrides } from '../../src/design/tokens.ts'

// ---------------------------------------------------------------------------------------------
// A small CSS reader that follows the CSS Syntax Level 3 rules that matter here: comments,
// strings (a newline ends one early), unquoted url(), functions and (), [], {} blocks that
// close only on their own closer, and declarations split only at top-level `;`.

interface Tok {
  readonly type: string
  readonly start: number
  readonly end: number
}

const WS = /[ \t\n\r\f]/
const NAME_CHAR = /[A-Za-z0-9_\-\u0080-\uffff]/
const NEWLINE = /[\n\r\f]/

function tokenize(css: string): Tok[] {
  const out: Tok[] = []
  const at = (k: number): string => css[k] ?? ''
  let i = 0
  while (i < css.length) {
    const start = i
    const c = at(i)
    if (c === '/' && at(i + 1) === '*') {
      const close = css.indexOf('*/', i + 2)
      i = close === -1 ? css.length : close + 2
    } else if (WS.test(c)) {
      while (i < css.length && WS.test(at(i))) i += 1
      out.push({ type: 'ws', start, end: i })
    } else if (c === '"' || c === "'") {
      let type = 'string'
      i += 1
      while (i < css.length) {
        const d = at(i)
        if (d === c) {
          i += 1
          break
        }
        if (NEWLINE.test(d)) {
          type = 'bad-string'
          break
        }
        i += d === '\\' ? 2 : 1
      }
      out.push({ type, start, end: Math.min(i, css.length) })
    } else if (c === '@' && NAME_CHAR.test(at(i + 1))) {
      i += 1
      while (NAME_CHAR.test(at(i))) i += 1
      out.push({ type: 'at', start, end: i })
    } else if (NAME_CHAR.test(c) || c === '\\') {
      while (i < css.length && (NAME_CHAR.test(at(i)) || at(i) === '\\'))
        i += at(i) === '\\' ? 2 : 1
      if (at(i) !== '(') {
        out.push({ type: 'ident', start, end: i })
        continue
      }
      const name = css.slice(start, i).toLowerCase()
      i += 1
      let j = i
      while (WS.test(at(j))) j += 1
      if (name === 'url' && at(j) !== '"' && at(j) !== "'") {
        const close = css.indexOf(')', j)
        i = close === -1 ? css.length : close + 1
        out.push({ type: 'url', start, end: i })
      } else out.push({ type: '(', start, end: i })
    } else {
      i += 1
      out.push({ type: '()[]{};:'.includes(c) ? c : 'delim', start, end: i })
    }
  }
  return out
}

const CLOSE: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' }

/** Where the component value at `i` ends (exclusive), and whether its block was closed. */
function component(t: readonly Tok[], i: number): { end: number; closed: boolean } {
  const close = CLOSE[t[i]?.type ?? '']
  if (close === undefined) return { end: i + 1, closed: true }
  let j = i + 1
  while (j < t.length && t[j]?.type !== close) j = component(t, j).end
  return j < t.length ? { end: j + 1, closed: true } : { end: t.length, closed: false }
}

interface Rule {
  readonly prelude: string
  readonly body: string
  readonly closed: boolean
  readonly declarations: ReadonlyArray<readonly [string, string]>
}

function parseRules(css: string): Rule[] {
  const t = tokenize(css)
  const text = (a: number, b: number): string =>
    a < b ? css.slice(t[a]?.start ?? 0, t[b - 1]?.end ?? 0) : ''
  const type = (k: number): string => t[k]?.type ?? ''
  const trimmed = (a: number, b: number): [number, number] => {
    let x = a
    let y = b
    while (x < y && type(x) === 'ws') x += 1
    while (y > x && type(y - 1) === 'ws') y -= 1
    return [x, y]
  }
  const declarations = (a: number, b: number): Array<readonly [string, string]> => {
    const out: Array<readonly [string, string]> = []
    let k = a
    while (k < b) {
      const s = k
      while (k < b && type(k) !== ';') k = component(t, k).end
      const [x, y] = trimmed(s, Math.min(k, b))
      if (x < y) {
        const [c] = trimmed(x + 1, y)
        if (type(x) === 'ident' && type(c) === ':') {
          const [v, w] = trimmed(c + 1, y)
          out.push([text(x, x + 1), text(v, w)])
        } else out.push(['<not a declaration>', text(x, y)])
      }
      k += 1
    }
    return out
  }
  const rules: Rule[] = []
  let i = 0
  while (i < t.length) {
    if (type(i) === 'ws') {
      i += 1
      continue
    }
    const preludeStart = i
    const isAt = type(i) === 'at'
    while (i < t.length && type(i) !== '{' && !(isAt && type(i) === ';')) i = component(t, i).end
    const prelude = text(...trimmed(preludeStart, i))
    if (i >= t.length) {
      // A prelude that never reaches its block: a parse error, the browser drops it.
      rules.push({ prelude, body: '', closed: false, declarations: [] })
      break
    }
    if (type(i) === ';') {
      rules.push({ prelude, body: '', closed: true, declarations: [] })
      i += 1
      continue
    }
    const block = component(t, i)
    const innerEnd = block.closed ? block.end - 1 : block.end
    rules.push({
      prelude,
      body: text(i + 1, innerEnd),
      closed: block.closed,
      declarations: declarations(i + 1, innerEnd),
    })
    i = block.end
  }
  return rules
}

// ---------------------------------------------------------------------------------------------

/** A rule after the generated stylesheet: it must always come through untouched. */
const SENTINEL = '.sv-sentinel{--sentinel:1;}'
const SENTINEL_RULE = { prelude: '.sv-sentinel', declarations: [['--sentinel', '1']] }
const ROOT = '[data-sv-design="plain"]'

const parsed = (css: string): Rule[] => parseRules(`${css}\n${SENTINEL}`)
const shape = (rules: readonly Rule[]) =>
  rules.map(({ prelude, closed, declarations }) => ({ prelude, closed, declarations }))
/** CSS trims only its own whitespace; accepted values hold no control characters. */
const cssTrim = (value: string): string => value.replace(/^ +| +$/g, '')

const baseCss = designStylesheet(plain)
const base = parsed(baseCss)

describe('the test reader models the hazard', () => {
  test('without the sanitiser, an open parenthesis swallows the rules after it', () => {
    const rules = parsed(`${ROOT}{--font-sans:Inter (;}`)
    expect(rules).toHaveLength(1)
    expect(rules[0]?.closed).toBe(false)
    expect(rules.map((r) => r.prelude)).not.toContain('.sv-sentinel')
  })

  test('the generated stylesheet parses into closed rules ending with the sentinel', () => {
    expect(base.length).toBeGreaterThan(5)
    expect(base.every((r) => r.closed)).toBe(true)
    expect(base.at(-1)).toMatchObject(SENTINEL_RULE)
  })
})

describe('isSafeCssValue refuses every class that could leave its declaration', () => {
  test.each([
    ['an open parenthesis', 'Inter ('],
    ['a stray closing parenthesis', 'Inter )'],
    ['an open bracket', 'a [b'],
    ['a stray closing bracket', 'a ]'],
    ['crossed brackets', '(a]'],
    ['crossed nesting', 'a (b [c) d]'],
    ['a bracket left open inside a closed string', "'Inter ('"],
    ['an open single quote', "'Inter"],
    ['an open double quote', '"Inter'],
    ['mismatched quotes', `"Inter'`],
    ['a semicolon', 'a; b'],
    ['an opening brace', 'a { b'],
    ['a closing brace', 'a } b'],
    ['balanced braces', 'a {b} c'],
    ['a less-than sign', '</style>'],
    ['a greater-than sign', 'a > b'],
    ['a backslash escape', 'Inter\\29'],
    ['a comment opener', 'Inter /* x'],
    ['a comment closer', 'Inter */'],
    ['url()', 'url(x.woff2)'],
    ['url() in capitals', 'URL(x)'],
    ['url () with a space', 'url (x)'],
    ['url() with a quoted address', 'url("x")'],
    ['src()', 'src("x")'],
    ['image()', 'image("x.png")'],
    ['image-set()', 'image-set("x.png" 1x)'],
    ['-webkit-image-set()', '-webkit-image-set("x.png" 1x)'],
    ['cross-fade()', 'cross-fade(a, b)'],
    ['element()', 'element(x)'],
    ['expression()', 'expression(alert(1))'],
    ['expression() in capitals', 'EXPRESSION(x)'],
    ['@import', '@import x'],
    ['@import in capitals', '@IMPORT x'],
    ['any at-keyword', '@charset x'],
    ['a newline', 'a\nb'],
    ['a newline inside a string', "'a\nb'"],
    ['a carriage return', 'a\rb'],
    ['a form feed', 'a\fb'],
    ['a tab', 'a\tb'],
    ['a NUL', 'a\u0000b'],
    ['DEL', 'a\u007fb'],
    ['an empty value', ''],
    ['only spaces', '   '],
  ])('%s', (_name, value) => {
    expect(isSafeCssValue(value)).toBe(false)
    expect(overrideProblems({ fontSans: value })).toHaveLength(1)
    expect(safeOverrides({ fontSans: value })).toEqual({})
  })

  test.each([
    "'Acme Sans', system-ui, sans-serif",
    '"Inter Variable", "Inter", ui-sans-serif',
    `"O'Neil Sans", serif`,
    `'Say "hi"', serif`,
    "'Inter (Bold)', sans-serif",
    'system-ui',
    'var(--brand-font, system-ui)',
    'oklch(0.5 0.2 var(--brand-hue))',
    '0 1px 2px rgb(16 16 24 / 0.06), 0 1px 1px rgb(16 16 24 / 0.03)',
    'Fira Code [x]',
  ])('accepts %s', (value) => {
    expect(isSafeCssValue(value)).toBe(true)
  })

  test('radius lengths must balance too', () => {
    expect(isLengthValue('calc(var(--radius) * 2)')).toBe(true)
    expect(isLengthValue('calc(1px')).toBe(false)
    expect(isLengthValue('calc((1px)')).toBe(false)
    expect(isLengthValue('var(--x))')).toBe(false)
    expect(overrideProblems({ radius: 'calc(1px' as '1px' })).toEqual([
      'radius must be a px, rem, calc() or var() length',
    ])
  })

  test('design token values go through the same check', () => {
    const shadow = { ...plain.tokens.light.shadow, sm: 'url(x)' }
    const broken = {
      ...plain,
      fonts: { ...plain.fonts, sans: 'Inter (' },
      tokens: { ...plain.tokens, light: { ...plain.tokens.light, shadow } },
    } as Design
    expect(validateDesign(broken)).toEqual(
      expect.arrayContaining([
        'tokens.light.shadow.sm is missing or unsafe',
        'fonts.sans is missing or unsafe',
      ]),
    )
  })
})

describe("regression: fontSans 'Inter (' never reaches the stylesheet", () => {
  test('it is reported, dropped, and every rule after it survives', () => {
    expect(overrideProblems({ fontSans: 'Inter (' })).toEqual([
      'fontSans must be a font stack with balanced brackets and quotes, without ; { } < > @ \\, comments or url()',
    ])
    expect(safeOverrides({ fontSans: 'Inter (', brandHue: 20 })).toEqual({ brandHue: 20 })
    const css = designStylesheet(plain, { overrides: { fontSans: 'Inter (', brandHue: 20 } })
    expect(css).not.toContain('Inter (')
    const rules = parsed(css)
    expect(rules.at(-2)).toMatchObject({
      prelude: ROOT,
      closed: true,
      declarations: [['--brand-hue', '20']],
    })
    expect(rules.at(-1)).toMatchObject(SENTINEL_RULE)
  })
})

// ---------------------------------------------------------------------------------------------
// Property tests. Values come from three sources: structured font stacks and lengths (mostly
// accepted), raw strings of the characters that matter (mostly refused), and structured values
// with one dangerous character spliced in (near misses).

const word = fc.string({
  unit: fc.constantFrom(...'abcdefhiknorstvwxyzAZ0123456789-_.,%\u00e9\u00a0'.split('')),
  minLength: 1,
  maxLength: 8,
})
const { node: balanced } = fc.letrec<{
  node: string
  paren: string
  bracket: string
  dq: string
  sq: string
  seq: string
}>((tie) => ({
  node: fc.oneof(
    { depthSize: 'small', withCrossShrink: true },
    word,
    tie('paren'),
    tie('bracket'),
    tie('dq'),
    tie('sq'),
    tie('seq'),
  ),
  paren: tie('node').map((s) => `(${s})`),
  bracket: tie('node').map((s) => `[${s}]`),
  dq: tie('node').map((s) => `"${s.replaceAll('"', '')}"`),
  sq: tie('node').map((s) => `'${s.replaceAll("'", '')}'`),
  seq: fc.array(tie('node'), { minLength: 2, maxLength: 4 }).map((a) => a.join(' ')),
}))
const fontStack = fc.array(balanced, { minLength: 1, maxLength: 4 }).map((a) => a.join(', '))
const DANGER = [
  ...'()[]{}\'";:<>\\/*@!#\n\t\u0000 ,-'.split(''),
  'url(',
  'image-set(',
  'expression(',
  '@import ',
  '/*',
  '*/',
  'var(--x)',
  'calc(',
]
const danger = fc.constantFrom(...DANGER)
const rawString = fc.string({
  unit: fc.oneof(danger, fc.constantFrom(...'aZ09 '.split(''))),
  maxLength: 30,
})
const spliced = fc.tuple(fontStack, fc.nat(), danger).map(([s, at, d]) => {
  const k = at % (s.length + 1)
  return `${s.slice(0, k)}${d}${s.slice(k)}`
})
const anyText = fc.oneof(fontStack, rawString, spliced)
const radius = fc.oneof(
  fc.constantFrom('8px', '0.5rem', '-1px', '12px'),
  balanced.map((s) => `calc(${s})`),
  balanced.map((s) => `var(${s})`),
  anyText.map((s) => `calc(${s})`),
  anyText,
)
const number = fc.oneof(
  fc.double(),
  fc.integer({ min: -10, max: 400 }),
  fc.double({ min: 0.5, max: 2, noNaN: true }),
)
const overrides: fc.Arbitrary<PublicOverrides> = fc.record(
  { brandHue: number, fontSans: anyText, radius: radius as fc.Arbitrary<'1px'>, density: number },
  { requiredKeys: [] },
)

describe('property: an accepted value parses as exactly its own declaration', () => {
  test('the generators reach both outcomes, so the properties are not vacuous', () => {
    const stacks = fc.sample(fontStack, { numRuns: 400, seed: 7 })
    expect(stacks.filter(isSafeCssValue).length).toBeGreaterThan(200)
    const raw = fc.sample(fc.oneof(rawString, spliced), { numRuns: 400, seed: 7 })
    expect(raw.filter((s) => !isSafeCssValue(s)).length).toBeGreaterThan(200)
  })

  test('public overrides: the override block holds exactly the accepted values', () => {
    fc.assert(
      fc.property(overrides, (o) => {
        const accepted = safeOverrides(o)
        const expected: Array<readonly [string, string]> = []
        if (accepted.brandHue !== undefined) expected.push(['--brand-hue', `${accepted.brandHue}`])
        if (accepted.fontSans !== undefined)
          expected.push(['--font-sans', cssTrim(accepted.fontSans)])
        if (accepted.radius !== undefined) expected.push(['--radius', cssTrim(accepted.radius)])
        if (accepted.density !== undefined) expected.push(['--density', `${accepted.density}`])
        // Overrides only ever append one block. Everything before it is byte-identical to the
        // baseline, which the reader parses (in its own test) into closed rules with no open
        // comment, string or block, so reading the appended part alone starts at the top level
        // and is enough. This keeps 1,500 runs cheap.
        const css = designStylesheet(plain, { overrides: o })
        expect(css.startsWith(baseCss)).toBe(true)
        const rules = parsed(css.slice(baseCss.length))
        expect(shape(rules)).toEqual([
          ...(expected.length === 0
            ? []
            : [{ prelude: ROOT, closed: true, declarations: expected }]),
          ...shape(base.slice(-1)),
        ])
      }),
      { numRuns: 1500 },
    )
  }, 120_000)

  test('design fonts: a font in the first block never bleeds into the rules after it', () => {
    fc.assert(
      fc.property(anyText, anyText, (sans, mono) => {
        const definition = { ...plain, fonts: { ...plain.fonts, sans, mono } } as Design
        const ok = isSafeCssValue(sans) && isSafeCssValue(mono)
        expect(validateDesign(definition).length === 0).toBe(ok)
        if (!ok) return
        const rules = parsed(designStylesheet(defineDesign(definition)))
        const expected = shape(base).map((rule) => ({
          ...rule,
          declarations: rule.declarations.map(([name, value]): readonly [string, string] => {
            if (rule.prelude === ':where(:root)' && name === '--font-sans')
              return [name, cssTrim(sans)]
            if (name === '--sv-font-mono') return [name, cssTrim(mono)]
            return [name, value]
          }),
        }))
        expect(shape(rules)).toEqual(expected)
      }),
      // Each run reads the whole stylesheet, so fewer runs than the override property.
      { numRuns: 400 },
    )
  }, 120_000)
})
