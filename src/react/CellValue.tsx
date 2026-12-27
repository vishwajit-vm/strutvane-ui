/**
 * `<CellValue>`: the `<span data-sv-part="cell-value">` around every list cell's content.
 *
 * Why it exists: list cells don't wrap (on a phone the table scrolls sideways instead of wrapping
 * every column into a tall stack), so one very long value makes a very wide column. A design can
 * cut it off with an ellipsis, but only on an element inside the cell: a `max-width` on a `<td>` is
 * ignored in table layout. This is that element.
 *
 * Nothing is lost when a design cuts it off:
 * - the full value stays in the DOM, so screen readers read all of it, and the record page shows
 *   all of it (record fields wrap);
 * - when a mouse or pen rests on a value that is actually cut off, its `title` is set to the full
 *   text (and removed again when it fits), so it never shows a tooltip that repeats what is
 *   already visible. The check runs on pointer enter because only then does a layout exist to
 *   measure; it costs nothing while rendering.
 *
 * @module
 */
import type { PointerEvent, ReactElement, ReactNode } from 'react'

/** Props of {@link CellValue}. */
export interface CellValueProps {
  readonly children: ReactNode
}

/** Whether the element's content is wider than its box (cut off by the design). */
export function isCutOff(element: HTMLElement): boolean {
  return element.scrollWidth > element.clientWidth
}

/** Set `title` to the full text while the value is cut off; remove it when it fits. */
function syncTitle(event: PointerEvent<HTMLSpanElement>): void {
  const element = event.currentTarget
  const text = element.textContent?.trim() ?? ''
  if (text !== '' && isCutOff(element)) element.setAttribute('title', text)
  else element.removeAttribute('title')
}

/** The content of one list cell, in a box a design may cut off with an ellipsis. */
export function CellValue({ children }: CellValueProps): ReactElement {
  return (
    <span data-sv-part="cell-value" onPointerEnter={syncTitle}>
      {children}
    </span>
  )
}
