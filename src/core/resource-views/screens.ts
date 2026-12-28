/**
 * The `resource-board` and `resource-calendar` screen entries (hub RFC-0037 §4.3, type version 1),
 * which `@strutvane/resource-views` registers and this package draws.
 *
 * ui never imports that add-on (decision #144): these types restate the served wire shape, and the
 * parser checks every member the renderer uses, like the RFC-0016 types in `../screens.ts`. A
 * malformed entry is dropped with a warning; the manifest is never refused.
 *
 * What is checked here is the entry on its own (names, lists, ranges, plain text). Whether the
 * entry fits THIS actor's resource descriptor (the resource is listed, the fields are readable,
 * the lanes are enum values, a drag is allowed) is checked when the screen is drawn
 * (`entry.ts`, RFC-0037 §4.6), because the descriptor is per actor and may change.
 *
 * Lane labels are a `ScreenText` (`{ key, fallback }`) until the framework resolves them per
 * request (RFC-0037 gap G5); a plain string is accepted too, so a newer framework keeps working.
 *
 * @module
 */
import { bool, cleanText, drop, int, isRec, list, type Rec, rec, text } from '../screen-parse.ts'
import type { ScreenBase } from '../screens.ts'

/** The screen type of a board. */
export const BOARD_SCREEN_TYPE = 'resource-board'

/** The screen type of a calendar. */
export const CALENDAR_SCREEN_TYPE = 'resource-calendar'

/** The column kinds a position may have (both arrive as JSON numbers). */
export type PositionKind = 'integer' | 'double'

/** A calendar view. */
export type CalendarViewName = 'month' | 'week'

/** One lane: an enum value and its label. */
export interface BoardLane {
  readonly value: string
  /** The label text to show when the app's catalog has no translation of `labelKey`. */
  readonly label: string
  /** The catalog key of the label (`resource-views.view.<name>.lane.<value>`), when sent. */
  readonly labelKey?: string
}

/**
 * The members both types share: which resource, its key, and what a card or event shows.
 */
export type ResourceViewMembers = {
  /** The resource's `ResourceDescriptor.name` in the same manifest, e.g. `Deal`. */
  readonly resource: string
  /** The row member that identifies a card (the model's primary key). */
  readonly primaryKey: string
  /** The column shown as a card's or event's title. */
  readonly titleField: string
  /** More columns shown on a card (at most 6). */
  readonly cardFields: readonly string[]
  /** Rows per list request (1–100); clamped to the resource's own maximum page size. */
  readonly pageSize: number
  /** Whether the add-on found the written columns fillable (RFC-0037 §4.2). */
  readonly movable: boolean
}

/**
 * A `resource-board` v1 screen (RFC-0037 §4.3). A type alias, not an interface, so it fits the
 * framework's open `ScreenDescriptor` (a screen of a type the framework doesn't know yet).
 */
export type ResourceBoardScreen = ScreenBase &
  ResourceViewMembers & {
    readonly type: 'resource-board'
    readonly typeVersion: 1
    /** The enum column whose values are the lanes. */
    readonly groupBy: string
    /** The lanes, in order (1–20). */
    readonly lanes: readonly BoardLane[]
    /** The numeric column holding the order inside a lane, when there is one. */
    readonly position?: string
    /** Its kind, present exactly when `position` is. */
    readonly positionKind?: PositionKind
    /** The list API's `sort=` keys (`-` for descending), ending with a tie-breaker. */
    readonly sort: readonly string[]
  }

