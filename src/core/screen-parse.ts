/**
 * The small, strict readers every screen-entry parser shares (hub RFC-0016 §3.1, RFC-0037 §4.3).
 *
 * A manifest is untrusted input, so each reader either returns the checked value or throws a
 * {@link Drop} naming the member and why; the caller turns that into "this entry is dropped, with a
 * warning", never into a refused manifest. Kept apart from `screens.ts` so the parsers of newer
 * screen types (`resource-views/screens.ts`) reuse exactly the same rules instead of copies.
 *
 * @module
 */

/** A JSON object as read from the manifest. */
export type Rec = Readonly<Record<string, unknown>>

/** Whether `v` is a plain JSON object (not `null`, not an array). */
export const isRec = (v: unknown): v is Rec =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Thrown inside a parser to drop the entry being read; the message says why. */
export class Drop extends Error {}

/** Throw a {@link Drop} for `member`. */
export const drop = (member: string, why: string): never => {
  throw new Drop(`${member} ${why}`)
}

/** Control (`Cc`) and invisible format (`Cf`: bidi, zero-width) characters. */
const UNSAFE_CHARACTERS = /[\p{Cc}\p{Cf}]/gu

/**
 * Plain, single-line, bounded text: control and format characters removed (bidi overrides and
 * isolates can't reorder the text around a label), whitespace collapsed, at most `cap`
 * characters (`…` when cut). `undefined` when nothing is left. Never HTML-escaped: it is data,
 * drawn as a text node.
 *
 * @example
 * cleanText('Sales‮ report', 80) // 'Sales report'
 */
export function cleanText(value: unknown, cap: number): string | undefined {
  if (typeof value !== 'string') return undefined
  // Cut first (a multi-megabyte label costs nothing), with room for removed characters.
  const text = value
    .slice(0, cap * 4)
    .replace(UNSAFE_CHARACTERS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (text === '') return undefined
  const characters = [...text]
  return characters.length <= cap ? text : `${characters.slice(0, cap - 1).join('')}…`
}

/** Required text, cleaned and capped. */
export function text(value: unknown, member: string, cap: number): string {
  return cleanText(value, cap) ?? drop(member, 'is not text')
}

/** Optional text: `undefined` when absent, else as {@link text}. */
export function optText(value: unknown, member: string, cap: number): string | undefined {
  return value === undefined ? undefined : text(value, member, cap)
}

/** A whole number from `min` to `max`. */
export function int(value: unknown, member: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    drop(member, `is not a whole number from ${min} to ${max}`)
  return value as number
}

/** A list of `min` to `max` entries. */
export function list(value: unknown, member: string, min: number, max: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max)
    drop(member, `is not a list of ${min} to ${max} entries`)
  return value as readonly unknown[]
}

/** A JSON object. */
export function rec(value: unknown, member: string): Rec {
  if (!isRec(value)) drop(member, 'is not an object')
  return value as Rec
}

/** A boolean. */
export function bool(value: unknown, member: string): boolean {
  if (typeof value !== 'boolean') drop(member, 'is not true or false')
  return value as boolean
}
