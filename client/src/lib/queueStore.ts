/**
 * The party queue, as this browser sees it, and everything it can ask for.
 *
 * Read off the shared event stream like the now-playing state, with the same
 * fallback: when the stream is down, or held back by a proxy, it polls.
 *
 * Null until the server has sent a queue at all, and the app draws nothing
 * about a party until then. That is also the demo build's whole story: it has
 * no queue behind it, so it shows none.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'

import type {
  BandSlots,
  InstrumentGroup,
  Person,
  QueueRefusal,
  QueueState,
  UsualInstrument,
  Wifi,
} from '@shared/types'
import { isConnected, onConnectionChange, onServerEvent } from './events'

const POLL_FALLBACK_MS = 2000

let current: QueueState | null = null
const listeners = new Set<() => void>()
let stop: (() => void) | null = null

function set(next: QueueState): void {
  current = next
  for (const listener of listeners) listener()
}

function start(): () => void {
  let timer: number | undefined

  const poll = async () => {
    try {
      const response = await fetch('/api/queue')
      // The stream may have come back while this was in the air, with newer news.
      if (response.ok && timer !== undefined) set((await response.json()) as QueueState)
    } catch {
      // The banner already says when the server can't be reached.
    }
  }

  const unsubscribeQueue = onServerEvent<QueueState>('queue', set)
  const unsubscribeConnection = onConnectionChange((connected) => {
    window.clearInterval(timer)
    timer = connected ? undefined : window.setInterval(() => void poll(), POLL_FALLBACK_MS)
    if (!connected) void poll()
  })

  return () => {
    window.clearInterval(timer)
    timer = undefined
    unsubscribeQueue()
    unsubscribeConnection()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  stop ??= start()

  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stop?.()
      stop = null
    }
  }
}

export function useQueue(): QueueState | null {
  return useSyncExternalStore(subscribe, () => current)
}

/**
 * The Wi-Fi for guests, or null when there is none or this browser may not know.
 * Asked for only when the queue says it changed. See `queue/wifi.ts`.
 */
export function useWifi({ wifi: change }: QueueState): Wifi | null {
  const [wifi, setWifi] = useState<Wifi | null>(null)
  useEffect(() => {
    let current = true
    void (async () => {
      let next: Wifi | null = null
      try {
        const response = change === 0 ? null : await fetch('/api/queue/wifi')
        if (response?.ok) next = ((await response.json()) as { wifi: Wifi | null }).wifi
      } catch {
        // Without it, the panel still says to join the Wi-Fi.
      }
      if (current) setWifi(next)
    })()
    return () => {
      current = false
    }
  }, [change])
  return wifi
}

// --- Asking for things ------------------------------------------------------

/** What went wrong, in words to put in front of whoever tapped. Null when nothing did. */
export type Problem = string | null

const REFUSALS: Record<QueueRefusal, string> = {
  unknownEntry: 'That song has already left the queue.',
  unknownPerson: 'That name is no longer on the list. Pick it again.',
  unknownSong: 'That song is no longer in the library.',
  invalidName: 'Type a name first.',
  nameTaken: 'That name is already on the list. Add an initial to tell you apart.',
  notInSong: 'This song has no part for that instrument.',
  spotTaken: 'Someone just took that spot.',
  alreadyPlaying: 'That song has already started.',
  outOfPicks: 'That’s all your picks for now. You get another when one of yours plays.',
  inSongAlready: 'They’re already in that song.',
  enoughSpots: 'That’s enough upcoming songs on that instrument. Play one first, or try another.',
}

async function send(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ problem: Problem; person?: Person }> {
  try {
    const response = await fetch(`/api/queue${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const answer = (await response.json()) as {
      queue?: QueueState
      person?: Person
      reason?: QueueRefusal
    }

    if (!response.ok) {
      const known = answer.reason === undefined ? undefined : REFUSALS[answer.reason]
      return { problem: known ?? 'That didn’t work. Try again.' }
    }

    // With the stream up the change is already on its way, in order with
    // everybody else's; this answer could land after a newer one.
    if (answer.queue && !isConnected()) set(answer.queue)
    return { problem: null, ...(answer.person ? { person: answer.person } : {}) }
  } catch {
    return { problem: 'Couldn’t reach the party computer. Try again.' }
  }
}

const id = encodeURIComponent

export const addPerson = (name: string) => send('POST', '/people', { name })
export const setInstrument = (personId: string, instrument: UsualInstrument) =>
  send('PUT', `/people/${id(personId)}/instrument`, { instrument })

export const pickSong = (songId: string, personId: string) =>
  send('POST', '/entries', { songId, personId })
export const unpickSong = (entryId: string, personId: string) =>
  send('DELETE', `/entries/${id(entryId)}/picks/${id(personId)}`)

export const joinEntry = (entryId: string, instrument: InstrumentGroup, personId: string) =>
  send('POST', `/entries/${id(entryId)}/players`, { instrument, personId })
export const leaveEntry = (entryId: string, personId: string) =>
  send('DELETE', `/entries/${id(entryId)}/players/${id(personId)}`)
/** Moves someone to another spot. `swapWith` is who has it now, if anyone. */
export const reseat = (
  from: { entryId: string; personId: string },
  to: { entryId: string; instrument: InstrumentGroup; swapWith: string | null },
) => send('PUT', `/entries/${id(from.entryId)}/players/${id(from.personId)}`, to)

// The host's own. The server answers 404 to anybody else.
export const setUpParty = (setup: { slots: BandSlots; picks: number; spots: number }) =>
  send('PUT', '/setup', setup)
export const setWifi = (wifi: Wifi | null) => send('PUT', '/wifi', { wifi })
export const removePerson = (personId: string) => send('DELETE', `/people/${id(personId)}`)
/** Puts a song directly before another, or last. */
export const moveEntry = (entryId: string, beforeId: string | null) =>
  send('PUT', `/entries/${id(entryId)}/before`, { beforeId })
export const removeEntry = (entryId: string) => send('DELETE', `/entries/${id(entryId)}`)
export const startNewParty = () => send('DELETE', '')

/**
 * Whether this browser is on the computer running the app, which is what
 * decides if it may set the party up and change the running order, and where
 * guests should go. Only a hint about what to draw: the server checks every
 * request for itself.
 */
export async function askHost(): Promise<{ isHost: boolean; guestUrl: string }> {
  try {
    const response = await fetch('/api/capabilities')
    const answer = (await response.json()) as { settings?: boolean; guestUrl?: string | null }
    return {
      isHost: answer.settings === true,
      guestUrl: answer.guestUrl ?? window.location.origin,
    }
  } catch {
    return { isHost: false, guestUrl: window.location.origin }
  }
}
