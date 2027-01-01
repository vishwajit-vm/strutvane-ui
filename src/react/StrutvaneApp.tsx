/**
 * `<StrutvaneApp>`: the whole generated UI in one component, what `web/app.tsx` renders.
 *
 * ```tsx
 * import { StrutvaneApp } from '@strutvane/ui/react'
 * import { crisp } from '@strutvane/design-crisp'
 * export function App() {
 *   return <StrutvaneApp apiUrl="/api" appName="Acme" design={crisp} brand={{ brandHue: 150 }} />
 * }
 * ```
 *
 * One setting gives every URL (UI-1, see core/endpoints.ts): the API at `apiUrl` (`/api`), auth
 * at `{apiUrl}/auth`, and the manifest at the API's origin (`/.well-known/strutvane.json`), never
 * under the API base. `authUrl` and `manifestUrl` override one of them.
 *
 * It provides, from the API alone (session endpoints + the resource manifest):
 * - a sign-in screen (`auth: false` turns it off for APIs without `@strutvane/auth`);
 * - a workspace picker and switcher when the API is multi-tenant (auto-selects a single one);
 * - the sidebar: every resource the actor may list plus app routes and package pages
 *   (decision #50 shape and order), a mobile drawer, and the top bar (search, the workspace
 *   switcher, and the user menu: who is signed in with which roles in which workspace, Profile,
 *   Security, the app's own `userMenuItems`, the theme and Sign out);
 * - the Profile (`/user/profile`) and Security (`/user/security`) pages: the person's account,
 *   roles and workspaces; password, two-factor authentication, passkeys, browser sessions and API
 *   tokens against `@strutvane/auth`'s routes (`account: false` turns them off);
 * - list, create, detail and edit pages for every resource, with breadcrumbs and Back, records
 *   addressed by their route key (`/posts/hello-world`, decision #55), gated by capabilities;
 * - the command palette (Ctrl/Cmd+K), keyboard shortcuts (`?`), toasts with Undo;
 * - app routes (`routes`) that win over resource routes;
 * - the admin screens of add-ons from the manifest (RFC-0016: `table-timeline`, `widget-grid`;
 *   RFC-0037: `resource-board`, `resource-calendar`), at their paths, in the sidebar and the
 *   command palette, and the manifest's navigation links;
 * - list view modes (`listViews`, RFC-0037 G3): a resource's list page switches between its table
 *   and the boards and calendars over it;
 * - the account flows of `@strutvane/auth`: an impersonation banner with "Leave impersonation",
 *   the screen behind the mailed verification link (`/email/verify/:id/:hash`, confirmed by a
 *   POST), the password reset screens (`/forgot-password`, linked from sign-in, and the mailed
 *   `/reset-password/:token`), and the password prompt for sensitive actions
 *   (`useSession().withPasswordConfirmation`).
 *
 * It renders only through the design's slots. Without a surrounding `<DesignProvider>` it adds
 * one with `design` (default: the plain design).
 *
 * Failure scenarios:
 * - a 401 from any request (session expired, signed out elsewhere) opens "sign in again" OVER the
 *   current screen, so an unsaved form keeps its draft; signing in as someone else clears every
 *   cached record first;
 * - a manifest that cannot load shows an error instead of an empty app;
 * - unknown paths, hidden resources and screens whose endpoint answers 403/404 show the same "not
 *   found or no access" page (no enumeration);
 * - a sign-out the server did not confirm (offline, 5xx) keeps the user signed in and says so, so a
 *   live session never hides behind a screen that claims it ended;
 * - leaving an impersonation SIGNS OUT (the server answers 204 and ends the session; no session of
 *   the admin is ever made from it): every cached record is dropped and the sign-in screen says so;
 *   a leave the server did not confirm keeps the banner and says so;
 * - after a password reset the app asks the server who is signed in (auth ended every session of
 *   that account) and shows sign-in with "password changed, sign in again"; the reset link's URL
 *   is replaced in the history, so Back does not return to a used token.
 *
 * @module
 */
import type { ResourceDescriptor, ResourceManifest } from '@strutvane/framework/contracts'
import { QueryCache, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createAccountClient } from '../core/account-client.ts'
import { roleLabel, summarizeAccount } from '../core/account-summary.ts'
import { resolveEndpoints } from '../core/endpoints.ts'
import { createHttpClient } from '../core/http-client.ts'
import { type ListViewsConfig, listViewModes, splitListView } from '../core/list-views.ts'
import { fetchManifest } from '../core/manifest-client.ts'
import { formatMessage } from '../core/messages.ts'
import {
  groupSidebar,
  isCurrentPath,
  type SidebarEntry,
  screenPaletteEntries,
  sidebarEntries,
} from '../core/navigation.ts'
import { isApiProblemError } from '../core/problems.ts'
import { mergeRegistry } from '../core/registry.ts'
import { recordKey } from '../core/resource-extensions.ts'
import { createScreenClient, type ScreenClient } from '../core/screen-client.ts'
import { screenAt, screensOf } from '../core/screens.ts'
import {
  createSessionClient,
  type SessionActor,
  type SessionClient,
  type SessionImpersonation,
  type SessionTenant,
} from '../core/session-client.ts'
import type { ApiRecord, ResourceApi } from '../core/types.ts'
import type { XsrfOptions } from '../core/xsrf.ts'
import { DesignContext, DesignProvider, useDesign } from '../design/DesignProvider.tsx'
import type { Design } from '../design/define-design.ts'
import { plain } from '../design/plain/index.ts'
import type { NavLinkProps } from '../design/slots.ts'
import type { PublicOverrides } from '../design/tokens.ts'
import { AccountContext, type AccountContextValue } from './account/context.ts'
import { PROFILE_PATH, ProfilePage } from './account/ProfilePage.tsx'
import { SECURITY_PATH, SecurityPage } from './account/SecurityPage.tsx'
import { CommandPalette, type PaletteAction } from './CommandPalette.tsx'
import { defaultRegistry } from './defaults.ts'
import { useIllustrations, useShellSlots, useSkins } from './design-hooks.ts'
import { FORGOT_PASSWORD_PATH, ForgotPassword } from './ForgotPassword.tsx'
import { ListViewSwitcher } from './ListViewSwitcher.tsx'
import type { Crumb } from './PageHeading.tsx'
import { usePasswordConfirmation } from './PasswordConfirmation.tsx'
import { RESET_PASSWORD_PATH, ResetPassword } from './ResetPassword.tsx'
import { ResourceBoard } from './ResourceBoard.tsx'
import { ResourceCalendar } from './ResourceCalendar.tsx'
import { ResourceDetail } from './ResourceDetail.tsx'
import { ResourceForm } from './ResourceForm.tsx'
import { ResourceList } from './ResourceList.tsx'
import { Link, matchPath, type RouteDefinition, Router, useRouter } from './router.tsx'
import { ScreenPage } from './ScreenPage.tsx'
import { SignIn, SignInDialog } from './SignIn.tsx'
import { ManifestScope } from './StrutvaneProvider.tsx'
import { SessionContext, type SessionContextValue } from './session-context.ts'
import { ShortcutsHelp, useGlobalShortcuts } from './shortcuts.tsx'
import { ToastProvider } from './toasts.tsx'
import type { UiOverrides, UiRegistry } from './types.ts'
import { UserMenu, type UserMenuGroup, type UserMenuItem, userMenuEntries } from './UserMenu.tsx'
import { VERIFY_EMAIL_PATH, VerifyEmail } from './VerifyEmail.tsx'
import { WorkspaceSwitcher } from './WorkspaceSwitcher.tsx'

