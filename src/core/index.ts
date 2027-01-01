/**
 * `@strutvane/ui/core`: the framework-free half of the renderer (ADR-0014).
 *
 * Manifest loading and validation, the list-query state and its URL form, the one filter builder,
 * client validation, issue routing, problem handling, the message formatter, the widget/cell
 * registry, the HTTP, session and account clients (with the CSRF header), the step-up retry, the
 * user menu's summary and workspace list, the QR encoder for two-factor setup, the sidebar
 * model, the shortcut rule, list preferences, and the board/calendar screens' entry check and
 * write path (RFC-0037). Nothing here imports React, so another renderer can reuse it.
 *
 * @module
 */

export {
  type AccountClient,
  type AccountClientOptions,
  type AccountFeatures,
  type AccountPerson,
  type AccountState,
  type AccountTeam,
  type BrowserSession,
  createAccountClient,
  type PasswordChange,
  type TwoFactorSetup,
} from './account-client.ts'
export {
  type AccountSummary,
  initialsOf,
  roleLabel,
  summarizeAccount,
  WORKSPACE_LIST_LIMIT,
  WORKSPACE_SEARCH_THRESHOLD,
  type WorkspaceChoices,
  workspaceChoices,
} from './account-summary.ts'
export {
  type AuthCall,
  type AuthMethod,
  type AuthTransportOptions,
  createAuthCall,
} from './auth-transport.ts'
export {
  type ColumnAlign,
  columnAlign,
  columnHints,
} from './column-hints.ts'
export {
  DEFAULT_API_URL,
  type EndpointOptions,
  type Endpoints,
  resolveEndpoints,
} from './endpoints.ts'
export {
  type BuildResult,
  buildFilter,
  coerceFilterValue,
  FIELD_NAME_PATTERN,
  type FilterRejection,
  type FilterValue,
  filtersToQueryFilter,
  filterToRawValues,
  isFilterOperator,
  isTextOperator,
  type SimpleFilter,
  simpleFilterToQueryFilter,
} from './filter-builder.ts'
export {
  buildPayload,
  effectiveRequired,
  emptyFieldValue,
  fieldDefault,
  initialFieldValue,
  isBlank,
  isIntegerField,
  type PayloadField,
  toApiValue,
} from './form-values.ts'
export { createHttpClient, type HttpClientOptions, isRetryableRead } from './http-client.ts'
export { createIdempotencyKey } from './ids.ts'
export {
  candidateFieldNames,
  fieldDomId,
  firstInvalidField,
  issuePathToFieldName,
  type RoutedIssues,
  routeIssues,
  uniqueMessages,
} from './issues.ts'
export {
  listQueryToSearchString,
  type ParsedSearch,
  parseSearchString,
  type RejectedParam,
  toSearchString,
  type UrlRejection,
} from './list-query-url.ts'
export {
  clampPage,
  clampPageSize,
  initialListState,
  type ListAction,
  type ListState,
  listReducer,
  MAX_PAGE,
  PAGE_SIZES,
  pageSizeChoices,
  pageWindow,
  toListQuery,
} from './list-state.ts'
export {
  LIST_VIEW_PARAM,
  type ListViewMode,
  type ListViewsConfig,
  listViewHref,
  listViewModes,
  splitListView,
  TABLE_VIEW,
} from './list-views.ts'
export {
  type FetchManifestOptions,
  fetchManifest,
  ManifestError,
  type ManifestParseResult,
  parseManifest,
} from './manifest-client.ts'
export {
  isSafeApiPath,
  type LinkSection,
  linkKeyValue,
  linkProblemKey,
  linkSections,
  type ManyToManyCapabilities,
  type ManyToManyPivot,
  type ManyToManyRelation,
  manyToManyRelationsOf,
  parseManyToManyRelations,
} from './many-to-many.ts'
export {
  defaultMessages,
  formatMessage,
  formatTemplate,
  isValidTemplate,
  type MessageCatalog,
  type MessageParams,
} from './messages.ts'
export {
  DEFAULT_RESOURCE_ICON,
  DEFAULT_SCREEN_ICON,
  groupSidebar,
  isCurrentPath,
  SERVER_FILTERED,
  type SidebarEntry,
  type SidebarGroup,
  type SidebarOptions,
  screenPaletteEntries,
  screenSidebarEntries,
  sidebarEntries,
} from './navigation.ts'
export { passwordIssueText } from './password-issues.ts'
export {
  ApiProblemError,
  catalogKey,
  fieldToPath,
  INTERNAL_ERROR_CODE,
  isApiProblemError,
  isProblem,
  isUnknownOutcome,
  NETWORK_ERROR_CODE,
  networkProblem,
  pathToField,
  problemBannerText,
  problemFromResponse,
  problemIssues,
  sanitizeProblem,
  syntheticProblem,
} from './problems.ts'
export { encodeQr, type QrCode, type QrErrorCorrection, type QrOptions, qrPath } from './qr.ts'
export { createRecordBatcher, type RecordBatcher } from './record-batcher.ts'
export {
  type ComponentMap,
  fieldKey,
  mergeRegistry,
  type Registry,
  RegistryError,
  type RegistryOverrides,
  resolveCell,
  resolveWidget,
} from './registry.ts'
export {
  extrasOf,
  maxPerPage,
  recordKey,
  type UiResourceDescriptor,
  type UiResourceExtensions,
  withUiExtensions,
} from './resource-extensions.ts'
export {
  checkResourceView,
  type ResourceViewCheck,
  type ResourceViewProblem,
} from './resource-views/entry.ts'
export {
  assertMoveBody,
  boardMoveBody,
  calendarMoveBody,
  type MoveBody,
  MoveBodyError,
  type MoveView,
  moveColumns,
  type SendMoveInput,
  sendMove,
} from './resource-views/moves.ts'
export {
  BOARD_SCREEN_TYPE,
  type BoardLane,
  CALENDAR_SCREEN_TYPE,
  type CalendarViewName,
  type PositionKind,
  type ResourceBoardScreen,
  type ResourceCalendarScreen,
  type ResourceViewScreen,
} from './resource-views/screens.ts'
export {
  createLimiter,
  createScreenClient,
  type GridLayout,
  type GridWidget,
  type Limiter,
  MAX_BODY_CHARACTERS,
  MAX_RETRY_AFTER_MS,
  parseRetryAfter,
  readDetailRow,
  readGridLayout,
  readTimelinePage,
  readWidgetValue,
  retryAfterOf,
  type ScreenClient,
  type ScreenClientOptions,
  ScreenProblemError,
  type StatValue,
  sharedPeriods,
  type TableRowValue,
  type TableValue,
  type TimelinePage,
  type TrendPointValue,
  type TrendValue,
  type WidgetDisplay,
  type WidgetValue,
} from './screen-client.ts'
export {
  activeTab,
  cleanFilters,
  fieldVisible,
  fillEndpoint,
  filtersForTab,
  linkHref,
  listParams,
  mergeRows,
  presetWindow,
  RANGE_QUERY_PARAM,
  readDataKey,
  readTimelineQuery,
  rowKeyText,
  type ScreenRow,
  type TimelineQuery,
  timelineSearch,
  uniqueRows,
} from './screen-data.ts'
export {
  type BadgeTone,
  badgeTone,
  CELL_TEXT_LIMIT,
  EMPTY_VALUE,
  type FormattedValue,
  formatScreenValue,
  formatWidgetValue,
  JSON_LIMITS,
  type JsonNode,
  jsonTree,
  jsonTreeTruncated,
  plainText,
  toDate,
  truncateText,
  visibleControls,
  type WidgetValueFormat,
} from './screen-format.ts'
export {
  cleanText,
  ICON_PATTERN,
  isDataKey,
  isSameSitePath,
  MAX_SCREENS,
  type ManifestScreens,
  type NavigationLink,
  navigationOf,
  PERIOD_PATTERN,
  parseManifestScreens,
  SCREEN_ID_PATTERN,
  SCREEN_PARAM_PATTERN,
  SCREEN_TEXT_CAPS,
  SCREENS_VERSION,
  type ScreenBase,
  type ScreenColumn,
  type ScreenField,
  type ScreenFilter,
  type ScreenFilterOption,
  type ScreenLink,
  type ScreenNav,
  type ScreenTab,
  type ScreenValueFormat,
  screenAt,
  screensOf,
  type TableTimelineScreen,
  type UiManifest,
  type UiScreen,
  type WidgetGridScreen,
} from './screens.ts'
export {
  type ApiTokenSummary,
  type CreatedApiToken,
  createSessionClient,
  type EmailVerificationLink,
  type EmailVerificationResult,
  type NewApiToken,
  type PasskeySummary,
  type PasswordResetInput,
  type SessionActor,
  type SessionClient,
  type SessionClientOptions,
  type SessionImpersonation,
  type SessionPerson,
  type SessionTenant,
  type TwoFactorChallengeInput,
} from './session-client.ts'
export {
  createSequenceMatcher,
  documentHasModal,
  isPaletteChord,
  isTypingTarget,
  type SequenceMatcher,
  type ShortcutEventLike,
  shortcutBlocked,
} from './shortcuts.ts'
export {
  isPasswordConfirmationCancelled,
  needsPasswordConfirmation,
  PASSWORD_CONFIRMATION_REQUIRED_CODE,
  PasswordConfirmationCancelledError,
  withPasswordConfirmation,
} from './step-up.ts'
export type { ApiRecord, MutationOptions, ResourceApi } from './types.ts'
export {
  INTEGER_TYPES,
  InvalidJsonText,
  isEmptyValue,
  isIsoDate,
  itemFieldDescriptor,
  itemProperties,
  NUMERIC_TYPES,
  TEMPORAL_TYPES,
  validateArrayItems,
  validateField,
} from './validation.ts'
export {
  browserStorage,
  DEFAULT_VIEW_PREFS,
  type Density,
  loadViewPrefs,
  type PrefsStorage,
  parseViewPrefs,
  saveViewPrefs,
  type ViewPrefs,
} from './view-prefs.ts'
export {
  isUnsafeMethod,
  readCookie,
  XSRF_COOKIE,
  XSRF_HEADER,
  type XsrfOptions,
  xsrfHeaders,
} from './xsrf.ts'
