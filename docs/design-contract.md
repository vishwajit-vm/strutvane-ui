# Building a design for Strutvane

`@strutvane/ui` decides **what the admin does**: data, routing, forms, tables, filters, the
command palette, shortcuts, every convenience, focus and ARIA. It has no look of its own. A
**design** decides **how it looks**: colours for light and dark, fonts, sizes, the shell, the
component skins, the chart palette and the illustrations.

First-party designs are `@strutvane/design-crisp` (the default) and `@strutvane/design-vivid`.
Community designs are named `strutvane-design-<name>`. Every design, first-party or not, is built
with `defineDesign()` and must pass `designConformance()` before the installer lists it.

The smallest complete example is the plain design in this repo:
[`src/design/plain/`](../src/design/plain/) (tokens, components, stylesheet, `index.ts`).

## 1. The package

```text
strutvane-design-acme/
  src/tokens.ts        every colour literal lives here, and only here
  src/components.tsx   the slots
  src/styles.ts        the stylesheet (a string; colours only through var(--sv-*))
  src/index.ts         export const acme = defineDesign({ … })
  test/conformance.test.ts
  DESIGN.md            your mood, palette and rules (the human-readable spec)
```

Peer dependencies: `@strutvane/ui` and `react`. Dev dependencies for the kit: `vitest`, `jsdom`
and `axe-core`.

## 2. `defineDesign()`

```ts
import { defineDesign } from '@strutvane/ui/design'

export const acme = defineDesign({
  name: 'acme',                      // lowercase id; also the CSS hook [data-sv-design="acme"]
  description: 'One sentence for the installer.',
  tokens: { light, dark },           // ThemeTokens for each theme (§3)
  scale,                             // ScaleTokens (§4)
  defaults: { brandHue: 264, radius: '6px', density: 1 },  // the public tokens' defaults (§5)
  fonts: { sans: "'Acme Sans', system-ui, sans-serif", mono: 'ui-monospace, monospace', faces },
  shell: { Shell, Sidebar, TopBar, AuthLayout, PageHeader },          // §6
  skins: { Button, Input, Textarea, Select, Checkbox, Field, Card, Badge, Alert,
           Table, Dialog, Popover, Toast, Chip, Skeleton, Icon,
           Tooltip },                       // §6; Tooltip is optional (plain's is used without it)
  chartPalette: { light: [c1, c2, c3, c4], dark: [c1, c2, c3, c4] },  // ≥ 4 each; c1 leads
  illustrations: { Empty, NotFound, Forbidden, Error },               // decorative pictures
  stylesheet,                        // your CSS (§7)
})
```

