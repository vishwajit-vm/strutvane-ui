// @vitest-environment jsdom
// The Design-contract hooks the Strata design review (22 Dec) asked of the behaviour, because a
// design can't change markup: the document follows the theme, column type/alignment hooks, enum
// badges, a cut-off-able cell value, the Tooltip slot, the list viewport for a sticky header, the
// drawer's close button and the customizable-select button. (The at-rule fix of
// `customPropertiesFor` is in test/design/custom-properties.test.ts.) Each also proves that a
// design which ignores the new hook gets what it got before.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { useId } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { DesignProvider } from '../src/design/DesignProvider.tsx'
import { type Design, defineDesign, validateDesign } from '../src/design/define-design.ts'
import { Tooltip as PlainTooltip } from '../src/design/plain/components.tsx'
import { plain } from '../src/design/plain/index.ts'
import { PLAIN_STYLESHEET } from '../src/design/plain/styles.ts'
import { OPTIONAL_SKIN_SLOTS, type SkinSlots, type TooltipProps } from '../src/design/slots.ts'
import { designStylesheet } from '../src/design/stylesheet.ts'
import { activeSkinsOf, PLAIN_OPTIONAL_SKINS } from '../src/react/active-skins.ts'
import { isCutOff } from '../src/react/CellValue.tsx'
import { EnumCell } from '../src/react/cells.tsx'
import { useSkins } from '../src/react/design-hooks.ts'
import { BackButton } from '../src/react/PageHeading.tsx'
import { ResourceDetail } from '../src/react/ResourceDetail.tsx'
import { ResourceList } from '../src/react/ResourceList.tsx'
import { StrutvaneApp } from '../src/react/StrutvaneApp.tsx'
import { supportsSelectedContent, withSelectedContent } from '../src/react/selected-content.ts'
import { TOOLTIP_CLOSE_GRACE_MS, TOOLTIP_DELAY_MS, WithTooltip } from '../src/react/WithTooltip.tsx'
import { createReferenceApi } from '../src/testing/reference-api.ts'
import { invoiceResource } from './fixtures/manifest.ts'
import { axeViolations, renderWithUI, showing } from './helpers.tsx'

afterEach(() => {
  document.documentElement.removeAttribute('data-sv-theme')
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
})

// ─── 1. The document follows the theme ──────────────────────────────────────────────────────────

describe('1. the document follows the theme (scrollbar, overscroll)', () => {
  test('the stylesheet gives :root[data-sv-theme] the color-scheme and bg of each theme, at zero specificity', () => {
    const css = designStylesheet(plain)
    for (const theme of ['light', 'dark'] as const)
      expect(css).toContain(
        `:where(:root[data-sv-theme="${theme}"]){color-scheme:${theme};background-color:${plain.tokens[theme].color.bg};}`,
      )
  })

  test('<DesignProvider> keeps data-sv-theme on <html> in step and restores the old value on unmount', () => {
    document.documentElement.setAttribute('data-sv-theme', 'light') // as THEME_SCRIPT left it
    const view = render(<DesignProvider design={plain} theme="dark" injectStyles={false} />)
    expect(document.documentElement).toHaveAttribute('data-sv-theme', 'dark')
    view.rerender(<DesignProvider design={plain} theme="light" injectStyles={false} />)
    expect(document.documentElement).toHaveAttribute('data-sv-theme', 'light')
    view.rerender(<DesignProvider design={plain} theme="dark" injectStyles={false} />)
    view.unmount()
    expect(document.documentElement).toHaveAttribute('data-sv-theme', 'light')
  })

  test('with nothing there before, unmounting removes the attribute', () => {
    const view = render(<DesignProvider design={plain} theme="dark" injectStyles={false} />)
    expect(document.documentElement).toHaveAttribute('data-sv-theme', 'dark')
    view.unmount()
    expect(document.documentElement).not.toHaveAttribute('data-sv-theme')
  })

  test('documentTheme={false} (an embedded admin) leaves <html> alone and writes no :root rule', () => {
    const { container } = render(
      <DesignProvider design={plain} theme="dark" documentTheme={false} />,
    )
    expect(document.documentElement).not.toHaveAttribute('data-sv-theme')
    expect(container.querySelector('style')?.textContent).not.toContain(':root[data-sv-theme')
    expect(designStylesheet(plain, { documentTheme: false })).not.toContain(':root[data-sv-theme')
    expect(designStylesheet(plain)).toContain(':root[data-sv-theme')
  })

  test('nested providers: only the outermost owns <html>, in any mount and unmount order', () => {
    const other = defineDesign({ ...plain, name: 'inner', stylesheet: '' })
    const tree = (inner: boolean) => (
      <DesignProvider design={plain} theme="dark">
        {inner ? <DesignProvider design={other} theme="light" /> : null}
      </DesignProvider>
    )
    const view = render(tree(true))
    expect(document.documentElement).toHaveAttribute('data-sv-theme', 'dark')
    const styles = [...view.container.querySelectorAll('style')]
    const innerCss = styles.find((st) => st.getAttribute('data-sv-design-styles') === 'inner')
    expect(innerCss?.textContent).not.toContain(':root[data-sv-theme')
    view.rerender(tree(false)) // the inner one unmounts first
    expect(document.documentElement).toHaveAttribute('data-sv-theme', 'dark')
    view.unmount()
    expect(document.documentElement).not.toHaveAttribute('data-sv-theme')
  })
})

