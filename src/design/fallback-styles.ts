/**
 * Neutral CSS for the parts the behaviour renders with a plain-design fallback when a design has
 * no skin of its own for them (the optional `Tooltip`), and the layout of newer screens a design
 * may not style yet (the RFC-0037 board and calendar), written into every design's generated
 * stylesheet. The board and calendar rules are structure only (lanes side by side, a 7-column
 * grid, a drop target outlined with `currentColor`): without them a design released before those
 * screens would stack every lane and lose the live region's hiding.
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
    // Text for screen readers only (live regions, drag instructions): every design must hide it.
    `:where(${root} [data-sv-part="visually-hidden"]){position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap}`,
    // RFC-0037 board: lanes side by side, scrolling sideways; cards in a plain list.
    `:where(${root} [data-sv-part="board"]){display:flex;gap:calc(var(--sv-space) * 3);align-items:flex-start;overflow-x:auto;padding-bottom:calc(var(--sv-space) * 2)}`,
    `:where(${root} [data-sv-part="board-lane"]){flex:0 0 18rem;min-width:0;display:flex;flex-direction:column;gap:calc(var(--sv-space) * 2)}`,
    `:where(${root} [data-sv-part="board-cards"], ${root} [data-sv-part="calendar-events"], ${root} [data-sv-part="board-move-choices"], ${root} [data-sv-part="view-modes"] ul){list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:calc(var(--sv-space) * 2);min-height:2.5rem}`,
    `:where(${root} [data-sv-part="board-card"], ${root} [data-sv-part="calendar-event"]){border:1px solid var(--sv-border);border-radius:var(--sv-radius-sm);padding:calc(var(--sv-space) * 2);background:var(--sv-surface)}`,
    `:where(${root} [data-sv-part="board-card"][data-sv-state="lifted"], ${root} [data-sv-part="calendar-event"][data-sv-state="lifted"]){outline:2px solid currentColor;outline-offset:2px}`,
    `:where(${root} [data-sv-part="board-card"][data-sv-state="saving"], ${root} [data-sv-part="calendar-event"][data-sv-state="saving"]){opacity:0.7}`,
    `:where(${root} [data-sv-part="board-drop-target"]){border:2px dashed currentColor;border-radius:var(--sv-radius-sm);padding:calc(var(--sv-space) * 2);text-align:center}`,
    `:where(${root} [data-sv-part="view-card-fields"]){margin:0;display:grid;grid-template-columns:auto 1fr;gap:0 calc(var(--sv-space) * 2);font-size:var(--sv-font-size-sm)}`,
    `:where(${root} [data-sv-part="view-card-fields"] dd){margin:0}`,
    `:where(${root} [data-sv-part="view-modes"] ul){flex-direction:row;flex-wrap:wrap;min-height:0}`,
    `:where(${root} [data-sv-part="view-modes"] [aria-current="page"]){font-weight:600;text-decoration:underline}`,
    // RFC-0037 calendar: a fixed 7-column table, days as boxes with their events.
    `:where(${root} [data-sv-part="calendar-toolbar"]){display:flex;flex-wrap:wrap;gap:calc(var(--sv-space) * 2);align-items:center}`,
    `:where(${root} [data-sv-part="calendar-views"]){border:0;margin:0;padding:0;display:inline-flex;gap:calc(var(--sv-space) * 1)}`,
    `:where(${root} [data-sv-part="calendar-grid"]){width:100%;table-layout:fixed;border-collapse:collapse}`,
    `:where(${root} [data-sv-part="calendar-day"]){vertical-align:top;border:1px solid var(--sv-border);padding:calc(var(--sv-space) * 1);height:6rem;overflow:hidden}`,
    `:where(${root} [data-sv-part="calendar-day"][data-sv-outside="true"]){opacity:0.6}`,
    `:where(${root} [data-sv-part="calendar-day"][aria-current="date"] [data-sv-part="calendar-day-number"]){font-weight:700;text-decoration:underline}`,
    `@media (prefers-reduced-motion:reduce){:where(${root} [data-sv-part="board-card"], ${root} [data-sv-part="calendar-event"]){transition:none;animation:none}}`,
  ].join('\n')
}
