/**
 * Planning the `position` values of a drop (hub RFC-0037 §5.2): which cards get which new position
 * so that the lane reads in the intended order, with as few updates as possible.
 *
 * Positions are spaced {@link POSITION_STEP} apart, so most drops are one update (the midpoint).
 * When there is no room between two neighbours, the cards after the drop point are shifted one by
 * one until a gap appears. A plan never needs a card it hasn't seen: when the shift (or a drop
 * after the last loaded card) would reach cards on a page not loaded yet, the plan asks for the
 * next page first, because those cards' positions decide whether there is room.
 *
 * Each update is a `PATCH` to another row through the resource's own API: it needs that row's own
 * `update` right, fires its model events and audit entries and bumps its `updated_at`. That is
 * why a plan has at most {@link MAX_PLAN_UPDATES} updates. There is no atomic bulk reorder in the
 * framework yet (RFC-0037 gap G1), so the renderer sends them one after another; on the first
 * failure it sends no more, makes **no compensating writes**, rolls its local state back and
 * reloads the lane from the server.
 *
 * A port of `@strutvane/resource-views/client`'s `positions.ts`, checked against its vectors.
 *
 * @module
 */
import type { PositionKind } from './screens.ts'

/** The gap new positions leave between neighbours. */
export const POSITION_STEP = 1024

/** The most updates one drop may need (RFC-0037 §5.2); past it the lane must be renumbered first. */
export const MAX_PLAN_UPDATES = 20

/** A row's identity, as its primary key arrives in JSON. */
export type CardId = string | number

/** A card in a lane, in display order, with its current position (`null` when it has none). */
export interface PlacedCard {
  readonly id: CardId
  readonly position: number | null
}

/** One position to write. */
export interface PositionUpdate {
  readonly id: CardId
  readonly position: number
}

/**
 * The result of planning a drop:
 * - `ok`: the updates to send, the moving card's first;
 * - `load-more`: the target lane must load its next page, then plan again;
 * - `too-crowded`: more than {@link MAX_PLAN_UPDATES} cards would move.
 */
export type MovePlan =
  | { readonly kind: 'ok'; readonly updates: readonly PositionUpdate[] }
  | { readonly kind: 'load-more' }
  | { readonly kind: 'too-crowded' }

/** What {@link planBoardMove} takes. */
export interface PlanInput {
  /** The target lane's loaded cards in display order, **without** the moving card. */
  readonly cards: readonly PlacedCard[]
  /** Where the card goes among `cards` (0 = top, `cards.length` = after the last). */
  readonly index: number
  readonly movingId: CardId
  readonly kind: PositionKind
  /** Whether every card of the lane is loaded (no further page). */
  readonly complete: boolean
}

/** A 32-bit signed column's range: `t.integer` in every engine the framework supports. */
const INT_MIN = -2_147_483_648
const INT_MAX = 2_147_483_647

function fits(value: number, kind: PositionKind): boolean {
  return kind === 'integer'
    ? Number.isSafeInteger(value) && value >= INT_MIN && value <= INT_MAX
    : Number.isFinite(value)
}

/** A position strictly between `low` and `high`, or `undefined` when there is no room. */
function between(low: number, high: number, kind: PositionKind): number | undefined {
  if (kind === 'integer') return high - low >= 2 ? low + Math.floor((high - low) / 2) : undefined
  const middle = low + (high - low) / 2
  return middle > low && middle < high && Number.isFinite(middle) ? middle : undefined
}

/**
 * The first position to try: the midpoint, one step past an edge, or one step in an empty lane.
 * `undefined` when there is no room (or a neighbour has no position).
 */
function direct(input: PlanInput): number | undefined {
  const before = input.cards[input.index - 1]
  const after = input.cards[input.index]
  if (before === undefined && after === undefined) return POSITION_STEP
  if (before === undefined) {
    if (after?.position == null) return undefined
    const value = after.position - POSITION_STEP
    return fits(value, input.kind) ? value : undefined
  }
  if (before.position === null) return undefined
  if (after === undefined) {
    const value = before.position + POSITION_STEP
    return fits(value, input.kind) ? value : undefined
  }
  return after.position === null ? undefined : between(before.position, after.position, input.kind)
}

/**
 * Plan the positions for dropping `movingId` at `index` of a lane.
 *
 * @throws RangeError when `index` is outside `0…cards.length`
 *
 * @example
 * planBoardMove({ cards: [{ id: 1, position: 1024 }, { id: 2, position: 2048 }], index: 1,
 *   movingId: 9, kind: 'integer', complete: true })
 * // { kind: 'ok', updates: [{ id: 9, position: 1536 }] }
 */
export function planBoardMove(input: PlanInput): MovePlan {
  const { cards, index, kind } = input
  if (!Number.isSafeInteger(index) || index < 0 || index > cards.length)
    throw new RangeError(`Drop index ${index} is outside 0…${cards.length}.`)
  // After the last loaded card of an incomplete lane, the true neighbour is on the next page.
  if (index === cards.length && !input.complete && cards.length > 0) return { kind: 'load-more' }
  const value = direct(input)
  if (value !== undefined) return { kind: 'ok', updates: [{ id: input.movingId, position: value }] }
  // No room: the moving card takes the slot after its predecessor and the cards after it shift.
  const before = cards[index - 1]
  let last: number
  if (before === undefined) {
    const first = cards[0]?.position
    last = first == null ? 0 : first - 1
    if (!fits(last, kind)) last = first ?? 0
  } else last = (before.position ?? 0) + 1
  if (before !== undefined && before.position === null) last = index
  if (!fits(last, kind)) return { kind: 'too-crowded' }
  const updates: PositionUpdate[] = [{ id: input.movingId, position: last }]
  let cursor = index
  while (cursor < cards.length) {
    const card = cards[cursor]
    if (card === undefined || (card.position !== null && card.position > last)) break
    last += 1
    if (!fits(last, kind) || updates.length >= MAX_PLAN_UPDATES) return { kind: 'too-crowded' }
    updates.push({ id: card.id, position: last })
    cursor += 1
  }
  // The shift ran past the loaded cards: unseen cards may sit at or below the last value.
  if (cursor === cards.length && cursor > index && !input.complete) return { kind: 'load-more' }
  return { kind: 'ok', updates }
}