/**
 * The sign-in page's address (Laravel's `/login`). Signed out, every path shows the sign-in
 * screen in place (so a deep link opens its page after signing in); this path has no page of its
 * own, so once someone is signed in it hands over to the home page instead of "not found" (G-02).
 * An app route at the same path wins, like app routes win over resource routes.
 */
const SIGN_IN_PATH = '/login'

/** Whether `pathname` is the sign-in path and no app route claims it. */
function isSignInPath(pathname: string, routes: readonly RouteDefinition[] | undefined): boolean {
  if (!matchPath(SIGN_IN_PATH, pathname)) return false
  return !(routes ?? []).some((route) => matchPath(route.path, pathname))
}

/** Props of {@link StrutvaneApp}. */
export interface StrutvaneAppProps {
  /** API base URL, e.g. `/api` (`VITE_API_URL`). A relative `api` is read from the site root. */
  readonly apiUrl: string
  /** Where `@strutvane/auth` answers. Default: `{apiUrl}/auth`. */
  readonly authUrl?: string
  /** The resource manifest's URL. Default: `/.well-known/strutvane.json` at the API's origin. */
  readonly manifestUrl?: string
  /**
   * Whether the API is multi-tenant (teams on). `false` never asks for workspaces, so an app
   * without teams makes no `{auth}/tenants` call (UI-2). Default `true`: asked, and a 404 is
   * treated as "no workspaces".
   */
  readonly tenancy?: boolean
  /**
   * Whether to ask auth for a running impersonation (`GET {auth}/user`) and show its banner with
   * "Leave impersonation". Default `true`; an API without that endpoint (404) shows no banner.
   */
  readonly impersonation?: boolean
  /**
   * Whether to offer the signed-in person's own pages: Profile (`/user/profile`) and Security
   * (`/user/security`), linked from the user menu. Default `true`. The user menu itself is always
   * there (with auth on); it shows the name and email from `GET {auth}/user` whenever that is read
   * (this or `impersonation` on). An app route at the same path wins.
   */
  readonly account?: boolean
  /**
   * The app's own entries in the user menu, after Profile and Security: links to app screens or
   * actions, each optionally behind a permission (`can`). See {@link UserMenuItem}.
   *
   * @example
   * userMenuItems={[{ id: 'billing', label: 'Billing', to: '/billing', permission: 'billing.view' }]}
   */
  readonly userMenuItems?: readonly UserMenuItem[]
  /**
   * Whether `@strutvane/auth` has password reset on (`features.passwordReset`): sign-in links to
   * `/forgot-password`, and `/forgot-password` and `/reset-password/:token` show their screens.
   * Default `true`; `false` removes the link and both screens (their paths fall through to the
   * app's usual routes).
   */
  readonly passwordReset?: boolean
  /** Shown in the sidebar, the title and the sign-in screen. */
  readonly appName?: string
  /** App screens; they win over resource routes. Routes with a `title` appear in the sidebar. */
  readonly routes?: readonly RouteDefinition[]
  /** Pages added by packages (a log viewer…), shown when `can(permission)` says yes. */
  readonly sidebar?: readonly SidebarEntry[]
  /** Whether the signed-in actor holds a permission (for package pages). Default: no. */
  readonly can?: (permission: string) => boolean
  /** Widget, cell and message overrides (L1/L2). */
  readonly overrides?: UiOverrides
  readonly locale?: string
  /** Use the session endpoints of `@strutvane/auth` (default `true`). */
  readonly auth?: boolean
  /** The home page (`/`). Default: a welcome with the sidebar's sections. */
  readonly home?: ReactNode
  /** Cookie policy: `include` when the UI is served from another origin than the API. */
  readonly credentials?: RequestCredentials
  /** For tests and custom transports. */
  readonly fetch?: typeof globalThis.fetch
  /** Extra headers for every API and auth request. */
  readonly headers?: Readonly<Record<string, string>> | (() => Readonly<Record<string, string>>)
  /** CSRF header settings (decision #17); `false` turns it off. On by default. */
  readonly xsrf?: XsrfOptions | false
  /** The design, when no `<DesignProvider>` surrounds the app. Default: the plain design. */
  readonly design?: Design
  /** Public override tokens (`--brand-hue`, `--font-sans`, `--radius`, `--density`). */
  readonly brand?: PublicOverrides
  /** CSP nonce for the injected design stylesheet (decision #119). */
  readonly nonce?: string
  /**
   * The modes of resource list pages (hub RFC-0037 G3): per resource name, `'table'` and the ids
   * of `resource-board` / `resource-calendar` screens over that resource, in order (the first is
   * the default). A mode this actor can't use is left out; without an entry the list is a table.
   *
   * @example
   * listViews={{ Deal: ['table', 'resource-views.pipeline'] }}
   */
  readonly listViews?: ListViewsConfig
  /**
   * The IANA time zone calendar screens show `timestamp` events in. Default: the browser's
   * (RFC-0037 §11 Q6); pass the app's zone to pin it.
   */
  readonly timeZone?: string
}

