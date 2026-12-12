/**
 * Minimal `line` and `bar` charts for `widget-grid` screens (hub RFC-0016 §3.6, §8 answer 2):
 * inline SVG geometry drawn by ui, coloured with the design's chart tokens (`--sv-chart-N`), no
 * chart library and no design slot.
 *
 * - **Accessible:** the SVG is decorative (`aria-hidden`); a visually hidden table beside it holds
 *   every point as text, so screen readers get the data, not a picture.
 * - **CSP-safe:** geometry is SVG attributes; the colour is set through React's `style` object
 *   (the DOM's CSSOM, which `style-src` doesn't block), never an inline `<style>` or a `style`
 *   attribute in markup; no script, no `eval`, no new origin.
 * - **Gaps stay gaps:** a `null` value (an empty bucket the server couldn't compute) breaks the
 *   line instead of drawing a fake zero; a bar for it is left out.
 *
 * @module
 */
import type { ReactElement } from 'react'
import type { TrendPointValue } from '../core/screen-client.ts'
import { formatWidgetValue, type WidgetValueFormat } from '../core/screen-format.ts'
import { chartVar } from '../design/tokens.ts'
import { useStrutvane } from './context.ts'

/** The drawing box (the SVG scales to its container). */
const WIDTH = 300
const HEIGHT = 100
const PAD = 4

/** Props of {@link TrendChart}. */
export interface TrendChartProps {
  readonly display: 'line' | 'bar'
  readonly points: readonly TrendPointValue[]
  /** The widget's label: the hidden table's caption. */
  readonly label: string
  readonly format: WidgetValueFormat
}

/** The y range: always includes 0, never empty. */
function range(values: readonly number[]): { readonly low: number; readonly high: number } {
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  return high === low ? { low, high: low + 1 } : { low, high }
}

/**
 * The polylines of a line chart: one per run of non-null values (`x,y x,y …`).
 *
 * @example
 * linePaths([1, null, 2, 3], 300, 100) // two runs
 */
export function linePaths(
  values: readonly (number | null)[],
  width: number = WIDTH,
  height: number = HEIGHT,
): string[] {
  const numbers = values.filter((v): v is number => v !== null)
  if (numbers.length === 0) return []
  const { low, high } = range(numbers)
  const step = values.length > 1 ? (width - 2 * PAD) / (values.length - 1) : 0
  const y = (v: number) => height - PAD - ((v - low) / (high - low)) * (height - 2 * PAD)
  const runs: string[] = []
  let run: string[] = []
  values.forEach((value, i) => {
    if (value === null) {
      if (run.length > 0) runs.push(run.join(' '))
      run = []
      return
    }
    const x = values.length > 1 ? PAD + i * step : width / 2
    run.push(`${x.toFixed(2)},${y(value).toFixed(2)}`)
  })
  if (run.length > 0) runs.push(run.join(' '))
  return runs
}

/** One bar of a bar chart. */
export interface BarShape {
  readonly index: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * The bars of a bar chart, from the zero line up (or down for negative values); `null` values
 * get no bar.
 *
 * @example
 * barShapes([1, 2]).length // 2
 */
export function barShapes(
  values: readonly (number | null)[],
  width: number = WIDTH,
  height: number = HEIGHT,
): BarShape[] {
  const numbers = values.filter((v): v is number => v !== null)
  if (numbers.length === 0) return []
  const { low, high } = range(numbers)
  const slot = (width - 2 * PAD) / values.length
  const barWidth = Math.max(1, slot * 0.8)
  const y = (v: number) => height - PAD - ((v - low) / (high - low)) * (height - 2 * PAD)
  const zero = y(0)
  return values.flatMap((value, index): BarShape[] => {
    if (value === null) return []
    const top = Math.min(y(value), zero)
    return [
      {
        index,
        x: PAD + index * slot + (slot - barWidth) / 2,
        y: top,
        width: barWidth,
        height: Math.max(0.5, Math.abs(zero - y(value))),
      },
    ]
  })
}

/** A bucket start (`2026-12-01T00:00:00.000Z`) as a short UTC date (buckets are UTC). */
function bucketText(start: string, locale: string): string {
  const date = new Date(start)
  if (Number.isNaN(date.getTime())) return start
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    ...(start.slice(11, 19) === '00:00:00' ? {} : { timeStyle: 'short' }),
    timeZone: 'UTC',
  }).format(date)
}

/** A trend drawn as a line or bars, with its data as a hidden table. */
export function TrendChart(props: TrendChartProps): ReactElement {
  const { t, locale } = useStrutvane()
  const values = props.points.map((p) => p.value)
  const colour = `var(${chartVar(1)})`
  return (
    <figure data-sv-part="chart" data-sv-chart={props.display}>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
        data-sv-part="chart-svg"
      >
        {props.display === 'line'
          ? linePaths(values).map((points) => (
              <polyline
                key={points}
                points={points}
                fill="none"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                style={{ stroke: colour }}
              />
            ))
          : barShapes(values).map((bar) => (
              <rect
                key={bar.index}
                x={bar.x}
                y={bar.y}
                width={bar.width}
                height={bar.height}
                style={{ fill: colour }}
              />
            ))}
      </svg>
      <table data-sv-part="visually-hidden">
        <caption>{t('ui.screen.chartData', { widget: props.label })}</caption>
        <thead>
          <tr>
            <th scope="col">{t('ui.screen.bucket')}</th>
            <th scope="col">{t('ui.screen.value')}</th>
          </tr>
        </thead>
        <tbody>
          {props.points.map((point) => (
            <tr key={point.start}>
              <td>{bucketText(point.start, locale)}</td>
              <td>{formatWidgetValue(point.value, props.format, locale)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