// ─── 2–4, 6. The list ───────────────────────────────────────────────────────────────────────────

async function renderList() {
  const utils = renderWithUI(<ResourceList resource={invoiceResource} onEdit={() => {}} />)
  await screen.findByText(showing(25))
  return { ...utils, table: screen.getByRole('table', { name: 'Invoices' }) }
}

const columnIndex = (table: HTMLElement, name: string) =>
  within(table)
    .getAllByRole('columnheader')
    .findIndex((h) => h.textContent?.replace(/[▲▼]/g, '').trim() === name)

const columnCells = (table: HTMLElement, name: string) => {
  const index = columnIndex(table, name)
  return [...table.querySelectorAll('tbody tr:not([data-sv-spacer])')].map((row) => {
    const cell = row.children[index]
    if (!(cell instanceof HTMLElement)) throw new Error(`no ${name} cell`)
    return cell
  })
}

describe('2. numeric columns carry a type and an alignment hook', () => {
  test('th and td: data-sv-type for every column, data-sv-align="end" only on numbers', async () => {
    const { table } = await renderList()
    const header = (name: string) =>
      within(table).getByRole('columnheader', { name: new RegExp(`^${name}`) })
    expect(header('Amount')).toHaveAttribute('data-sv-type', 'decimal')
    expect(header('Amount')).toHaveAttribute('data-sv-align', 'end')
    for (const cell of columnCells(table, 'Amount')) {
      expect(cell).toHaveAttribute('data-sv-type', 'decimal')
      expect(cell).toHaveAttribute('data-sv-align', 'end')
    }
    for (const [name, type] of [
      ['Number', 'string'],
      ['Status', 'enum'],
      ['Due date', 'date'],
      ['Paid', 'boolean'],
    ] as const) {
      expect(header(name)).toHaveAttribute('data-sv-type', type)
      expect(header(name)).not.toHaveAttribute('data-sv-align')
      expect(columnCells(table, name)[0]).toHaveAttribute('data-sv-type', type)
      expect(columnCells(table, name)[0]).not.toHaveAttribute('data-sv-align')
    }
    // The actions column is not a field: no hooks.
    expect(header('Actions')).not.toHaveAttribute('data-sv-type')
  })
})