type SessionState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'signed-out'; readonly notice?: string }
  | { readonly kind: 'signed-in'; readonly actor: SessionActor }

/** The app shell. */
export function StrutvaneApp(props: StrutvaneAppProps): ReactElement {
  const outer = useContext(DesignContext)
  const app = (
    <Router>
      <AppRoot {...props} />
    </Router>
  )
  if (outer) return app
  return (
    <DesignProvider
      design={props.design ?? plain}
      {...(props.brand ? { overrides: props.brand } : {})}
      {...(props.nonce !== undefined ? { nonce: props.nonce } : {})}
    >
      {app}
    </DesignProvider>
  )
}

function AppRoot(props: StrutvaneAppProps): ReactElement {
  const appName = props.appName ?? 'Strutvane'
  const locale = props.locale ?? 'en'
  const { pathname, search, navigate } = useRouter()
  const registry: UiRegistry = useMemo(
    () => mergeRegistry(defaultRegistry, props.overrides),
    [props.overrides],
  )
  const t = useCallback(
    (key: string, params: Record<string, string | number> = {}) =>
      formatMessage(registry.messages, key, params, locale),
    [registry, locale],
  )
  const fetchFn = props.fetch
  const credentials = props.credentials ?? 'same-origin'
  const { headers, xsrf } = props
  const { apiUrl, authUrl, manifestUrl } = props
  const endpoints = useMemo(
    () => resolveEndpoints({ apiUrl, authUrl, manifestUrl }),
    [apiUrl, authUrl, manifestUrl],
  )
  const session: SessionClient = useMemo(
    () =>
      createSessionClient({
        apiUrl: endpoints.api,
        authUrl: endpoints.auth,
        credentials,
        ...(fetchFn ? { fetch: fetchFn } : {}),
        ...(headers ? { headers } : {}),
        ...(xsrf !== undefined ? { xsrf } : {}),
      }),
    [endpoints, credentials, fetchFn, headers, xsrf],
  )
  const [state, setState] = useState<SessionState>(
    props.auth === false
      ? { kind: 'signed-in', actor: { id: 'anonymous', type: 'user', roles: [] } }
      : { kind: 'loading' },
  )
  // "Sign in again" over the current screen (any 401 while signed in).
  const [reauth, setReauth] = useState(false)
  const openReauth = useRef<() => void>(() => undefined)
  openReauth.current = () => {
    if (props.auth !== false) setReauth(true)
  }
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
        queryCache: new QueryCache({
          onError: (error) => {
            if (isApiProblemError(error) && error.problem.status === 401) openReauth.current()
          },
        }),
      }),
  )

  // Bumped to ask the server again who is signed in (after confirming an email address or
  // resetting the password).
  const [sessionCheck, setSessionCheck] = useState(0)
  // The note the sign-in screen shows if that check finds nobody signed in.
  const signedOutNotice = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (props.auth === false) return
    const controller = new AbortController()
    // Read so the effect re-runs when it changes.
    void sessionCheck
    session
      .me(controller.signal)
      .then((actor) => {
        const notice = signedOutNotice.current
        signedOutNotice.current = undefined
        setState(
          actor
            ? { kind: 'signed-in', actor }
            : { kind: 'signed-out', ...(notice !== undefined ? { notice } : {}) },
        )
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ kind: 'signed-out' })
      })
    return () => controller.abort()
  }, [session, props.auth, sessionCheck])

  useEffect(() => {
    document.title = appName
  }, [appName])

  // Signed in on the sign-in page (just signed in there, or opened it again): go home, replacing
  // the entry so Back never returns to a sign-in form for someone already signed in.
  const onSignInPath = state.kind === 'signed-in' && isSignInPath(pathname, props.routes)
  useEffect(() => {
    if (onSignInPath) navigate('/', { replace: true })
  }, [onSignInPath, navigate])

  // Password reset: the request screen and the mailed link's screen, whoever is signed in (the link
  // proves the mailbox, not a session). Matched before the session gate, like email verification.
  const passwordReset = props.auth !== false && props.passwordReset !== false
  if (passwordReset && matchPath(FORGOT_PASSWORD_PATH, pathname))
    return (
      <ForgotPassword
        session={session}
        appName={appName}
        messages={registry.messages}
        locale={locale}
      />
    )
  const resetParams = passwordReset ? matchPath(RESET_PASSWORD_PATH, pathname) : undefined
  if (resetParams?.['token'])
    return (
      <ResetPassword
        // A new link (another token) starts a fresh form.
        key={resetParams['token']}
        session={session}
        token={resetParams['token']}
        appName={appName}
        messages={registry.messages}
        locale={locale}
        onDone={() => {
          // Auth ended every session of the account: forget what was cached, ask who (if anyone)
          // is still signed in, and REPLACE the link's URL so the used token leaves the history.
          queryClient.clear()
          setReauth(false)
          signedOutNotice.current = t('ui.resetPassword.done')
          setState({ kind: 'loading' })
          setSessionCheck((n) => n + 1)
          navigate('/', { replace: true, force: true })
        }}
      />
    )

  // The mailed verification link opens the app's UI: show its confirm screen whoever is signed in
  // (the link proves the address by its signature, not by a session).
  const verifyParams = props.auth === false ? undefined : matchPath(VERIFY_EMAIL_PATH, pathname)
  if (verifyParams) {
    const query = new URLSearchParams(search)
    return (
      <VerifyEmail
        session={session}
        link={{
          id: verifyParams['id'] ?? '',
          hash: verifyParams['hash'] ?? '',
          expires: query.get('expires') ?? '',
          signature: query.get('signature') ?? '',
        }}
        appName={appName}
        messages={registry.messages}
        locale={locale}
        onContinue={() => {
          queryClient.clear()
          setState({ kind: 'loading' })
          setSessionCheck((n) => n + 1)
          navigate('/', { replace: true, force: true })
        }}
      />
    )
  }

  if (state.kind === 'loading')
    return (
      <p data-sv-part="loading" aria-live="polite">
        {t('ui.app.loading')}
      </p>
    )
  if (state.kind === 'signed-out')
    return (
      <SignIn
        session={session}
        appName={appName}
        messages={registry.messages}
        locale={locale}
        {...(state.notice ? { notice: state.notice } : {})}
        {...(passwordReset ? { forgotPasswordPath: FORGOT_PASSWORD_PATH } : {})}
        onSignedIn={(actor) => {
          queryClient.clear()
          setState({ kind: 'signed-in', actor })
        }}
      />
    )
  const current = state.actor
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider dismissLabel={t('ui.list.dismiss')}>
        <SignedIn
          {...props}
          appName={appName}
          locale={locale}
          t={t}
          registry={registry}
          session={session}
          actor={current}
          credentials={credentials}
          onUnauthenticated={() => openReauth.current()}
          onActor={(actor) => {
            queryClient.clear()
            setState({ kind: 'signed-in', actor })
          }}
          onSignedOut={() => {
            queryClient.clear()
            setReauth(false)
            setState({ kind: 'signed-out' })
          }}
          onLeftImpersonation={() => {
            // Signed out by the server: nothing seen as the other person may stay cached, and the
            // admin starts again from the home page after signing in as themselves.
            queryClient.clear()
            setReauth(false)
            setState({ kind: 'signed-out', notice: t('ui.impersonation.left') })
            navigate('/', { replace: true, force: true })
          }}
        />
        {reauth ? (
          <SignInDialog
            session={session}
            messages={registry.messages}
            locale={locale}
            onSignOut={() => {
              queryClient.clear()
              setReauth(false)
              setState({ kind: 'signed-out', notice: t('ui.app.sessionExpired') })
            }}
            onSignedIn={(actor) => {
              setReauth(false)
              if (actor.id === current.id && actor.tenantId === current.tenantId) {
                // The same person: keep the screen (and any draft); refetch what failed.
                void queryClient.invalidateQueries()
              } else {
                // Someone else: nothing cached for the previous person may stay on screen.
                queryClient.clear()
                setState({ kind: 'signed-in', actor })
                navigate('/', { replace: true, force: true })
              }
            }}
          />
        ) : null}
      </ToastProvider>
    </QueryClientProvider>
  )
}

