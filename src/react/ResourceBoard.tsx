/**
 * `<ResourceBoard>`: the `resource-board` screen (hub RFC-0037 §5), a Kanban board over one
 * resource, with one lane per value of an enum column.
 *
 * - **Reads** go to the resource's own list API, one lane at a time (at most four at once), each
 *   lane paging on its own with "Load more" (RFC-0037 §5.1). The page size is clamped to the
 *   resource's `maxPerPage`; past the framework's depth cap a lane says "narrow the board".
 * - **Writes** are the resource's own `PATCH` with only the entry's `groupBy` / `position`
 *   columns (§4.6, `sendMove`), planned by `planBoardMove` (at most 20 updates, sent one after
 *   another, no compensating writes).
 * - **Optimistic UI** (§5.3): a card moves at once and is confirmed with the server's row or
 *   rolled back; `401` hands over to "sign in again", `403`/`422` show the server's reason, `404`
 *   removes the card, `409`/`412` reload, `429` offers Try again only after `Retry-After`, a 5xx or
 *   no answer offers Try again. One move per card is in flight; lanes reload once no move is.
 * - **Accessible** (§5.4, WCAG 2.2 AA): every card is focusable with a roving tabindex per lane;
 *   Space/Enter lifts, arrows move the target, Home/End jump, Space/Enter drops, Escape cancels
 *   (focus stays on the card); every step is announced in a polite live region; "Move to…" is the
 *   single-pointer alternative (SC 2.5.7). Lanes are labelled regions with counts.
 * - **Fail closed** (§4.6): an entry that doesn't fit this actor's resource descriptor shows
 *   "not available" and sends nothing; a board that isn't movable offers no drag at all.
 *
 * No look of its own: lanes, cards and the drop target are `data-sv-part` hooks for the design.
 *
 * @module
 */
import type { Problem, ResourceDescriptor } from '@strutvane/framework/contracts'
import {
  type DragEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createIdempotencyKey } from '../core/ids.ts'
import { isApiProblemError } from '../core/problems.ts'
import { extrasOf, maxPerPage, recordKey } from '../core/resource-extensions.ts'
import { checkResourceView } from '../core/resource-views/entry.ts'
import { type BoardDragState, boardKey, IDLE } from '../core/resource-views/keyboard.ts'
import { boardMoveBody, type MoveBody, sendMove } from '../core/resource-views/moves.ts'
import { planBoardMove } from '../core/resource-views/positions.ts'
import {
  canLoadPage,
  DEFAULT_MAX_PAGE_SIZE,
  laneQuery,
  MAX_CONCURRENT_LANES,
  withFields,
} from '../core/resource-views/query.ts'
import type { BoardLane, ResourceBoardScreen } from '../core/resource-views/screens.ts'
import {
  applyBoardMove,
  type BoardState,
  boardState,
  type Card,
  confirmBoardMove,
  findCard,
  isPending,
  removeCard,
  rollbackBoardMove,
} from '../core/resource-views/state.ts'
import { createLimiter } from '../core/screen-client.ts'
import type { ApiRecord } from '../core/types.ts'
import { useStrutvane } from './context.ts'
import { useSkins } from './design-hooks.ts'
import {
  CardFields,
  type MoveFailure,
  MoveNotice,
  NotAvailable,
  ResourceViewFrame,
  RetryButton,
  readWaitSeconds,
  rowTitle,
  useAnnouncer,
  useMoveFailure,
  useViewApi,
} from './resource-view-kit.tsx'
import { useProblemText } from './screen-hooks.ts'

/** Props of {@link ResourceBoard}. */
export interface ResourceBoardProps {
  readonly screen: ResourceBoardScreen
  /** What a `403`/`404` from the list API shows: the app's "not found or no access" page. */
  readonly notFound: ReactNode
}

/**
 * The board page. Checks the entry against this actor's descriptor first (RFC-0037 §4.6) and
 * shows "not available" when it doesn't fit, or when the app's `ResourceApi` can't send the
 * board's list requests (`listSearch`).
 *
 * @example
 * <ResourceBoard screen={screen} notFound={<NotFound />} />
 */
export function ResourceBoard(props: ResourceBoardProps): ReactElement {
  const { manifest, api } = useStrutvane()
  const check = useMemo(() => checkResourceView(props.screen, manifest), [props.screen, manifest])
  if (!check.ok || api.listSearch === undefined) return <NotAvailable screen={props.screen} />
  return (
    <Board
      screen={props.screen}
      resource={check.resource}
      movable={check.movable}
      notFound={props.notFound}
    />
  )
}

