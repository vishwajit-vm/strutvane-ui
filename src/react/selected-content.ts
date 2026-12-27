/**
 * Customizable `<select>` support: the `<button><selectedcontent>` first child (MDN "Customizable
 * select elements"), added to a design's `Select` skin as progressive enhancement.
 *
 * Why the behaviour adds it and not each design: the button must be the select's first child,
 * before the options the behaviour renders, and every design would otherwise repeat the same
 * markup and the same feature check. In `appearance: base-select` mode the browser copies the
 * chosen option into `<selectedcontent>`, so a design can style the closed select (for example end
 * a long choice with an ellipsis); in the native mode the browser ignores it.
 *
 * @module
 */
import { type ComponentType, createElement, type ReactElement, useSyncExternalStore } from 'react'
import type { SelectProps } from '../design/slots.ts'

/**
 * Whether this browser supports customizable `<select>` (the `<selectedcontent>` element).
 *
 * Why a check instead of always rendering it: where `<selectedcontent>` is unknown it is harmless
 * in the page, but React's development build logs "The tag <selectedcontent> is unrecognized" once
 * per page, which an app developer on Firefox or Safari would chase for nothing. So browsers
 * without it get exactly the markup they got before.
 *
 * @example
 * supportsSelectedContent() // false in jsdom, Firefox and Safari today
 */
export function supportsSelectedContent(): boolean {
  return (
    typeof (globalThis as { HTMLSelectedContentElement?: unknown }).HTMLSelectedContentElement ===
    'function'
  )
}

/** Browser support never changes while a page is open: nothing to subscribe to. */
const noSubscription = (): (() => void) => () => {}

/**
 * {@link supportsSelectedContent} as React reads it: always `false` on the server AND during
 * hydration (the server snapshot), the real answer afterwards. So the server and the first client
 * render produce the same markup (no hydration mismatch), and a client-only render gets the real
 * answer at once, without an extra render.
 */
function useSelectedContentSupport(): boolean {
  return useSyncExternalStore(noSubscription, supportsSelectedContent, () => false)
}

/** The first child: `type="button"`, so it can never submit a form. */
function SelectButton(): ReactElement {
  return createElement(
    'button',
    { type: 'button', 'data-sv-part': 'select-button' },
    createElement('selectedcontent'),
  )
}

/** One wrapper per `Select` component, whoever asks: a new wrapper would remount every select. */
const wrappers = new WeakMap<ComponentType<SelectProps>, ComponentType<SelectProps>>()

/**
 * Wrap a `Select` skin so every single-choice select gets the `<button><selectedcontent>` first
 * child where the browser supports it. Multiple and list-box selects (`multiple`, `size > 1`) are
 * never drop-downs, so they are left alone. The same `Select` always gets the same wrapper
 * (cached per component), so selects keep their identity even when a design's skin object is
 * rebuilt.
 *
 * @example
 * const Select = withSelectedContent(design.skins.Select)
 */
export function withSelectedContent(
  Select: ComponentType<SelectProps>,
): ComponentType<SelectProps> {
  const cached = wrappers.get(Select)
  if (cached) return cached
  function SelectWithContent(props: SelectProps): ReactElement {
    const supported = useSelectedContentSupport()
    const listBox = props.multiple === true || (props.size ?? 1) > 1
    if (listBox || !supported) return createElement(Select, props)
    const { children, ...rest } = props
    // As separate children (not one new array), so the options keep their keys and identities.
    return createElement(Select, rest, createElement(SelectButton), children)
  }
  wrappers.set(Select, SelectWithContent)
  return SelectWithContent
}
