/**
 * `@strutvane/ui/react`: the React renderer (ADR-0014).
 *
 * `<StrutvaneApp>` is the whole admin; `<StrutvaneProvider>` supplies the API, manifest, registry
 * and locale; `<ResourceList>`, `<ResourceForm>` and `<ResourceDetail>` render any resource from its
 * descriptor; `<FieldShell>` wires label, help and error accessibility once for every widget.
 * Everything is drawn through the design in effect (`@strutvane/ui/design`): this entry has no look
 * of its own. Override any widget or cell through the provider's `overrides` (L1/L2), with no fork.
 *
 * @module
 */

export { PROFILE_PATH } from './account/ProfilePage.tsx'
export { QrCode, type QrCodeProps } from './account/QrCode.tsx'
export { SECURITY_PATH } from './account/SecurityPage.tsx'
export { CellValue, type CellValueProps, isCutOff } from './CellValue.tsx'
export {
  CommandPalette,
  type CommandPaletteProps,
  MAX_SEARCHED_RESOURCES,
  type PaletteAction,
} from './CommandPalette.tsx'
export {
  ArrayCell,
  BooleanCell,
  DateCell,
  DateTimeCell,
  DecimalCell,
  DefaultCell,
  defaultCells,
  EnumCell,
  JsonCell,
  NumberCell,
  RelationCell,
} from './cells.tsx'
export { type BarShape, barShapes, linePaths, TrendChart, type TrendChartProps } from './charts.tsx'
export {
  createContextValue,
  StrutvaneContext,
  type StrutvaneContextValue,
  useResource,
  useStrutvane,
} from './context.ts'
export { ModalDialog, type ModalDialogProps } from './Dialog.tsx'
export { defaultRegistry } from './defaults.ts'
export { useActiveDesign, useIllustrations, useShellSlots, useSkins } from './design-hooks.ts'
export { errorMessages, FieldShell, type FieldShellProps } from './FieldShell.tsx'
export { describeFilter, FilterBar, type FilterBarProps, rawFilterValues } from './FilterBar.tsx'
export {
  FORGOT_PASSWORD_PATH,
  ForgotPassword,
  type ForgotPasswordProps,
} from './ForgotPassword.tsx'
export { ListViewSwitcher, type ListViewSwitcherProps } from './ListViewSwitcher.tsx'
export {
  ManyToManyLinks,
  type ManyToManyLinksProps,
  RecordLinks,
  type RecordLinksProps,
} from './ManyToManyLinks.tsx'
export { BackButton, type Crumb, PageHeading, type PageHeadingProps } from './PageHeading.tsx'
export {
  type PasswordConfirmation,
  type PasswordConfirmationOptions,
  PasswordConfirmDialog,
  type PasswordConfirmDialogProps,
  usePasswordConfirmation,
} from './PasswordConfirmation.tsx'
export { RenderBoundary, type RenderBoundaryProps } from './RenderBoundary.tsx'
export {
  RESET_PASSWORD_PATH,
  ResetPassword,
  type ResetPasswordProps,
} from './ResetPassword.tsx'
export { ResourceBoard, type ResourceBoardProps } from './ResourceBoard.tsx'
export {
  ResourceCalendar,
  type ResourceCalendarProps,
  resolveTimeZone,
} from './ResourceCalendar.tsx'
export {
  detailFields,
  type RelatedList,
  ResourceDetail,
  type ResourceDetailProps,
  relatedLists,
} from './ResourceDetail.tsx'
export {
  emptyValue,
  type FormField,
  formFields,
  keepIdempotencyKey,
  orderedFieldNames,
  ResourceForm,
  type ResourceFormProps,
} from './ResourceForm.tsx'
export {
  listFields,
  ResourceList,
  type ResourceListProps,
  ROW_HEIGHT,
  TOTAL_CAP,
  virtualWindow,
} from './ResourceList.tsx'
export {
  type RecordLookup,
  type RelationOption,
  type RelationOptionsResult,
  recordTitle,
  relationId,
  useDebouncedValue,
  useRecordLookup,
  useRelationLabel,
  useRelationOptions,
  useTargetOptions,
} from './relations.ts'
export {
  Link,
  type LinkProps,
  matchPath,
  type NavigationBlocker,
  type RouteDefinition,
  Router,
  type RouterState,
  useNavigationBlocker,
  useOptionalRouter,
  useRouter,
} from './router.tsx'
export { ScreenPage, type ScreenPageProps } from './ScreenPage.tsx'
export {
  SignIn,
  SignInDialog,
  type SignInDialogProps,
  SignInForm,
  type SignInFormProps,
  type SignInProps,
} from './SignIn.tsx'
export { StrutvaneApp, type StrutvaneAppProps } from './StrutvaneApp.tsx'
export { StrutvaneProvider, type StrutvaneProviderProps } from './StrutvaneProvider.tsx'
export {
  backOffWait,
  DEFAULT_RETRY_AFTER_MS,
  MAX_BACK_OFF_MS,
  MAX_BACK_OFF_RETRIES,
  MIN_REFRESH_SECONDS,
  pollInterval,
  SCREEN_QUERY_OPTIONS,
  screenKey,
} from './screen-hooks.ts'
export { ScreenValue, type ScreenValueProps } from './screen-values.tsx'
export { SessionContext, type SessionContextValue, useSession } from './session-context.ts'
export { type ShortcutHandlers, ShortcutsHelp, useGlobalShortcuts } from './shortcuts.tsx'
export {
  MAX_TIMELINE_ROWS,
  PeriodName,
  periodName,
  TableTimeline,
  type TableTimelineProps,
} from './TableTimeline.tsx'
export { type ToastApi, type ToastInput, ToastProvider, useToasts } from './toasts.tsx'
export type { Cell, CellProps, UiOverrides, UiRegistry, Widget, WidgetProps } from './types.ts'
export {
  isAppPath,
  UserMenu,
  type UserMenuEntry,
  type UserMenuGroup,
  type UserMenuItem,
  type UserMenuProps,
  userMenuEntries,
} from './UserMenu.tsx'
export { type DeleteRecordFlow, useDeleteRecord } from './useDeleteRecord.tsx'
export { type UseListQueryOptions, type UseListQueryResult, useListQuery } from './useListQuery.ts'
export { VERIFY_EMAIL_PATH, VerifyEmail, type VerifyEmailProps } from './VerifyEmail.tsx'
export {
  MAX_CONCURRENT_WIDGETS,
  PERIOD_QUERY_PARAM,
  WidgetGrid,
  type WidgetGridProps,
} from './WidgetGrid.tsx'
export { TOOLTIP_DELAY_MS, WithTooltip, type WithTooltipProps } from './WithTooltip.tsx'
export { WorkspaceSwitcher, type WorkspaceSwitcherProps } from './WorkspaceSwitcher.tsx'
export {
  CheckboxWidget,
  DateTimeWidget,
  DateWidget,
  defaultWidgets,
  fromLocalInput,
  JsonWidget,
  NumberWidget,
  numericText,
  parseTypedNumber,
  ReadOnlyWidget,
  RelationPickerWidget,
  SelectWidget,
  TextareaWidget,
  TextWidget,
  toLocalInput,
} from './widgets.tsx'
