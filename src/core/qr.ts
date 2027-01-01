/**
 * A small QR Code encoder (ISO/IEC 18004, byte mode), for the one QR code the UI draws: the
 * two-factor setup key (`otpauth://totp/...`) that authenticator apps scan.
 *
 * Why in ui and not a dependency: `@strutvane/ui` has no runtime dependencies (supply chain, hub
 * §6), the encoder is a few hundred lines of fixed, well-specified arithmetic, and the secret in
 * the key must never leave the browser (no image service, no network). The algorithm follows
 * Project Nayuki's QR Code generator (MIT): byte mode, the smallest version that fits, error
 * correction level M by default, and the mask with the lowest penalty. Tests compare its matrices
 * with vectors taken from an independent encoder.
 *
 * Framework-free, like the rest of `core`.
 *
 * @module
 */

/** Error-correction levels: how much of the symbol may be damaged and still read. */
export type QrErrorCorrection = 'L' | 'M' | 'Q' | 'H'

/** A QR symbol: `size` × `size` modules, `true` for dark. Rows first: `modules[y][x]`. */
export interface QrCode {
  readonly version: number
  readonly size: number
  readonly mask: number
  readonly modules: readonly (readonly boolean[])[]
}

/** Options of {@link encodeQr}. */
export interface QrOptions {
  /** Default `M` (15 % recovery), what authenticator setup screens commonly use. */
  readonly errorCorrection?: QrErrorCorrection
  /** Force a mask (0–7) instead of choosing the best; for tests against other encoders. */
  readonly mask?: number
}

const LEVEL_INDEX: Readonly<Record<QrErrorCorrection, number>> = { L: 0, M: 1, Q: 2, H: 3 }
/** The two format bits of each level (L=01, M=00, Q=11, H=10). */
const FORMAT_BITS: Readonly<Record<QrErrorCorrection, number>> = { L: 1, M: 0, Q: 3, H: 2 }

// Per level (L, M, Q, H) and version (index 1–40): error-correction codewords per block, and the
// number of blocks. Index 0 is unused. From the standard's Table 9.
const ECC_PER_BLOCK: readonly (readonly number[])[] = [
  [
    -1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30,
    30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  [
    -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28,
    28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  ],
  [
    -1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30,
    30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  [
    -1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
]
const BLOCKS: readonly (readonly number[])[] = [
  [
    -1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14,
    15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25,
  ],
  [
    -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23,
    25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
  ],
  [
    -1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34,
    34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68,
  ],
  [
    -1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35,
    37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81,
  ],
]

const table = (rows: readonly (readonly number[])[], level: QrErrorCorrection, version: number) =>
  rows[LEVEL_INDEX[level]]?.[version] ?? 0

/** Modules left for data and error correction once the function patterns are drawn. */
function rawDataModules(version: number): number {
  let result = (16 * version + 128) * version + 64
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2
    result -= (25 * align - 10) * align - 55
    if (version >= 7) result -= 36
  }
  return result
}

function dataCodewords(version: number, level: QrErrorCorrection): number {
  return (
    Math.floor(rawDataModules(version) / 8) -
    table(ECC_PER_BLOCK, level, version) * table(BLOCKS, level, version)
  )
}

/** Multiply in GF(2^8) modulo x^8 + x^4 + x^3 + x^2 + 1. */
function gfMultiply(x: number, y: number): number {
  let z = 0
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d)
    z ^= ((y >>> i) & 1) * x
  }
  return z & 0xff
}

function reedSolomonDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0)
  result[degree - 1] = 1
  let root = 1
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j] ?? 0, root)
      if (j + 1 < result.length) result[j] = (result[j] ?? 0) ^ (result[j + 1] ?? 0)
    }
    root = gfMultiply(root, 0x02)
  }
  return result
}

function reedSolomonRemainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result = new Array<number>(divisor.length).fill(0)
  for (const byte of data) {
    const factor = byte ^ (result.shift() ?? 0)
    result.push(0)
    divisor.forEach((coefficient, i) => {
      result[i] = (result[i] ?? 0) ^ gfMultiply(coefficient, factor)
    })
  }
  return result
}

/** Split into blocks, add each block's error correction, and interleave the codewords. */
function withErrorCorrection(
  data: readonly number[],
  version: number,
  level: QrErrorCorrection,
): number[] {
  const blockCount = table(BLOCKS, level, version)
  const eccLength = table(ECC_PER_BLOCK, level, version)
  const rawCodewords = Math.floor(rawDataModules(version) / 8)
  const shortBlocks = blockCount - (rawCodewords % blockCount)
  const shortLength = Math.floor(rawCodewords / blockCount)
  const divisor = reedSolomonDivisor(eccLength)
  const blocks: number[][] = []
  for (let i = 0, k = 0; i < blockCount; i++) {
    const block = data.slice(k, k + shortLength - eccLength + (i < shortBlocks ? 0 : 1))
    k += block.length
    const ecc = reedSolomonRemainder(block, divisor)
    if (i < shortBlocks) block.push(0)
    blocks.push([...block, ...ecc])
  }
  const result: number[] = []
  const width = blocks[0]?.length ?? 0
  for (let i = 0; i < width; i++) {
    blocks.forEach((block, j) => {
      // Short blocks have a padding byte at the data/ECC seam: it is not sent.
      if (i !== shortLength - eccLength || j >= shortBlocks) result.push(block[i] ?? 0)
    })
  }
  return result
}