interface SignedInProps extends StrutvaneAppProps {
  readonly appName: string
  readonly locale: string
  readonly t: (key: string, params?: Record<string, string | number>) => string
  readonly registry: UiRegistry
  readonly session: SessionClient
  readonly actor: SessionActor
  readonly credentials: RequestCredentials
  readonly onActor: (actor: SessionActor) => void
  readonly onSignedOut: () => void
  /** The server ended the impersonation (and with it the session). */
  readonly onLeftImpersonation: () => void
  readonly onUnauthenticated: () => void
}

function SignedIn(props: SignedInProps): ReactElement {
  const { t, session, actor } = props
  const auth = props.auth !== false
  const { Shell, Sidebar, TopBar } = useShellSlots()
  const { Button, Select, Alert, Icon } = useSkins()
  const { theme, setTheme } = useDesign()
  const router = useRouter()
  const { pathname, navigate } = router
  // A client-side page change moves focus to the new content (WCAG 2.4.3): otherwise keyboard and
  // screen-reader users stay on the link or button they used, which may be gone (focus on <body>).
  // Not on the first render (nothing changed yet) and not for query-only changes (list state).
  const shownPath = useRef(pathname)
  const [navOpen, setNavOpen] = useState(false)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (shownPath.current === pathname) return
    shownPath.current = pathname
    setNavOpen(false)
    document.getElementById('sv-main')?.focus()
  }, [pathname])
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  useGlobalShortcuts({
    openPalette: () => setPaletteOpen(true),
    openHelp: () => setHelpOpen(true),
    goHome: () => navigate('/'),
  })

  const tenants = useQuery({
    queryKey: ['strutvane', 'session', 'tenants', actor.id],
    enabled: auth && props.tenancy !== false,
    queryFn: ({ signal }) => session.tenants(signal).catch(() => [] as SessionTenant[]),
  })
  const [switching, setSwitching] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [headerError, setHeaderError] = useState<string | undefined>()
  // Sign-out must be CONFIRMED by the server (or answered 401: already gone) before the UI shows
  // the sign-in screen. Showing it after a failed request would leave a live session behind a
  // screen that says it ended: on a shared computer, the next person reloads and is signed in.
  const signOut = async () => {
    setSigningOut(true)
    setHeaderError(undefined)
    try {
      await session.signOut()
    } catch {
      setSigningOut(false)
      setHeaderError(t('ui.app.signOutFailed'))
      return
    }
    props.onSignedOut()
  }
  // Who is signed in (`GET {auth}/user`): the user menu's name and roles, the Profile and Security
  // pages and, above all, a running impersonation: an admin viewing the app as someone else must
  // always see it, with a way out. One request serves all of them.
  const { headers, xsrf, fetch: fetchFn, credentials, apiUrl, authUrl, manifestUrl } = props
  const endpoints = useMemo(
    () => resolveEndpoints({ apiUrl, authUrl, manifestUrl }),
    [apiUrl, authUrl, manifestUrl],
  )
  const accountClient = useMemo(
    () =>
      createAccountClient({
        apiUrl: endpoints.api,
        authUrl: endpoints.auth,
        credentials,
        ...(fetchFn ? { fetch: fetchFn } : {}),
        ...(headers ? { headers } : {}),
        ...(xsrf !== undefined ? { xsrf } : {}),
      }),
    [endpoints, credentials, fetchFn, headers, xsrf],
  )
  const accountPages = auth && props.account !== false
  const accountQuery = useQuery({
    queryKey: ['strutvane', 'session', 'account', actor.id, actor.tenantId ?? ''],
    enabled: auth && (props.impersonation !== false || accountPages),
    queryFn: ({ signal }) => accountClient.state(signal),
  })
  const accountState = accountQuery.data
  const impersonated: SessionImpersonation | undefined =
    props.impersonation !== false && accountState?.impersonator
      ? { user: accountState.user, impersonator: accountState.impersonator }
      : undefined
  const [leaving, setLeaving] = useState(false)
  // Leaving SIGNS OUT (auth answers 204 and ends the session). Like sign-out, the sign-in screen
  // appears only once the server confirmed it; otherwise the banner stays and says so.
  const leaveImpersonation = async (who: string) => {
    setLeaving(true)
    setHeaderError(undefined)
    try {
      await session.leaveImpersonation()
    } catch {
      setLeaving(false)
      setHeaderError(t('ui.impersonation.leaveFailed', { user: who }))
      return
    }
    props.onLeftImpersonation()
  }
  const stepUp = usePasswordConfirmation({
    session,
    messages: props.registry.messages,
    locale: props.locale,
  })
  const { withPasswordConfirmation } = stepUp
  const sessionValue: SessionContextValue = useMemo(
    () => ({ client: session, actor, withPasswordConfirmation }),
    [session, actor, withPasswordConfirmation],
  )
  const summary = useMemo(
    () =>
      summarizeAccount({
        actor,
        account: accountState,
        tenants: tenants.data,
        locale: props.locale,
      }),
    [actor, accountState, tenants.data, props.locale],
  )
  const { refetch: refetchAccount } = accountQuery
  const accountValue: AccountContextValue = useMemo(
    () => ({
      client: accountClient,
      state: accountState,
      failed: accountQuery.isError,
      refresh: async () => {
        await refetchAccount()
      },
      tenants: tenants.data,
      summary,
    }),
    [accountClient, accountState, accountQuery.isError, refetchAccount, tenants.data, summary],
  )
  // A refused or failed switch (403, offline, 5xx) is shown in the header, never left as an
  // unhandled promise rejection; the select keeps showing the workspace that is still active.
  const { onActor } = props
  const switchTo = useCallback(
    async (tenantId: string) => {
      setSwitching(true)
      setHeaderError(undefined)
      try {
        onActor(await session.switchTenant(tenantId))
      } catch {
        setHeaderError(t('ui.app.switchFailed'))
      } finally {
        setSwitching(false)
      }
    },
    [session, onActor, t],
  )
  // Exactly one workspace and none active yet: select it, ONCE per workspace. Retrying on every
  // render after a failure would hammer the server (and its rate limiter) in a loop.
  const only = tenants.data?.length === 1 ? tenants.data[0] : undefined
  const autoSelected = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!only || actor.tenantId || switching || autoSelected.current === only.tenantId) return
    autoSelected.current = only.tenantId
    void switchTo(only.tenantId)
  }, [only, actor.tenantId, switching, switchTo])

  const api: ResourceApi = useMemo(
    () =>
      createHttpClient({
        baseUrl: endpoints.api,
        credentials,
        ...(fetchFn ? { fetch: fetchFn } : {}),
        ...(headers ? { headers } : {}),
        ...(xsrf !== undefined ? { xsrf } : {}),
      }),
    [endpoints, credentials, fetchFn, headers, xsrf],
  )
  // Admin screens (RFC-0016): GET-only, and only to the origin the manifest came from.
  const screenClient: ScreenClient = useMemo(
    () =>
      createScreenClient({
        manifestUrl: endpoints.manifest,
        credentials,
        ...(fetchFn ? { fetch: fetchFn } : {}),
        // The API's own headers (a bearer token) go only to the API's origin.
        ...(headers && new URL(endpoints.manifest).origin === new URL(endpoints.api).origin
          ? { headers }
          : {}),
      }),
    [endpoints, credentials, fetchFn, headers],
  )
  const manifest = useQuery({
    queryKey: ['strutvane', 'manifest', actor.id, actor.tenantId ?? ''],
    queryFn: ({ signal }) =>
      fetchManifest({
        url: endpoints.manifest,
        signal,
        credentials,
        ...(fetchFn ? { fetch: fetchFn } : {}),
      }),
  })

  const { can, sidebar: extraPages, routes } = props
  const entries = useMemo(() => {
    const home: SidebarEntry = {
      name: 'home',
      label: t('ui.app.home'),
      path: '/',
      icon: 'home',
      group: undefined,
      order: Number.NEGATIVE_INFINITY,
      permission: 'home',
    }
    const appRoutes = (routes ?? [])
      .filter((r) => r.title && !r.path.includes(':'))
      .map(
        (r): SidebarEntry => ({
          name: r.path,
          label: r.title ?? r.path,
          path: r.path,
          icon: r.icon ?? 'file',
          group: r.group,
          order: r.order,
          permission: 'app',
        }),
      )
    const fromManifest = manifest.data
      ? sidebarEntries(manifest.data, {
          ...(extraPages ? { extra: extraPages } : {}),
          ...(can ? { can } : {}),
        })
      : []
    return [home, ...appRoutes, ...fromManifest]
  }, [manifest.data, extraPages, can, routes, t])

  const sidebarNode = (
    <Sidebar
      label={t('ui.app.nav')}
      brand={<Link to="/">{props.appName}</Link>}
      Link={NavLink}
      Icon={Icon}
      groups={groupSidebar(entries).map((group) => ({
        label: group.label,
        links: group.entries.map((entry) => ({
          entry,
          current: entry.path === '/' ? pathname === '/' : isCurrentPath(entry.path, pathname),
          accessibleName:
            entry.badge === undefined ? entry.label : `${entry.label}, ${String(entry.badge)}`,
        })),
      }))}
    />
  )

  const themeId = 'sv-theme-select'
  const { registry, locale } = props
  const roles = (list: readonly string[]) =>
    list.map((role) => roleLabel(role, registry.messages, locale)).join(', ')
  const teamsOn = auth && props.tenancy !== false
  const workspaceSwitcher =
    teamsOn && tenants.data && tenants.data.length > 0 ? (
      <WorkspaceSwitcher
        tenants={tenants.data}
        currentId={actor.tenantId}
        switching={switching}
        onSwitch={(tenantId) => void switchTo(tenantId)}
        locale={locale}
        t={t}
        roleLabel={(role) => roleLabel(role, registry.messages, locale)}
      />
    ) : null
  let workspaceText: string | undefined
  if (summary.workspace)
    workspaceText =
      summary.workspaceRoles.length > 0
        ? t('ui.userMenu.workspaceWithRoles', {
            name: summary.workspace.name,
            roles: roles(summary.workspaceRoles),
          })
        : t('ui.userMenu.workspace', { name: summary.workspace.name })
  else if (teamsOn && (tenants.data?.length ?? 0) > 0) workspaceText = t('ui.userMenu.noWorkspace')
  const menuText = {
    button:
      summary.name !== undefined
        ? t('ui.userMenu.button', { name: summary.name })
        : t('ui.userMenu.buttonNoName'),
    signedInAs: t('ui.userMenu.signedInAs'),
    roles:
      summary.platformRoles.length > 0
        ? t('ui.userMenu.roles', {
            count: summary.platformRoles.length,
            roles: roles(summary.platformRoles),
          })
        : t('ui.userMenu.noRole'),
    workspace: workspaceText,
    impersonation: impersonated
      ? t('ui.userMenu.impersonatedBy', {
          admin: impersonated.impersonator.name || impersonated.impersonator.email,
        })
      : undefined,
  }
  // The account pages need an engine with `/user` (null: another identity engine, or none).
  const showAccountPages = accountPages && accountState !== null
  const menuGroups: UserMenuGroup[] = [
    {
      id: 'account',
      entries: showAccountPages
        ? [
            { kind: 'link', id: 'profile', label: t('ui.userMenu.profile'), to: PROFILE_PATH },
            { kind: 'link', id: 'security', label: t('ui.userMenu.security'), to: SECURITY_PATH },
          ]
        : [],
    },
    { id: 'app', entries: userMenuEntries(props.userMenuItems ?? [], props.can) },
    {
      id: 'theme',
      label: t('ui.userMenu.theme'),
      entries: (['system', 'light', 'dark'] as const).map((choice) => ({
        kind: 'radio' as const,
        id: `theme-${choice}`,
        label: t('ui.userMenu.themeChoice', { theme: choice }),
        checked: theme === choice,
        onSelect: () => setTheme(choice),
      })),
    },
    {
      id: 'session',
      entries: [
        ...(impersonated
          ? [
              {
                kind: 'action' as const,
                id: 'leave-impersonation',
                label: t('ui.impersonation.leave'),
                disabled: leaving,
                onSelect: () =>
                  void leaveImpersonation(impersonated.user.name || impersonated.user.email),
              },
            ]
          : []),
        {
          kind: 'action' as const,
          id: 'sign-out',
          label: t('ui.app.signOut'),
          disabled: signingOut,
          onSelect: () => void signOut(),
        },
      ],
    },
  ]
  const accountRoutes: RouteDefinition[] = showAccountPages
    ? [
        {
          path: PROFILE_PATH,
          element: <ProfilePage securityPath={SECURITY_PATH} />,
        },
        { path: SECURITY_PATH, element: <SecurityPage /> },
      ]
    : []
  const topBar = (
    <TopBar
      menuButton={
        <Button
          ref={menuButtonRef}
          variant="ghost"
          icon="menu"
          data-sv-part="menu-button"
          aria-expanded={navOpen}
          aria-label={navOpen ? t('ui.nav.closeMenu') : t('ui.nav.openMenu')}
          onClick={() => setNavOpen((o) => !o)}
        >
          ☰
        </Button>
      }
      search={
        <Button variant="secondary" icon="search" onClick={() => setPaletteOpen(true)}>
          {t('ui.palette.open')} <kbd>Ctrl K</kbd>
        </Button>
      }
      actions={
        auth ? (
          <>
            {workspaceSwitcher}
            <UserMenu summary={summary} groups={menuGroups} text={menuText} />
          </>
        ) : (
          // Without auth there is no user menu: the theme choice stays in the bar itself.
          <span>
            <label htmlFor={themeId}>{t('ui.theme.label')}</label>{' '}
            <Select
              id={themeId}
              value={theme}
              onChange={(e) => {
                const next = e.target.value
                if (next === 'light' || next === 'dark' || next === 'system') setTheme(next)
              }}
            >
              <option value="system">{t('ui.theme.system')}</option>
              <option value="light">{t('ui.theme.light')}</option>
              <option value="dark">{t('ui.theme.dark')}</option>
            </Select>
          </span>
        )
      }
    />
  )

  const palette =
    paletteOpen && manifest.data ? (
      <CommandPalette
        screens={[...entries, ...screenPaletteEntries(manifest.data)]}
        actions={paletteActions(manifest.data, t, navigate, setTheme, () => setHelpOpen(true))}
        onNavigate={navigate}
        onClose={() => setPaletteOpen(false)}
      />
    ) : null

  let content: ReactNode
  if (manifest.isPending) content = <p aria-live="polite">{t('ui.app.loading')}</p>
  else if (manifest.isError) content = <ManifestFailed t={t} />
  else {
    const noWorkspace =
      auth && tenants.isSuccess && tenants.data.length === 0 && manifest.data.resources.length === 0
    content = noWorkspace ? (
      <p role="status">{t('ui.app.noWorkspace')}</p>
    ) : (
      <Pages
        {...props}
        manifest={manifest.data}
        entries={entries}
        screenClient={screenClient}
        accountRoutes={accountRoutes}
      />
    )
  }

  const shell = (
    <Shell
      navOpen={navOpen}
      onCloseNav={() => setNavOpen(false)}
      closeNav={
        navOpen ? (
          <Button
            variant="ghost"
            icon="x"
            data-sv-part="drawer-close"
            aria-label={t('ui.nav.closeMenu')}
            onClick={() => {
              setNavOpen(false)
              // The close button leaves with the drawer: put focus back where the drawer came from,
              // not on <body> (WCAG 2.4.3).
              menuButtonRef.current?.focus()
            }}
          >
            {/* A word, not a "×" glyph: a design that draws the x icon would otherwise show two
                crosses, and a design without icons still shows a label. The accessible name
                ("Close menu") contains it (WCAG 2.5.3). */}
            {t('ui.nav.close')}
          </Button>
        ) : null
      }
      skipLink={
        <a href="#sv-main" data-sv-part="skip-link">
          {t('ui.app.skip')}
        </a>
      }
      sidebar={sidebarNode}
      topBar={topBar}
      main={
        <main id="sv-main" tabIndex={-1}>
          {impersonated ? (
            <ImpersonationBanner
              t={t}
              impersonation={impersonated}
              leaving={leaving}
              onLeave={(who) => void leaveImpersonation(who)}
            />
          ) : null}
          {headerError ? (
            <Alert tone="danger" role="alert">
              {headerError}
            </Alert>
          ) : null}
          {content}
        </main>
      }
    />
  )

  // One tree whether or not the manifest has loaded: the shell mounts once, and the manifest
  // arriving (or reloading after a workspace switch) only updates navigation and the page. A
  // conditional wrapper here would remount the shell and close a menu opened meanwhile (ui#53).
  // The palette and shortcuts help need the manifest, so they wait for it (`palette` is null
  // until then).
  const screen = (
    <ManifestScope
      api={api}
      manifest={manifest.data}
      locale={props.locale}
      base={props.registry}
      onUnauthenticated={props.onUnauthenticated}
    >
      {shell}
      {palette}
      {helpOpen && manifest.data ? <ShortcutsHelp onClose={() => setHelpOpen(false)} /> : null}
    </ManifestScope>
  )
  // Without auth there is no session to offer app screens.
  if (!auth) return screen
  return (
    <SessionContext.Provider value={sessionValue}>
      <AccountContext.Provider value={accountValue}>
        {screen}
        {stepUp.dialog}
      </AccountContext.Provider>
    </SessionContext.Provider>
  )
}

