/**
 * Neutral CSS for the parts the behaviour renders with a plain-design fallback when a design has
 * no skin of its own for them (today the optional `Tooltip`), written into every design's
 * generated stylesheet.
 *
 * Why here and not only in the plain design's stylesheet: the fallback COMPONENT is the plain
 * one, but the plain CSS is only injected when plain is the active design. Under Crisp, Vivid or
 * Strata the bubble would otherwise render as unstyled inline text and shift the row it sits in.
 *
 * Every rule is wrapped in `:where()` (zero specificity), so any rule of the design wins, and a
 * design that ships its own `Tooltip` styles it with its own classes as usual. Colours come only
 * from tokens, and `fg` on `bg` is a contrast pair every design already passes (4.5:1).
 *
 * @module
 */

/**
 * The fallback rules for one design root selector, such as `[data-sv-design="crisp"]`.
 *
 * @example
 * fallbackPartRules('[data-sv-design="crisp"]') // ':where([data-sv-design="crisp"] [data-sv-part="tooltip-anchor"]){…}…'
 */
export function fallbackPartRules(root: string): string {
  return [
    `:where(${root} [data-sv-part="tooltip-anchor"]){position:relative;display:inline-flex}`,
    `:where(${root} [data-sv-part="tooltip"]){position:absolute;top:100%;left:0;z-index:35;margin-top:4px;padding:2px 6px;width:max-content;max-width:min(20rem,80vw);border-radius:var(--sv-radius-sm);background:var(--sv-fg);color:var(--sv-bg);font-size:var(--sv-font-size-sm);line-height:1.4;white-space:normal}`,
  ].join('\n')
}
