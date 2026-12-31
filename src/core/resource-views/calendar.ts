/**
 * Calendar arithmetic (RFC-0037 §5.1, §5.2, §5.5): month and week grids, the filter values of a
 * visible range, which days an event covers, and where a dragged event lands.
 *
 * Days are `YYYY-MM-DD` strings, computed on UTC dates so no local time zone can shift them. Times
 * of `timestamp` columns are shown in a chosen IANA time zone (`Intl`, no dependency): a month
 * drag moves an event by whole days **keeping its wall-clock time** in that zone (correct across a
 * DST change), a week-view drag moves it by whole slots, and the duration never changes. `date`
 * columns move by whole days only.
 *
 * A port of `@strutvane/resource-views/client`'s `calendar.ts` (ui can't import an add-on, decision
 * #144); its published test vectors run against it in `test/core/resource-views-vectors.test.ts`.
 *
 * @module
 */

import type { CalendarRange } from './query.ts'
import type { ResourceCalendarScreen } from './screens.ts'

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DAY_MS = 86_400_000
const MINUTE_MS = 60_000

/** The UTC midnight of a `YYYY-MM-DD` day; throws on anything else. */
function dayMs(date: string): number {
  const match = DATE.exec(date)
  if (match === null) throw new RangeError(`"${date}" is not a date (YYYY-MM-DD).`)
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const ms = Date.UTC(year, month - 1, day)
  const back = new Date(ms)
  if (
    back.getUTCFullYear() !== year ||
    back.getUTCMonth() !== month - 1 ||
    back.getUTCDate() !== day
  )
    throw new RangeError(`"${date}" is not a calendar date.`)
  return ms
}

function toDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * `date` plus `days` (negative goes back).
 *
 * @example
 * addDays('2026-12-31', 1) // '2027-01-01'
 */
export function addDays(date: string, days: number): string {
  if (!Number.isSafeInteger(days)) throw new RangeError(`${days} is not a whole number of days.`)
  return toDate(dayMs(date) + days * DAY_MS)
}

/**
 * The weekday of a day: 0 = Sunday … 6 = Saturday.
 *
 * @example
 * dayOfWeek('2026-12-28') // 1 (a Monday)
 */
export function dayOfWeek(date: string): number {
  return new Date(dayMs(date)).getUTCDay()
}

/**
 * The first day of the week that contains `date`.
 *
 * @example
 * startOfWeek('2026-12-31', 1) // '2026-12-28'
 */
export function startOfWeek(date: string, weekStartsOn: 0 | 1): string {
  return addDays(date, -((dayOfWeek(date) - weekStartsOn + 7) % 7))
}

/**
 * The seven days of the week that contains `date`.
 *
 * @example
 * weekDays('2026-12-31', 1)[0] // '2026-12-28'
 */
export function weekDays(date: string, weekStartsOn: 0 | 1): string[] {
  const first = startOfWeek(date, weekStartsOn)
  return Array.from({ length: 7 }, (_, index) => addDays(first, index))
}

/**
 * The month grid: whole weeks covering the month (4 to 6 rows of 7 days), starting on
 * `weekStartsOn`. Days outside the month fill the first and last rows.
 *
 * @example
 * monthGrid(2026, 2, 0).length // 4: February 2026 starts on a Sunday and has 28 days
 */
export function monthGrid(year: number, month: number, weekStartsOn: 0 | 1): string[][] {
  if (
    !Number.isSafeInteger(year) ||
    year < 1 ||
    year > 9999 ||
    !Number.isSafeInteger(month) ||
    month < 1 ||
    month > 12
  )
    throw new RangeError(`${year}-${month} is not a month.`)
  const first = toDate(Date.UTC(year, month - 1, 1))
  const last = toDate(Date.UTC(year, month, 0))
  const weeks: string[][] = []
  let cursor = startOfWeek(first, weekStartsOn)
  while (cursor <= last) {
    weeks.push(Array.from({ length: 7 }, (_, index) => addDays(cursor, index)))
    cursor = addDays(cursor, 7)
  }
  return weeks
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    formatters.set(timeZone, formatter)
  }
  return formatter
}

/**
 * The wall-clock day and minute of the day of an instant in `timeZone`.
 *
 * @throws RangeError for an unknown time zone
 *
 * @example
 * zonedParts(Date.parse('2026-12-28T23:30:00Z'), 'Asia/Kolkata') // { date: '2026-12-29', minutes: 300 }
 */
export function zonedParts(
  ms: number,
  timeZone: string,
): { readonly date: string; readonly minutes: number } {
  const parts: Record<string, string> = {}
  for (const part of formatterFor(timeZone).formatToParts(new Date(ms)))
    parts[part.type] = part.value
  const date = `${parts['year']}-${parts['month']}-${parts['day']}`
  return { date, minutes: Number(parts['hour']) * 60 + Number(parts['minute']) }
}