/** One request of a move: the row, its route key, the body and its own idempotency key. */
interface MoveStep {
  readonly id: string
  readonly key: string
  readonly body: MoveBody
  readonly idempotencyKey: string
}

/** Loading state of one lane. */
interface LaneMeta {
  readonly status: 'loading' | 'ready' | 'error'
  /** The last page loaded (0 before the first answer). */
  readonly page: number
  readonly hasMore: boolean
  readonly total?: number
  readonly problem?: Problem
  /** Seconds before Retry is offered (a 429's `Retry-After`). */
  readonly waitSeconds?: number
}

const FRESH: LaneMeta = Object.freeze({ status: 'loading', page: 0, hasMore: false })

/** A record keyed by lane value, safe for any value (an enum may hold `constructor`). */
function laneRecord<T>(
  lanes: readonly BoardLane[],
  value: (lane: BoardLane) => T,
): Record<string, T> {
  const out = Object.create(null) as Record<string, T>
  for (const lane of lanes) out[lane.value] = value(lane)
  return out
}

/** An own entry of a lane record. */
function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined
}

/** A position as the planner reads it: a finite number, else `null`. */
function positionOf(card: Card, column: string | undefined): number | null {
  if (column === undefined) return null
  const value = card.row[column]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

interface BoardProps {
  readonly screen: ResourceBoardScreen
  readonly resource: ResourceDescriptor
  readonly movable: boolean
  readonly notFound: ReactNode
}

function Board(props: BoardProps): ReactElement {
  const { screen, resource, movable } = props
  const { api, t, registry } = useStrutvane()
  const { listSearch, reauth } = useViewApi()
  const { Alert, Button } = useSkins()
  const problemText = useProblemText()
  const titleId = useId()
  const instructionsId = useId()
  const announcer = useAnnouncer()
  const describeFailure = useMoveFailure()
  const serverMax = maxPerPage(resource) ?? DEFAULT_MAX_PAGE_SIZE
  const routeKey = extrasOf(resource).routeKey

  const [state, setState] = useState<BoardState>(() =>
    boardState(laneRecord(screen.lanes, () => [])),
  )
  const stateRef = useRef(state)
  const update = useCallback((next: (current: BoardState) => BoardState) => {
    stateRef.current = next(stateRef.current)
    setState(stateRef.current)
  }, [])
  const [meta, setMeta] = useState<Record<string, LaneMeta>>(() =>
    laneRecord(screen.lanes, () => FRESH),
  )
  const metaRef = useRef(meta)
  const updateMeta = useCallback((lane: string, next: LaneMeta) => {
    metaRef.current = { ...metaRef.current, [lane]: next }
    setMeta(metaRef.current)
  }, [])
  const [denied, setDenied] = useState(false)
  const [stale, setStale] = useState<ReadonlySet<string>>(() => new Set())
  const [failure, setFailure] = useState<{ failure: MoveFailure; retry?: () => void }>()
  const [drag, setDrag] = useState<BoardDragState>(IDLE)
  const [pointerOver, setPointerOver] = useState<{ lane: string; index: number }>()
  const dragId = useRef<string | undefined>(undefined)
  // Roving tabindex: the card index that takes Tab in each lane.
  const [active, setActive] = useState<Readonly<Record<string, number>>>(() =>
    laneRecord(screen.lanes, () => 0),
  )
  const elements = useRef(new Map<string, HTMLElement>())
  const focusAfter = useRef<string | undefined>(undefined)
  const limiter = useRef(createLimiter(MAX_CONCURRENT_LANES))
  const aborter = useRef<AbortController | undefined>(undefined)
  // Rows with a write in flight (moving or shifted): one move per card (RFC-0037 §5.3).
  const moving = useRef(new Set<string>())
  // Aborted when the board goes away, so a multi-step move stops between steps (sign-out, another
  // actor or tenant: the board is keyed by them).
  const sending = useRef<AbortController | undefined>(undefined)
  useEffect(() => {
    const controller = new AbortController()
    sending.current = controller
    return () => controller.abort()
  }, [])

  const laneLabel = useCallback(
    (lane: BoardLane): string =>
      // Only the add-on's own catalog keys: an entry can't borrow another message of the app.
      lane.labelKey?.startsWith('resource-views.') === true &&
      Object.hasOwn(registry.messages, lane.labelKey)
        ? t(lane.labelKey)
        : lane.label,
    [registry.messages, t],
  )
  const labelOf = (value: string): string => {
    const lane = screen.lanes.find((l) => l.value === value)
    return lane === undefined ? value : laneLabel(lane)
  }

  const loadLane = useCallback(
    async (lane: string, page: number): Promise<void> => {
      const signal = aborter.current?.signal
      const before = own(metaRef.current, lane) ?? FRESH
      updateMeta(lane, { ...before, status: 'loading' })
      try {
        const query = withFields(laneQuery(screen, lane, page, serverMax), [routeKey])
        const result = await limiter.current.run(() => {
          if (listSearch === undefined) throw new Error('listSearch is required.')
          return listSearch(resource.path, query, signal)
        })
        if (signal?.aborted) return
        const cards = result.data.map((record): Card => ({ id: record.id, row: record }))
        update((current) => {
          const loaded = own(current.lanes, lane) ?? []
          const merged =
            page === 1
              ? cards
              : [
                  ...loaded,
                  ...cards.filter((c) => !loaded.some((l) => String(l.id) === String(c.id))),
                ]
          return { lanes: { ...current.lanes, [lane]: merged }, pending: current.pending }
        })
        updateMeta(lane, {
          status: 'ready',
          page,
          hasMore: result.meta.page.hasMore,
          ...(result.meta.page.total !== undefined ? { total: result.meta.page.total } : {}),
        })
      } catch (error) {
        if (signal?.aborted) return
        const problem = isApiProblemError(error) ? error.problem : undefined
        if (problem?.status === 401) reauth()
        if (problem?.status === 403 || problem?.status === 404) setDenied(true)
        const waitSeconds = readWaitSeconds(error)
        updateMeta(lane, {
          ...before,
          status: 'error',
          ...(problem !== undefined ? { problem } : {}),
          ...(waitSeconds !== undefined ? { waitSeconds } : {}),
        })
      }
    },
    [screen, serverMax, routeKey, listSearch, resource.path, update, updateMeta, reauth],
  )

  // First page of every lane, at most four at a time (the limiter); cancelled on unmount.
  useEffect(() => {
    const controller = new AbortController()
    aborter.current = controller
    for (const lane of screen.lanes) void loadLane(lane.value, 1)
    return () => controller.abort()
  }, [screen.lanes, loadLane])

  // Lanes a rollback may have left stale reload once no move is in flight (a reload while a move
  // waits would fight its rollback).
  const idle = Object.keys(state.pending).length === 0
  useEffect(() => {
    if (!idle || stale.size === 0) return
    const lanes = [...stale]
    setStale(new Set())
    for (const lane of lanes) void loadLane(lane, 1)
  }, [idle, stale, loadLane])

  // Keep keyboard focus on a card that moved (its element is re-created in its new lane).
  useLayoutEffect(() => {
    const id = focusAfter.current
    if (id === undefined) return
    const element = elements.current.get(id)
    if (element !== undefined && document.activeElement !== element) element.focus()
    focusAfter.current = undefined
  })

  const markStale = (...lanes: string[]) => setStale((current) => new Set([...current, ...lanes]))

  const fail = (next: MoveFailure, retry?: () => void) => {
    announcer.announce(next.message)
    setFailure(retry === undefined ? { failure: next } : { failure: next, retry })
  }

  /**
   * Send planned steps one after another, each with its own idempotency key, and stop at the
   * first failure (never a compensating write). Returns the step that failed and its error, or the
   * moving row's confirmed copy. Stops quietly once the board is gone (unmount, other actor).
   */
  const sendSteps = async (
    steps: readonly MoveStep[],
  ): Promise<
    | { readonly ok: true; readonly row: ApiRecord | undefined }
    | { readonly ok: false; readonly at: number; readonly error: unknown }
  > => {
    const signal = sending.current?.signal
    let row: ApiRecord | undefined
    for (const [at, step] of steps.entries()) {
      if (signal?.aborted)
        return { ok: false, at, error: new DOMException('Aborted', 'AbortError') }
      try {
        const answer = await sendMove({
          api,
          resource,
          view: screen,
          key: step.key,
          body: step.body,
          idempotencyKey: step.idempotencyKey,
          ...(signal !== undefined ? { signal } : {}),
        })
        if (at === 0) row = answer
      } catch (error) {
        return { ok: false, at, error }
      }
    }
    return { ok: true, row }
  }

  /** Reload `lanes` now, or after a 429's wait (a reload at once would spend the quota again). */
  const reloadAfter = (failure: MoveFailure, ...lanes: string[]) => {
    if (failure.outcome !== 'throttled' || failure.waitSeconds === undefined) {
      markStale(...lanes)
      return
    }
    const signal = sending.current?.signal
    setTimeout(() => {
      if (!signal?.aborted) markStale(...lanes)
    }, failure.waitSeconds * 1000)
  }

  /**
   * Try again after a 5xx, no answer or a 429: send EXACTLY the steps that weren't confirmed, with
   * the same bodies, row keys and idempotency keys (never a re-planned or relative move, which
   * could apply twice when the first attempt reached the server), then reload the lanes.
   */
  const retrySteps = async (
    steps: readonly MoveStep[],
    title: string,
    lanes: readonly string[],
  ): Promise<void> => {
    if (steps.some((step) => moving.current.has(step.id))) return
    for (const step of steps) moving.current.add(step.id)
    setFailure(undefined)
    try {
      const result = await sendSteps(steps)
      if (result.ok) {
        markStale(...lanes)
        return
      }
      if (sending.current?.signal.aborted) return
      const next = describeFailure(result.error, title)
      if (next.outcome === 'reauth') reauth()
      if (result.at > 0 || next.outcome !== 'reject') reloadAfter(next, ...lanes)
      const rest = steps.slice(result.at)
      fail(next, next.retryable ? () => void retrySteps(rest, title, lanes) : undefined)
    } finally {
      for (const step of steps) moving.current.delete(step.id)
    }
  }

  /**
   * Perform a drop: plan, show it at once, send the updates one by one, settle. One move per card:
   * the moving card and every card a plan shifts are held in `moving` until their requests end,
   * and a drop that touches a held card is refused.
   */
  const performMove = async (id: string, toLane: string, toIndex: number): Promise<void> => {
    if (moving.current.has(id)) return
    moving.current.add(id)
    const held = new Set([id])
    try {
      await planAndSend(id, toLane, toIndex, held)
    } catch {
      // A local error after the drop was shown (a stale plan the state refused): put it back.
      update((s) => (isPending(s, id) ? rollbackBoardMove(s, id) : s))
      fail({
        outcome: 'reject',
        message: t('resource-views.client.failed_generic', { title: rowTitle({}, '', id) }),
        retryable: false,
      })
    } finally {
      for (const heldId of held) moving.current.delete(heldId)
    }
  }

  const planAndSend = async (
    id: string,
    toLane: string,
    toIndex: number,
    held: Set<string>,
    attempt = 0,
  ): Promise<void> => {
    const current = stateRef.current
    if (isPending(current, id)) return
    const from = findCard(current, id)
    if (from === undefined) return
    const card = own(current.lanes, from.lane)?.[from.index]
    if (card === undefined) return
    const title = rowTitle(card.row, screen.titleField, id)
    const laneChanged = from.lane !== toLane
    if (!laneChanged && (screen.position === undefined || from.index === toIndex)) {
      announcer.announce(t('resource-views.client.cancelled', { title, lane: labelOf(from.lane) }))
      return
    }
    const target = (own(current.lanes, toLane) ?? []).filter((c) => String(c.id) !== id)
    const index = Math.min(Math.max(toIndex, 0), target.length)
    let updates: readonly { readonly id: string | number; readonly position: number }[] = []
    if (screen.position !== undefined) {
      const laneMeta = own(metaRef.current, toLane) ?? FRESH
      const plan = planBoardMove({
        cards: target.map((c) => ({ id: c.id, position: positionOf(c, screen.position) })),
        index,
        movingId: id,
        kind: screen.positionKind ?? 'double',
        complete: !laneMeta.hasMore,
      })
      if (plan.kind === 'load-more') {
        if (attempt < 5 && canLoadPage(screen, laneMeta.page + 1, serverMax)) {
          await loadLane(toLane, laneMeta.page + 1)
          return planAndSend(id, toLane, toIndex, held, attempt + 1)
        }
        fail({
          outcome: 'reject',
          message: t('resource-views.client.too_crowded'),
          retryable: false,
        })
        return
      }
      if (plan.kind === 'too-crowded') {
        fail({
          outcome: 'reject',
          message: t('resource-views.client.too_crowded'),
          retryable: false,
        })
        return
      }
      updates = plan.updates
    }
    // A shifted card with a move of its own in flight: two writes would race on its row.
    const shifted = updates.slice(1).map((u) => String(u.id))
    if (shifted.some((rowId) => moving.current.has(rowId))) {
      fail({
        outcome: 'reject',
        message: t('resource-views.client.failed_generic', { title }),
        retryable: false,
      })
      return
    }
    for (const rowId of shifted) {
      moving.current.add(rowId)
      held.add(rowId)
    }
    // Every row's key, read before the optimistic change (the shifted rows' route keys).
    const keyOf = (rowId: string): string => {
      const at = findCard(stateRef.current, rowId)
      const row =
        at === undefined ? undefined : own(stateRef.current.lanes, at.lane)?.[at.index]?.row
      return row === undefined ? rowId : recordKey(resource, row as ApiRecord)
    }
    // Build every body BEFORE anything is shown or sent: a body the view doesn't own throws here.
    let steps: MoveStep[]
    try {
      const [first, ...rest] = updates
      const step = (rowId: string, body: MoveBody): MoveStep => ({
        id: rowId,
        key: keyOf(rowId),
        body,
        idempotencyKey: createIdempotencyKey(),
      })
      steps = [
        step(
          id,
          boardMoveBody(screen, {
            ...(laneChanged ? { lane: toLane } : {}),
            ...(first !== undefined ? { position: first.position } : {}),
          }),
        ),
        ...rest.map((u) => step(String(u.id), boardMoveBody(screen, { position: u.position }))),
      ]
    } catch (error) {
      fail(describeFailure(error, title))
      return
    }
    update((s) =>
      applyBoardMove(s, {
        id,
        toLane,
        toIndex: index,
        groupBy: screen.groupBy,
        ...(screen.position !== undefined ? { position: screen.position } : {}),
        updates,
      }),
    )
    setFailure(undefined)
    announcer.announce(
      t('resource-views.client.dropped', {
        title,
        lane: labelOf(toLane),
        position: index + 1,
        count: target.length + 1,
      }),
    )
    const result = await sendSteps(steps)
    if (result.ok) {
      update((s) => confirmBoardMove(s, id, result.row))
      return
    }
    if (sending.current?.signal.aborted) return
    const next = describeFailure(result.error, title)
    if (next.outcome === 'gone' && result.at === 0) update((s) => removeCard(s, id))
    else update((s) => rollbackBoardMove(s, id))
    // Nothing reached the server only when the first request was refused outright.
    if (result.at > 0 || next.outcome !== 'reject') reloadAfter(next, from.lane, toLane)
    if (next.outcome === 'reauth') reauth()
    focusAfter.current = document.activeElement === elements.current.get(id) ? id : undefined
    const rest = steps.slice(result.at)
    fail(next, next.retryable ? () => void retrySteps(rest, title, [from.lane, toLane]) : undefined)
  }

  const counts = screen.lanes.map((lane) => (own(state.lanes, lane.value) ?? []).length)

  const onCardKey = (
    event: KeyboardEvent<HTMLElement>,
    laneIndex: number,
    index: number,
    card: Card,
  ) => {
    const lane = screen.lanes[laneIndex]
    if (lane === undefined) return
    const id = String(card.id)
    const title = rowTitle(card.row, screen.titleField, id)
    if (drag.mode === 'idle') {
      if (event.target !== event.currentTarget) return
      if (movable && !isPending(state, id)) {
        const lifted = boardKey(IDLE, event.key, { id, lane: laneIndex, index }, counts)
        if (lifted.handled) {
          event.preventDefault()
          setDrag(lifted.state)
          setFailure(undefined)
          announcer.announce(
            t('resource-views.client.lifted', {
              title,
              lane: laneLabel(lane),
              position: index + 1,
              count: counts[laneIndex] ?? 0,
            }),
          )
          return
        }
      }
      // Idle arrows move focus: Up/Down inside the lane, Left/Right to the next lane.
      const move = (laneTo: number, indexTo: number) => {
        const toLane = screen.lanes[laneTo]
        const cards = toLane === undefined ? [] : (own(state.lanes, toLane.value) ?? [])
        const target = cards[Math.min(indexTo, cards.length - 1)]
        if (toLane === undefined || target === undefined) return
        event.preventDefault()
        setActive((a) => ({ ...a, [toLane.value]: Math.min(indexTo, cards.length - 1) }))
        elements.current.get(String(target.id))?.focus()
      }
      if (event.key === 'ArrowDown') move(laneIndex, index + 1)
      else if (event.key === 'ArrowUp') move(laneIndex, Math.max(index - 1, 0))
      else if (event.key === 'Home') move(laneIndex, 0)
      else if (event.key === 'End') move(laneIndex, Number.MAX_SAFE_INTEGER)
      else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        const step = event.key === 'ArrowRight' ? 1 : -1
        for (let next = laneIndex + step; next >= 0 && next < screen.lanes.length; next += step)
          if ((counts[next] ?? 0) > 0) {
            move(next, index)
            break
          }
      }
      return
    }
    const result = boardKey(drag, event.key, { id, lane: laneIndex, index }, counts)
    if (result.handled) event.preventDefault()
    setDrag(result.state)
    const effect = result.effect
    if (effect?.kind === 'drop') {
      const toLane = screen.lanes[effect.lane]
      if (toLane === undefined) return
      focusAfter.current = id
      setActive((a) => ({ ...a, [toLane.value]: effect.index }))
      void performMove(id, toLane.value, effect.index)
      return
    }
    if (effect?.kind === 'cancel') {
      // Escape keeps focus on the item; Tab cancels and lets focus move on (WCAG 2.1.2).
      if (event.key !== 'Tab') focusAfter.current = id
      announcer.announce(t('resource-views.client.cancelled', { title, lane: laneLabel(lane) }))
      return
    }
    if (result.announce === 'over' && result.state.mode === 'lifted') {
      const over = result.state.over
      const overLane = screen.lanes[over.lane]
      if (overLane === undefined) return
      const slots = (counts[over.lane] ?? 0) + (over.lane === result.state.from.lane ? 0 : 1)
      announcer.announce(
        t('resource-views.client.over', {
          title,
          lane: laneLabel(overLane),
          position: over.index + 1,
          count: slots,
        }),
      )
    }
  }

  // Pointer drag and drop (HTML drag events); the keyboard and "Move to…" do the same moves.
  const onDragStart = (event: DragEvent<HTMLElement>, id: string, title: string) => {
    dragId.current = id
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', title)
  }
  const dropIndex = (event: DragEvent<HTMLElement>, lane: string): number => {
    const cards = (own(state.lanes, lane) ?? []).filter((c) => String(c.id) !== dragId.current)
    let index = cards.length
    for (const [i, c] of cards.entries()) {
      const rect = elements.current.get(String(c.id))?.getBoundingClientRect()
      if (rect !== undefined && event.clientY < rect.top + rect.height / 2) {
        index = i
        break
      }
    }
    return index
  }
  const onDragOver = (event: DragEvent<HTMLElement>, lane: string) => {
    if (dragId.current === undefined) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const index = dropIndex(event, lane)
    if (pointerOver?.lane !== lane || pointerOver.index !== index) setPointerOver({ lane, index })
  }
  const onDrop = (event: DragEvent<HTMLElement>, lane: string) => {
    const id = dragId.current
    if (id === undefined) return
    event.preventDefault()
    const index = dropIndex(event, lane)
    dragId.current = undefined
    setPointerOver(undefined)
    void performMove(id, lane, index)
  }
  const onDragEnd = () => {
    dragId.current = undefined
    setPointerOver(undefined)
  }

  if (denied) return <>{props.notFound}</>

  return (
    <ResourceViewFrame screen={screen} titleId={titleId}>
      {announcer.region}
      {movable ? (
        <p id={instructionsId} data-sv-part="visually-hidden">
          {t('resource-views.client.instructions')}
        </p>
      ) : null}
      <MoveNotice
        failure={failure?.failure}
        onRetry={failure?.retry}
        onDismiss={() => setFailure(undefined)}
      />
      <div data-sv-part="board" data-sv-movable={movable ? 'true' : 'false'}>
        {screen.lanes.map((lane, laneIndex) => {
          const cards = own(state.lanes, lane.value) ?? []
          const laneMeta = own(meta, lane.value) ?? FRESH
          const lifted = drag.mode === 'lifted' ? drag : undefined
          const over =
            lifted !== undefined && lifted.over.lane === laneIndex
              ? lifted.over.lane === lifted.from.lane && lifted.over.index === lifted.from.index
                ? undefined
                : lifted.over.index
              : pointerOver?.lane === lane.value
                ? pointerOver.index
                : undefined
          return (
            <BoardLaneView
              key={lane.value}
              lane={lane}
              label={laneLabel(lane)}
              cards={cards}
              meta={laneMeta}
              over={over}
              liftedId={lifted === undefined ? dragId.current : String(lifted.id)}
              activeIndex={Math.min(own(active, lane.value) ?? 0, Math.max(cards.length - 1, 0))}
              screen={screen}
              resource={resource}
              movable={movable}
              instructionsId={movable ? instructionsId : undefined}
              isPendingCard={(id) => isPending(state, id)}
              elements={elements.current}
              onKey={(event, index, card) => onCardKey(event, laneIndex, index, card)}
              onFocusCard={(index) => setActive((a) => ({ ...a, [lane.value]: index }))}
              onDragStart={onDragStart}
              onDragOver={(event) => onDragOver(event, lane.value)}
              onDrop={(event) => onDrop(event, lane.value)}
              onDragEnd={onDragEnd}
              onMoveTo={(id, toLane) => void performMove(id, toLane, 0)}
              onLoadMore={() => void loadLane(lane.value, laneMeta.page + 1)}
              onRetry={() => void loadLane(lane.value, Math.max(laneMeta.page, 1))}
              canLoadMore={canLoadPage(screen, laneMeta.page + 1, serverMax)}
              problemText={problemText}
              lanes={screen.lanes.map((l) => ({ value: l.value, label: laneLabel(l) }))}
              Alert={Alert}
              Button={Button}
            />
          )
        })}
      </div>
    </ResourceViewFrame>
  )
}

