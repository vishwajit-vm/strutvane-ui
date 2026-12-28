/**
 * Optimistic state for boards and calendars (RFC-0037 §5.3): a move shows at once, and is later
 * confirmed with the server's row or rolled back exactly.
 *
 * Every function is pure and returns a new state, so a renderer can keep it in any store. A move
 * remembers only what it changed (the card's old lane, index and row, and the old rows of the
 * cards whose positions it shifted), so rolling one move back never undoes another move that was
 * confirmed in between. One move per card is in flight at a time: moving a card that is still
 * pending throws, and the renderer waits instead.
 *
 * A port of `@strutvane/resource-views/client`'s `state.ts` (ui can't import an add-on, decision
 * #144); its published test vectors run against it in `test/core/resource-views-vectors.test.ts`.
 *
 * @module
 */
import type { CardId, PositionUpdate } from './positions.ts'

/** A row as the list API returned it, with its id. */
export interface Card {
  readonly id: CardId
  readonly row: Readonly<Record<string, unknown>>
}

/** What a pending board move must restore on rollback. */
interface PendingBoardMove {
  readonly fromLane: string
  readonly fromIndex: number
  readonly row: Card['row']
  readonly shifted: readonly Card[]
}

/**
 * An empty record without a prototype. Lane values and ids are data (an enum may well hold
 * `constructor` or `__proto__`): on a plain `{}` such a key would hit the prototype instead of an
 * own entry.
 */
function record<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>
}

/** A board's cards per lane value, plus the moves still waiting for the server. */
export interface BoardState {
  readonly lanes: Readonly<Record<string, readonly Card[]>>
  readonly pending: Readonly<Record<string, PendingBoardMove>>
}

/**
 * A fresh board state.
 *
 * @example
 * const state = boardState({ lead: [card1], won: [] })
 */
export function boardState(lanes: Readonly<Record<string, readonly Card[]>>): BoardState {
  return { lanes, pending: {} }
}

/** Where a card is: its lane and index, or `undefined`. */
export function findCard(
  state: BoardState,
  id: CardId,
): { readonly lane: string; readonly index: number } | undefined {
  for (const [lane, cards] of Object.entries(state.lanes)) {
    const index = cards.findIndex((card) => String(card.id) === String(id))
    if (index >= 0) return { lane, index }
  }
  return undefined
}

/** Whether a move of `id` is waiting for the server. */
export function isPending(state: { readonly pending: object }, id: CardId): boolean {
  return Object.hasOwn(state.pending, String(id))
}

/** A move to show at once. */
export interface BoardMove {
  readonly id: CardId
  readonly toLane: string
  /** Index among the target lane's cards **without** the moving card. */
  readonly toIndex: number
  /** The enum column (the lane value is written to it). */
  readonly groupBy: string
  /** The position column, when the board has one. */
  readonly position?: string
  /** The planned positions (`planBoardMove`), the moving card's first. */
  readonly updates?: readonly PositionUpdate[]
}

function withRow(card: Card, patch: Readonly<Record<string, unknown>>): Card {
  return { id: card.id, row: { ...card.row, ...patch } }
}

/**
 * Show a move at once and remember how to undo it.
 *
 * @throws Error when the card is unknown or already has a move in flight
 *
 * @example
 * state = applyBoardMove(state, { id: 7, toLane: 'won', toIndex: 0, groupBy: 'stage' })
 */
export function applyBoardMove(state: BoardState, move: BoardMove): BoardState {
  const key = String(move.id)
  if (isPending(state, move.id)) throw new Error(`Card ${key} already has a move in flight.`)
  const from = findCard(state, move.id)
  if (from === undefined) throw new Error(`Card ${key} is not on the board.`)
  const lanes = record<Card[]>()
  for (const [lane, cards] of Object.entries(state.lanes)) lanes[lane] = [...cards]
  const source = lanes[from.lane] ?? []
  const [card] = source.splice(from.index, 1)
  if (card === undefined) throw new Error(`Card ${key} is not on the board.`)
  const target = Object.hasOwn(lanes, move.toLane) ? lanes[move.toLane] : undefined
  if (target === undefined) throw new Error(`"${move.toLane}" is not a lane of this board.`)
  const positionOf = new Map(
    (move.updates ?? []).map((update) => [String(update.id), update.position]),
  )
  const ownPosition = positionOf.get(key)
  const patch: Record<string, unknown> = { [move.groupBy]: move.toLane }
  if (move.position !== undefined && ownPosition !== undefined) patch[move.position] = ownPosition
  target.splice(Math.min(Math.max(move.toIndex, 0), target.length), 0, withRow(card, patch))
  const shifted: Card[] = []
  if (move.position !== undefined)
    for (const [index, other] of target.entries()) {
      const next = positionOf.get(String(other.id))
      if (next === undefined || String(other.id) === key) continue
      shifted.push(other)
      target[index] = withRow(other, { [move.position]: next })
    }
  return {
    lanes,
    pending: {
      ...state.pending,
      [key]: { fromLane: from.lane, fromIndex: from.index, row: card.row, shifted },
    },
  }
}

