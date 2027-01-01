// The QR encoder for the two-factor setup key.
//
// Vectors: `test/fixtures/qr-vectors.json` holds the SHA-256 of the module matrix (row by row,
// '1' dark / '0' light) produced by an independent encoder, the `qrcode` npm package 1.5.4, in
// byte mode with the same level and a forced mask. A forced mask makes the symbol fully
// determined by the standard, so equal hashes mean equal symbols. (Without a forced mask,
// encoders may pick different masks: the standard's penalty rules are read differently, and any
// mask gives a valid symbol.)
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { encodeQr, type QrErrorCorrection, qrPath } from '../../src/core/qr.ts'
import vectors from '../fixtures/qr-vectors.json' with { type: 'json' }

interface Vector {
  readonly text?: string
  readonly repeat?: readonly [string, number]
  readonly level: QrErrorCorrection
  readonly mask: number
  readonly version: number
  readonly size: number
  readonly sha256: string
}

const textOf = (v: Vector) => v.text ?? (v.repeat ? v.repeat[0].repeat(v.repeat[1]) : '')
const hash = (modules: readonly (readonly boolean[])[]) =>
  createHash('sha256')
    .update(modules.map((row) => row.map((dark) => (dark ? '1' : '0')).join('')).join(''))
    .digest('hex')

describe('encodeQr', () => {
  it.each(vectors as Vector[])(
    'matches an independent encoder: $level, mask $mask, version $version',
    (v) => {
      const qr = encodeQr(textOf(v), { errorCorrection: v.level, mask: v.mask })
      expect(qr.version).toBe(v.version)
      expect(qr.size).toBe(v.size)
      expect(hash(qr.modules)).toBe(v.sha256)
    },
  )

  it('draws the fixed patterns: three finders, the timing lines, the dark module', () => {
    const qr = encodeQr('otpauth://totp/Acme:ada%40acme.test?secret=JBSWY3DPEHPK3PXP&issuer=Acme')
    const at = (x: number, y: number) => qr.modules[y]?.[x]
    for (const [cx, cy] of [
      [3, 3],
      [qr.size - 4, 3],
      [3, qr.size - 4],
    ] as const) {
      expect(at(cx, cy)).toBe(true) // centre
      expect(at(cx + 2, cy)).toBe(false) // the light ring
      expect(at(cx + 3, cy)).toBe(true) // the dark ring
    }
    for (let i = 8; i < qr.size - 8; i++) {
      expect(at(i, 6)).toBe(i % 2 === 0)
      expect(at(6, i)).toBe(i % 2 === 0)
    }
    expect(at(8, qr.size - 8)).toBe(true)
  })

  it('writes the level and mask into both copies of the format information', () => {
    for (const level of ['L', 'M', 'Q', 'H'] as const)
      for (let mask = 0; mask < 8; mask++) {
        const qr = encodeQr('hello', { errorCorrection: level, mask })
        const bit = (x: number, y: number) => (qr.modules[y]?.[x] ? 1 : 0)
        let first = 0
        for (let i = 0; i <= 5; i++) first |= bit(8, i) << i
        first |= bit(8, 7) << 6
        first |= bit(8, 8) << 7
        first |= bit(7, 8) << 8
        for (let i = 9; i < 15; i++) first |= bit(14 - i, 8) << i
        let second = 0
        for (let i = 0; i < 8; i++) second |= bit(qr.size - 1 - i, 8) << i
        for (let i = 8; i < 15; i++) second |= bit(8, qr.size - 15 + i) << i
        expect(second).toBe(first)
        const data = (first ^ 0x5412) >>> 10
        expect(data & 7).toBe(mask)
        expect(data >>> 3).toBe({ L: 1, M: 0, Q: 3, H: 2 }[level])
      }
  })

  it('chooses a mask by itself, the same one every time', () => {
    const a = encodeQr('otpauth://totp/x?secret=ABC')
    const b = encodeQr('otpauth://totp/x?secret=ABC')
    expect(a.mask).toBeGreaterThanOrEqual(0)
    expect(a.mask).toBeLessThanOrEqual(7)
    expect(hash(a.modules)).toBe(hash(b.modules))
  })

  it('picks the smallest version that fits, and refuses what no version can hold', () => {
    expect(encodeQr('a'.repeat(14), { errorCorrection: 'M' }).version).toBe(1)
    expect(encodeQr('a'.repeat(15), { errorCorrection: 'M' }).version).toBe(2)
    expect(() => encodeQr('a'.repeat(3000), { errorCorrection: 'H' })).toThrow(RangeError)
    expect(() => encodeQr('a', { mask: 8 })).toThrow(RangeError)
    expect(() => encodeQr('a', { mask: 1.5 })).toThrow(RangeError)
  })
})

describe('qrPath', () => {
  it('draws one unit square per dark module, inside a quiet zone', () => {
    const qr = encodeQr('hello')
    const dark = qr.modules.flat().filter(Boolean).length
    const d = qrPath(qr)
    expect(d.match(/M/g)).toHaveLength(dark)
    expect(d.startsWith('M4,4h1v1h-1z')).toBe(true) // the top-left finder's corner
    expect(qrPath(qr, 0).startsWith('M0,0')).toBe(true)
  })
})