/** A `resource-calendar` v1 screen (RFC-0037 §4.3); a type alias for the same reason. */
export type ResourceCalendarScreen = ScreenBase &
  ResourceViewMembers & {
    readonly type: 'resource-calendar'
    readonly typeVersion: 1
    /** The `date` or `timestamp` column where an event starts. */
    readonly start: string
    /** The column where it ends (same kind), when there is one. */
    readonly end?: string
    /** With `end`: whether events without an end exist. */
    readonly endNullable?: boolean
    /** `true` for `date` columns: events are whole days and move by days only. */
    readonly allDay: boolean
    /** The views offered, the first being the default. */
    readonly views: readonly CalendarViewName[]
    /** 0 = Sunday, 1 = Monday. */
    readonly weekStartsOn: 0 | 1
    /** The week view's slot length in minutes. */
    readonly slotMinutes: 15 | 30 | 60
    /** Events per visible range (1–1000); past it the calendar says it shows only part. */
    readonly maxEvents: number
  }

/** A board or a calendar. */
export type ResourceViewScreen = ResourceBoardScreen | ResourceCalendarScreen

/** A model name, as `ResourceDescriptor.name` (`Deal`). */
const RESOURCE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
/** A field name (the filter builder's rule), at most 64 characters. */
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
/** Names that would reach `Object.prototype` if used as a key on a plain object. */
const FORBIDDEN: ReadonlySet<string> = new Set(['constructor', 'prototype', '__proto__'])
/** A catalog key: dotted, plain characters. */
const CATALOG_KEY = /^[a-z][a-z0-9_.-]{0,199}$/
/** Most lanes on a board (RFC-0037 §4.2). */
export const MAX_LANES = 20
/** Most extra fields on a card (RFC-0037 §4.1). */
export const MAX_CARD_FIELDS = 6
/** Longest lane value (RFC-0037 §4.2). */
export const MAX_LANE_VALUE = 64

/**
 * Whether `value` is a field name a view may use: a plain identifier of at most 64 characters, and
 * never a name that reaches the prototype chain.
 *
 * @example
 * isViewField('starts_at') // true
 * isViewField('constructor') // false
 */
export function isViewField(value: unknown): value is string {
  return typeof value === 'string' && FIELD_NAME.test(value) && !FORBIDDEN.has(value)
}

function fieldName(value: unknown, member: string): string {
  if (!isViewField(value)) drop(member, 'is not a field name')
  return value as string
}

function optField(value: unknown, member: string): string | undefined {
  return value === undefined ? undefined : fieldName(value, member)
}

/** Field names, unique, `min` to `max`. */
function fieldList(value: unknown, member: string, min: number, max: number): string[] {
  const names = list(value, member, min, max).map((v, i) => fieldName(v, `${member}[${i}]`))
  if (new Set(names).size !== names.length) drop(member, 'repeats a field')
  return names
}

/** The members both types share. */
function common(raw: Rec): ResourceViewMembers {
  const resource = raw['resource']
  if (typeof resource !== 'string' || !RESOURCE_NAME.test(resource) || FORBIDDEN.has(resource))
    drop('resource', 'is not a resource name')
  return {
    resource: resource as string,
    primaryKey: fieldName(raw['primaryKey'], 'primaryKey'),
    titleField: fieldName(raw['titleField'], 'titleField'),
    cardFields: fieldList(raw['cardFields'], 'cardFields', 0, MAX_CARD_FIELDS),
    pageSize: int(raw['pageSize'], 'pageSize', 1, 100),
    movable: bool(raw['movable'], 'movable'),
  }
}

/**
 * A lane label: a `ScreenText` (`{ key, fallback }`) or, once the framework resolves it per
 * request, a string. The fallback is plain text like every other label.
 */
function laneLabel(value: unknown, member: string): Pick<BoardLane, 'label' | 'labelKey'> {
  if (!isRec(value)) return { label: text(value, member, 80) }
  const key = value['key']
  if (typeof key !== 'string' || !CATALOG_KEY.test(key))
    drop(`${member}.key`, 'is not a catalog key')
  return { label: text(value['fallback'], `${member}.fallback`, 80), labelKey: key as string }
}

/**
 * A lane value is data the UI sends back as a filter and a write: it must be inert text, exactly
 * as it will be compared (no control or invisible characters, nothing to trim or collapse).
 */
