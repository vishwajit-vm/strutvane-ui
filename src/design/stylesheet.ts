/**
 * The stylesheet a design becomes: its tokens as CSS custom properties, scoped to the
 * `<DesignProvider>` root, followed by the design's own CSS.
 *
 * ```css
 * :where(:root) { --brand-hue: 264; --font-sans: …; --radius: 6px; --density: 1 }   (defaults)
 * [data-sv-design="crisp"], [data-sv-design="crisp"] [data-sv-density] { --sv-radius-md: …; … }
 * [data-sv-design="crisp"] [data-sv-density="compact"] { --sv-density-step: 0.8 }
 * [data-sv-design="crisp"][data-sv-theme="light"] { color-scheme: light; --sv-bg: …; … }
 * [data-sv-design="crisp"][data-sv-theme="dark"] { color-scheme: dark; … }
 * :where(:root[data-sv-theme="light"]) { color-scheme: light; background-color: <bg> }   (the page)
 * :where(:root[data-sv-theme="dark"]) { color-scheme: dark; background-color: <bg> }
 * :where([data-sv-design="crisp"] [data-sv-part="tooltip"]) { … }   (fallback parts, see fallback-styles.ts)
 * (font faces) (the design's stylesheet) (overrides from <DesignProvider overrides>)
 * ```
 *
 * Why this shape:
 * - The public tokens' defaults sit on `:where(:root)` (zero specificity), so an app's own
 *   `:root { --brand-hue: 150 }` in `resources/ui/theme.css` wins without `!important`.
 * - Size tokens are declared again on every `[data-sv-density]` element, because a custom
 *   property's `var()` is resolved where it is declared: a list switched to compact rows must
 *   recompute its heights itself.
 * - Every value was checked by `defineDesign` or `safeOverrides` (`isSafeCssValue`: no `;`, `{`,
 *   `}`, `<`, `@`, comments or `url(`, and brackets and quotes balanced), and the design name is a
 *   plain id, so nothing here can break out of a declaration or the `<style>` element.
 *
 * @module
 */
import { resolveVars } from './color.ts'
import { type Design, safeOverrides } from './define-design.ts'
import { fallbackPartRules } from './fallback-styles.ts'
import {
  COLOR_TOKENS,
  chartVar,
  cssVar,
  EXTRA_VARS,
  type PublicOverrides,
  SCALE_TOKENS,
} from './tokens.ts'

/** Light or dark. */
export type ThemeName = 'light' | 'dark'

/** How much a compact list shrinks its controls and rows. */
export const COMPACT_STEP = 0.8

/** The size tokens that follow the row-density toggle. */
const DENSITY_TOKENS: ReadonlySet<string> = new Set(['controlHeight', 'rowHeight'])

const decl = (name: string, value: string | number): string => `${name}:${value};`

/** The public token declarations for a set of values. */
function publicDeclarations(values: {
  brandHue?: number | undefined
  fontSans?: string | undefined
  radius?: string | undefined
  density?: number | undefined
}): string {
  return [
    values.brandHue === undefined ? '' : decl('--brand-hue', values.brandHue),
    values.fontSans === undefined ? '' : decl('--font-sans', values.fontSans),
    values.radius === undefined ? '' : decl('--radius', values.radius),
    values.density === undefined ? '' : decl('--density', values.density),
  ].join('')
}

/** The size, font declarations of a design (one string). */
function scaleDeclarations(design: Design): string {
  const sizes = SCALE_TOKENS.map((token) => {
    const value = design.scale[token]
    return decl(
      cssVar(token),
      DENSITY_TOKENS.has(token) ? `calc((${value}) * var(--sv-density-step, 1))` : value,
    )
  })
  return [
    decl(EXTRA_VARS.fontSans, 'var(--font-sans)'),
    decl(EXTRA_VARS.fontMono, design.fonts.mono),
    ...sizes,
  ].join('')
}

/** The colour, chart and shadow declarations of one theme. */
function themeDeclarations(design: Design, theme: ThemeName): string {
  const tokens = design.tokens[theme]
  return [
    decl('color-scheme', theme),
    ...COLOR_TOKENS.map((token) => decl(cssVar(token), tokens.color[token])),
    ...design.chartPalette[theme].map((color, i) => decl(chartVar(i + 1), color)),
    decl(EXTRA_VARS.shadowSm, tokens.shadow.sm),
    decl(EXTRA_VARS.shadowPop, tokens.shadow.pop),
  ].join('')
}

/**
 * The document's own theme rule: `color-scheme` and the `bg` token on `<html>` while it carries
 * `data-sv-theme` (set before paint by `THEME_SCRIPT` and kept in step by `<DesignProvider>`).
 *
 * Why: the provider root is a `<div>`, but the page scrollbar, the overscroll ("rubber band") area
 * and the canvas behind a short page belong to the document. Without this they stay light in dark
 * mode. Zero specificity (`:where`), so an app's own `html { background }` still wins; a design
 * can't write it itself, because every design rule is scoped under the provider root.
 */
