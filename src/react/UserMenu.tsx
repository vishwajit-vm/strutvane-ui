/**
 * `<UserMenu>`: the signed-in person's menu in the top bar (the avatar button), what every
 * Strutvane app shows by default in place of a bare "Sign out" button.
 *
 * It says who is signed in (name, email, the platform roles, the current workspace and the role in
 * it, "signed in by …" while impersonating) and holds the account actions: Profile, Security, the
 * app's own items, the theme, Leave impersonation and Sign out.
 *
 * Behaviour (WAI-ARIA APG menu button), owned here so every design gets it right:
 * - the button has `aria-haspopup="menu"`, `aria-expanded` and `aria-controls`; its name contains
 *   its visible text (WCAG 2.5.3);
 * - Enter, Space or ArrowDown open the menu on the first item, ArrowUp on the last; a click opens
 *   it on the first item;
 * - inside, ArrowDown/ArrowUp move (and wrap), Home/End jump, a letter jumps to the next item
 *   starting with it; Enter or Space choose; Escape closes and puts focus back on the button; Tab
 *   closes and lets focus move on; a click outside closes;
 * - after an action, focus returns to the button (a link moves focus to the new page instead);
 * - the identity block describes the menu (`aria-describedby`), so a screen reader reads who is
 *   signed in when the menu opens; it holds no controls (only menu items are focusable).
 *
 * No look of its own: every element carries a `data-sv-part` hook (`user-menu`,
 * `user-menu-button`, `avatar`, `user-menu-name`, `user-menu-identity`, `user-menu-email`,
 * `user-menu-roles`, `user-menu-workspace`, `user-menu-impersonation`, `user-menu-items`,
 * `user-menu-item`, `user-menu-separator`, `user-menu-theme`), and the panel is the design's
 * `Popover` skin.
 *
 * @module
 */
import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'
import type { AccountSummary } from '../core/account-summary.ts'
import { useSkins } from './design-hooks.ts'
import { Link } from './router.tsx'

/** One entry of the user menu. */
export type UserMenuEntry =
  | {
      readonly kind: 'link'
      readonly id: string
      readonly label: string
      /** An in-app path (`/user/profile`). */
      readonly to: string
    }
  | {
      readonly kind: 'action'
      readonly id: string
      readonly label: string
      readonly onSelect: () => void
      readonly disabled?: boolean
    }
  | {
      /** One choice of a group of radio items (the theme). */
      readonly kind: 'radio'
      readonly id: string
      readonly label: string
      readonly checked: boolean
      readonly onSelect: () => void
    }

/** A group of entries; groups are divided by separators. `label` names a radio group. */
export interface UserMenuGroup {
  readonly id: string
  readonly label?: string
  readonly entries: readonly UserMenuEntry[]
}

/** Props of {@link UserMenu}. */
export interface UserMenuProps {
  readonly summary: AccountSummary
  readonly groups: readonly UserMenuGroup[]
  /** Text of the menu (already in the viewer's language). */
  readonly text: {
    /** The button's accessible name, including the visible name when there is one. */
    readonly button: string
    readonly signedInAs: string
    /** "Roles: admin, billing" or "No role". */
    readonly roles: string
    /** "Workspace: North (owner)", or `undefined` without workspaces. */
    readonly workspace: string | undefined
    /** "Signed in by Ada", or `undefined` when not impersonating. */
    readonly impersonation: string | undefined
  }
}

const ITEM_SELECTOR = '[role="menuitem"],[role="menuitemradio"]'