function laneValue(value: unknown, member: string): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_LANE_VALUE ||
    cleanText(value, MAX_LANE_VALUE) !== value
  )
    drop(member, `is not plain text of 1 to ${MAX_LANE_VALUE} characters`)
  return value as string
}

/** A `sort=` key: a field name with an optional leading `-`. */
function sortKey(value: unknown, member: string): string {
  const name = typeof value === 'string' && value.startsWith('-') ? value.slice(1) : value
  fieldName(name, member)
  return value as string
}

/**
 * Read a `resource-board` entry's members; throws a `Drop` for anything malformed.
 *
 * @example
 * resourceBoard(rawEntry, base).lanes.map((l) => l.value) // ['lead', 'won']
 */
export function resourceBoard(raw: Rec, base: ScreenBase): ResourceBoardScreen {
  const members = common(raw)
  const groupBy = fieldName(raw['groupBy'], 'groupBy')
  const values = new Set<string>()
  const lanes = list(raw['lanes'], 'lanes', 1, MAX_LANES).map((value, index): BoardLane => {
    const at = `lanes[${index}]`
    const lane = rec(value, at)
    const laneText = laneValue(lane['value'], `${at}.value`)
    if (values.has(laneText)) drop(`${at}.value`, 'repeats another lane')
    values.add(laneText)
    return { value: laneText, ...laneLabel(lane['label'], `${at}.label`) }
  })
  const position = optField(raw['position'], 'position')
  const kind = raw['positionKind']
  if (position === undefined && kind !== undefined)
    drop('positionKind', 'is set, but the board has no position')
  if (position !== undefined && kind !== 'integer' && kind !== 'double')
    drop('positionKind', 'is not integer or double')
  if (position === groupBy) drop('position', 'is the same column as groupBy')
  const sort = list(raw['sort'], 'sort', 1, 5).map((v, i) => sortKey(v, `sort[${i}]`))
  return {
    ...base,
    ...members,
    type: 'resource-board',
    typeVersion: 1,
    groupBy,
    lanes,
    ...(position !== undefined ? { position, positionKind: kind as PositionKind } : {}),
    sort,
  }
}

/**
 * Read a `resource-calendar` entry's members; throws a `Drop` for anything malformed.
 *
 * @example
 * resourceCalendar(rawEntry, base).views // ['month', 'week']
 */
export function resourceCalendar(raw: Rec, base: ScreenBase): ResourceCalendarScreen {
  const members = common(raw)
  const start = fieldName(raw['start'], 'start')
  const end = optField(raw['end'], 'end')
  if (end === start) drop('end', 'is the same column as start')
  const nullable = raw['endNullable']
  if (nullable !== undefined && end === undefined)
    drop('endNullable', 'is set, but the calendar has no end')
  const views = list(raw['views'], 'views', 1, 2).map((v, i) => {
    if (v !== 'month' && v !== 'week') drop(`views[${i}]`, 'is not month or week')
    return v as CalendarViewName
  })
  if (new Set(views).size !== views.length) drop('views', 'repeats a view')
  const weekStartsOn = raw['weekStartsOn']
  if (weekStartsOn !== 0 && weekStartsOn !== 1) drop('weekStartsOn', 'is not 0 or 1')
  const slotMinutes = raw['slotMinutes']
  if (slotMinutes !== 15 && slotMinutes !== 30 && slotMinutes !== 60)
    drop('slotMinutes', 'is not 15, 30 or 60')
  return {
    ...base,
    ...members,
    type: 'resource-calendar',
    typeVersion: 1,
    start,
    ...(end !== undefined
      ? { end, ...(nullable !== undefined ? { endNullable: bool(nullable, 'endNullable') } : {}) }
      : {}),
    allDay: bool(raw['allDay'], 'allDay'),
    views,
    weekStartsOn: weekStartsOn as 0 | 1,
    slotMinutes: slotMinutes as 15 | 30 | 60,
    maxEvents: int(raw['maxEvents'], 'maxEvents', 1, 1000),
  }
}