function documentDeclarations(design: Design, theme: ThemeName): string {
  return [
    decl('color-scheme', theme),
    decl('background-color', design.tokens[theme].color.bg),
  ].join('')
}

/** The selector of the provider root for a design. */
export function designSelector(design: Design): string {
  return `[data-sv-design="${design.name}"]`
}

/** Options for {@link designStylesheet}. */
export interface StylesheetOptions {
  /** Public override values for this app (invalid values are dropped). */
  readonly overrides?: PublicOverrides
  /**
   * Emit the document's theme rule (`color-scheme` and the `bg` token on `:root[data-sv-theme]`).
   * Default `true`. Pass `false` when the admin is embedded in a page of the app's own, so the
   * page's own background is never touched (`<DesignProvider documentTheme={false}>` does this).
   */
  readonly documentTheme?: boolean
}

/**
 * The full CSS of a design. `<DesignProvider>` injects it in a `<style nonce>`; an app with a
 * strict CSP and no nonce can serve it as a file instead (`injectStyles={false}`).
 *
 * @example
 * writeFileSync('public/design.css', designStylesheet(crisp, { overrides: { brandHue: 150 } }))
 */
export function designStylesheet(design: Design, options: StylesheetOptions = {}): string {
  const root = designSelector(design)
  const overrides = safeOverrides(options.overrides ?? {})
  const defaults = design.defaults
  const blocks = [
    `/* ${design.name} design, generated by @strutvane/ui. Do not edit: change the design. */`,
    `:where(:root){${publicDeclarations({ ...defaults, fontSans: design.fonts.sans })}}`,
    `${root},${root} [data-sv-density]{${scaleDeclarations(design)}}`,
    `${root} [data-sv-density="compact"]{${decl('--sv-density-step', COMPACT_STEP)}}`,
    `${root}[data-sv-theme="light"]{${themeDeclarations(design, 'light')}}`,
    `${root}[data-sv-theme="dark"]{${themeDeclarations(design, 'dark')}}`,
    ...(options.documentTheme === false
      ? []
      : [
          `:where(:root[data-sv-theme="light"]){${documentDeclarations(design, 'light')}}`,
          `:where(:root[data-sv-theme="dark"]){${documentDeclarations(design, 'dark')}}`,
        ]),
    fallbackPartRules(root),
    design.fonts.faces ?? '',
    design.stylesheet,
  ]
  const own = publicDeclarations(overrides)
  if (own !== '') blocks.push(`${root}{${own}}`)
  return `${blocks.filter((b) => b !== '').join('\n')}\n`
}

/**
 * The custom properties in effect at the provider root, fully resolved, for one theme and set of
 * overrides: what a browser computes there. Used by the conformance kit to check contrast and
 * that every public override changes the result. Unresolvable values are left out.
 *
 * @example
 * resolveDesignTokens(plain, 'dark', { brandHue: 150 }).get('--sv-accent')
 */
export function resolveDesignTokens(
  design: Design,
  theme: ThemeName,
  overrides: PublicOverrides = {},
  density: 'default' | 'compact' = 'default',
): Map<string, string> {
  return resolveDeclarations(declaredAt(design, theme, overrides, density))
}

/** The raw declarations in effect at the provider root (later wins), before `var()` resolution. */
export function declaredAt(
  design: Design,
  theme: ThemeName,
  overrides: PublicOverrides = {},
  density: 'default' | 'compact' = 'default',
): Map<string, string> {
  const css = designStylesheet(design, { overrides })
  const root = designSelector(design)
  const applies = new Set([
    ':where(:root)',
    root,
    `${root} [data-sv-density]`,
    `${root}[data-sv-theme="${theme}"]`,
    ...(density === 'compact' ? [`${root} [data-sv-density="compact"]`] : []),
  ])
  return customPropertiesFor(css, (selector) => applies.has(selector))
}

/**
 * Collect the custom properties declared in `css` by rules whose selector list contains a
 * selector `matches` accepts. Later declarations win, as in the cascade for equal specificity.
 *
 * Only plain top-level rules are read. Every at-rule is skipped whole: block at-rules (`@media`,
 * `@supports`, `@layer`, `@container`, `@scope`, `@starting-style`, `@font-face`, …) with
 * everything nested inside them, and statement at-rules (`@import …;`, `@layer a, b;`). Rules
 * nested inside a plain rule (CSS nesting, `&:hover { … }`) are skipped too: they apply to other
 * elements or states, not to the selector itself.
 *
 * Why it must skip them: the conformance kit checks contrast on the tokens in effect at the root
 * on screen. A print-only or narrow-screen value under `@media` is not in effect there, and reading
 * it would check (and pass or fail) the wrong colours.
 *
 * Strings and comments are honoured, so a `{`, `}` or `;` inside `content: "…"` or a comment can't
 * end a block early.
 *
 * @example
 * customPropertiesFor('.a{--x:1} @media print{.a{--x:2}}', (s) => s === '.a') // Map { '--x' => '1' }
 */
