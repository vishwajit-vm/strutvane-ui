/**
 * The skins behaviour components actually render with: a design's skins with every optional slot
 * filled in from the plain design, and the behaviour's progressive enhancements applied (today the
 * customizable-select button). `useSkins()` returns this.
 *
 * Why one place: the Design contract grows by optional slots (a required one would break every
 * published design). Each new optional slot is declared once in `SkinSlots` (as optional), once
 * in `OPTIONAL_SKIN_SLOTS`, and once in {@link PLAIN_OPTIONAL_SKINS} below; the compiler refuses
 * the last if it is forgotten, and no behaviour component ever checks whether a slot exists.
 *
 * @module
 */
import { Tooltip } from '../design/plain/components.tsx'
import {
  type ActiveSkinSlots,
  OPTIONAL_SKIN_SLOTS,
  type OptionalSkinSlot,
  type SkinSlots,
} from '../design/slots.ts'
import { withSelectedContent } from './selected-content.ts'

/** The plain design's component for every optional skin: the fallback when a design has none. */
export const PLAIN_OPTIONAL_SKINS: {
  readonly [K in OptionalSkinSlot]-?: NonNullable<SkinSlots[K]>
} = Object.freeze({ Tooltip })

/** One filled-in skin set per design: stable component identities, so nothing remounts. */
const cache = new WeakMap<SkinSlots, ActiveSkinSlots>()

/**
 * A design's skins with every optional slot filled in and the behaviour's enhancements applied.
 * Cached per skin set, so the wrapped components keep one identity across renders.
 *
 * @example
 * const { Tooltip } = activeSkinsOf(design.skins) // the design's, or the plain bubble
 */
export function activeSkinsOf(skins: SkinSlots): ActiveSkinSlots {
  const cached = cache.get(skins)
  if (cached) return cached
  const optional: Partial<Record<OptionalSkinSlot, unknown>> = {}
  for (const slot of OPTIONAL_SKIN_SLOTS) optional[slot] = skins[slot] ?? PLAIN_OPTIONAL_SKINS[slot]
  const active: ActiveSkinSlots = Object.freeze({
    ...skins,
    ...(optional as typeof PLAIN_OPTIONAL_SKINS),
    Select: withSelectedContent(skins.Select),
  })
  cache.set(skins, active)
  return active
}
