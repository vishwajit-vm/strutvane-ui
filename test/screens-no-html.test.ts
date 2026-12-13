// RFC-0016 §6.1 "XSS": the screen code never builds markup from strings. A source scan, so a
// future edit that reaches for `innerHTML` or `dangerouslySetInnerHTML` fails here, not in review.
import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

const FILES = [
  'src/core/screens.ts',
  'src/core/screen-client.ts',
  'src/core/screen-data.ts',
  'src/core/screen-format.ts',
  'src/react/ScreenPage.tsx',
  'src/react/TableTimeline.tsx',
  'src/react/WidgetGrid.tsx',
  'src/react/charts.tsx',
  'src/react/screen-hooks.ts',
  'src/react/screen-values.tsx',
]

/** The source without comments (the module docs name the forbidden APIs on purpose). */
const code = (file: string) =>
  readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')

describe('screens draw text only', () => {
  test.each(FILES)('%s builds no HTML from strings and evaluates nothing', (file) => {
    const source = code(file)
    for (const forbidden of [
      'dangerouslySetInnerHTML',
      'innerHTML',
      'outerHTML',
      'insertAdjacentHTML',
      'document.write',
      'eval(',
      'new Function',
      'createContextualFragment',
    ])
      expect(source.includes(forbidden), forbidden).toBe(false)
  })
})