/** The data codewords: mode, count, bytes, terminator and padding. */
function dataBits(bytes: Uint8Array, version: number, level: QrErrorCorrection): number[] {
  const bits: number[] = []
  const append = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1)
  }
  append(0b0100, 4) // byte mode
  append(bytes.length, version <= 9 ? 8 : 16)
  for (const byte of bytes) append(byte, 8)
  const capacity = dataCodewords(version, level) * 8
  append(0, Math.min(4, capacity - bits.length))
  append(0, (8 - (bits.length % 8)) % 8)
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) append(pad, 8)
  const codewords: number[] = []
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0
    for (let j = 0; j < 8; j++) byte = (byte << 1) | (bits[i + j] ?? 0)
    codewords.push(byte)
  }
  return codewords
}

function alignmentPositions(version: number): number[] {
  if (version === 1) return []
  const count = Math.floor(version / 7) + 2
  const size = version * 4 + 17
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2
  const result = [6]
  for (let pos = size - 7; result.length < count; pos -= step) result.splice(1, 0, pos)
  return result
}

const bit = (value: number, i: number) => ((value >>> i) & 1) !== 0

/** One symbol under construction: modules plus which of them are function patterns. */
class Matrix {
  readonly size: number
  readonly modules: boolean[][]
  readonly fixed: boolean[][]
  constructor(size: number) {
    this.size = size
    this.modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
    this.fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false))
  }
  get(x: number, y: number): boolean {
    return this.modules[y]?.[x] ?? false
  }
  setFunction(x: number, y: number, dark: boolean): void {
    const row = this.modules[y]
    const fixedRow = this.fixed[y]
    if (!row || !fixedRow) return
    row[x] = dark
    fixedRow[x] = true
  }
}

function drawFinder(m: Matrix, cx: number, cy: number): void {
  for (let dy = -4; dy <= 4; dy++)
    for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx
      const y = cy + dy
      const distance = Math.max(Math.abs(dx), Math.abs(dy))
      if (x >= 0 && x < m.size && y >= 0 && y < m.size)
        m.setFunction(x, y, distance !== 2 && distance !== 4)
    }
}

