import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { overlayBounds } from './overlayBounds.js'

describe('overlayBounds', () => {
  // A second monitor to the left of the first, which is where signs go wrong.
  const screen = { x: -1920, y: 100, width: 1920, height: 1080 }

  it('keeps to its corner of whichever screen it is on', () => {
    assert.deepEqual(overlayBounds(screen, 'top-left'), { x: -1898, y: 122, width: 576, height: 540 })
    assert.deepEqual(overlayBounds(screen, 'bottom-right'), { x: -598, y: 618, width: 576, height: 540 })
  })
})