/** The avatar button and its menu. */
export function UserMenu(props: UserMenuProps): ReactElement {
  const { Button, Popover } = useSkins()
  const { summary, text } = props
  const id = useId()
  const buttonId = `${id}-button`
  const menuId = `${id}-menu`
  const identityId = `${id}-identity`
  const [open, setOpen] = useState(false)
  // Which item gets focus when the menu opens: the first, the last, or none (stay on the button).
  const [focusOnOpen, setFocusOnOpen] = useState<'first' | 'last'>('first')
  const anchor = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  const items = useCallback(
    () => [...(menu.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? [])],
    [],
  )
  const close = useCallback((returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) button.current?.focus()
  }, [])

  // Focus the first or last item once the menu is in the page.
  useEffect(() => {
    if (!open) return
    const list = items()
    ;(focusOnOpen === 'last' ? list.at(-1) : list[0])?.focus()
  }, [open, focusOnOpen, items])

  // A press outside the menu and its button closes it (focus stays where the person pressed).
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

  const openAt = (where: 'first' | 'last') => {
    setFocusOnOpen(where)
    setOpen(true)
  }

  const onButtonKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      openAt(event.key === 'ArrowUp' ? 'last' : 'first')
    }
  }

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const list = items()
    const active = document.activeElement
    const current = active instanceof HTMLElement ? list.indexOf(active) : -1
    const move = (index: number) => {
      event.preventDefault()
      list[(index + list.length) % list.length]?.focus()
    }
    switch (event.key) {
      case 'ArrowDown':
        move(current + 1)
        return
      case 'ArrowUp':
        move(current - 1)
        return
      case 'Home':
        move(0)
        return
      case 'End':
        move(list.length - 1)
        return
      case 'Escape':
        event.preventDefault()
        event.stopPropagation()
        close(true)
        return
      case 'Tab':
        // Let focus move on to the next control; the menu closes behind it.
        setOpen(false)
        return
      case ' ':
        // Space chooses, like Enter (a link only reacts to Enter by itself).
        event.preventDefault()
        list[current]?.click()
        return
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Type-ahead: the next item whose label starts with the letter.
      const letter = event.key.toLocaleLowerCase()
      for (let step = 1; step <= list.length; step++) {
        const candidate = list[(current + step) % list.length]
        if (candidate?.textContent?.trim().toLocaleLowerCase().startsWith(letter)) {
          event.preventDefault()
          candidate.focus()
          return
        }
      }
    }
  }

  const renderEntry = (entry: UserMenuEntry): ReactNode => {
    const common = {
      tabIndex: -1,
      'data-sv-part': 'user-menu-item',
      'data-sv-item': entry.id,
    } as const
    if (entry.kind === 'link')
      return (
        <Link key={entry.id} {...common} role="menuitem" to={entry.to} onClick={() => close(false)}>
          {entry.label}
        </Link>
      )
    if (entry.kind === 'radio')
      return (
        <button
          key={entry.id}
          {...common}
          type="button"
          role="menuitemradio"
          aria-checked={entry.checked}
          onClick={() => {
            entry.onSelect()
            close(true)
          }}
        >
          {entry.label}
        </button>
      )
    return (
      <button
        key={entry.id}
        {...common}
        type="button"
        role="menuitem"
        // `aria-disabled`, not `disabled`: a disabled item must stay reachable with the arrows.
        aria-disabled={entry.disabled ? true : undefined}
        onClick={() => {
          if (entry.disabled) return
          close(true)
          entry.onSelect()
        }}
      >
        {entry.label}
      </button>
    )
  }

  return (
    <div data-sv-part="user-menu" data-sv-open={open ? 'true' : undefined} ref={anchor}>
      <Button
        ref={button}
        id={buttonId}
        variant="ghost"
        data-sv-part="user-menu-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={text.button}
        onClick={() => (open ? setOpen(false) : openAt('first'))}
        onKeyDown={onButtonKeyDown}
      >
        <span data-sv-part="avatar" aria-hidden="true">
          {summary.initials}
        </span>
        {summary.name !== undefined ? (
          <span data-sv-part="user-menu-name">{summary.name}</span>
        ) : null}
      </Button>
      {open ? (
        // The design's own Popover (its `data-sv-part="popover"` styles stay); the menu's parts are
        // inside it.
        <Popover panelProps={{}}>
          <div data-sv-part="user-menu-identity" id={identityId}>
            <span data-sv-part="avatar" aria-hidden="true">
              {summary.initials}
            </span>
            <p>
              <span data-sv-part="visually-hidden">{text.signedInAs} </span>
              <strong data-sv-part="user-menu-name">{summary.name ?? text.signedInAs}</strong>
              {summary.email !== undefined && summary.email !== summary.name ? (
                <>
                  <br />
                  <span data-sv-part="user-menu-email">{summary.email}</span>
                </>
              ) : null}
            </p>
            <p data-sv-part="user-menu-roles">{text.roles}</p>
            {text.workspace !== undefined ? (
              <p data-sv-part="user-menu-workspace">{text.workspace}</p>
            ) : null}
            {text.impersonation !== undefined ? (
              <p data-sv-part="user-menu-impersonation">{text.impersonation}</p>
            ) : null}
          </div>
          <div
            ref={menu}
            id={menuId}
            role="menu"
            aria-labelledby={buttonId}
            aria-describedby={identityId}
            data-sv-part="user-menu-items"
            onKeyDown={onMenuKeyDown}
          >
            {props.groups
              .filter((group) => group.entries.length > 0)
              .map((group, index) => [
                index > 0 ? (
                  <hr key={`${group.id}-sep`} data-sv-part="user-menu-separator" />
                ) : null,
                group.label !== undefined ? (
                  // biome-ignore lint/a11y/useSemanticElements: an ARIA menu groups its radio items with role="group"; <fieldset> is for form controls.
                  <div
                    key={group.id}
                    role="group"
                    aria-label={group.label}
                    data-sv-part={group.id === 'theme' ? 'user-menu-theme' : 'user-menu-group'}
                  >
                    <span data-sv-part="user-menu-group-label" aria-hidden="true">
                      {group.label}
                    </span>
                    {group.entries.map(renderEntry)}
                  </div>
                ) : (
                  group.entries.map(renderEntry)
                ),
              ])}
          </div>
        </Popover>
      ) : null}
    </div>
  )
}

