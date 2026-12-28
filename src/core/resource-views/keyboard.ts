/**
 * Keyboard drag and drop (RFC-0037 §5.4, WCAG 2.2 SC 2.1.1 and 4.1.3) as two small state machines,
 * one for boards and one for calendars. A renderer feeds each key press of the focused card or
 * event to them, applies the effect (lift, drop, cancel) and puts the announcement in a polite live
 * region with the catalog key `resource-views.client.<announce>`.
 *
 * - Space or Enter **lifts** the focused item;
 * - arrows move the target: Left/Right change the lane (board) or day (calendar); Up/Down change
 *   the position (board), the week (month view) or the slot (week view); Home/End jump to the
 *   first or last position of the lane;
 * - Space or Enter **drops** (a drop where it started is a cancel);
 * - Escape or Tab **cancels**, and the item stays where it was, with focus on it.
 *
 * Keys are `KeyboardEvent.key` values. A key the machine doesn't use returns `handled: false`, so
 * the renderer lets the browser have it.
 *
 * A port of `@strutvane/resource-views/client`'s `keyboard.ts` (ui can't import an add-on, decision
 * #144); its published test vectors run against it in `test/core/resource-views-vectors.test.ts`.
 *
 * @module
 */

import type { CardId } from './positions.ts'
import type { CalendarViewName } from './screens.ts'

/** A slot on a board: lane index and position inside it. */
export interface BoardSlot {
  readonly lane: number
  readonly index: number
}

/** Idle, or carrying a card from `from` towards `over`. */
export type BoardDragState =
  | { readonly mode: 'idle' }
  | {
      readonly mode: 'lifted'
      readonly id: CardId
      readonly from: BoardSlot
      readonly over: BoardSlot
    }

/** The idle state. */
export const IDLE: { readonly mode: 'idle' } = Object.freeze({ mode: 'idle' })

/** What a key did. `announce` names a `resource-views.client.*` message. */
export interface BoardKeyResult {
  readonly state: BoardDragState
  readonly handled: boolean
  readonly effect?:
    | { readonly kind: 'lift'; readonly id: CardId }
    | { readonly kind: 'drop'; readonly id: CardId; readonly lane: number; readonly index: number }
    | { readonly kind: 'cancel'; readonly id: CardId }
  readonly announce?: 'lifted' | 'over' | 'dropped' | 'cancelled'
}

const LIFT_KEYS: ReadonlySet<string> = new Set([' ', 'Enter', 'Spacebar'])

/**
 * The last index a card may take in `lane`: in its own lane the card is removed first, so there
 * is one slot fewer.
 */
function lastIndex(counts: readonly number[], lane: number, from: BoardSlot): number {
  const count = counts[lane] ?? 0
  return lane === from.lane ? Math.max(count - 1, 0) : count
}

/**
 * Feed one key to the board machine.
 *
 * @param focused the focused card and its slot (only read while idle)
 * @param counts the number of cards in each lane, the lifted card included in its own lane
 *
 * @example
 * let result = boardKey(IDLE, ' ', { id: 7, lane: 0, index: 2 }, [3, 0])  // lift
 * result = boardKey(result.state, 'ArrowRight', { id: 7, lane: 0, index: 2 }, [3, 0])  // over lane 1
 * result = boardKey(result.state, 'Enter', { id: 7, lane: 0, index: 2 }, [3, 0])  // drop at lane 1, index 0
 */
