/**
 * `<WorkspaceSwitcher>`: the top bar's workspace (team, branch) picker, built for one workspace as
 * well as for hundreds.
 *
 * - The button shows the current workspace ("Workspace: North branch"), or "Choose a workspace".
 * - It opens a panel with the list: the current one first and marked (`aria-selected`, plus the
 *   word "current" for sighted users), the rest by name in the viewer's language, each with the
 *   person's role in it. From `WORKSPACE_SEARCH_THRESHOLD` (8) workspaces on, a search field
 *   filters by name or slug (case and accents ignored), and at most `WORKSPACE_LIST_LIMIT` (50)
 *   are listed at once, with a line saying how many more match.
 * - Keyboard (APG listbox, with a combobox when searchable): ArrowDown/ArrowUp move the active
 *   option, Home/End jump, Enter switches to it, Escape closes and puts focus back on the button.
 *   Focus stays in the search field (or on the list), and `aria-activedescendant` names the active
 *   option. Focus leaving the panel, or a press outside it, closes it.
 * - Choosing the current workspace just closes the panel; a switch in flight disables the list.
 *
 * Only the workspaces `GET {auth}/tenants` lists are offered, so it never shows a workspace the
 * person cannot enter (tenancy stays with auth and Postgres RLS, ADR-0007). A platform admin
 * therefore sees their own memberships only; an "all workspaces" view waits for an auth route
 * that lists and enters them under an audited grant (strutvane-auth#72).
 *
 * Hooks: `workspace-switcher`, `workspace-button`, `workspace-label`, `workspace-name`,
 * `workspace-search`, `workspace-list`, `workspace-option` (`data-sv-current`,
 * `data-sv-active`), `workspace-option-name`, `workspace-option-roles`, `workspace-current`,
 * `workspace-count`. The panel is the design's `Popover` skin.
 *
 * @module
 */
import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { WORKSPACE_SEARCH_THRESHOLD, workspaceChoices } from '../core/account-summary.ts'
import type { SessionTenant } from '../core/session-client.ts'
import { useSkins } from './design-hooks.ts'

/** Props of {@link WorkspaceSwitcher}. */
export interface WorkspaceSwitcherProps {
  readonly tenants: readonly SessionTenant[]
  /** The workspace the session is in, if any. */
  readonly currentId: string | undefined
  /** A switch is in flight. */
  readonly switching: boolean
  readonly onSwitch: (tenantId: string) => void
  readonly locale: string
  readonly t: (key: string, params?: Record<string, string | number>) => string
  /** Turn a role name into its label ("billing_admin" → "Billing admin"). */
  readonly roleLabel: (role: string) => string
}

