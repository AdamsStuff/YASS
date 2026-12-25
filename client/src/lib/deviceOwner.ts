/**
 * Whose device this is, if it is anyone's.
 *
 * A phone belongs to one person, so it should ask who they are once and then
 * never again. A laptop left open for the room belongs to nobody, and has to
 * ask every time or everyone after the first person signs up as them.
 *
 * Guessed from the pointer, because touch is a very good sign of a phone, and
 * can be changed, on the first screen and on
 * the owner's page, because a touchscreen laptop is not one.
 */

import { useSyncExternalStore } from 'react'

const KEY = 'yass.device-owner'

export interface DeviceOwner {
  /** Ask who is signing up every time. */
  shared: boolean
  /** The person this device belongs to. Always null when shared. */
  personId: string | null
}

let owner: DeviceOwner | null = null
const listeners = new Set<() => void>()

function read(): DeviceOwner {
  // Storage throws in some private windows. The answer then lasts as long as the page.
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as DeviceOwner | null
    if (saved !== null && typeof saved.shared === 'boolean') {
      const known = !saved.shared && typeof saved.personId === 'string'
      return { shared: saved.shared, personId: known ? saved.personId : null }
    }
  } catch {
    // Fall through to the guess.
  }
  return { shared: !window.matchMedia('(pointer: coarse)').matches, personId: null }
}

export function setDeviceOwner(next: DeviceOwner): void {
  owner = next
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // See `read`.
  }
  for (const listener of listeners) listener()
}

export function useDeviceOwner(): DeviceOwner {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => (owner ??= read()),
  )
}