interface LaneViewProps {
  readonly lane: BoardLane
  readonly label: string
  readonly cards: readonly Card[]
  readonly meta: LaneMeta
  /** Where the drop target shows (an index among the cards without the lifted one). */
  readonly over: number | undefined
  readonly liftedId: string | undefined
  readonly activeIndex: number
  readonly screen: ResourceBoardScreen
  readonly resource: ResourceDescriptor
  readonly movable: boolean
  readonly instructionsId: string | undefined
  readonly isPendingCard: (id: string) => boolean
  readonly elements: Map<string, HTMLElement>
  readonly onKey: (event: KeyboardEvent<HTMLElement>, index: number, card: Card) => void
  readonly onFocusCard: (index: number) => void
  readonly onDragStart: (event: DragEvent<HTMLElement>, id: string, title: string) => void
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void
  readonly onDrop: (event: DragEvent<HTMLElement>) => void
  readonly onDragEnd: () => void
  readonly onMoveTo: (id: string, lane: string) => void
  readonly onLoadMore: () => void
  readonly onRetry: () => void
  readonly canLoadMore: boolean
  readonly problemText: (problem: Problem) => string
  readonly lanes: readonly { readonly value: string; readonly label: string }[]
  readonly Alert: ReturnType<typeof useSkins>['Alert']
  readonly Button: ReturnType<typeof useSkins>['Button']
}