function withoutPending<T>(pending: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const rest = record<T>()
  for (const [other, value] of Object.entries(pending)) if (other !== key) rest[other] = value
  return rest
}

/**
 * The server accepted the move: forget how to undo it and, when given, show the server's row (it
 * may have normalised values).
 *
 * @example
 * state = confirmBoardMove(state, 7, response.data)
 */
export function confirmBoardMove(
  state: BoardState,
  id: CardId,
  serverRow?: Readonly<Record<string, unknown>>,
): BoardState {
  const key = String(id)
  const pending = withoutPending(state.pending, key)
  if (serverRow === undefined) return { lanes: state.lanes, pending }
  const at = findCard(state, id)
  if (at === undefined) return { lanes: state.lanes, pending }
  const lane = [...(Object.hasOwn(state.lanes, at.lane) ? (state.lanes[at.lane] ?? []) : [])]
  const card = lane[at.index]
  if (card !== undefined) lane[at.index] = withRow(card, serverRow)
  return { lanes: { ...state.lanes, [at.lane]: lane }, pending }
}

/**
 * The server refused the move: put the card back where it was, with its old row, and restore the
 * cards whose positions the move shifted. An unknown or settled move changes nothing.
 *
 * @example
 * state = rollbackBoardMove(state, 7)
 */
export function rollbackBoardMove(state: BoardState, id: CardId): BoardState {
  const key = String(id)
  const move = state.pending[key]
  if (move === undefined || !Object.hasOwn(state.pending, key)) return state
  const lanes = record<Card[]>()
  for (const [lane, cards] of Object.entries(state.lanes))
    lanes[lane] = cards
      .filter((card) => String(card.id) !== key)
      .map((card) => move.shifted.find((old) => String(old.id) === String(card.id)) ?? card)
  const source = lanes[move.fromLane]
  if (source !== undefined)
    source.splice(Math.min(move.fromIndex, source.length), 0, { id, row: move.row })
  return { lanes, pending: withoutPending(state.pending, key) }
}

/**
 * Take a card off the board (a `404`: it was removed, or the actor may no longer see it).
 *
 * @example
 * state = removeCard(state, 7)
 */
export function removeCard(state: BoardState, id: CardId): BoardState {
  const key = String(id)
  const lanes = record<readonly Card[]>()
  for (const [lane, cards] of Object.entries(state.lanes))
    lanes[lane] = cards.filter((card) => String(card.id) !== key)
  return { lanes, pending: withoutPending(state.pending, key) }
}

/** A calendar's events, plus the reschedules still waiting for the server (old rows). */
export interface CalendarState {
  readonly events: readonly Card[]
  readonly pending: Readonly<Record<string, Card['row']>>
}

/**
 * A fresh calendar state.
 *
 * @example
 * const state = calendarState(events)
 */
export function calendarState(events: readonly Card[]): CalendarState {
  return { events, pending: {} }
}

/**
 * Show a reschedule at once (`patch` holds the new start and end).
 *
 * @throws Error when the event is unknown or already has a reschedule in flight
 *
 * @example
 * state = applyReschedule(state, 3, { starts_at: '2026-12-02T09:00:00.000Z' })
 */
export function applyReschedule(
  state: CalendarState,
  id: CardId,
  patch: Readonly<Record<string, unknown>>,
): CalendarState {
  const key = String(id)
  if (isPending(state, id)) throw new Error(`Event ${key} already has a move in flight.`)
  const index = state.events.findIndex((event) => String(event.id) === key)
  const event = state.events[index]
  if (event === undefined) throw new Error(`Event ${key} is not on the calendar.`)
  const events = [...state.events]
  events[index] = withRow(event, patch)
  return { events, pending: { ...state.pending, [key]: event.row } }
}

/**
 * The server accepted the reschedule; show its row when given.
 *
 * @example
 * state = confirmReschedule(state, 3, response.data)
 */
export function confirmReschedule(
  state: CalendarState,
  id: CardId,
  serverRow?: Readonly<Record<string, unknown>>,
): CalendarState {
  const key = String(id)
  const pending = withoutPending(state.pending, key)
  if (serverRow === undefined) return { events: state.events, pending }
  return {
    events: state.events.map((event) =>
      String(event.id) === key ? withRow(event, serverRow) : event,
    ),
    pending,
  }
}

/**
 * The server refused the reschedule: restore the old row.
 *
 * @example
 * state = rollbackReschedule(state, 3)
 */
export function rollbackReschedule(state: CalendarState, id: CardId): CalendarState {
  const key = String(id)
  if (!Object.hasOwn(state.pending, key)) return state
  const row = state.pending[key]
  return {
    events: state.events.map((event) =>
      String(event.id) === key && row !== undefined ? { id: event.id, row } : event,
    ),
    pending: withoutPending(state.pending, key),
  }
}

/**
 * Take an event off the calendar (a `404`).
 *
 * @example
 * state = removeEvent(state, 3)
 */
export function removeEvent(state: CalendarState, id: CardId): CalendarState {
  const key = String(id)
  return {
    events: state.events.filter((event) => String(event.id) !== key),
    pending: withoutPending(state.pending, key),
  }
}
