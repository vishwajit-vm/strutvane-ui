// The JSON test vectors `@strutvane/resource-views/client` publishes for renderers (hub RFC-0037
// §1): ui can't import that add-on (decision #144), so it re-implements the behaviour and runs the
// add-on's cases here, so the two implementations can't drift.
//
// `test/fixtures/resource-views-client-vectors.json` is a verbatim copy of `vectors/client.json`
// from vishwajit-vm/strutvane-resource-views, branch `feat/resource-views-0.1` at 2dc18bb (the
// file last changed in 4f69930). When the add-on changes its vectors, copy the file again: a
// failing case here is a real behaviour difference to fix in ui (or to raise with the add-on).
import { describe, expect, it } from 'vitest'
import { monthGrid, rangeFilterValues, reschedule } from '../../src/core/resource-views/calendar.ts'
import {
  assertMoveBody,
  moveOutcome,
  retryAfterSeconds,
} from '../../src/core/resource-views/moves.ts'
import {
  MAX_PLAN_UPDATES,
  type MovePlan,
  type PlanInput,
  planBoardMove,
} from '../../src/core/resource-views/positions.ts'
import { laneQuery, rangeQueries } from '../../src/core/resource-views/query.ts'
import type {
  ResourceBoardScreen,
  ResourceCalendarScreen,
} from '../../src/core/resource-views/screens.ts'
import { parseManifestScreens } from '../../src/core/screens.ts'
import vectors from '../fixtures/resource-views-client-vectors.json' with { type: 'json' }

/** The vectors' members as a served entry: common members plus the type's own. */
function entry(type: string, members: object, id: string): Record<string, unknown> {
  return { id, type, typeVersion: 1, path: `/views/${id}`, title: id, ...members }
}

/** Run the vectors' members through ui's own parser: the reference entry must be accepted as is. */
function parsed(): { board: ResourceBoardScreen; calendar: ResourceCalendarScreen } {
  const warnings: string[] = []
  const { screens = [] } = parseManifestScreens(
    {
      screensVersion: 1,
      screens: [
        entry('resource-board', vectors.board, 'pipeline'),
        entry('resource-calendar', vectors.calendar, 'visits'),
      ],
    },
    (w) => warnings.push(w),
  )
  expect(warnings).toEqual([])
  const [board, calendar] = screens
  if (board?.type !== 'resource-board' || calendar?.type !== 'resource-calendar')
    throw new Error('the vector entries were not kept')
  return { board, calendar }
}

describe('resource-views client vectors', () => {
  const { board, calendar } = parsed()

  it('is version 1 and has the same plan cap', () => {
    expect(vectors.version).toBe(1)
    expect(vectors.constants.maxPlanUpdates).toBe(MAX_PLAN_UPDATES)
  })

  it.each(vectors.movePlans)('move plan: $case', ({ input, expected }) => {
    expect(planBoardMove(input as PlanInput)).toEqual(expected as MovePlan)
  })

  it.each(vectors.laneQueries)('lane query $input.lane page $input.page', ({ input, expected }) => {
    expect(laneQuery(board, input.lane, input.page, input.serverMax).toString()).toBe(expected)
  })

  it.each(vectors.rangeQueries)('range queries: $variant', ({ input, expected }) => {
    const members: ResourceCalendarScreen =
      input.end === null
        ? (({ end: _e, endNullable: _n, ...rest }) => rest)(calendar)
        : { ...calendar, end: input.end, endNullable: input.endNullable === true }
    // The range itself is the visible March 2026 grid in Berlin, as the reference computed it.
    expect(rangeFilterValues(members, '2026-03-01', '2026-04-01', 'Europe/Berlin')).toEqual(
      input.range,
    )
    expect(rangeQueries(members, input.range).map((q) => q.toString())).toEqual(expected)
  })

  it.each(vectors.monthGrids)('month grid $input.year-$input.month', ({ input, expected }) => {
    expect(monthGrid(input.year, input.month, input.weekStartsOn === 0 ? 0 : 1)).toEqual(expected)
  })

  it.each(vectors.reschedules)('reschedule: $case', ({ event, move, timeZone, expected }) => {
    expect(reschedule(calendar, event, move, timeZone)).toEqual(expected)
  })

  it.each(vectors.moveOutcomes)('outcome of $status', ({ status, expected }) => {
    expect(moveOutcome(status as number | 'network')).toBe(expected)
  })

  it.each(vectors.retryAfter)('Retry-After $input.header', ({ input, expected }) => {
    expect(retryAfterSeconds(input.header, Date.parse(input.now))).toBe(expected)
  })

  it.each(vectors.moveBodies)('move body $body', ({ body, expected }) => {
    let allowed = true
    try {
      assertMoveBody(board, body)
    } catch {
      allowed = false
    }
    expect({ allowed }).toEqual(expected)
  })
})
