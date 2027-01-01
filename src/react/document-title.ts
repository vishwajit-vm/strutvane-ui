/**
 * `useDocumentTitle`: names the browser tab after the page (WCAG 2.4.2 "Page Titled").
 *
 * The app shell sets `document.title` to the app's name once. Without this hook every screen of a
 * single-page admin had that same title, so browser tabs, the history list, bookmarks and screen
 * readers announcing a route change could not tell "Orders" from "New order". A page calls it with
 * its own name; the hook prefixes the current title (`Orders · Acme`) and restores it when the page
 * goes away, so the next page starts from the app's name again.
 *
 * The name is never a record's title: a detail page says `Patient`, not the patient's name, because
 * the tab title is kept in the browser history and shown in the taskbar and in shared screens, which
 * on a shared clinic or office computer would leak personal data.
 *
 * @module
 */
import { useEffect } from 'react'

/** Separator between the page's name and the app's name (`Orders · Acme`). */
export const TITLE_SEPARATOR = ' · '

/**
 * The tab title for a page: `page · base`, or just `page` when there is no base title.
 *
 * @example
 * documentTitleFor('Orders', 'Acme') // 'Orders · Acme'
 */
export function documentTitleFor(page: string, base: string): string {
  const name = page.trim()
  if (name === '') return base
  return base === '' ? name : `${name}${TITLE_SEPARATOR}${base}`
}

/**
 * Set `document.title` to `page · <current title>` while the calling component is mounted.
 * `undefined` (or an empty name) leaves the title alone, for embedded parts of another page.
 *
 * @example
 * useDocumentTitle(embedded ? undefined : resource.pluralLabel)
 */
export function useDocumentTitle(page: string | undefined): void {
  useEffect(() => {
    if (page === undefined || page.trim() === '' || typeof document === 'undefined') return
    const base = document.title
    document.title = documentTitleFor(page, base)
    // Restore on unmount and before a new name is applied, so titles never pile up.
    return () => {
      document.title = base
    }
  }, [page])
}