/** "You are using the app as …" with "Leave impersonation", above every page. */
function ImpersonationBanner(props: {
  readonly t: SignedInProps['t']
  readonly impersonation: SessionImpersonation
  readonly leaving: boolean
  readonly onLeave: (who: string) => void
}): ReactElement {
  const { Alert, Button } = useSkins()
  const { t, impersonation } = props
  const who = impersonation.user.name || impersonation.user.email
  const admin = impersonation.impersonator.name || impersonation.impersonator.email
  return (
    <Alert tone="warning" role="status" data-sv-part="impersonation">
      {t('ui.impersonation.banner', { user: who, admin })}{' '}
      <Button variant="secondary" disabled={props.leaving} onClick={() => props.onLeave(who)}>
        {props.leaving ? t('ui.impersonation.leaving') : t('ui.impersonation.leave')}
      </Button>
    </Alert>
  )
}

/** The sidebar's link: a router link that marks the current page. */
function NavLink({ to, current, ...rest }: NavLinkProps): ReactElement {
  return <Link to={to} aria-current={current ? 'page' : undefined} {...rest} />
}

/** Palette actions: New <resource> for creatable resources, theme choices, the shortcuts list. */
function paletteActions(
  manifest: ResourceManifest,
  t: SignedInProps['t'],
  navigate: (to: string) => void,
  setTheme: (theme: 'light' | 'dark' | 'system') => void,
  openHelp: () => void,
): PaletteAction[] {
  return [
    ...manifest.resources
      .filter((r) => r.capabilities.create)
      .map((r) => ({
        id: `new-${r.path}`,
        label: t('ui.palette.newRecord', { resource: r.label.toLowerCase() }),
        run: () => navigate(`/${r.path}/new`),
      })),
    ...(['light', 'dark', 'system'] as const).map((theme) => ({
      id: `theme-${theme}`,
      label: t('ui.palette.theme', { theme: t(`ui.theme.${theme}`) }),
      run: () => setTheme(theme),
    })),
    { id: 'shortcuts', label: t('ui.shortcuts.title'), run: openHelp },
  ]
}

