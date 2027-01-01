/**
 * `<QrCode>`: a QR code drawn as one SVG path, for the two-factor setup key.
 *
 * Drawn in the browser from `core/qr.ts` (the key never leaves the page). Dark modules use
 * `currentColor` on the element's own background; the neutral fallback CSS
 * (`design/fallback-styles.ts`) gives `[data-sv-part="qr-code"]` a light scheme with the system
 * colours `Canvas` / `CanvasText`, because scanners expect dark modules on a light ground even in
 * a dark theme, and forced-colours mode keeps it readable. `shape-rendering="crispEdges"` keeps
 * the modules sharp at any zoom.
 *
 * @module
 */
import { type ReactElement, useMemo } from 'react'
import { encodeQr, qrPath } from '../../core/qr.ts'

/** Props of {@link QrCode}. */
export interface QrCodeProps {
  /** The text to encode (an `otpauth://` URI). */
  readonly value: string
  /** The accessible name of the picture. */
  readonly label: string
}

/** The QR code of `value`, or nothing when it cannot be encoded (the key is still shown as text). */
export function QrCode(props: QrCodeProps): ReactElement | null {
  const drawn = useMemo(() => {
    try {
      const qr = encodeQr(props.value)
      return { d: qrPath(qr), box: qr.size + 8 }
    } catch {
      return undefined
    }
  }, [props.value])
  if (!drawn) return null
  return (
    <svg
      data-sv-part="qr-code"
      role="img"
      aria-label={props.label}
      viewBox={`0 0 ${drawn.box} ${drawn.box}`}
      width={drawn.box * 4}
      height={drawn.box * 4}
      shapeRendering="crispEdges"
    >
      <path d={drawn.d} fill="currentColor" />
    </svg>
  )
}