/** The workspace button and its searchable list. */
export function WorkspaceSwitcher(props: WorkspaceSwitcherProps): ReactElement | null {
  const { Button, Input, Popover } = useSkins()
  const { t, tenants, currentId } = props
  const id = useId()
  const listId = `${id}-list`
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const anchor = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const searchable = tenants.length >= WORKSPACE_SEARCH_THRESHOLD
  const choices = useMemo(
    () => workspaceChoices(tenants, { currentId, query, locale: props.locale }),
    [tenants, currentId, query, props.locale],
  )
  const current = tenants.find((tenant) => tenant.tenantId === currentId)
  const optionId = (index: number) => `${id}-option-${index}`
  const activeIndex = Math.min(active, Math.max(0, choices.items.length - 1))

  // On open, focus the search field (or the list) so typing and the arrows work at once.
  useEffect(() => {
    if (!open) return
    ;(searchable ? search.current : list.current)?.focus()
  }, [open, searchable])

  // Keep the active option in view while moving through a long list.
  useEffect(() => {
    if (!open) return
    document.getElementById(optionId(activeIndex))?.scrollIntoView?.({ block: 'nearest' })
  })

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent | MouseEvent) => {
      if (event.target instanceof Node && anchor.current?.contains(event.target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [open])

  if (tenants.length === 0) return null

  const close = (returnFocus: boolean) => {
    setOpen(false)
    setQuery('')
    setActive(0)
    if (returnFocus) button.current?.focus()
  }
  const choose = (tenant: SessionTenant | undefined) => {
    if (!tenant || props.switching) return
    close(true)
    if (tenant.tenantId !== currentId) props.onSwitch(tenant.tenantId)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const last = choices.items.length - 1
    const to = (index: number) => {
      event.preventDefault()
      setActive(Math.max(0, Math.min(last, index)))
    }
    switch (event.key) {
      case 'ArrowDown':
        to(activeIndex + 1)
        return
      case 'ArrowUp':
        to(activeIndex - 1)
        return
      case 'Home':
        // In the search field Home/End move the caret; only the list takes them.
        if (event.currentTarget === list.current) to(0)
        return
      case 'End':
        if (event.currentTarget === list.current) to(last)
        return
      case 'PageDown':
        to(activeIndex + 10)
        return
      case 'PageUp':
        to(activeIndex - 10)
        return
      case 'Enter':
        event.preventDefault()
        choose(choices.items[activeIndex])
        return
      case 'Escape':
        event.preventDefault()
        event.stopPropagation()
        close(true)
        return
    }
  }
  // Focus moving out of the switcher (Tab past it) closes the panel.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget
    if (next instanceof Node && anchor.current?.contains(next)) return
    if (next !== null) setOpen(false)
  }

  const roles = (tenant: SessionTenant) => tenant.roles.map(props.roleLabel).join(', ')
  const activeId = choices.items.length > 0 ? optionId(activeIndex) : undefined
  let status = ''
  if (choices.items.length === 0) status = t('ui.workspace.noMatch', { query: query.trim() })
  else if (choices.matching > choices.items.length)
    status = t('ui.workspace.capped', { shown: choices.items.length, total: choices.matching })

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: focus leaving the switcher (focusout) closes its panel; the wrapper is not a control.
    <div
      data-sv-part="workspace-switcher"
      data-sv-open={open ? 'true' : undefined}
      ref={anchor}
      onBlur={onBlur}
    >
      <Button
        ref={button}
        variant="secondary"
        data-sv-part="workspace-button"
        aria-expanded={open}
        aria-controls={open ? `${id}-panel` : undefined}
        disabled={props.switching}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setOpen(true)
          }
        }}
      >
        <span data-sv-part="workspace-label">{t('ui.app.workspace')}:</span>{' '}
        <span data-sv-part="workspace-name">
          {props.switching
            ? t('ui.workspace.switching')
            : (current?.name ?? t('ui.app.chooseWorkspace'))}
        </span>
      </Button>
      {open ? (
        <Popover
          panelProps={{ id: `${id}-panel`, role: 'group', 'aria-label': t('ui.workspace.switch') }}
        >
          {searchable ? (
            <Input
              ref={search}
              type="search"
              data-sv-part="workspace-search"
              role="combobox"
              aria-label={t('ui.workspace.search')}
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={activeId}
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setActive(0)
              }}
              onKeyDown={onKeyDown}
            />
          ) : null}
          <div
            ref={list}
            id={listId}
            role="listbox"
            aria-label={t('ui.workspace.list')}
            aria-activedescendant={searchable ? undefined : activeId}
            aria-busy={props.switching || undefined}
            tabIndex={searchable ? -1 : 0}
            data-sv-part="workspace-list"
            onKeyDown={searchable ? undefined : onKeyDown}
          >
            {choices.items.map((tenant, index) => {
              const isCurrent = tenant.tenantId === currentId
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard path is the list's (or the search field's) onKeyDown, with aria-activedescendant (APG listbox).
                <div
                  key={tenant.tenantId}
                  id={optionId(index)}
                  role="option"
                  aria-selected={isCurrent}
                  tabIndex={-1}
                  data-sv-part="workspace-option"
                  data-sv-current={isCurrent ? 'true' : undefined}
                  data-sv-active={index === activeIndex ? 'true' : undefined}
                  onMouseMove={() => setActive(index)}
                  onClick={() => choose(tenant)}
                >
                  <span data-sv-part="workspace-option-name">{tenant.name}</span>
                  {tenant.roles.length > 0 ? (
                    <span data-sv-part="workspace-option-roles"> · {roles(tenant)}</span>
                  ) : null}
                  {isCurrent ? (
                    <span data-sv-part="workspace-current"> ({t('ui.workspace.current')})</span>
                  ) : null}
                </div>
              )
            })}
          </div>
          <p data-sv-part="workspace-count" role="status">
            {status}
          </p>
        </Popover>
      ) : null}
    </div>
  )
}