describe('3. enum values render as the Badge skin', () => {
  test('in the list', async () => {
    const { table } = await renderList()
    const [first] = columnCells(table, 'Status')
    const badge = first?.querySelector('.svp-badge')
    expect(badge).toHaveTextContent('draft')
    expect(badge).toHaveClass('svp-tone-neutral')
  })

  test('in the record page, which also tags each field with its type', async () => {
    const { container } = renderWithUI(
      <ResourceDetail resource={invoiceResource} recordId="inv-0001" />,
    )
    await screen.findByRole('heading', { level: 1 })
    const status = container.querySelector('[data-sv-part="details"] > div[data-sv-type="enum"]')
    expect(status?.querySelector('dd .svp-badge')).toHaveTextContent('draft')
    expect(
      container.querySelector('[data-sv-part="details"] > div[data-sv-type="decimal"]'),
    ).not.toBeNull()
    expect(await axeViolations(container)).toEqual([])
  })

  test('an empty enum value is the empty marker, never an empty badge; odd values are plain text', () => {
    const field = invoiceResource.fields.find((f) => f.name === 'status')
    if (!field) throw new Error('no status field')
    const shown = (value: unknown) => {
      const view = renderWithUI(
        <EnumCell field={field} value={value} record={{ id: 'x' }} resource={invoiceResource} />,
      )
      const result = {
        badge: view.container.querySelector('.svp-badge'),
        text: view.container.textContent,
      }
      view.unmount()
      return result
    }
    expect(shown(null)).toEqual({ badge: null, text: '—' })
    expect(shown('')).toEqual({ badge: null, text: '—' })
    expect(shown(3)).toEqual({ badge: null, text: '3' })
    expect(shown({ a: 1 })).toEqual({ badge: null, text: '—' })
  })
})

describe('4. long cell values: a box a design can cut off, with the full text kept', () => {
  test('every list cell wraps its content in cell-value; the text is complete in the DOM', async () => {
    const { table } = await renderList()
    const cells = [...table.querySelectorAll('tbody td')]
    expect(cells.length).toBeGreaterThan(0)
    for (const cell of cells.filter((c) => c.querySelector('button') === null))
      expect(cell.firstElementChild).toHaveAttribute('data-sv-part', 'cell-value')
    expect(columnCells(table, 'Number')[0]?.textContent).toBe('INV-1000')
  })

  test('a cut-off value gets the full text as its title on pointer enter; a fitting one gets none', async () => {
    const { table } = await renderList()
    const value = columnCells(table, 'Number')[0]?.querySelector<HTMLElement>(
      '[data-sv-part="cell-value"]',
    )
    if (!value) throw new Error('no cell value')
    const size = (scroll: number, client: number) => {
      Object.defineProperty(value, 'scrollWidth', { configurable: true, value: scroll })
      Object.defineProperty(value, 'clientWidth', { configurable: true, value: client })
    }
    size(300, 120)
    expect(isCutOff(value)).toBe(true)
    fireEvent.pointerEnter(value)
    expect(value).toHaveAttribute('title', 'INV-1000')
    size(80, 120)
    fireEvent.pointerEnter(value)
    expect(value).not.toHaveAttribute('title')
  })
})

describe('6. sticky header: the scroll box is the list viewport', () => {
  test('the region carries data-sv-viewport="table" and stays a focusable, labelled region', async () => {
    const { table, container } = await renderList()
    const region = screen.getByRole('region', { name: 'Invoices table' })
    expect(region).toHaveAttribute('data-sv-viewport', 'table')
    expect(region).toHaveAttribute('tabindex', '0')
    // The design's own data-sv-part on the box is kept (the hook is a separate attribute).
    expect(region).toHaveAttribute('data-sv-part', 'table-scroll')
    expect(table.querySelector('thead')).toHaveAttribute('data-sv-part', 'table-head')
    expect(table.querySelectorAll('thead')).toHaveLength(1) // one header, no copy to read twice
    expect(await axeViolations(container)).toEqual([])
  })

  test('the plain design bounds the viewport only on wider screens and sticks the header', () => {
    expect(PLAIN_STYLESHEET).toContain(
      '@media (min-width:48rem){[data-sv-design="plain"] [data-sv-viewport="table"]{max-height:calc(100dvh - 16rem);overflow:auto}}',
    )
    expect(PLAIN_STYLESHEET).toContain('.svp-table thead th{position:sticky;top:0;z-index:1;')
    expect(PLAIN_STYLESHEET).toContain(
      '.svp-table [data-sv-align="end"]{text-align:right;font-variant-numeric:tabular-nums}',
    )
  })
})

