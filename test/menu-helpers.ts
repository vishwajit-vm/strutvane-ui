/**
 * Test helpers for the top bar: choose an item from the user menu, switch the workspace.
 * Imported by jsdom test files only.
 */
import { screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'

/** The user menu's button (its name always ends in "account menu" / is "Account menu"). */
export const userMenuButton = (): Promise<HTMLElement> =>
  screen.findByRole('button', { name: /account menu$/i })

/** Open the user menu and choose the item called `name` (a menu item or a theme choice). */
export async function chooseFromUserMenu(user: UserEvent, name: string | RegExp): Promise<void> {
  await user.click(await userMenuButton())
  const item =
    screen.queryByRole('menuitem', { name }) ?? (await screen.findByRole('menuitemradio', { name }))
  await user.click(item)
}

/** Open the workspace switcher and choose the workspace whose name starts with `name`. */
export async function switchWorkspace(user: UserEvent, name: string): Promise<void> {
  await user.click(await screen.findByRole('button', { name: /^Workspace:/ }))
  await user.click(await screen.findByRole('option', { name: new RegExp(`^${name}\\b`) }))
}
