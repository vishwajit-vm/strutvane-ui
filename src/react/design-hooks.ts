/**
 * How behaviour components reach the design: the slots of the nearest `<DesignProvider>`, or the
 * plain design's when there is none.
 *
 * Why a fallback instead of an error: a widget or a cell rendered in an app's own page, or in a
 * unit test, should still work. The plain design is the neutral fallback by definition, so using
 * its components there is correct (it only lacks its injected stylesheet, which
 * `<StrutvaneApp>` and `<DesignProvider>` add).
 *
 * @module
 */
import { createElement, type ReactElement, useContext } from 'react'
import { DesignContext } from '../design/DesignProvider.tsx'
import type { Design } from '../design/define-design.ts'
import { Tooltip as PlainTooltip } from '../design/plain/components.tsx'
import { plain } from '../design/plain/index.ts'
import type {
  ActiveSkinSlots,
  IllustrationSlots,
  SelectProps,
  ShellSlots,
  SkinSlots,
} from '../design/slots.ts'

/** The design in effect: the provider's, else the plain design. */
export function useActiveDesign(): Design {
  return useContext(DesignContext)?.design ?? plain
}

/**
 * Whether this browser supports customizable `<select>` (the `<selectedcontent>` element).
 *
 * Why a check instead of always rendering it: where `<selectedcontent>` is unknown it is harmless
 * in the page, but React's development build logs "The tag <selectedcontent> is unrecognized" once
 * per page, which an app developer on Firefox or Safari would chase for nothing. So browsers
 * without it get exactly the markup they got before.
 */
export function supportsSelectedContent(): boolean {
  return (
    typeof (globalThis as { HTMLSelectedContentElement?: unknown }).HTMLSelectedContentElement ===
    'function'
  )
}

/**
 * The first child of a customizable single-choice select: `<button><selectedcontent>` (MDN
 * "Customizable select elements"). In `appearance: base-select` mode the browser copies the chosen
 * option into `<selectedcontent>`, so a design can style the closed select, for example end a long
 * choice with an ellipsis. In the native mode the browser ignores it. `type="button"`, so it can
 * never submit a form.
 */
function SelectButton(): ReactElement {
  return createElement(
    'button',
    { type: 'button', 'data-sv-part': 'select-button' },
    createElement('selectedcontent'),
  )
}

/**
 * Wrap a design's `Select` so every single-choice select gets {@link SelectButton} as its first
 * child where the browser supports it. Multiple and list-box selects (`multiple`, `size > 1`) are
 * never drop-downs, so they are left alone.
 */
function withSelectedContent(Select: SkinSlots['Select']): (props: SelectProps) => ReactElement {
  function SelectWithContent(props: SelectProps): ReactElement {
    const listBox = props.multiple === true || (props.size ?? 1) > 1
    if (listBox || !supportsSelectedContent()) return createElement(Select, props)
    const { children, ...rest } = props
    // As separate children (not one new array), so the options keep their keys and identities.
    return createElement(Select, rest, createElement(SelectButton), children)
  }
  return SelectWithContent
}

/** One filled-in skin set per design: stable component identities, so nothing remounts. */
const activeSkins = new WeakMap<SkinSlots, ActiveSkinSlots>()

/**
 * A design's skins with every optional slot filled in (the plain design's `Tooltip` when the
 * design has none) and `Select` given the customizable-select button. Cached per design, so the
 * wrapped components keep one identity across renders.
 */
export function activeSkinsOf(skins: SkinSlots): ActiveSkinSlots {
  const cached = activeSkins.get(skins)
  if (cached) return cached
  const filled: ActiveSkinSlots = Object.freeze({
    ...skins,
    Select: withSelectedContent(skins.Select),
    Tooltip: skins.Tooltip ?? PlainTooltip,
  })
  activeSkins.set(skins, filled)
  return filled
}

/**
 * The component skins of the design in effect, with every optional slot filled in.
 *
 * @example
 * const { Button } = useSkins()
 * return <Button variant="primary">Save</Button>
 */
export function useSkins(): ActiveSkinSlots {
  return activeSkinsOf(useActiveDesign().skins)
}

/** The shell slots of the design in effect. */
export function useShellSlots(): ShellSlots {
  return useActiveDesign().shell
}

/** The illustrations of the design in effect. */
export function useIllustrations(): IllustrationSlots {
  return useActiveDesign().illustrations
}