// ─── 5. Tooltip ─────────────────────────────────────────────────────────────────────────────────

const BACK = 'Back to Posts'

function renderBack(design: Design = plain) {
  return renderWithUI(
    <DesignProvider design={design} theme="light" injectStyles={false}>
      <p>
        <a href="#before">before</a>
      </p>
      <BackButton parent={{ to: '/posts', label: 'Posts' }} />
    </DesignProvider>,
  )
}

describe('5. the Tooltip slot replaces the native title of the Back button', () => {
  test('no native title; the accessible name is unchanged; no bubble until asked', () => {
    renderBack()
    const back = screen.getByRole('button', { name: BACK })
    expect(back).not.toHaveAttribute('title')
    expect(back.parentElement).toHaveAttribute('data-sv-part', 'tooltip-anchor')
    expect(document.querySelector('[data-sv-part="tooltip"]')).toBeNull()
  })

  test('keyboard focus opens it (aria-hidden: the name already says it); Escape closes it and goes no further', async () => {
    const user = userEvent.setup()
    const outer = vi.fn()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') outer()
    }
    document.addEventListener('keydown', onKey)
    const { container } = renderBack()
    await user.tab()
    await user.tab()
    const back = screen.getByRole('button', { name: BACK })
    expect(back).toHaveFocus()
    const bubble = container.querySelector('[data-sv-part="tooltip"]')
    expect(bubble).toHaveTextContent(BACK)
    expect(bubble).toHaveAttribute('aria-hidden', 'true')
    expect(await axeViolations(container)).toEqual([])
    await user.keyboard('{Escape}')
    expect(container.querySelector('[data-sv-part="tooltip"]')).toBeNull()
    expect(back).toHaveFocus()
    expect(outer).not.toHaveBeenCalled()
    // With the tooltip closed, Escape is not swallowed.
    await user.keyboard('{Escape}')
    expect(outer).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', onKey)
    await user.tab()
    expect(container.querySelector('[data-sv-part="tooltip"]')).toBeNull() // blur closes it
  })

  test('a mouse opens it after the delay and keeps it while over the anchor; leaving closes it; touch never opens it', () => {
    vi.useFakeTimers()
    const { container } = renderBack()
    const anchor = container.querySelector<HTMLElement>('[data-sv-part="tooltip-anchor"]')
    if (!anchor) throw new Error('no anchor')
    const bubble = () => container.querySelector('[data-sv-part="tooltip"]')
    fireEvent.pointerEnter(anchor, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS - 1))
    expect(bubble()).toBeNull()
    act(() => vi.advanceTimersByTime(1))
    expect(bubble()).toHaveTextContent(BACK)
    fireEvent.pointerLeave(anchor, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(TOOLTIP_CLOSE_GRACE_MS))
    expect(bubble()).toBeNull()
    fireEvent.pointerEnter(anchor, { pointerType: 'touch' })
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS * 2))
    expect(bubble()).toBeNull()
    // Leaving before the delay cancels it; a click (pointer down) closes it too.
    fireEvent.pointerEnter(anchor, { pointerType: 'mouse' })
    fireEvent.pointerLeave(anchor, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
    expect(bubble()).toBeNull()
    fireEvent.pointerEnter(anchor, { pointerType: 'pen' })
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
    expect(bubble()).not.toBeNull()
    fireEvent.pointerDown(anchor, { pointerType: 'pen' })
    expect(bubble()).toBeNull()
  })

  test('hoverable: crossing the gap to the bubble within the grace period keeps it open', () => {
    vi.useFakeTimers()
    const { container } = renderBack()
    const anchor = container.querySelector<HTMLElement>('[data-sv-part="tooltip-anchor"]')
    if (!anchor) throw new Error('no anchor')
    const bubble = () => container.querySelector<HTMLElement>('[data-sv-part="tooltip"]')
    fireEvent.pointerEnter(anchor, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
    fireEvent.pointerLeave(anchor, { pointerType: 'mouse' }) // into the 4 px gap
    act(() => vi.advanceTimersByTime(TOOLTIP_CLOSE_GRACE_MS - 1))
    expect(bubble()).not.toBeNull()
    fireEvent.pointerEnter(anchor, { pointerType: 'mouse' }) // onto the bubble (inside the anchor)
    act(() => vi.advanceTimersByTime(TOOLTIP_CLOSE_GRACE_MS * 5))
    expect(bubble()).toHaveTextContent(BACK)
  })

  test('dismissible: Escape closes a hover-opened bubble wherever focus is, and does nothing else', () => {
    vi.useFakeTimers()
    const outer = vi.fn()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') outer()
    }
    document.addEventListener('keydown', onKey)
    const { container } = renderBack()
    const anchor = container.querySelector<HTMLElement>('[data-sv-part="tooltip-anchor"]')
    if (!anchor) throw new Error('no anchor')
    fireEvent.pointerEnter(anchor, { pointerType: 'mouse' })
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
    expect(container.querySelector('[data-sv-part="tooltip"]')).not.toBeNull()
    expect(document.activeElement).toBe(document.body) // focus is not on the control
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(container.querySelector('[data-sv-part="tooltip"]')).toBeNull()
    expect(outer).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'Escape' }) // closed: the listener is gone
    expect(outer).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', onKey)
  })

  test('unmounting during the hover delay leaves no timer behind', () => {
    vi.useFakeTimers()
    const { container, unmount } = renderBack()
    const anchor = container.querySelector<HTMLElement>('[data-sv-part="tooltip-anchor"]')
    if (!anchor) throw new Error('no anchor')
    fireEvent.pointerEnter(anchor, { pointerType: 'mouse' })
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  test("a design's own Tooltip is used; a design without one gets the plain bubble", async () => {
    const own = ({ open, tooltipProps, children }: TooltipProps) =>
      open ? (
        <em className="acme-tip" {...tooltipProps}>
          {children}
        </em>
      ) : null
    const withOwn = defineDesign({
      ...plain,
      name: 'acme',
      skins: { ...plain.skins, Tooltip: own },
    })
    const { Tooltip: _drop, ...noTooltip } = plain.skins
    const without = defineDesign({ ...plain, name: 'legacy', skins: noTooltip })
    expect(activeSkinsOf(without.skins).Tooltip).toBe(PlainTooltip)
    expect(activeSkinsOf(withOwn.skins).Tooltip).toBe(own)
    // Cached per design: the same identities every time, so nothing remounts.
    expect(activeSkinsOf(withOwn.skins)).toBe(activeSkinsOf(withOwn.skins))

    const user = userEvent.setup()
    const view = renderBack(withOwn)
    await user.tab()
    await user.tab()
    expect(view.container.querySelector('em.acme-tip')).toHaveTextContent(BACK)
  })

  test('the fallback bubble is styled under a design that is not plain (fallback rules in every stylesheet)', async () => {
    const { Tooltip: _drop, ...noTooltip } = plain.skins
    const other = defineDesign({ ...plain, name: 'acme', skins: noTooltip, stylesheet: '' })
    const css = designStylesheet(other)
    expect(css).toContain(
      ':where([data-sv-design="acme"] [data-sv-part="tooltip-anchor"]){position:relative;display:inline-flex}',
    )
    expect(css).toContain(
      ':where([data-sv-design="acme"] [data-sv-part="tooltip"]){position:absolute;',
    )
    // The plain stylesheet no longer carries its own copy (one source for the fallback look).
    expect(PLAIN_STYLESHEET).not.toContain('tooltip')
    const user = userEvent.setup()
    const { container } = renderWithUI(
      <DesignProvider design={other} theme="light">
        <BackButton parent={{ to: '/posts', label: 'Posts' }} />
      </DesignProvider>,
    )
    await user.tab()
    const bubble = container.querySelector<HTMLElement>('[data-sv-part="tooltip"]')
    expect(bubble).toHaveTextContent(BACK)
    expect(getComputedStyle(bubble as HTMLElement).position).toBe('absolute')
  })

  test('every optional skin has a plain fallback, and the plain design itself provides it', () => {
    for (const slot of OPTIONAL_SKIN_SLOTS) {
      expect(PLAIN_OPTIONAL_SKINS[slot]).toBe(plain.skins[slot])
      const { [slot]: _drop, ...without } = plain.skins
      expect(activeSkinsOf(without)[slot]).toBe(PLAIN_OPTIONAL_SKINS[slot])
      // An explicit `undefined` (a design spreading a partial object) is filled the same way.
      expect(
        activeSkinsOf({ ...plain.skins, [slot]: undefined } as unknown as SkinSlots)[slot],
      ).toBe(PLAIN_OPTIONAL_SKINS[slot])
    }
  })

  test('a design that gives a Tooltip that is not a component is refused', () => {
    const bad = { ...plain, skins: { ...plain.skins, Tooltip: 'nope' } } as unknown as Design
    expect(validateDesign(bad)).toContain('skins.Tooltip must be a component when it is given')
    const absent = { ...plain, skins: { ...plain.skins, Tooltip: undefined } } as unknown as Design
    expect(validateDesign(absent)).toEqual([])
  })

  test('WithTooltip works for any control', async () => {
    const user = userEvent.setup()
    render(
      <WithTooltip label="Refresh the list">
        <button type="button" aria-label="Refresh the list">
          ↻
        </button>
      </WithTooltip>,
    )
    await user.tab()
    expect(document.querySelector('[data-sv-part="tooltip"]')).toHaveTextContent('Refresh the list')
  })
})

