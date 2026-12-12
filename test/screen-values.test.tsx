// @vitest-environment jsdom
// RFC-0016 §3.5 "Rendering rules" and §3.6 charts: every format drawn as text nodes, code with a
// Copy button that copies text, json as a bounded tree with "Show more", and the chart geometry.
import { screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { barShapes, linePaths, TrendChart } from '../src/react/charts.tsx'
import { ScreenValue } from '../src/react/screen-values.tsx'
import { renderWithUI } from './helpers.tsx'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('<ScreenValue>', () => {
  it('code: a <pre> text node with a Copy button that copies the text', async () => {
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const sql = 'select "<b>" from t -- </pre><script>'
    const { container } = renderWithUI(
      <ScreenValue value={sql} format="code" place="detail" label="SQL" />,
    )
    expect(container.querySelector('pre')?.textContent).toBe(sql)
    expect(container.querySelectorAll('b, script')).toHaveLength(0)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Copy SQL' }))
    expect(writeText).toHaveBeenCalledWith(sql)
    expect(await screen.findByText('Copied.')).toBeInTheDocument()
  })

  it('Copy never puts a terminal escape or a bidi override on the clipboard', async () => {
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    renderWithUI(
      <ScreenValue
        value={'select 1;\u001b]0;pwn\u0007\u202E--'}
        format="code"
        place="detail"
        label="SQL"
      />,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: 'Copy SQL' }))
    expect(writeText).toHaveBeenCalledWith('select 1;\u241b]0;pwn\u2407<U+202E>--')
  })

  it('code without a clipboard: no Copy button; a failed copy says nothing', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined })
    renderWithUI(<ScreenValue value="x" format="code" place="detail" label="SQL" />)
    expect(screen.queryByRole('button', { name: 'Copy SQL' })).toBeNull()
  })

  it('json: a collapsible tree, bounded, with "Show more"', async () => {
    const wide = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`k${i}`, `<i>${i}</i>`]))
    const { container } = renderWithUI(
      <ScreenValue
        value={{ nested: { a: 1 }, ...wide }}
        format="json"
        place="detail"
        label="Details"
      />,
    )
    expect(container.querySelectorAll('i')).toHaveLength(0)
    expect(screen.getByText('<i>0</i>')).toBeInTheDocument()
    expect(screen.queryByText('<i>249</i>')).toBeNull()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show more' }))
    await waitFor(() => expect(screen.getByText('<i>249</i>')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
  })

  it('cells: badge, datetime title, ids and long text cut with the full text as a title', () => {
    const long = 'x'.repeat(300)
    renderWithUI(<ScreenValue value="503" format="badge" place="cell" label="Status" />)
    expect(screen.getByText('503')).toBeInTheDocument()
    renderWithUI(<ScreenValue value={long} format="text" place="cell" label="Summary" />)
    const cut = screen.getByTitle(long)
    expect([...(cut.textContent ?? '')]).toHaveLength(160)
    renderWithUI(<ScreenValue value={0} format="datetime" place="cell" label="Time" />)
    expect(screen.getByTitle('1970-01-01T00:00:00.000Z').tagName).toBe('TIME')
    renderWithUI(<ScreenValue value={{ a: 1 }} format="json" place="cell" label="Content" />)
    expect(screen.getByText('{ "a": 1 }')).toBeInTheDocument()
    renderWithUI(<ScreenValue value="0193" format="id" place="detail" label="Id" />)
    expect(screen.getByText('0193').tagName).toBe('CODE')
    renderWithUI(<ScreenValue value={null} format="number" place="detail" label="N" />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })
})

describe('charts', () => {
  it('linePaths: one polyline per run of values; a single point is centred', () => {
    expect(linePaths([1, null, 2, 3])).toHaveLength(2)
    expect(linePaths([null, null])).toEqual([])
    expect(linePaths([5])).toEqual(['150.00,4.00'])
    expect(linePaths([0, 0])[0]).toBe('4.00,96.00 296.00,96.00')
  })

  it('barShapes: from the zero line, negatives below it, none for null', () => {
    const bars = barShapes([2, null, -2])
    expect(bars.map((b) => b.index)).toEqual([0, 2])
    const [up, down] = bars
    expect(up && down && up.y + up.height).toBeCloseTo(down?.y ?? 0)
    expect(barShapes([null])).toEqual([])
  })

  it('TrendChart: decorative SVG coloured by the chart token, data as a hidden table', () => {
    const { container } = renderWithUI(
      <TrendChart
        display="line"
        label="Sign-ups"
        format="number"
        points={[
          { start: '2026-12-13T00:00:00.000Z', value: 3 },
          { start: '2026-12-13T06:00:00.000Z', value: 4 },
          { start: 'not a date', value: null },
        ]}
      />,
    )
    const line = container.querySelector('polyline')
    expect(line?.style.stroke).toBe('var(--sv-chart-1)')
    expect(screen.getByRole('table', { name: 'Sign-ups: data' })).toBeInTheDocument()
    expect(screen.getByText('not a date')).toBeInTheDocument()
  })
})
