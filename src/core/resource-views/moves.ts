/**
 * Moves: their bodies, the one function that sends them, and what the renderer does with the
 * server's answer (hub RFC-0037 §4.6, §5.2, §5.3).
 *
 * `resource-board` and `resource-calendar` are the first screen types that write. For them only
 * (RFC-0037 §4.6, an amendment to RFC-0016):
 * - a write is a `PATCH` to the `update` route of the resource named by the entry, resolved from
 *   **that resource's descriptor** in the manifest (its `path`), never from a path in the entry;
 * - the body holds **only** the entry's `groupBy` / `position` (board) or `start` / `end`
 *   (calendar) columns. {@link assertMoveBody} refuses anything else, and {@link sendMove}, the
 *   only place a move leaves the browser, runs it on every request, so a drag can never become a
 *   wider update (mass assignment through a drag);
 * - the request goes through the app's `ResourceApi`, so it carries the CSRF header and an
 *   idempotency key like every other ui write.
 *
 * The server stays the authority: its `fillable`, form request and policy decide every request.
 *
 * The body builders and outcome rules are a port of `@strutvane/resource-views/client`'s
 * `moves.ts`, checked against its test vectors.
 *
 * @module
 */
import type { ResourceDescriptor } from '@strutvane/framework/contracts'
import { cleanText } from '../screen-parse.ts'
import type { ApiRecord, ResourceApi } from '../types.ts'
import type { ResourceBoardScreen, ResourceCalendarScreen } from './screens.ts'

/** A JSON body of a move. */
export type MoveBody = Readonly<Record<string, string | number | null>>

/** The members that decide which columns a move may write. */
export type MoveView =
  | Pick<ResourceBoardScreen, 'type' | 'groupBy' | 'position'>
  | Pick<ResourceCalendarScreen, 'type' | 'start' | 'end'>

/**
 * The columns a move of this view may write.
 *
 * @example
 * moveColumns(board) // Set { 'stage', 'position' }
 */
export function moveColumns(view: MoveView): ReadonlySet<string> {
  if (view.type === 'resource-board')
    return new Set(view.position === undefined ? [view.groupBy] : [view.groupBy, view.position])
  return new Set(view.end === undefined ? [view.start] : [view.start, view.end])
}

/** Thrown when a move body would write something the view doesn't own. */
export class MoveBodyError extends RangeError {
  override readonly name = 'MoveBodyError'
}

/**
 * Throw when `body` writes anything but the view's own columns, writes nothing at all, or holds a
 * value that is not a string, a finite number or `null`.
 *
 * @throws MoveBodyError naming the refused column
 *
 * @example
 * assertMoveBody(board, { stage: 'won', owner_id: 1 }) // throws: owner_id
 */
export function assertMoveBody(view: MoveView, body: object): void {
  const allowed = moveColumns(view)
  // Own keys only, including symbols and non-enumerable ones: nothing can hide from the check.
  const keys = Reflect.ownKeys(body)
  if (keys.length === 0) throw new MoveBodyError('A move must change at least one column.')
  for (const key of keys) {
    if (typeof key !== 'string' || !allowed.has(key))
      throw new MoveBodyError(
        `A move may not write "${String(key)}"; only ${[...allowed].join(', ')}.`,
      )
    const value: unknown = Reflect.get(body, key)
    if (
      value !== null &&
      typeof value !== 'string' &&
      !(typeof value === 'number' && Number.isFinite(value))
    )
      throw new MoveBodyError(`"${key}" must be text, a number or empty.`)
  }
}

/**
 * The body of a board move: the new lane and/or position.
 *
 * @throws RangeError for a lane the board doesn't have, a position on a board without one, or a
 *   position that isn't a finite number (a whole number for an integer column)
 *
 * @example
 * boardMoveBody(board, { lane: 'won', position: 1536 }) // { stage: 'won', position: 1536 }
 */