export function customPropertiesFor(
  css: string,
  matches: (selector: string) => boolean,
): Map<string, string> {
  const out = new Map<string, string>()
  for (const rule of topLevelRules(css)) {
    const selectors = rule.prelude.split(',').map((s) => s.trim())
    if (!selectors.some(matches)) continue
    for (const declaration of blockDeclarations(rule.body)) {
      const colon = declaration.indexOf(':')
      if (colon < 0) continue
      const name = declaration.slice(0, colon).trim()
      const value = declaration.slice(colon + 1).trim()
      if (/^--[\w-]+$/.test(name) && value !== '') out.set(name, value)
    }
  }
  return out
}

/** One plain top-level rule: its selector list and the text between its braces. */
interface PlainRule {
  readonly prelude: string
  readonly body: string
}

/** A newline as CSS counts it: it ends an unclosed string (CSS Syntax 3, "bad string"). */
const isNewline = (ch: string): boolean => ch === '\n' || ch === '\r' || ch === '\f'

/**
 * Walk `css` one character at a time with comments removed: `onChar` receives every character
 * outside comments, with `literal` true when it can't be structure: inside a string (quotes
 * included) or escaped. As in CSS:
 * - a backslash and the character after it are always literal, inside a string or not, so
 *   `.z\}` is part of a selector and never closes a block;
 * - an unescaped newline ends an unclosed string, so one bad string can't swallow the rest of the
 *   stylesheet (the newline itself is ordinary whitespace).
 */
function scan(css: string, onChar: (ch: string, literal: boolean) => void): void {
  let quote: string | undefined
  for (let i = 0; i < css.length; i += 1) {
    const ch = css.charAt(i)
    if (ch === '\\') {
      onChar(ch, true)
      if (i + 1 < css.length) {
        i += 1
        onChar(css.charAt(i), true)
      }
    } else if (quote !== undefined) {
      if (isNewline(ch)) {
        quote = undefined
        onChar(ch, false)
      } else {
        onChar(ch, true)
        if (ch === quote) quote = undefined
      }
    } else if (ch === '/' && css.charAt(i + 1) === '*') {
      const close = css.indexOf('*/', i + 2)
      i = close < 0 ? css.length : close + 1
    } else {
      if (ch === '"' || ch === "'") quote = ch
      onChar(ch, quote !== undefined)
    }
  }
}

/** The plain (non-at-rule) top-level rules of a stylesheet, in order. */
function topLevelRules(css: string): PlainRule[] {
  const rules: PlainRule[] = []
  let depth = 0
  let prelude = ''
  let body = ''
  let skipping = false
  scan(css, (ch, literal) => {
    if (depth === 0) {
      if (literal) prelude += ch
      else if (ch === '{') {
        depth = 1
        skipping = prelude.trim().startsWith('@')
        body = ''
      } else if (ch === ';' || ch === '}')
        prelude = '' // a statement at-rule, or a stray brace
      else prelude += ch
      return
    }
    if (!literal && ch === '{') depth += 1
    else if (!literal && ch === '}') depth -= 1
    if (depth > 0) body += ch
    else {
      if (!skipping) rules.push({ prelude: prelude.trim(), body })
      prelude = ''
    }
  })
  return rules
}

/** The declarations directly inside a rule's block; nested blocks are skipped whole. */
function blockDeclarations(body: string): string[] {
  const declarations: string[] = []
  let depth = 0
  let current = ''
  scan(body, (ch, literal) => {
    if (!literal && ch === '{') {
      depth += 1
      current = '' // what came before a nested block was its selector, not a declaration
      return
    }
    if (!literal && ch === '}') {
      depth = Math.max(0, depth - 1)
      current = ''
      return
    }
    if (depth > 0) return
    if (!literal && ch === ';') {
      declarations.push(current)
      current = ''
    } else current += ch
  })
  declarations.push(current)
  return declarations
}

/** Resolve every `var()` in a declaration map; unresolvable entries are dropped. */
export function resolveDeclarations(declared: ReadonlyMap<string, string>): Map<string, string> {
  const out = new Map<string, string>()
  for (const [name, value] of declared) {
    const resolved = resolveVars(value, declared, new Set([name]))
    if (resolved !== undefined) out.set(name, resolved)
  }
  return out
}
