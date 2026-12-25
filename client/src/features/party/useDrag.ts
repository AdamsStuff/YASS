/**
 * Hold something and drag it somewhere else: people between spots, and songs
 * up and down the list.
 *
 * Everything draggable covers most of a list that also has to scroll, so a
 * finger has to rest for a moment first. Until it has, the page scrolls as
 * usual; after that, scrolling is held off until it lifts. A mouse has no such
 * conflict and drags as soon as it moves.
 *
 * One set of listeners on the page rather than some on every bubble. What can
 * be dragged says so in the markup (`data-kind`, plus `data-held` for things
 * that can be picked up) and is read back when it is dropped, because the list
 * can change underneath a drag. The server has the last word on what it meant.
 *
 * Never the only way to do anything: tapping bubbles moves people, and the
 * host's songs answer to the arrow keys and Delete.
 */

import { useEffect, useRef, type RefObject } from 'react'

/** Short enough to feel like a response, long enough not to catch a scroll. */
const HOLD_MS = 350
/** How far a finger may wander while holding, or a mouse before it means it. */
const SLOP = 8
/** How close to the top or bottom a drag has to be to scroll the list. More at
    the bottom, where the bar with its bin covers the last of it. */
const EDGE_TOP = 110
const EDGE_BOTTOM = 170

export interface Drop {
  /** What was picked up. Taken then, so a list that moves can't change it. */
  held: DOMStringMap
  target: DOMStringMap
  /** Whether it was let go below the middle of the target. */
  after: boolean
}

export function useDrag(page: RefObject<HTMLElement | null>, onDrop: (drop: Drop) => void): void {
  const latest = useRef(onDrop)
  useEffect(() => {
    latest.current = onDrop
  })

  useEffect(() => {
    const root = page.current
    if (!root) return

    let source: HTMLElement | null = null
    let held: DOMStringMap = {}
    let pointer = -1
    let start = { x: 0, y: 0 }
    let at = { x: 0, y: 0 }
    let timer: number | undefined
    let frame = 0
    let ghost: HTMLElement | null = null
    let over: HTMLElement | null = null
    let after = false

    const pointAt = (next: HTMLElement | null) => {
      over?.removeAttribute('data-over')
      over = next
      if (!over) return
      const box = over.getBoundingClientRect()
      after = at.y > box.top + box.height / 2
      over.dataset.over = after ? 'after' : 'before'
    }

    const follow = () => {
      if (!ghost) return
      ghost.style.translate = `${at.x - start.x}px ${at.y - start.y}px`

      const page = root.getBoundingClientRect()
      const under = document
        .elementFromPoint(at.x, at.y)
        ?.closest<HTMLElement>(`[data-kind="${held.kind}"]`)
      pointAt(under && root.contains(under) && under !== source ? under : null)

      // Not while aiming for the bin, or the list would run away underneath.
      if (over?.dataset.remove === undefined) {
        if (at.y < page.top + EDGE_TOP) root.scrollTop -= 8
        else if (at.y > page.bottom - EDGE_BOTTOM) root.scrollTop += 8
      }
      frame = requestAnimationFrame(follow)
    }

    const pickUp = () => {
      if (!source) return
      const box = source.getBoundingClientRect()
      ghost = source.cloneNode(true) as HTMLElement
      ghost.classList.add('ghost')
      ghost.setAttribute('aria-hidden', 'true')
      ghost.inert = true
      Object.assign(ghost.style, {
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${box.width}px`,
        height: `${box.height}px`,
      })
      // Inside the page, for its colours. Last, where React never looks.
      root.append(ghost)
      source.dataset.lifted = ''
      root.dataset.dragging = held.kind
      navigator.vibrate?.(15)
      follow()
    }

    const stop = () => {
      window.clearTimeout(timer)
      cancelAnimationFrame(frame)
      pointAt(null)
      ghost?.remove()
      ghost = null
      source?.removeAttribute('data-lifted')
      root.removeAttribute('data-dragging')
      source = null
      pointer = -1
    }

    const down = (event: PointerEvent) => {
      if (source || !event.isPrimary || event.button !== 0) return
      source = (event.target as Element).closest<HTMLElement>('[data-held]')
      if (!source) return
      held = { ...source.dataset }
      pointer = event.pointerId
      start = at = { x: event.clientX, y: event.clientY }
      if (event.pointerType !== 'mouse') timer = window.setTimeout(pickUp, HOLD_MS)
    }

    const move = (event: PointerEvent) => {
      if (!source || event.pointerId !== pointer) return
      at = { x: event.clientX, y: event.clientY }
      if (ghost || Math.hypot(at.x - start.x, at.y - start.y) < SLOP) return
      if (event.pointerType === 'mouse') pickUp()
      else stop()
    }

    const up = (event: PointerEvent) => {
      if (!source || event.pointerId !== pointer) return
      const dragged = ghost !== null
      const target = over && { ...over.dataset }
      const drop = { held, after }
      stop()
      if (!dragged) return
      // The browser may still call this a tap on whatever is under it.
      const swallow = (click: MouseEvent) => {
        click.preventDefault()
        click.stopPropagation()
      }
      window.addEventListener('click', swallow, { capture: true, once: true })
      window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 50)
      if (target) latest.current({ ...drop, target })
    }

    const cancel = (event: PointerEvent) => {
      if (event.pointerId === pointer) stop()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') stop()
    }
    // Only this can stop a touch from scrolling once it has begun, and only if
    // it was listening, not passively, before the finger came down.
    const holdStill = (event: TouchEvent) => {
      if (ghost) event.preventDefault()
    }
    // Android answers a long press with a menu, and a mouse drags the picture.
    const notNow = (event: Event) => {
      if (source) event.preventDefault()
    }

    root.addEventListener('pointerdown', down)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', escape)
    root.addEventListener('touchmove', holdStill, { passive: false })
    root.addEventListener('contextmenu', notNow)
    root.addEventListener('dragstart', notNow)
    return () => {
      stop()
      root.removeEventListener('pointerdown', down)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', escape)
      root.removeEventListener('touchmove', holdStill)
      root.removeEventListener('contextmenu', notNow)
      root.removeEventListener('dragstart', notNow)
    }
  }, [page])
}