function ManifestFailed(props: { readonly t: SignedInProps['t'] }): ReactElement {
  const { Error: ErrorPicture } = useIllustrations()
  return (
    <div data-sv-part="empty" role="alert">
      <ErrorPicture />
      <p>{props.t('ui.app.manifestFailed')}</p>
    </div>
  )
}

/**
 * The resource a URL belongs to: the one whose path (one or more segments, e.g. `admin/accounts`)
 * is the longest prefix of the URL, plus the remaining segments DECODED (`/:key`, `/:key/edit`).
 * Keys are encoded once when links are built, so they must be decoded once here; otherwise a key
 * such as `a b` reaches the API encoded twice (`a%2520b`). A malformed encoding matches nothing.
 */
function matchResource(
  resources: readonly ResourceDescriptor[],
  segments: readonly string[],
): { readonly resource: ResourceDescriptor; readonly rest: readonly string[] } | undefined {
  let best: ResourceDescriptor | undefined
  let length = 0
  for (const r of resources) {
    const parts = r.path.split('/').filter(Boolean)
    if (parts.length > length && parts.every((part, i) => segments[i] === part)) {
      best = r
      length = parts.length
    }
  }
  if (!best) return undefined
  try {
    return { resource: best, rest: segments.slice(length).map((s) => decodeURIComponent(s)) }
  } catch {
    return undefined
  }
}