/** One lane: a labelled region with its count, its cards, paging and errors. */
function BoardLaneView(props: LaneViewProps): ReactElement {
  const { t } = useStrutvane()
  const { lane, cards, meta, Alert, Button } = props
  const headingId = useId()
  const count = meta.total ?? cards.length
  // The drop target sits among the cards WITHOUT the lifted one: before the card now at that
  // index, or after the last one.
  const others = cards.filter((c) => String(c.id) !== props.liftedId)
  const before = props.over === undefined ? undefined : others[props.over]
  const dropTarget = (
    <li key="drop-target" data-sv-part="board-drop-target" aria-hidden="true">
      {t('ui.resourceView.dropHere')}
    </li>
  )
  const items: ReactNode[] = []
  for (const [index, card] of cards.entries()) {
    if (before !== undefined && String(before.id) === String(card.id)) items.push(dropTarget)
    items.push(
      <BoardCard
        {...props}
        key={String(card.id)}
        card={card}
        index={index}
        tabbable={index === props.activeIndex}
        lifted={String(card.id) === props.liftedId}
        pending={props.isPendingCard(String(card.id))}
      />,
    )
  }
  if (props.over !== undefined && before === undefined) items.push(dropTarget)
  return (
    <section aria-labelledby={headingId} data-sv-part="board-lane" data-sv-lane={lane.value}>
      <h2 id={headingId} data-sv-part="board-lane-heading">
        {props.label}{' '}
        <span data-sv-part="board-lane-count">
          {t('resource-views.client.lane_count', { count })}
        </span>
      </h2>
      <ol
        data-sv-part="board-cards"
        aria-labelledby={headingId}
        aria-busy={meta.status === 'loading' ? 'true' : undefined}
        onDragOver={props.onDragOver}
        onDrop={props.onDrop}
      >
        {items}
      </ol>
      {meta.status === 'ready' && cards.length === 0 ? (
        <p data-sv-part="board-empty">{t('resource-views.client.empty_lane')}</p>
      ) : null}
      {meta.status === 'loading' ? (
        <p data-sv-part="screen-status">{t('ui.resourceView.loading')}</p>
      ) : null}
      {meta.status === 'error' ? (
        <Alert tone="danger" role="alert">
          {meta.problem !== undefined
            ? props.problemText(meta.problem)
            : t('ui.resourceView.loadFailed', { name: props.label })}{' '}
          <RetryButton waitSeconds={meta.waitSeconds} failure={meta} onClick={props.onRetry} />
        </Alert>
      ) : null}
      {meta.status === 'ready' && meta.hasMore ? (
        props.canLoadMore ? (
          <Button
            size="sm"
            variant="secondary"
            data-sv-part="board-more"
            onClick={props.onLoadMore}
          >
            {t('resource-views.client.load_more')}
          </Button>
        ) : (
          <p data-sv-part="board-too-deep">{t('resource-views.client.too_deep')}</p>
        )
      ) : null}
    </section>
  )
}