function drawFormat(m: Matrix, level: QrErrorCorrection, mask: number): void {
  const data = (FORMAT_BITS[level] << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
  const bits = ((data << 10) | rem) ^ 0x5412
  for (let i = 0; i <= 5; i++) m.setFunction(8, i, bit(bits, i))
  m.setFunction(8, 7, bit(bits, 6))
  m.setFunction(8, 8, bit(bits, 7))
  m.setFunction(7, 8, bit(bits, 8))
  for (let i = 9; i < 15; i++) m.setFunction(14 - i, 8, bit(bits, i))
  for (let i = 0; i < 8; i++) m.setFunction(m.size - 1 - i, 8, bit(bits, i))
  for (let i = 8; i < 15; i++) m.setFunction(8, m.size - 15 + i, bit(bits, i))
  m.setFunction(8, m.size - 8, true) // the dark module
}

function drawFunctionPatterns(m: Matrix, version: number, level: QrErrorCorrection): void {
  for (let i = 0; i < m.size; i++) {
    m.setFunction(6, i, i % 2 === 0)
    m.setFunction(i, 6, i % 2 === 0)
  }
  drawFinder(m, 3, 3)
  drawFinder(m, m.size - 4, 3)
  drawFinder(m, 3, m.size - 4)
  const positions = alignmentPositions(version)
  const last = positions.length - 1
  positions.forEach((px, i) => {
    positions.forEach((py, j) => {
      // Not over the three finder patterns.
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          m.setFunction(px + dx, py + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    })
  })
  drawFormat(m, level, 0) // reserved; redrawn with the chosen mask
  if (version >= 7) {
    let rem = version
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
    const bits = (version << 12) | rem
    for (let i = 0; i < 18; i++) {
      const a = m.size - 11 + (i % 3)
      const b = Math.floor(i / 3)
      m.setFunction(a, b, bit(bits, i))
      m.setFunction(b, a, bit(bits, i))
    }
  }
}

function drawCodewords(m: Matrix, codewords: readonly number[]): void {
  let i = 0
  for (let right = m.size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5 // skip the vertical timing pattern
    for (let vertical = 0; vertical < m.size; vertical++)
      for (let j = 0; j < 2; j++) {
        const x = right - j
        const upward = ((right + 1) & 2) === 0
        const y = upward ? m.size - 1 - vertical : vertical
        const row = m.modules[y]
        if (row && !m.fixed[y]?.[x] && i < codewords.length * 8) {
          row[x] = bit(codewords[i >>> 3] ?? 0, 7 - (i & 7))
          i++
        }
      }
  }
}

function masked(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0
    case 1:
      return y % 2 === 0
    case 2:
      return x % 3 === 0
    case 3:
      return (x + y) % 3 === 0
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
  }
}

/** XOR a mask over the data modules (applying it twice undoes it). */
function applyMask(m: Matrix, mask: number): void {
  for (let y = 0; y < m.size; y++) {
    const row = m.modules[y]
    if (!row) continue
    for (let x = 0; x < m.size; x++) if (!m.fixed[y]?.[x] && masked(mask, x, y)) row[x] = !row[x]
  }
}

/** The standard's penalty score (rules N1–N4): lower is easier to scan. */
function penalty(m: Matrix): number {
  const size = m.size
  let result = 0
  const addHistory = (run: number, history: number[]) => {
    const first = history[0] === 0 ? run + size : run
    history.pop()
    history.unshift(first)
  }
  const finderLike = (h: readonly number[]) => {
    const n = h[1] ?? 0
    const core = n > 0 && h[2] === n && h[3] === n * 3 && h[4] === n && h[5] === n
    return (
      (core && (h[0] ?? 0) >= n * 4 && (h[6] ?? 0) >= n ? 1 : 0) +
      (core && (h[6] ?? 0) >= n * 4 && (h[0] ?? 0) >= n ? 1 : 0)
    )
  }
  const terminate = (dark: boolean, run: number, history: number[]) => {
    let length = run
    if (dark) {
      addHistory(length, history)
      length = 0
    }
    addHistory(length + size, history)
    return finderLike(history)
  }
  for (const vertical of [false, true]) {
    for (let a = 0; a < size; a++) {
      let color = false
      let run = 0
      const history = [0, 0, 0, 0, 0, 0, 0]
      for (let b = 0; b < size; b++) {
        const dark = vertical ? m.get(a, b) : m.get(b, a)
        if (dark === color) {
          run++
          if (run === 5) result += 3
          else if (run > 5) result++
        } else {
          addHistory(run, history)
          if (!color) result += finderLike(history) * 40
          color = dark
          run = 1
        }
      }
      result += terminate(color, run, history) * 40
    }
  }
  let dark = 0
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const c = m.get(x, y)
      if (c) dark++
      if (
        x < size - 1 &&
        y < size - 1 &&
        c === m.get(x + 1, y) &&
        c === m.get(x, y + 1) &&
        c === m.get(x + 1, y + 1)
      )
        result += 3
    }
  const total = size * size
  result += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10
  return result
}

/**
 * Encode `text` (UTF-8) as a QR symbol.
 *
 * @throws {RangeError} when the text is too long for the largest symbol (version 40), or the
 *   forced mask is not 0–7.
 *
 * @example
 * const qr = encodeQr('otpauth://totp/Acme:ada%40acme.test?secret=JBSWY3DPEHPK3PXP&issuer=Acme')
 * qr.size // 45 (version 7)
 */
export function encodeQr(text: string, options: QrOptions = {}): QrCode {
  const level = options.errorCorrection ?? 'M'
  if (
    options.mask !== undefined &&
    !(Number.isInteger(options.mask) && options.mask >= 0 && options.mask <= 7)
  )
    throw new RangeError('A QR mask is a whole number from 0 to 7.')
  const bytes = new TextEncoder().encode(text)
  let version = 1
  for (; version <= 40; version++) {
    const needed = 4 + (version <= 9 ? 8 : 16) + bytes.length * 8
    if (needed <= dataCodewords(version, level) * 8) break
  }
  if (version > 40) throw new RangeError('The text is too long for a QR code.')
  const m = new Matrix(version * 4 + 17)
  drawFunctionPatterns(m, version, level)
  drawCodewords(m, withErrorCorrection(dataBits(bytes, version, level), version, level))
  let mask = options.mask ?? -1
  if (mask < 0) {
    let best = Number.POSITIVE_INFINITY
    for (let candidate = 0; candidate < 8; candidate++) {
      applyMask(m, candidate)
      drawFormat(m, level, candidate)
      const score = penalty(m)
      if (score < best) {
        best = score
        mask = candidate
      }
      applyMask(m, candidate)
    }
  }
  applyMask(m, mask)
  drawFormat(m, level, mask)
  return { version, size: m.size, mask, modules: m.modules }
}

/**
 * The SVG path (`d`) of the dark modules, one unit per module, offset by a quiet zone of `border`
 * modules (the standard asks for 4). Draw it in a `viewBox` of `size + 2 * border`.
 *
 * @example
 * const qr = encodeQr('hello')
 * const d = qrPath(qr) // 'M4,4h1v1h-1z…'
 */
export function qrPath(qr: QrCode, border = 4): string {
  const parts: string[] = []
  qr.modules.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) parts.push(`M${x + border},${y + border}h1v1h-1z`)
    })
  })
  return parts.join('')
}