/** The page for the current path. */
function Pages(
  props: SignedInProps & {
    readonly manifest: ResourceManifest
    readonly entries: readonly SidebarEntry[]
    readonly screenClient: ScreenClient
    /** The account pages (Profile, Security): after app routes, before everything else. */
    readonly accountRoutes: readonly RouteDefinition[]
  },
): ReactElement {
  const { pathname, search, navigate } = useRouter()
  const { NotFound, Forbidden } = useIllustrations()
  const { t } = props
  for (const route of [...(props.routes ?? []), ...props.accountRoutes]) {
    if (matchPath(route.path, pathname)) return <>{route.element}</>
  }
  // On its way to the home page (see AppRoot): never flash "not found" for the sign-in path.
  if (isSignInPath(pathname, props.routes)) return <p aria-live="polite">{t('ui.app.loading')}</p>
  const segments = pathname.split('/').filter(Boolean)
  if (segments.length === 0) return <>{props.home ?? <Welcome {...props} />}</>
  const notice = (picture: ReactNode, text: string) => (
    <div data-sv-part="empty" role="alert">
      {picture}
      <p>{text}</p>
    </div>
  )
  const notFound = notice(<NotFound />, t('ui.app.notFound'))
  // Admin screens come after app routes and the built-in pages, before resource pages (RFC-0016
  // §3.7). Their data is cached per actor and tenant.
  const screen = screenAt(props.manifest, pathname)
  if (screen !== undefined)
    return (
      <ScreenPage
        key={screen.id}
        screen={screen}
        screens={screensOf(props.manifest)}
        client={props.screenClient}
        scope={[props.actor.id, props.actor.tenantId ?? '']}
        notFound={notFound}
        {...(props.timeZone !== undefined ? { timeZone: props.timeZone } : {})}
      />
    )
  const match = matchResource(props.manifest.resources, segments)
  if (!match || match.rest.length > 2) return notFound
  const { resource } = match
  const base = `/${resource.path}`
  const home: Crumb = { label: t('ui.app.home'), to: '/' }
  const listCrumb: Crumb = { label: resource.pluralLabel, to: base }
  const keyOf = (r: ApiRecord) => encodeURIComponent(recordKey(resource, r))
  const open = (r: ApiRecord) => navigate(`${base}/${keyOf(r)}`)
  const edit = (r: ApiRecord) => navigate(`${base}/${keyOf(r)}/edit`)
  const listParent = { to: base, label: resource.pluralLabel }
  const [key, action] = match.rest
  if (key === undefined) {
    if (!resource.capabilities.list) return notFound
    // A list page may have several modes (RFC-0037 G3); the chosen one is `?view=`, which the
    // table's own list parameters never see.
    const modes = listViewModes(resource, props.listViews, props.manifest)
    const { mode, rest } = splitListView(search, modes)
    const switcher = (
      <ListViewSwitcher path={base} label={resource.pluralLabel} modes={modes} current={mode} />
    )
    const scopeKey = `${resource.path}\u0000${props.actor.id}\u0000${props.actor.tenantId ?? ''}`
    if (mode.kind === 'screen')
      return (
        <>
          {switcher}
          {mode.screen.type === 'resource-board' ? (
            <ResourceBoard
              key={`${scopeKey}\u0000${mode.key}`}
              screen={mode.screen}
              notFound={notFound}
            />
          ) : (
            <ResourceCalendar
              key={`${scopeKey}\u0000${mode.key}`}
              screen={mode.screen}
              notFound={notFound}
              {...(props.timeZone !== undefined ? { timeZone: props.timeZone } : {})}
            />
          )}
        </>
      )
    const viewParam = mode.key === modes[0]?.key ? '' : `view=${encodeURIComponent(mode.key)}`
    return (
      <>
        {switcher}
        <ResourceList
          key={resource.path}
          resource={resource}
          breadcrumbs={[home, listCrumb]}
          initialSearch={rest}
          onSearchStringChange={(next) => {
            const query = [viewParam, next].filter(Boolean).join('&')
            navigate(`${base}${query ? `?${query}` : ''}`, { replace: true })
          }}
          onCreate={() => navigate(`${base}/new`)}
          onView={open}
          onEdit={edit}
          deletable
        />
      </>
    )
  }
  if (key === 'new' && action === undefined) {
    if (!resource.capabilities.create) return notice(<Forbidden />, t('ui.app.forbidden'))
    return (
      <ResourceForm
        resource={resource}
        breadcrumbs={[
          home,
          listCrumb,
          { label: t('ui.form.create', { resource: resource.label.toLowerCase() }) },
        ]}
        parent={listParent}
        onSaved={open}
        onCancel={() => navigate(base)}
      />
    )
  }
  if (action === 'edit') {
    if (!resource.capabilities.update) return notice(<Forbidden />, t('ui.app.forbidden'))
    const detail = `${base}/${encodeURIComponent(key)}`
    return (
      <ResourceForm
        key={key}
        resource={resource}
        recordId={key}
        breadcrumbs={[
          home,
          listCrumb,
          { label: t('ui.form.edit', { resource: resource.label.toLowerCase() }) },
        ]}
        parent={{ to: detail, label: resource.label }}
        onSaved={open}
        onCancel={() => navigate(detail)}
      />
    )
  }
  if (action !== undefined) return notFound
  return (
    <ResourceDetail
      key={key}
      resource={resource}
      recordId={key}
      breadcrumbs={[home, listCrumb]}
      parent={listParent}
      onEdit={edit}
      deletable
      onDeleted={() => navigate(base)}
      onOpenRelated={(child, r) =>
        navigate(`/${child.path}/${encodeURIComponent(recordKey(child, r))}`)
      }
    />
  )
}

/**
 * The default home page (`/`, where signing in lands): a welcome and a link to every section the
 * person can open (the same entries as the sidebar, so permissions and package pages match).
 * Behaviour only: the design styles the card and the list through their `data-sv-part` hooks.
 */
function Welcome(props: {
  readonly appName: string
  readonly t: SignedInProps['t']
  readonly entries: readonly SidebarEntry[]
}): ReactElement {
  const { Card } = useSkins()
  const sections = props.entries.filter((entry) => entry.path !== '/')
  return (
    <section aria-labelledby="sv-welcome" data-sv-part="home">
      <h1 id="sv-welcome">{props.t('ui.app.welcome', { app: props.appName })}</h1>
      <Card>
        <p>{props.t('ui.app.chooseSection')}</p>
        {sections.length > 0 ? (
          <ul data-sv-part="home-sections">
            {sections.map((entry) => (
              <li key={entry.path}>
                <Link to={entry.path}>{entry.label}</Link>
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
    </section>
  )
}