TypeScript checks the whole shape: a missing slot, a token that isn't a colour, or a slot with
the wrong props fails to compile. At runtime `defineDesign` checks it again and throws a
`DesignError` listing every problem (a missing slot, an unreadable colour, a value containing
`;`, `{`, `}`, `<`, `\` or a comment, a `<style>` tag in the stylesheet), because a design can also
come from plain JavaScript.

## 3. Colour tokens

Every role below is required, in `tokens.light.color` and `tokens.dark.color`. Values are
`#hex` (3, 4, 6 or 8 digits), `rgb()`/`rgba()`, or `oklch()`. In `oklch()` the hue may be
`var(--brand-hue)` or `calc(var(--brand-hue) + N)`: that is how the accent follows the app's brand.
Other `var()` references and other colour functions are refused, because the kit must compute the
contrast exactly.

| Role | CSS property | Used for |
|---|---|---|
| `bg` | `--sv-bg` | the page canvas |
| `surface` | `--sv-surface` | cards, tables, inputs, dialogs |
| `surfaceSubtle` | `--sv-surface-subtle` | table header, hover |
| `surfaceMuted` | `--sv-surface-muted` | skeletons, pressed |
| `fg` | `--sv-fg` | text |
| `fgMuted` | `--sv-fg-muted` | labels, help, meta |
| `border` | `--sv-border` | hairlines (decorative) |
| `input` | `--sv-input` | control boundaries (must reach 3:1, WCAG 1.4.11) |
| `accent`, `accentHover`, `accentFg` | `--sv-accent`, … | primary buttons and their text |
| `accentSubtle`, `accentText` | | selected rows, the current page, links |
| `ring` | `--sv-ring` | the focus outline |
| `danger`, `dangerHover`, `dangerFg`, `dangerSubtle`, `dangerText` | | destructive buttons, errors |
| `success`, `successSubtle`, `successText` | | positive status |
| `warning`, `warningSubtle`, `warningText` | | warnings |
| `overlay` | `--sv-overlay` | the modal scrim (may be translucent) |
| `mark`, `markFg` | | search highlights |

Each theme also has `shadow: { sm, pop }` (`--sv-shadow-sm`, `--sv-shadow-pop`).

**Contrast pairs** (checked in both themes; at every `--brand-hue` from 0° to 345° in 15° steps when
your colours follow it): 4.5:1 for `fg` on `bg`, `surface`, `surfaceSubtle`, `surfaceMuted`,
`accentSubtle`; `fgMuted` on `bg`, `surface`, `surfaceSubtle`; `accentFg` on `accent` and
`accentHover`; `accentText` on `surface`, `bg`, `accentSubtle`; `dangerFg` on `danger` and
`dangerHover`; `dangerText`, `successText`, `warningText` on `surface` and on their subtle fills;
`markFg` on `mark`. 3:1 for `ring` on `surface` and `bg`, `input` on `surface`, `accent` on
`surface`, and chart series 1 on `surface`. The full list is `CONTRAST_PAIRS`.

## 4. Size tokens (`scale`)

| Token | CSS property | Must follow |
|---|---|---|
| `radiusSm`, `radiusMd`, `radiusLg` | `--sv-radius-sm`, … | `var(--radius)` |
| `controlHeight`, `rowHeight` | `--sv-control-height`, `--sv-row-height` | `var(--density)` |
| `space` | `--sv-space` | (your 4 px-style unit) |
| `sidebarWidth` | `--sv-sidebar-width` | |
| `fontSizeSm`, `fontSize`, `fontSizeLg` | `--sv-font-size-sm`, … | |

Values are `Npx`, `Nrem`, `calc(…)` or `var(…)`. The behaviour's compact-rows toggle multiplies
`--sv-control-height` and `--sv-row-height` by 0.8 on that list only; you don't do anything for it.

Fonts become `--sv-font-sans` (always `var(--font-sans)`, defaulting to `fonts.sans`) and
`--sv-font-mono`. Put `@font-face` rules in `fonts.faces`, or import `@fontsource` files from your
package entry.

## 5. The public override tokens (decision #31)

Apps brand ANY design with four CSS custom properties, in their own `resources/ui/theme.css`
(`:root { --brand-hue: 150 }`) or through `<DesignProvider overrides={{ brandHue: 150 }}>`:

| Token | Type | Your design maps it onto |
|---|---|---|
| `--brand-hue` | degrees, 0–360 | the accent family (`oklch(L C var(--brand-hue))`) |
| `--font-sans` | a font stack | done for you: `--sv-font-sans` |
| `--radius` | a length | your radii (`calc(var(--radius) * 0.5)`, …) |
| `--density` | 0.5–2 | your control and row heights (`calc(32px * var(--density))`) |

Values passed to `<DesignProvider overrides>` (or `designStylesheet(design, { overrides })`) are
checked before they are written into the stylesheet; `overrideProblems(overrides)` lists what is
wrong, and a value that fails is dropped, never written. Text values (`fontSans`, `radius`, and
every font, colour and shadow in a design, which `defineDesign` checks the same way) must have
balanced `()` and `[]` and closed `'` / `"` quotes, and must not contain `;`, `{`, `}`, `<`, `>`,
`\`, `@` (such as `@import`), comment markers, control characters or newlines, or `url(`,
`image-set(`, `image(`, `src(`, `cross-fade(`, `element(` or `expression(`. An open bracket or
quote would make the browser read past the end of the declaration and swallow the rules after it.

Your `defaults` set their values at zero specificity (`:where(:root)`), so the app always wins.
The kit checks that each one really changes your rendered tokens AND that your stylesheet uses
them (a token nothing reads changes nothing on screen).

## 6. The slots

Every slot is a function component. Its props are typed in `@strutvane/ui/design` (`ShellProps`,
`ButtonProps`, …). The behaviour hands over ready-made pieces; your job is to place them:

- **spread the prop bags** you get (`panelProps`, `overlayProps`, `regionProps`, `tableProps`, and
  the rest props of `Button`, `Input`, `Select`, `Textarea`, `Checkbox`, `Alert`, `Card`), so ids,
  roles, refs, `aria-*` and handlers arrive;
- **place the ids** you are given (`titleId` on the `<h1>`, `helpId` and `errorId` on the field
  messages, `<label htmlFor={htmlFor}>`);
- **never** fetch, keep app state, or read the manifest.

| Slot | Gets | Renders |
|---|---|---|
| `Shell` | `skipLink`, `sidebar`, `topBar`, `main`, `navOpen`, `onCloseNav`, `closeNav` | the frame; skip link first; sidebar as a drawer on narrow screens while `navOpen` (scrim click → `onCloseNav`); place `closeNav` (a labelled close button, given only while `navOpen`; `[data-sv-part="drawer-close"]`) inside the drawer, before the sidebar, and hide it where the sidebar is not a drawer |
| `Sidebar` | `label`, `brand`, `groups[{ label, links[{ entry, current, accessibleName }] }]`, `Link`, `Icon` | `<nav aria-label={label}>`; every link through `Link` (it sets `aria-current`); a badge's text inside `accessibleName` |
| `TopBar` | `menuButton`, `search`, `actions` | a header row; show `menuButton` only on narrow screens |
| `AuthLayout` | `appName`, `children` | the frame of the account screens (a centred card): sign-in, email verification, forgot and reset password |
| `PageHeader` | `title`, `titleId`, `breadcrumbs`, `back`, `actions`, `meta` | `<h1 id={titleId}>`, breadcrumbs above, back and actions on the title row |
| `Button` | `variant` (`primary`, `secondary`, `ghost`, `danger`), `size` (`sm`, `md`), `icon`, rest | a `<button>`, `type="button"` by default |
| `Input`, `Textarea`, `Select`, `Checkbox` | native attributes | the native control |
| `Field` | `label`, `htmlFor`, `required`, `help`/`helpId`, `error`/`errorId`, `children` | label, control, help, error |
| `Card` | `heading`, rest | a surface |
| `Badge` | `tone`, `children` | a status label (the text says the status; colour is extra). Also every `enum` value in lists and records, with tone `neutral` |
| `Alert` | `tone`, rest (`role`, `tabIndex`, `ref`) | a message block |
| `Table` | `regionProps`, `tableProps`, `density`, `children` | a scroll box (`regionProps`) around `<table {...tableProps}>` |
| `Dialog` | `overlayProps`, `panelProps`, `title`/`titleId`, `description`/`descriptionId`, `children`, `footer`, `size` | scrim, panel, title, description, body, footer (primary last). Focus, Tab trapping and Escape are handled for you |
| `Popover` | `panelProps`, `children` | a floating panel (anchor: `[data-sv-part="menu-anchor"]`) |
| `Toast` | `tone`, `children`, `action`, `dismiss` | one toast (the live region is the behaviour's) |
| `Chip` | `children`, `remove` | an active filter with its remove button |
| `Skeleton` | `lines` | decorative loading lines |
| `Icon` | `name` (Tabler names), `size` | a decorative SVG with `aria-hidden`, or nothing |
| `Tooltip` *(optional)* | `open`, `tooltipProps`, `children` | the bubble only, while `open` (render nothing otherwise); spread `tooltipProps` on it. The behaviour places it inside `[data-sv-part="tooltip-anchor"]` (make that `position: relative` and position the bubble against it), opens it on keyboard focus and after a short hover, keeps it open while the pointer is over the anchor or the bubble, and closes it on Escape, blur and pointer leave (WCAG 1.4.13). The trigger's accessible name already holds the text, so the bubble is `aria-hidden`: it only shows the text to sighted people. Without this slot the plain design's bubble is used, and the generated stylesheet gives it (and the anchor) neutral token-coloured rules under `:where()`, so it is styled under any design and any rule of yours wins |
| `Empty`, `NotFound`, `Forbidden`, `Error` | `className` | decorative pictures, token colours only |

**How the contract grows:** a slot added after designs have shipped is always *optional*
(`OPTIONAL_SKIN_SLOTS`), with the plain design's component as the fallback, and a new prop on an
existing slot is optional too (like `closeNav`). So a published design keeps compiling and keeps
its look on a newer `@strutvane/ui`, and adopts the new part when it is ready.

## 7. The stylesheet

`stylesheet` is CSS text. `<DesignProvider>` injects it after the generated token rules, inside
one `<style nonce>`. Scope your rules to `[data-sv-design="<name>"]` or to your own class prefix.
Colours only through `var(--sv-…)`, `currentColor` or `transparent`.

Besides your slots' own classes, style these hooks the behaviour renders:

| Hook | What |
|---|---|
| `[data-sv-part="root"]` | the provider root (also carries `data-sv-design` and `data-sv-theme`) |
| `skip-link` | the skip link (hidden until focused) |
| `breadcrumbs`, `back` | page heading parts |
| `list`, `toolbar`, `filters`, `chips`, `chip-list`, `pagination`, `empty` | list page parts (`pagination [aria-current="page"]` is the current page) |
| `detail`, `details`, `related` | record page (`details` is a `<dl>`) |
| `form`, `form-actions`, `form-error`, `sign-in`, `two-factor-challenge`, `verify-email`, `confirm-password`, `forgot-password`, `reset-password` | forms (`two-factor-challenge` is the sign-in form's second step, the authenticator or recovery code, in the same place as `sign-in`; the last four: the email-verification screen, the password prompt, and the two password-reset screens, which render in `AuthLayout` with the existing `Field`/`Input`/`Button`/`Alert` skins; no new slot) |
| `forgot-password-link` | the "Forgot your password?" paragraph under the sign-in form |
| `impersonation` | the "using the app as …" banner (an `Alert` with tone `warning` holding a `Button`) |
| `user-menu` (`data-sv-open="true"` while open), `user-menu-button`, `avatar` (the initials; also on Profile), `user-menu-name`, `user-menu-identity`, `user-menu-email`, `user-menu-roles`, `user-menu-workspace`, `user-menu-impersonation`, `user-menu-items` (the `role="menu"`), `user-menu-item` (`data-sv-item="<id>"`; `[aria-checked="true"]` is the chosen theme, `[aria-disabled="true"]` an action in progress), `user-menu-theme`, `user-menu-group`, `user-menu-group-label`, `user-menu-separator` (an `<hr>`) | the top bar's user menu; its panel is your `Popover` skin. Keep items at least 44 px high and hide `user-menu-name` in the button on narrow screens (the fallback rules below do both) |
| `workspace-switcher` (`data-sv-open`), `workspace-button`, `workspace-label`, `workspace-name`, `workspace-search` (the `Input`, from 8 workspaces), `workspace-list` (the `role="listbox"`), `workspace-option` (`[aria-selected="true"]` and `data-sv-current="true"` on the current one, `data-sv-active="true"` on the highlighted one), `workspace-option-name`, `workspace-option-roles`, `workspace-current`, `workspace-count` | the workspace switcher; its panel is your `Popover` skin. Give `workspace-list` a max height and let it scroll |
| `profile`, `profile-identity`, `profile-verified`, `profile-roles`, `profile-workspaces` | the Profile page (`Card` skins) |
| `security`, `security-password`, `security-two-factor`, `security-passkeys`, `security-sessions`, `security-tokens` (each a `Card`), `two-factor-setup`, `qr-code` (an `<svg role="img">` drawn in `currentColor`: keep it dark on light, at least 160 px wide, with its quiet zone), `two-factor-key`, `two-factor-open-app`, `recovery-codes`, `recovery-code-list`, `session-list`, `session` (`data-sv-current="true"`), `session-device`, `session-ip`, `session-last-seen`, `token-form`, `token-created`, `token-plain-text`, `token-list`, `token`, `token-usage`, `passkey-list`, `passkey`, `passkey-usage`, `passkey-unsupported`, `account-copy`, `account-error`, `account-status` | the Security page. A neutral layout for the user menu, the switcher, the QR code and the codes is written for you at zero specificity |
| `palette-list`, `palette-group`, `palette-hint`, `shortcuts` | the command palette (`[role="option"][aria-selected="true"]` is the highlight) and the shortcuts list |
| `screen` (with `data-sv-screen-type="table-timeline"`, `"widget-grid"`, `"resource-board"` or `"resource-calendar"`), `screen-description`, `screen-body`, `screen-status`, `screen-refresh`, `screen-layout`, `screen-more` | admin screens of add-ons (RFC-0016); `screen-layout` holds the table and, when open, the details panel side by side (stack them, or make the panel a drawer, on narrow screens) |
| `screen-tabs`, `screen-tab` (`[aria-current="page"]` is the active tab), `screen-filters` | timeline tabs (links) and the filter form (`Field`/`Input`/`Select` skins) |
| `screen-detail`, `screen-fields` (a `<dl>`), `screen-field`, `screen-links`, `screen-link` | the timeline's details panel (an `<aside>`) and drill-down links |
| `screen-text`, `screen-mono`, `screen-time`, `screen-value-empty`, `screen-code` (a `<pre>` and a Copy button), `screen-json`, `screen-json-list`, `screen-json-key` | screen values (all text; `json` is nested `<details>`) |
| `screen-period`, `widget-grid`, `widget` (a `Card`, with `data-sv-widget="stat\|line\|bar\|table"`, `data-sv-span="1…12"` and an inline `grid-column: span N`), `widget-description`, `widget-period`, `widget-stat`, `widget-value`, `widget-change` (`data-sv-trend="up\|down\|flat"`), `widget-empty`, `widget-more` | dashboard grids: make `widget-grid` a 12-column grid |
| `chart` (a `<figure>`, `data-sv-chart="line\|bar"`), `chart-svg` | charts: ui draws the SVG geometry and colours it with `--sv-chart-1`; give `chart-svg` a height (for example `height: 8rem; width: 100%`) |
| `board`, `board-lane` (`data-sv-lane="<value>"`), `board-lane-heading`, `board-lane-count`, `board-cards` (an `<ol>`), `board-card` (`data-sv-state="lifted\|saving"`), `board-card-title`, `board-card-status`, `board-drop-target`, `board-empty`, `board-more`, `board-too-deep`, `board-move-choices` | the RFC-0037 board (`screen` with `data-sv-screen-type="resource-board"`, `data-sv-movable` on `board`): lanes side by side, scrolling sideways; mark the lifted card and the drop target with more than colour (an outline, a dashed border). A neutral layout is written for you at zero specificity |
| `calendar-toolbar`, `calendar-views` (a `<fieldset>` of `aria-pressed` buttons), `calendar-range`, `calendar-zone`, `calendar-grid` (a `<table>`, `data-sv-view="month\|week"`), `calendar-day` (`data-sv-date`, `data-sv-outside="true"` for days of another month, `[aria-current="date"]` for today), `calendar-day-number`, `calendar-events`, `calendar-event` (`data-sv-state`, `data-sv-continued="true"` on the hidden copies of a multi-day event), `calendar-event-title`, `calendar-event-time`, `calendar-event-target`, `calendar-event-status`, `calendar-reschedule`, `calendar-truncated`, `calendar-empty` | the RFC-0037 calendar (`data-sv-screen-type="resource-calendar"`) |
| `view-card-fields` (a `<dl>`), `move-notice` (an `Alert`) | a card's or event's extra fields; the notice of a failed move |
| `view-modes` (a `<nav>` of links, `[aria-current="page"]` is the current mode, `data-sv-view-mode="table\|resource-board\|resource-calendar"`) | the list page's view switcher (`listViews`, RFC-0037 G3) |
| `visually-hidden` | text for screen readers only (chart data tables, live regions, drag instructions); hide it visually, keep it in the accessibility tree (a zero-specificity rule is written for you too) |
| `menu-button`, `menu-anchor`, `toasts`, `home`, `loading` | the rest |
| `[data-sv-density="compact"]` | a compact table (sizes recompute themselves) |
| `[data-sv-viewport="table"]`, `table-head` | the `Table` scroll box (the attribute arrives in `regionProps`; it is not a `data-sv-part`, so your own `data-sv-part` on the box stays) and the `<thead>`; see **Sticky table header** below |
| `th[data-sv-type]`, `td[data-sv-type]` | list columns carry their field type (`integer`, `decimal`, `money`, `date`, `enum`, …; the title column too) |
| `[data-sv-align="end"]` | numeric list columns (`integer`, `bigInteger`, `float`, `decimal`, `money`, `percent`: the behaviour's one numeric set) on the `th` and every `td`: right-align them and use `font-variant-numeric: tabular-nums`, so digits line up |
| `cell-value` | a `<span>` around every list cell's content. Cells don't wrap (`white-space: nowrap`), so a very long value makes a very wide column; to truncate, give it `display: block; overflow: hidden; text-overflow: ellipsis; max-width: …` (a `max-width` on a `td` is ignored in table layout). The full value stays in the DOM (screen readers read all of it, the record page shows all of it), and when a pointer rests on a cut-off value the behaviour sets its `title` to the full text |
| `record-link` | an `<a>` around the title cell's content in a list, linking to the record (so it opens in a new tab, copies and takes Tab focus); style it like the rest of the row, or as a link, but keep a visible focus ring |
| `details > div[data-sv-type]` | each record field carries its field type too |
| `drawer-close` | the drawer's close button (`closeNav` of the `Shell` slot): `icon="x"` and the word "Close" (its name is "Close menu"); keep it at least 44 × 44 px |
| `tooltip-anchor` | wraps a control that has a `Tooltip`; positioned box for the bubble |
| `select-button` | in browsers with customizable `<select>` (`appearance: base-select`), every single-choice `Select` gets `<button data-sv-part="select-button"><selectedcontent></selectedcontent></button>` as its first child, so a design can style the closed select (for example end a long choice with an ellipsis: `select-button { min-width: 0 } selectedcontent { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }`). Elsewhere nothing is added |
| `mark`, `kbd`, `main` | highlights, key hints, the main area |

**The document follows the theme:** the generated stylesheet also sets `color-scheme` and the
`bg` token as the background of `:root[data-sv-theme="light|dark"]` (at zero specificity, so an
app's own `html { background }` wins), and `<DesignProvider>` keeps `data-sv-theme` on `<html>` in
step with the theme on screen. So the page scrollbar and the overscroll area are dark in dark mode
without a rule of yours outside the root. An app that embeds the admin inside a page of its own
passes `<DesignProvider documentTheme={false}>` (or `designStylesheet(design, { documentTheme:
false })` when it serves the CSS as a file): the `:root` rule is then not written at all, and
`<html>` is left alone. Only the outermost provider ever does this; a nested `<DesignProvider>`
(a preview of another design) never touches the document.

**Sticky table header.** The `Table` scroll box must scroll sideways (wide tables), and a box with
`overflow-x: auto` is a scroll container on both axes, so a `position: sticky` header sticks to that
box, never to the page. The behaviour's choice is the one data grids make: the scroll box is the
list's **viewport**. It is a focusable, labelled region, so it scrolls with the keyboard; the
list's virtualizer (above 100 rows) scrolls it, which works only when your design bounds its height
as below (otherwise the box grows with the rows and the page scrolls instead); and the real `<thead>`
stays the one header (no copied header row for screen readers to read twice, no JavaScript keeping
column widths in step). For a header that stays visible:

```css
[data-sv-design="acme"] [data-sv-viewport="table"] { max-height: calc(100dvh - 16rem); overflow: auto }
[data-sv-design="acme"] [data-sv-part="table-head"] th { position: sticky; top: 0; z-index: 1; background: var(--sv-surface-subtle) }
```

Bound the height only where there is room (for example from 48 rem up): on a phone a nested
scroll box makes the page hard to scroll. The plain design does exactly this.

**The overflow rule:** the page must never scroll sideways, at 375 px or at 1440 px. Give the main
column `min-width: 0`, make the `Table` scroll box `overflow-x: auto` **and** positioned
(`position: relative`; visually hidden text inside an unpositioned scroll box widens the page),
and use no fixed width or min-width above 375 px outside `min()`/`clamp()`.

## 8. CSP

- With a strict CSP, pass the request's nonce: `<DesignProvider nonce={nonce}>` (decision #119).
- Or set `injectStyles={false}` and serve `designStylesheet(design, { overrides })` as a file.
- The optional pre-paint theme script `THEME_SCRIPT` (it sets `data-sv-theme` before React loads,
  so dark mode never flashes white) is static: allow it with `THEME_SCRIPT_HASH` in `script-src`.

## 9. Conformance

```ts
// test/conformance.test.ts
// @vitest-environment jsdom
import { designConformance } from '@strutvane/ui/testing'
import { acme } from '../src/index.ts'

designConformance(acme, { sources: ['src'], tokenFiles: ['src/tokens.ts'] })
```

It registers one test per rule:

1. every slot is present, every token well-formed;
2. every contrast pair meets WCAG AA in light and dark (at every brand hue, when it applies);
3. no hard-coded colours outside `tokenFiles` (the stylesheet, `fonts.faces` and every file under
   `sources`; a source path that doesn't exist fails, so a typo can't switch the check off);
4. each public override token changes the result, and the provider injects the overrides;
5. no fixed width wider than 375 px in the stylesheet;
6. axe finds 0 violations, and the DOM overflow rules hold, on every reference screen: sign-in, a
   list, an empty list, the delete confirmation, a form with errors, a record, a record with a
   related list, the command palette and the shortcuts help. The screens run the real
   `<StrutvaneApp>` on an in-memory reference API (`createReferenceApi()`).

Every check is also exported on its own (`checkContrast`, `checkOverrides`, …) and returns a list
of problems, so you can call one while you work.

**What jsdom can't check, check in a browser** before a release (Chrome or Edge, both themes):

1. Run a reference app with your design (`npm create strutvane@latest` and `node strut design:use
   <name>`, or a Vite page rendering `<StrutvaneApp>` with `createReferenceApi().fetch`).
2. Open DevTools, toggle the device toolbar, choose 375 × 812.
3. Visit `/`, `/posts`, `/posts?search=zzz`, `/posts/new` (press Create to show errors),
   `/posts/launch-notes-1`, `/authors/1`, and open the palette (Ctrl+K) and the menu drawer.
4. On each, run `document.documentElement.scrollWidth <= innerWidth` in the console: it must be
   `true`. Wide tables scroll inside their box.
5. Run Lighthouse (or the axe extension) for contrast on each screen, in light and dark.
