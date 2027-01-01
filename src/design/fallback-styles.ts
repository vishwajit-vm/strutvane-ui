/**
 * Neutral CSS for the parts the behaviour renders with a plain-design fallback when a design has
 * no skin of its own for them (the optional `Tooltip`), and the layout of newer screens a design
 * may not style yet (the RFC-0037 board and calendar), written into every design's generated
 * stylesheet. The board and calendar rules are structure only (lanes side by side, a 7-column
 * grid, a drop target outlined with `currentColor`): without them a design released before those
 * screens would stack every lane and lose the live region's hiding.
 *
 * The top bar's user menu and workspace switcher, and the account pages' QR code and recovery
 * codes, get structure-only rules here too (anchoring, 44px rows, a scrolling list, a light QR
 * ground), so every existing design shows them usably until it styles their hooks itself.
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
    // The user menu and the workspace switcher (the top bar): anchors for their popovers, the
    // avatar, menu rows with 44px touch targets, a scrolling workspace list. Logical properties, so
    // the panels open towards the inline end in right-to-left pages too.
    `:where(${root} [data-sv-part="user-menu"], ${root} [data-sv-part="workspace-switcher"]){position:relative;display:inline-flex}`,
    `:where(${root} [data-sv-part="user-menu"] [data-sv-part="popover"], ${root} [data-sv-part="workspace-switcher"] [data-sv-part="popover"]){inset-inline-end:0;inset-inline-start:auto;top:100%;min-inline-size:16rem;max-inline-size:min(24rem,calc(100vw - 16px))}`,
    `:where(${root} [data-sv-part="user-menu-button"]){display:inline-flex;align-items:center;gap:calc(var(--sv-space) * 2);min-block-size:2.75rem}`,
    `:where(${root} [data-sv-part="avatar"]){display:inline-flex;align-items:center;justify-content:center;flex:none;inline-size:2rem;block-size:2rem;border-radius:50%;border:1px solid currentColor;font-size:var(--sv-font-size-sm);font-weight:600;line-height:1}`,
    `:where(${root} [data-sv-part="user-menu-identity"]){display:grid;grid-template-columns:auto 1fr;gap:0 calc(var(--sv-space) * 2);align-items:start;padding:calc(var(--sv-space) * 2)}`,
    `:where(${root} [data-sv-part="user-menu-identity"] > p){grid-column:2;margin:0;overflow-wrap:anywhere}`,
    `:where(${root} [data-sv-part="user-menu-email"], ${root} [data-sv-part="user-menu-roles"], ${root} [data-sv-part="user-menu-workspace"], ${root} [data-sv-part="user-menu-impersonation"], ${root} [data-sv-part="user-menu-group-label"], ${root} [data-sv-part="workspace-option-roles"], ${root} [data-sv-part="workspace-count"]){font-size:var(--sv-font-size-sm)}`,
    `:where(${root} [data-sv-part="user-menu-items"], ${root} [data-sv-part="user-menu-theme"]){display:flex;flex-direction:column}`,
    `:where(${root} [data-sv-part="user-menu-group-label"]){padding:calc(var(--sv-space) * 1) calc(var(--sv-space) * 3)}`,
    `:where(${root} [data-sv-part="user-menu-item"]){display:flex;align-items:center;min-block-size:2.75rem;padding:0 calc(var(--sv-space) * 3);border:0;border-radius:var(--sv-radius-sm);background:none;color:inherit;font:inherit;text-align:start;text-decoration:none;cursor:pointer}`,
    `:where(${root} [data-sv-part="user-menu-item"]:focus-visible, ${root} [data-sv-part="workspace-option"][data-sv-active="true"]){outline:2px solid currentColor;outline-offset:-2px}`,
    `:where(${root} [data-sv-part="user-menu-item"][aria-checked="true"]){font-weight:600}`,
    `:where(${root} [data-sv-part="user-menu-item"][aria-checked="true"])::before{content:"✓" / "";margin-inline-end:calc(var(--sv-space) * 2)}`,
    `:where(${root} [data-sv-part="user-menu-item"][aria-disabled="true"]){opacity:0.6;cursor:not-allowed}`,
    `:where(${root} [data-sv-part="user-menu-separator"]){border:0;border-block-start:1px solid var(--sv-border);margin:calc(var(--sv-space) * 1) 0}`,
    `:where(${root} [data-sv-part="workspace-search"]){box-sizing:border-box;inline-size:100%}`,
    `:where(${root} [data-sv-part="workspace-list"]){max-block-size:min(60vh,24rem);overflow-y:auto}`,
    `:where(${root} [data-sv-part="workspace-option"]){display:block;min-block-size:2.75rem;padding:calc(var(--sv-space) * 2) calc(var(--sv-space) * 3);border-radius:var(--sv-radius-sm);cursor:pointer}`,
    `:where(${root} [data-sv-part="workspace-option"][aria-selected="true"]){font-weight:600}`,
    `@media (max-width:40em){:where(${root} [data-sv-part="user-menu-button"] [data-sv-part="user-menu-name"], ${root} [data-sv-part="workspace-label"]){display:none}}`,
    // The two-factor QR code: scanners expect dark modules on a light ground, so it keeps a light
    // scheme in a dark theme (system colours, no literals); forced colours keep it readable.
    `:where(${root} [data-sv-part="qr-code"]){color-scheme:light;background:Canvas;color:CanvasText;max-inline-size:100%;block-size:auto}`,
    `:where(${root} [data-sv-part="recovery-code-list"]){list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(10rem,1fr));gap:calc(var(--sv-space) * 1)}`,
    `@media (forced-colors:active){:where(${root} [data-sv-part="avatar"]){border-color:CanvasText}:where(${root} [data-sv-part="user-menu-item"]:focus-visible, ${root} [data-sv-part="workspace-option"][data-sv-active="true"]){outline-color:Highlight}}`,
    `@media (prefers-reduced-motion:reduce){:where(${root} [data-sv-part="board-card"], ${root} [data-sv-part="calendar-event"]){transition:none;animation:none}}`,
  ].join('\n')
}
