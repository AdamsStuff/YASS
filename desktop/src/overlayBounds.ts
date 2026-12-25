/** Where the overlay sits. Apart from `overlay.ts` so it can be tested without Electron. */

import type { Overlay } from '@shared/types.js'

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Shares of the screen, so that it reads the same from a sofa on any TV. */
const WIDTH = 0.3
const HEIGHT = 0.5
const GAP = 0.02

/**
 * A corner of the screen and no more than it needs.
 *
 * Not a see-through window over the whole screen, which would be simpler to lay
 * out: Windows lets a full-screen game draw straight to the display only while
 * nothing covers it, and the less there is on top the less it has to blend.
 */
export function overlayBounds(screen: Box, corner: Exclude<Overlay, 'off'>): Box {
  const width = Math.round(screen.width * WIDTH)
  const height = Math.round(screen.height * HEIGHT)
  const gap = Math.round(screen.height * GAP)
  return {
    x: corner.endsWith('left') ? screen.x + gap : screen.x + screen.width - width - gap,
    y: corner.startsWith('top') ? screen.y + gap : screen.y + screen.height - height - gap,
    width,
    height,
  }
}
