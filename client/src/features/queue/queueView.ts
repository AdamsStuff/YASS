/** Questions the screens ask about a queue. Pure, so they can be tested without a browser. */

import type { InstrumentKey, QueueEntry, QueueState } from '@shared/types'
import { INSTRUMENTS } from '@shared/types'

export function instrumentLabel(key: InstrumentKey): string {
  return INSTRUMENTS.find((instrument) => instrument.key === key)!.label
}

/**
 * The entry somebody queueing this song would join, if there is one.
 *
 * Has to agree with `sameSong` and `add` on the server: hash before id, and
 * never the copy already being played.
 */
export function waitingEntry(
  queue: QueueState,
  song: { id: string; hash: string | null },
): QueueEntry | null {
  return (
    queue.entries.find(
      (entry) =>
        entry.startedAt === null &&
        (entry.hash !== null && song.hash !== null
          ? entry.hash === song.hash
          : entry.songId === song.id),
    ) ?? null
  )
}

/**
 * How many waiting songs come before this one: 0 is next up, and null means it
 * is being played, or gone. The song being played doesn't count, because
 * everyone can already hear that one.
 */
export function songsBefore(queue: QueueState, entryId: string): number | null {
  const waiting = queue.entries.filter((entry) => entry.startedAt === null)
  const index = waiting.findIndex((entry) => entry.id === entryId)
  return index === -1 ? null : index
}

/** `up next`, `up in 2 songs`. Lowercase, like every label; see `DESIGN.md`. */
export function turnLabel(before: number): string {
  return before === 0 ? 'up next' : `up in ${before + 1} songs`
}

/** What the queue button says to the person whose phone this is. */
export function buttonLabel(
  queue: QueueState,
  personId: string | null,
): { text: string; yours: boolean } {
  const yours = queue.entries.find((entry) =>
    entry.players.some((player) => player.personId === personId),
  )
  if (yours?.startedAt != null) return { text: 'you’re on', yours: true }
  if (yours && songsBefore(queue, yours.id) === 0) return { text: 'you’re next', yours: true }

  const waiting = queue.entries.filter((entry) => entry.startedAt === null).length
  return { text: waiting === 0 ? 'queue' : `queue ${waiting}`, yours: false }
}