interface CardViewProps extends LaneViewProps {
  readonly card: Card
  readonly index: number
  readonly tabbable: boolean
  readonly lifted: boolean
  readonly pending: boolean
}

/** One card: focusable, draggable when the board is movable, with its "Move to…" menu. */
function BoardCard(props: CardViewProps): ReactElement {
  const { t } = useStrutvane()
  const { Button, Popover } = useSkins()
  const { card, screen, movable } = props
  const id = String(card.id)
  const title = rowTitle(card.row, screen.titleField, id)
  const titleId = useId()
  const menuId = useId()
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const canMove = movable && !props.pending
  const elements = props.elements

  // Opening moves focus to the first choice; Escape (from the toggle or a choice) closes the menu
  // and returns focus to the toggle.
  useEffect(() => {
    if (open) panel.current?.querySelector('button')?.focus()
  }, [open])
  const closeOnEscape = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || !open) return
    event.stopPropagation()
    event.preventDefault()
    setOpen(false)
    toggle.current?.focus()
  }

  // Close the menu on a click outside it.
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      const node = event.target as Node | null
      if (node !== null && (panel.current?.contains(node) || toggle.current?.contains(node))) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])

  return (
    <li
      ref={(element) => {
        if (element === null) elements.delete(id)
        else elements.set(id, element)
      }}
      tabIndex={props.tabbable ? 0 : -1}
      data-sv-part="board-card"
      data-sv-card={id}
      data-sv-state={props.lifted ? 'lifted' : props.pending ? 'saving' : undefined}
      aria-labelledby={titleId}
      aria-describedby={props.instructionsId}
      aria-busy={props.pending ? 'true' : undefined}
      draggable={canMove}
      onKeyDown={(event) => props.onKey(event, props.index, card)}
      onFocus={(event) => {
        if (event.target === event.currentTarget) props.onFocusCard(props.index)
      }}
      onDragStart={canMove ? (event) => props.onDragStart(event, id, title) : undefined}
      onDragEnd={props.onDragEnd}
    >
      <p id={titleId} data-sv-part="board-card-title">
        {title}
      </p>
      <CardFields
        resource={props.resource}
        fields={screen.cardFields}
        record={card.row as ApiRecord}
      />
      {props.pending ? <p data-sv-part="board-card-status">{t('ui.resourceView.moving')}</p> : null}
      {canMove ? (
        <span data-sv-part="menu-anchor">
          <Button
            ref={toggle}
            size="sm"
            variant="ghost"
            tabIndex={props.tabbable ? 0 : -1}
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            aria-label={t('ui.resourceView.moveNamed', { title })}
            onClick={() => setOpen((o) => !o)}
            onKeyDown={closeOnEscape}
          >
            {t('resource-views.client.move_to')}
          </Button>
          {open ? (
            <Popover
              panelProps={{
                id: menuId,
                ref: panel,
                role: 'group',
                'aria-label': t('ui.resourceView.moveChoices', { title }),
                onKeyDown: closeOnEscape,
              }}
            >
              <ul data-sv-part="board-move-choices">
                {props.lanes
                  .filter((lane) => lane.value !== props.lane.value)
                  .map((lane) => (
                    <li key={lane.value}>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setOpen(false)
                          props.onMoveTo(id, lane.value)
                        }}
                      >
                        {lane.label}
                      </Button>
                    </li>
                  ))}
              </ul>
            </Popover>
          ) : null}
        </span>
      ) : null}
    </li>
  )
}