export function boardMoveBody(
  board: Pick<ResourceBoardScreen, 'type' | 'groupBy' | 'position' | 'positionKind' | 'lanes'>,
  move: { readonly lane?: string; readonly position?: number },
): MoveBody {
  const body: Record<string, string | number> = {}
  if (move.lane !== undefined) {
    if (!board.lanes.some((lane) => lane.value === move.lane))
      throw new RangeError(`"${move.lane}" is not a lane of this board.`)
    body[board.groupBy] = move.lane
  }
  if (move.position !== undefined) {
    if (board.position === undefined) throw new RangeError('This board has no position column.')
    const whole = board.positionKind === 'integer'
    if (!Number.isFinite(move.position) || (whole && !Number.isSafeInteger(move.position)))
      throw new RangeError(`Position ${move.position} is not a valid ${board.positionKind} value.`)
    body[board.position] = move.position
  }
  assertMoveBody(board, body)
  return body
}

/** `YYYY-MM-DD` */
const DATE = /^\d{4}-\d{2}-\d{2}$/
/** An ISO 8601 instant in UTC, as `Date#toISOString()` writes it. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/

/**
 * The body of a calendar move: the new start and, with an end column, the new end.
 *
 * @throws RangeError for a value in the wrong format for the column, or an end on a calendar
 *   without one
 *
 * @example
 * calendarMoveBody(calendar, { start: '2026-12-02T09:00:00.000Z', end: '2026-12-02T10:00:00.000Z' })
 */
export function calendarMoveBody(
  calendar: Pick<ResourceCalendarScreen, 'type' | 'start' | 'end' | 'endNullable' | 'allDay'>,
  move: { readonly start: string; readonly end?: string | null },
): MoveBody {
  const format = calendar.allDay ? DATE : INSTANT
  const check = (value: string, column: string): void => {
    if (!format.test(value) || Number.isNaN(Date.parse(value)))
      throw new RangeError(
        `${column} must be ${calendar.allDay ? 'a date (YYYY-MM-DD)' : 'an ISO 8601 UTC time'}; got ${JSON.stringify(value)}.`,
      )
  }
  check(move.start, calendar.start)
  const body: Record<string, string | null> = { [calendar.start]: move.start }
  if (move.end !== undefined) {
    if (calendar.end === undefined) throw new RangeError('This calendar has no end column.')
    if (move.end === null) {
      if (calendar.endNullable !== true) throw new RangeError(`${calendar.end} can't be empty.`)
    } else check(move.end, calendar.end)
    body[calendar.end] = move.end
  }
  assertMoveBody(calendar, body)
  return body
}

/** What {@link sendMove} needs. */
export interface SendMoveInput {
  readonly api: ResourceApi
  /** The descriptor of the entry's resource, from this actor's manifest (never the entry). */
  readonly resource: Pick<ResourceDescriptor, 'path'>
  readonly view: MoveView
  /** The row's key as the API's update route expects it (its id, or its route key). */
  readonly key: string
  readonly body: MoveBody
  /** One key per user action, reused if that same action is sent again. */
  readonly idempotencyKey?: string
  readonly signal?: AbortSignal
}

/**
 * Send one move: `PATCH {api}/{resource.path}/{key}` with the body, through the app's
 * `ResourceApi` (CSRF header, idempotency key). The body is copied key by key into a fresh
 * object (each value read once) and that copy is checked with {@link assertMoveBody} here, on
 * every request, so nothing but the view's own columns is ever sent, whatever the caller built.
 *
 * @throws MoveBodyError before any request when the body writes anything else
 * @throws the `ResourceApi`'s `ApiProblemError` when the server refuses
 *
 * @example
 * await sendMove({ api, resource, view: board, key: '12', body: { stage: 'won', position: 3072 } })
 */
