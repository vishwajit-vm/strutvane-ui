/**
 * `<WithTooltip>`: shows a short text next to a control, through the design's `Tooltip` skin.
 *
 * Why not the native `title` attribute: a `title` shows only to mouse users who rest the pointer
 * on the control, unstyled and after the browser's own delay. Keyboard users never see it, nor do
 * touch users. This shows the same text on keyboard focus too, in the design's look.
 *
 * The rules (WCAG 1.4.13, content on hover or focus):
 * - **Opens** at once on keyboard focus (`:focus-visible`), or after {@link TOOLTIP_DELAY_MS} of
 *   hovering with a mouse or pen. A touch tap never opens it: the tap already activates the control.
 * - **Hoverable:** the bubble sits inside the anchor, so moving the pointer onto it keeps it open.
 * - **Dismissible:** Escape closes it without moving focus (and does nothing else while it is open).
 * - **Persistent:** it stays until the pointer leaves the anchor, focus leaves, or Escape.
 * - **Not extra information:** the control's accessible name must already contain `label` (an
 *   `aria-label` or its text); the bubble is `aria-hidden`, so screen readers don't hear it twice.
 * - No motion of its own; a design's fade must respect `prefers-reduced-motion`.
 *
 * @module
 */
import {
  type FocusEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import { useSkins } from './design-hooks.ts'

/** How long a mouse or pen rests on the control before the tooltip opens (ms). */
export const TOOLTIP_DELAY_MS = 400

/** Props of {@link WithTooltip}. */
export interface WithTooltipProps {
  /** The text; the control's accessible name must already contain it. */
  readonly label: string
  /** The control (a button or a link). */
  readonly children: ReactNode
}

/** Whether focus on `target` came from the keyboard (`:focus-visible`); `true` if unknown. */
function focusVisible(target: EventTarget): boolean {
  if (!(target instanceof Element)) return true
  try {
    return target.matches(':focus-visible')
  } catch {
    // An engine without `:focus-visible`: showing the tooltip on every focus is the safe side.
    return true
  }
}

/**
 * Wrap a control so it shows `label` in a tooltip on keyboard focus and on hover.
 *
 * @example
 * <WithTooltip label={t('ui.nav.backTo', { page })}>
 *   <Button aria-label={t('ui.nav.backTo', { page })}>{t('ui.nav.back')}</Button>
 * </WithTooltip>
 */
export function WithTooltip({ label, children }: WithTooltipProps): ReactElement {
  const { Tooltip } = useSkins()
  const id = useId()
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const cancel = () => {
    if (timer.current !== undefined) clearTimeout(timer.current)
    timer.current = undefined
  }
  // Never leave a timer behind to set state on an unmounted component.
  useEffect(() => () => clearTimeout(timer.current), [])
  const bubble: HTMLAttributes<HTMLElement> & { readonly 'data-sv-part': string } = {
    id: `${id}-tooltip`,
    'aria-hidden': true,
    'data-sv-part': 'tooltip',
  }
  const close = () => {
    cancel()
    setOpen(false)
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the span only listens; the control inside it is what people interact with.
    <span
      data-sv-part="tooltip-anchor"
      onPointerEnter={(e: PointerEvent<HTMLSpanElement>) => {
        if (e.pointerType === 'touch' || open) return
        cancel()
        timer.current = setTimeout(() => {
          timer.current = undefined
          setOpen(true)
        }, TOOLTIP_DELAY_MS)
      }}
      onPointerLeave={close}
      onPointerDown={close}
      onFocus={(e: FocusEvent<HTMLSpanElement>) => {
        if (focusVisible(e.target)) {
          cancel()
          setOpen(true)
        }
      }}
      onBlur={close}
      onKeyDown={(e: KeyboardEvent<HTMLSpanElement>) => {
        // This Escape only dismisses the tooltip: it must not also cancel a form or close a page.
        if (e.key === 'Escape' && open) {
          e.stopPropagation()
          close()
        }
      }}
    >
      {children}
      <Tooltip open={open} tooltipProps={bubble}>
        {label}
      </Tooltip>
    </span>
  )
}
