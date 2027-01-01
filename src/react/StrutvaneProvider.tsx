/**
 * `<StrutvaneProvider>`: the root of every Strutvane screen.
 *
 * It supplies the {@link ResourceApi}, the validated manifest, the merged registry (defaults +
 * your L1/L2 overrides) and the locale to every renderer component.
 *
 * Data fetching uses TanStack Query. Pass `queryClient` to let the provider create the
 * `QueryClientProvider`, or omit it when your app already renders one (the usual case: share one
 * cache with the rest of the app).
 *
 * @module
 */
import type { ResourceManifest } from '@strutvane/framework/contracts'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type ReactElement, type ReactNode, useMemo } from 'react'
import { mergeRegistry } from '../core/registry.ts'
import type { ResourceApi } from '../core/types.ts'
import { createContextValue, StrutvaneContext } from './context.ts'
import { defaultRegistry } from './defaults.ts'
import type { UiOverrides, UiRegistry } from './types.ts'

/** Props of {@link StrutvaneProvider}. */
export interface StrutvaneProviderProps {
  readonly api: ResourceApi
  /** A manifest validated by `parseManifest` / `fetchManifest`. */
  readonly manifest: ResourceManifest
  /** Overrides merged on top of `base` (widgets, cells, per-field entries, messages). */
  readonly overrides?: UiOverrides
  /** The registry the overrides apply to. Defaults to the built-in {@link defaultRegistry}. */
  readonly base?: UiRegistry
  /** BCP 47 locale (plural rules, numbers, dates). Default `en`. */
  readonly locale?: string
  /** Create a `QueryClientProvider` with this client (omit if your app already has one). */
  readonly queryClient?: QueryClient
  /** Called when a request answers 401; the app shell shows "sign in again" (drafts are kept). */
  readonly onUnauthenticated?: () => void
  readonly children?: ReactNode
}

/** Provides the API, manifest, registry and locale to every Strutvane component. */
export function StrutvaneProvider({
  queryClient,
  children,
  ...rest
}: StrutvaneProviderProps): ReactElement {
  const tree = <ManifestScope {...rest}>{children}</ManifestScope>
  return queryClient ? <QueryClientProvider client={queryClient}>{tree}</QueryClientProvider> : tree
}

/**
 * Props of {@link ManifestScope}: the provider's, with the manifest optional (still loading).
 *
 * @internal
 */
export interface ManifestScopeProps
  extends Omit<StrutvaneProviderProps, 'manifest' | 'queryClient'> {
  /** The validated manifest, or `undefined` while it loads. */
  readonly manifest: ResourceManifest | undefined
}

/**
 * The context provider, present **whether or not the manifest has loaded**: the value is `null`
 * until it arrives (the hooks then throw, exactly as outside a provider).
 *
 * Why not render `<StrutvaneProvider>` only once the manifest is there: swapping `children` for
 * `<StrutvaneProvider>{children}</StrutvaneProvider>` changes the element type at that place in
 * the tree, so React unmounts and remounts everything below it. The app shell uses this instead,
 * so a user menu or switcher opened while the manifest loads stays open (ui#53).
 *
 * @internal Used by `<StrutvaneApp>`; not exported from the package.
 * @example
 * <ManifestScope api={api} manifest={manifest.data}>{shell}</ManifestScope>
 */
export function ManifestScope({
  api,
  manifest,
  overrides,
  base = defaultRegistry,
  locale = 'en',
  onUnauthenticated,
  children,
}: ManifestScopeProps): ReactElement {
  const registry = useMemo(() => mergeRegistry(base, overrides), [base, overrides])
  const value = useMemo(
    () =>
      manifest === undefined
        ? null
        : createContextValue(api, manifest, registry, locale, onUnauthenticated),
    [api, manifest, registry, locale, onUnauthenticated],
  )
  return <StrutvaneContext.Provider value={value}>{children}</StrutvaneContext.Provider>
}