/** The zone's offset from UTC at an instant, in milliseconds (whole minutes). */
function offsetAt(ms: number, timeZone: string): number {
  const { date, minutes } = zonedParts(ms, timeZone)
  const floored = Math.floor(ms / MINUTE_MS) * MINUTE_MS
  return dayMs(date) + minutes * MINUTE_MS - floored
}

/**
 * The instant of a wall-clock day and minute in `timeZone`. A time skipped by a DST change
 * resolves to the instant the clock shows just after the gap.
 *
 * @example
 * new Date(zonedToUtc('2026-12-29', 300, 'Asia/Kolkata')).toISOString() // '2026-12-28T23:30:00.000Z'
 */
export function zonedToUtc(date: string, minutes: number, timeZone: string): number {
  const guess = dayMs(date) + minutes * MINUTE_MS
  const first = guess - offsetAt(guess, timeZone)
  const second = guess - offsetAt(first, timeZone)
  return second
}

/**
 * The filter values of a visible range `[fromDate, toDate)` for the calendar's column kind:
 * dates as they are, timestamps as the UTC instants of local midnight in `timeZone`.
 *
 * @example
 * rangeFilterValues(calendar, '2026-12-01', '2027-01-01', 'UTC') // { from: '2026-12-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' }
 */
export function rangeFilterValues(
  calendar: Pick<ResourceCalendarScreen, 'allDay'>,
  fromDate: string,
  toDate: string,
  timeZone: string,
): CalendarRange {
  if (dayMs(fromDate) >= dayMs(toDate)) throw new RangeError('The range must end after it starts.')
  if (calendar.allDay) return { from: fromDate, to: toDate }
  const instant = (date: string): string => new Date(zonedToUtc(date, 0, timeZone)).toISOString()
  return { from: instant(fromDate), to: instant(toDate) }
}

/** An event's start and end as the list API returned them. */
export interface EventTimes {
  readonly start: string
  readonly end?: string | null
}

/**
 * The first and last day an event covers, in `timeZone`. An end exactly at midnight doesn't
 * cover that day (a 09:00–00:00 event is one day). A `date` end is inclusive.
 *
 * @example
 * eventDays({ allDay: true }, { start: '2026-12-01', end: '2026-12-03' }, 'UTC') // { first: '2026-12-01', last: '2026-12-03' }
 */
export function eventDays(
  calendar: Pick<ResourceCalendarScreen, 'allDay'>,
  event: EventTimes,
  timeZone: string,
): { readonly first: string; readonly last: string } {
  if (calendar.allDay) {
    dayMs(event.start)
    const last = event.end == null || event.end < event.start ? event.start : event.end
    dayMs(last)
    return { first: event.start, last }
  }
  const startMs = parseInstant(event.start)
  const first = zonedParts(startMs, timeZone).date
  if (event.end == null) return { first, last: first }
  const endMs = parseInstant(event.end)
  if (endMs <= startMs) return { first, last: first }
  const end = zonedParts(endMs, timeZone)
  const last = end.minutes === 0 ? addDays(end.date, -1) : end.date
  if (last < first) return { first, last: first }
  return { first, last }
}

function parseInstant(value: string): number {
  const ms = Date.parse(value)
  if (Number.isNaN(ms)) throw new RangeError(`"${value}" is not a time.`)
  return ms
}

/**
 * Where an event lands after being carried `days` days and `slots` slots, with its duration kept.
 * Returns the values to send (`calendarMoveBody`): dates for `date` columns, ISO 8601 UTC for
 * timestamps. `end` is present exactly when the event has one.
 *
 * @example
 * reschedule({ allDay: false, slotMinutes: 30 }, { start: '2026-12-01T09:00:00.000Z', end: '2026-12-01T10:00:00.000Z' },
 *   { days: 1, slots: 2 }, 'UTC') // { start: '2026-12-02T10:00:00.000Z', end: '2026-12-02T11:00:00.000Z' }
 */
export function reschedule(
  calendar: Pick<ResourceCalendarScreen, 'allDay' | 'slotMinutes'>,
  event: EventTimes,
  move: { readonly days: number; readonly slots: number },
  timeZone: string,
): { readonly start: string; readonly end?: string } {
  if (!Number.isSafeInteger(move.days) || !Number.isSafeInteger(move.slots))
    throw new RangeError('A move is a whole number of days and slots.')
  if (calendar.allDay) {
    const start = addDays(event.start, move.days)
    return event.end == null ? { start } : { start, end: addDays(event.end, move.days) }
  }
  const startMs = parseInstant(event.start)
  const local = zonedParts(startMs, timeZone)
  const seconds = startMs - Math.floor(startMs / MINUTE_MS) * MINUTE_MS
  const moved =
    (move.days === 0
      ? startMs
      : zonedToUtc(addDays(local.date, move.days), local.minutes, timeZone) + seconds) +
    move.slots * calendar.slotMinutes * MINUTE_MS
  const start = new Date(moved).toISOString()
  if (event.end == null) return { start }
  const duration = parseInstant(event.end) - startMs
  return { start, end: new Date(moved + duration).toISOString() }
}
