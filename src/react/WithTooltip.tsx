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
 * - **Hoverable:** the bubble sits inside the anchor, and leaving the anchor closes it only after
 *   {@link TOOLTIP_CLOSE_GRACE_MS}, so the pointer can cross the gap between control and bubble.
 * - **Dismissible:** Escape closes it wherever focus is (a document listener while it is open,
 *   so a bubble opened by hover can be dismissed too), without moving focus, and that Escape does
 *   nothing else (it doesn't also cancel a form or close a dialog).
 * - **Persistent:** it stays until the pointer leaves, focus leaves, or Escape.
 * - **Not extra information:** the control's accessible name must already contain `label` (an
 *   `aria-label` or its text); the bubble is `aria-hidden`, so screen readers don't hear it twice.
 * - No motion of its own; a design's fade must respect `prefers-reduced-motion`.
 *
 * @module
 */
import {
  type FocusEvent,
  type HTMLAttributes,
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

/** How long the tooltip stays open after the pointer leaves, so it can reach the bubble (ms). */
export const TOOLTIP_CLOSE_GRACE_MS = 100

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

/** A restartable one-shot timer that is always cleared on unmount. */
function useTimer(): {
  readonly start: (ms: number, run: () => void) => void
  readonly stop: () => void
} {
  const id = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const stop = () => {
    if (id.current !== undefined) clearTimeout(id.current)
    id.current = undefined
  }
  const start = (ms: number, run: () => void) => {
    stop()
    id.current = setTimeout(() => {
      id.current = undefined
      run()
    }, ms)
  }
  // Never leave a timer behind to set state on an unmounted component.
  useEffect(() => () => clearTimeout(id.current), [])
  return { start, stop }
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
  const opening = useTimer()
  const closing = useTimer()
  const close = () => {
    opening.stop()
    closing.stop()
    setOpen(false)
  }

  // Escape, from anywhere, while open. Capture phase on the document runs before any other key
  // handler (React's own listeners sit below it, on the root), so stopping it there means this
  // Escape only dismisses the tooltip.
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [open])

  const bubble: HTMLAttributes<HTMLElement> & { readonly 'data-sv-part': string } = {
    id: `${id}-tooltip`,
    'aria-hidden': true,
    'data-sv-part': 'tooltip',
  }
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the span only listens; the control inside it is what people interact with.
    <span
      data-sv-part="tooltip-anchor"
      onPointerEnter={(e: PointerEvent<HTMLSpanElement>) => {
        if (e.pointerType === 'touch') return
        closing.stop() // back over the anchor or onto the bubble within the grace period
        if (!open) opening.start(TOOLTIP_DELAY_MS, () => setOpen(true))
      }}
      onPointerLeave={() => {
        opening.stop()
        if (open) closing.start(TOOLTIP_CLOSE_GRACE_MS, () => setOpen(false))
      }}
      onPointerDown={close}
      onFocus={(e: FocusEvent<HTMLSpanElement>) => {
        if (focusVisible(e.target)) {
          opening.stop()
          closing.stop()
          setOpen(true)
        }
      }}
      onBlur={close}
    >
      {children}
      <Tooltip open={open} tooltipProps={bubble}>
        {label}
      </Tooltip>
    </span>
  )
}