/**
 * An app's own entry in the user menu (`<StrutvaneApp userMenuItems>`), shown after Profile and
 * Security: a link to an app screen (`to`) or an action (`onSelect`).
 *
 * Kept small and safe on purpose: the label is plain text, a link must be an in-app path (it
 * starts with `/` and not `//`; anything else is left out), and `permission` hides the item unless
 * the app's `can()` says yes. An item with neither a valid `to` nor `onSelect` is left out.
 *
 * @example
 * <StrutvaneApp userMenuItems={[{ id: 'billing', label: 'Billing', to: '/billing', permission: 'billing.view' }]} />
 */
export interface UserMenuItem {
  /** Unique among the items; also the item's `data-sv-item` hook. */
  readonly id: string
  readonly label: string
  /** An in-app path, such as `/billing`. */
  readonly to?: string
  /** Called when chosen (after the menu closed). Ignored when `to` is set. */
  readonly onSelect?: () => void
  /** Show the item only when the app's `can(permission)` says yes. */
  readonly permission?: string
}

/** Whether `to` is a path inside this app (not another origin, not a `javascript:` URL). */
export function isAppPath(to: string): boolean {
  return to.startsWith('/') && !to.startsWith('//') && !to.startsWith('/\\')
}

/**
 * Turn an app's items into menu entries: invalid links and items the person may not use are left
 * out (deny by default when a permission is named and there is no `can`).
 */
export function userMenuEntries(
  items: readonly UserMenuItem[],
  can: ((permission: string) => boolean) | undefined,
): UserMenuEntry[] {
  const entries: UserMenuEntry[] = []
  for (const item of items) {
    if (item.permission !== undefined && !(can?.(item.permission) ?? false)) continue
    const id = `app-${item.id}`
    if (item.to !== undefined) {
      if (isAppPath(item.to)) entries.push({ kind: 'link', id, label: item.label, to: item.to })
    } else if (item.onSelect)
      entries.push({ kind: 'action', id, label: item.label, onSelect: item.onSelect })
  }
  return entries
}