export function sendMove(input: SendMoveInput): Promise<ApiRecord> {
  // Read every value exactly once into a fresh, prototype-free object, then check THAT copy: a
  // getter or a proxy can't answer the check with one value and the request with another.
  const body = Object.create(null) as Record<string, string | number | null>
  for (const key of Reflect.ownKeys(input.body)) {
    if (typeof key !== 'string') throw new MoveBodyError('A move may not write a symbol key.')
    body[key] = Reflect.get(input.body, key) as string | number | null
  }
  assertMoveBody(input.view, body)
  return input.api.update(
    input.resource.path,
    input.key,
    { ...body },
    {
      ...(input.idempotencyKey !== undefined ? { idempotencyKey: input.idempotencyKey } : {}),
      ...(input.signal !== undefined ? { signal: input.signal } : {}),
    },
  )
}

/**
 * What a renderer does after the server answered a move:
 * - `confirm` (2xx): show the server's row;
 * - `reauth` (401): roll back, let the app's sign-in flow take over;
 * - `reject` (403, 422 and other 4xx): roll back, show the problem's reason;
 * - `gone` (404, 410): remove the card and reload its lane;
 * - `stale` (409, 412): roll back and reload;
 * - `throttled` (429): roll back; offer to try again only after `Retry-After`;
 * - `retry` (network failure, 5xx): roll back and offer to try again.
 */
export type MoveOutcome = 'confirm' | 'reauth' | 'reject' | 'gone' | 'stale' | 'throttled' | 'retry'

/**
 * The outcome for an HTTP status, or `'network'` when no response arrived (`0` counts as that).
 *
 * @example
 * moveOutcome(422) // 'reject'
 */
export function moveOutcome(status: number | 'network'): MoveOutcome {
  if (status === 'network' || status === 0) return 'retry'
  if (status >= 200 && status < 300) return 'confirm'
  if (status === 401) return 'reauth'
  if (status === 404 || status === 410) return 'gone'
  if (status === 409 || status === 412) return 'stale'
  if (status === 429) return 'throttled'
  if (status >= 500) return 'retry'
  return 'reject'
}

/** The wait when a 429 carries no usable `Retry-After`, in seconds. */
export const DEFAULT_RETRY_AFTER_SECONDS = 5

/** The longest wait honoured, in seconds: a larger value is capped, so the retry stays reachable. */
export const MAX_RETRY_AFTER_SECONDS = 3600

/**
 * How many seconds to wait before offering a retry after a 429, from its `Retry-After` header
 * (RFC 9110 §10.2.3): seconds or an HTTP date. Missing or unreadable → 5; `0` or a past date → 1
 * (never an instant retry button); longer than an hour → capped.
 *
 * @example
 * retryAfterSeconds('30') // 30
 */
export function retryAfterSeconds(
  header: string | null | undefined,
  now: number = Date.now(),
): number {
  const value = header?.trim() ?? ''
  let seconds: number
  if (/^\d{1,10}$/.test(value)) seconds = Number(value)
  else {
    const at = /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)
      ? Date.parse(value)
      : Number.NaN
    if (Number.isNaN(at)) return DEFAULT_RETRY_AFTER_SECONDS
    seconds = Math.max(0, Math.ceil((at - now) / 1000))
  }
  return Math.min(Math.max(seconds, 1), MAX_RETRY_AFTER_SECONDS)
}

/** Longest reason shown for a refused move, in characters. */
export const MAX_REASON_LENGTH = 300

/**
 * The reason to show for a refused move, from an RFC 9457 problem body: its first issue's message,
 * else its `detail`, else its `title`, as plain text (control and bidirectional characters
 * removed, capped), because it goes into a live region. `null` when there is no usable text.
 *
 * @example
 * problemReason({ title: 'Invalid', issues: [{ message: 'Stage is not allowed.' }] }) // 'Stage is not allowed.'
 */
export function problemReason(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null
  const issues: unknown = Reflect.get(body, 'issues')
  const first: unknown = Array.isArray(issues) ? issues[0] : undefined
  const candidates: unknown[] = [
    typeof first === 'object' && first !== null ? Reflect.get(first, 'message') : undefined,
    Reflect.get(body, 'detail'),
    Reflect.get(body, 'title'),
  ]
  for (const candidate of candidates) {
    const clean = cleanText(candidate, MAX_REASON_LENGTH)
    if (clean !== undefined) return clean
  }
  return null
}