// ─── 7. Drawer close button ─────────────────────────────────────────────────────────────────────

describe('7. the drawer has its own labelled close button', () => {
  beforeEach(() => {
    localStorage.clear()
    // biome-ignore lint/suspicious/noDocumentCookie: the test plays the framework, which sets this cookie.
    document.cookie = 'XSRF-TOKEN=; max-age=0'
  })

  test('given only while open; it closes the drawer and puts focus back on the menu button', async () => {
    window.history.replaceState(null, '', '/posts')
    const api = createReferenceApi()
    const user = userEvent.setup()
    // A design without a stylesheet: jsdom ignores media queries, so with plain's CSS the menu
    // button would stay display:none (its desktop look) and could not take focus back.
    const bare = defineDesign({ ...plain, name: 'bare', stylesheet: '' })
    const { container } = render(
      <StrutvaneApp apiUrl="/api" appName="Reference" fetch={api.fetch} design={bare} />,
    )
    await screen.findByRole('region', { name: 'Posts table' })
    expect(container.querySelector('[data-sv-part="drawer-close"]')).toBeNull()
    const menu = container.querySelector<HTMLButtonElement>('[data-sv-part="menu-button"]')
    if (!menu) throw new Error('no menu button')
    await user.click(menu)
    const close = container.querySelector<HTMLButtonElement>('[data-sv-part="drawer-close"]')
    if (!close) throw new Error('no drawer close button')
    expect(close).toHaveAccessibleName('Close menu')
    // The word, never a "×" glyph next to a drawn x icon (two crosses).
    expect(close).toHaveTextContent(/^Close$/)
    expect(close).toHaveAttribute('type', 'button')
    // Inside the drawer, before the sidebar's navigation.
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(close.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(await axeViolations(container)).toEqual([])
    await user.click(close)
    expect(container.querySelector('[data-nav-open]')).toBeNull()
    expect(container.querySelector('[data-sv-part="drawer-close"]')).toBeNull()
    expect(menu).toHaveFocus()
    expect(menu).toHaveAttribute('aria-expanded', 'false')
  })

  test('the plain design shows it only where the sidebar is a drawer, at 44 px or more', () => {
    expect(PLAIN_STYLESHEET).toContain(
      '[data-sv-design="plain"] [data-sv-part="drawer-close"]{display:none}',
    )
    expect(PLAIN_STYLESHEET).toContain(
      '[data-sv-design="plain"] [data-sv-part="drawer-close"]{display:inline-flex;min-width:44px;min-height:44px;',
    )
  })
})

// ─── 9. Customizable select ─────────────────────────────────────────────────────────────────────

function Choice(props: { readonly multiple?: boolean; readonly size?: number }) {
  const { Select } = useSkins()
  const id = useId()
  return (
    <>
      <label htmlFor={id}>Theme</label>
      <Select id={id} defaultValue={props.multiple ? ['dark'] : 'dark'} {...props}>
        <option value="light">Light</option>
        <option value="dark">Dark, the long label that a design may cut off</option>
      </Select>
    </>
  )
}

describe('9. the select gets <button><selectedcontent> where the browser supports it', () => {
  const global = globalThis as { HTMLSelectedContentElement?: unknown }
  afterEach(() => {
    delete global.HTMLSelectedContentElement
  })

  test('unsupported (jsdom, Firefox, Safari today): exactly the markup of before', () => {
    expect(supportsSelectedContent()).toBe(false)
    const { container } = render(<Choice />)
    const select = container.querySelector('select')
    expect(select?.firstElementChild?.tagName).toBe('OPTION')
    expect(select?.querySelector('button')).toBeNull()
  })

  test('supported: a type=button first child holding <selectedcontent>; options and value work', async () => {
    global.HTMLSelectedContentElement = class {}
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { container } = render(<Choice />)
    const select = container.querySelector('select')
    if (!select) throw new Error('no select')
    const button = select.firstElementChild
    expect(button?.tagName).toBe('BUTTON')
    expect(button).toHaveAttribute('type', 'button')
    expect(button).toHaveAttribute('data-sv-part', 'select-button')
    expect(button?.firstElementChild?.tagName).toBe('SELECTEDCONTENT')
    expect(select.options).toHaveLength(2)
    expect(select).toHaveValue('dark')
    await userEvent.setup().selectOptions(screen.getByLabelText('Theme'), 'light')
    expect(select).toHaveValue('light')
    // jsdom doesn't know <selectedcontent>, so React reports the unknown tag; nothing else (no key
    // warnings for the options next to the button).
    const other = errors.mock.calls.filter((c) => !String(c[0]).includes('is unrecognized'))
    expect(other).toEqual([])
    errors.mockRestore()
  })

  test('one wrapper per Select component, even when the skins object is rebuilt (no remounts)', () => {
    expect(withSelectedContent(plain.skins.Select)).toBe(withSelectedContent(plain.skins.Select))
    expect(activeSkinsOf({ ...plain.skins }).Select).toBe(activeSkinsOf(plain.skins).Select)
  })

  test('server rendering and hydration never add it, so the markup matches; the client adds it after', async () => {
    global.HTMLSelectedContentElement = class {}
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const html = renderToString(<Choice />)
    expect(html).not.toContain('<button')
    const host = document.createElement('div')
    host.innerHTML = html
    document.body.append(host)
    await act(async () => {
      hydrateRoot(host, <Choice />)
    })
    const mismatches = errors.mock.calls.filter((c) => /hydrat/i.test(String(c[0])))
    expect(mismatches).toEqual([])
    await waitFor(() =>
      expect(host.querySelector('select')?.firstElementChild?.tagName).toBe('BUTTON'),
    )
    errors.mockRestore()
    host.remove()
  })

  test('multiple and list-box selects are never drop-downs: left alone', () => {
    global.HTMLSelectedContentElement = class {}
    const { container } = render(
      <>
        <Choice multiple />
        <Choice size={3} />
      </>,
    )
    for (const select of container.querySelectorAll('select'))
      expect(select.querySelector('button')).toBeNull()
  })

  test('the list page-size select gets it too (every Select goes through useSkins)', async () => {
    global.HTMLSelectedContentElement = class {}
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    await renderList()
    const size = screen.getByLabelText('Rows per page')
    await waitFor(() => expect(size.firstElementChild?.tagName).toBe('BUTTON'))
    errors.mockRestore()
  })
})