export function boardKey(
  state: BoardDragState,
  key: string,
  focused: { readonly id: CardId } & BoardSlot,
  counts: readonly number[],
): BoardKeyResult {
  if (state.mode === 'idle') {
    if (!LIFT_KEYS.has(key)) return { state, handled: false }
    const from = { lane: focused.lane, index: focused.index }
    return {
      state: { mode: 'lifted', id: focused.id, from, over: from },
      handled: true,
      effect: { kind: 'lift', id: focused.id },
      announce: 'lifted',
    }
  }
  const { from, over, id } = state
  if (key === 'Escape' || key === 'Tab')
    return {
      state: IDLE,
      handled: key === 'Escape',
      effect: { kind: 'cancel', id },
      announce: 'cancelled',
    }
  if (LIFT_KEYS.has(key)) {
    if (over.lane === from.lane && over.index === from.index)
      return { state: IDLE, handled: true, effect: { kind: 'cancel', id }, announce: 'cancelled' }
    return {
      state: IDLE,
      handled: true,
      effect: { kind: 'drop', id, lane: over.lane, index: over.index },
      announce: 'dropped',
    }
  }
  const lanes = counts.length
  let next: BoardSlot
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowRight': {
      const lane = Math.min(Math.max(over.lane + (key === 'ArrowLeft' ? -1 : 1), 0), lanes - 1)
      next = { lane, index: Math.min(over.index, lastIndex(counts, lane, from)) }
      break
    }
    case 'ArrowUp':
      next = { lane: over.lane, index: Math.max(over.index - 1, 0) }
      break
    case 'ArrowDown':
      next = {
        lane: over.lane,
        index: Math.min(over.index + 1, lastIndex(counts, over.lane, from)),
      }
      break
    case 'Home':
      next = { lane: over.lane, index: 0 }
      break
    case 'End':
      next = { lane: over.lane, index: lastIndex(counts, over.lane, from) }
      break
    default:
      return { state, handled: false }
  }
  return { state: { mode: 'lifted', id, from, over: next }, handled: true, announce: 'over' }
}

/** Idle, or carrying an event by an offset of whole days and slots. */
export type EventDragState =
  | { readonly mode: 'idle' }
  | { readonly mode: 'lifted'; readonly id: CardId; readonly days: number; readonly slots: number }

/** What a key did to an event. `announce` names a `resource-views.client.event_*` message. */
export interface EventKeyResult {
  readonly state: EventDragState
  readonly handled: boolean
  readonly effect?:
    | { readonly kind: 'lift'; readonly id: CardId }
    | { readonly kind: 'drop'; readonly id: CardId; readonly days: number; readonly slots: number }
    | { readonly kind: 'cancel'; readonly id: CardId }
  readonly announce?: 'event_lifted' | 'event_over' | 'event_dropped' | 'event_cancelled'
}

/** How far an event may be carried by keyboard in one go (a year), so offsets stay bounded. */
const MAX_DAYS = 366

/**
 * Feed one key to the calendar machine. In the month view Up/Down move by a week; in the week view
 * they move by one slot, except for all-day events (date columns), which move by days only.
 *
 * @example
 * let result = calendarKey({ mode: 'idle' }, 'Enter', 3, { view: 'week', allDay: false })
 * result = calendarKey(result.state, 'ArrowDown', 3, { view: 'week', allDay: false }) // one slot later
 */
export function calendarKey(
  state: EventDragState,
  key: string,
  focusedId: CardId,
  options: { readonly view: CalendarViewName; readonly allDay: boolean },
): EventKeyResult {
  if (state.mode === 'idle') {
    if (!LIFT_KEYS.has(key)) return { state, handled: false }
    return {
      state: { mode: 'lifted', id: focusedId, days: 0, slots: 0 },
      handled: true,
      effect: { kind: 'lift', id: focusedId },
      announce: 'event_lifted',
    }
  }
  const { id } = state
  if (key === 'Escape' || key === 'Tab')
    return {
      state: IDLE,
      handled: key === 'Escape',
      effect: { kind: 'cancel', id },
      announce: 'event_cancelled',
    }
  if (LIFT_KEYS.has(key)) {
    if (state.days === 0 && state.slots === 0)
      return {
        state: IDLE,
        handled: true,
        effect: { kind: 'cancel', id },
        announce: 'event_cancelled',
      }
    return {
      state: IDLE,
      handled: true,
      effect: { kind: 'drop', id, days: state.days, slots: state.slots },
      announce: 'event_dropped',
    }
  }
  let { days, slots } = state
  const vertical = options.view === 'month' ? 'week' : options.allDay ? 'none' : 'slot'
  switch (key) {
    case 'ArrowLeft':
      days -= 1
      break
    case 'ArrowRight':
      days += 1
      break
    case 'ArrowUp':
    case 'ArrowDown': {
      const step = key === 'ArrowUp' ? -1 : 1
      if (vertical === 'week') days += 7 * step
      else if (vertical === 'slot') slots += step
      else return { state, handled: false }
      break
    }
    default:
      return { state, handled: false }
  }
  days = Math.min(Math.max(days, -MAX_DAYS), MAX_DAYS)
  slots = Math.min(Math.max(slots, -96 * 7), 96 * 7)
  return { state: { mode: 'lifted', id, days, slots }, handled: true, announce: 'event_over' }
}
