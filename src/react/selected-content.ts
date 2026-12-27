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
import { type ComponentType, createElement, type ReactElement } from 'react'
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

/** The first child: `type="button"`, so it can never submit a form. */
function SelectButton(): ReactElement {
  return createElement(
    'button',
    { type: 'button', 'data-sv-part': 'select-button' },
    createElement('selectedcontent'),
  )
}

/**
 * Wrap a `Select` skin so every single-choice select gets the `<button><selectedcontent>` first
 * child where the browser supports it. Multiple and list-box selects (`multiple`, `size > 1`) are
 * never drop-downs, so they are left alone. Call it once per skin and keep the result (a new
 * wrapper per render would remount every select).
 *
 * @example
 * const Select = withSelectedContent(design.skins.Select)
 */
export function withSelectedContent(
  Select: ComponentType<SelectProps>,
): ComponentType<SelectProps> {
  function SelectWithContent(props: SelectProps): ReactElement {
    const listBox = props.multiple === true || (props.size ?? 1) > 1
    if (listBox || !supportsSelectedContent()) return createElement(Select, props)
    const { children, ...rest } = props
    // As separate children (not one new array), so the options keep their keys and identities.
    return createElement(Select, rest, createElement(SelectButton), children)
  }
  return SelectWithContent
}
