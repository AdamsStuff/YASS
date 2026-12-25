/** Questions the party screens ask about the queue. Pure, so they can be tested without a browser. */

import {
  INSTRUMENT_GROUPS,
  openSpots,
  type InstrumentGroup,
  type NowPlaying,
  type Person,
  type QueueEntry,
  type QueueState,
  type UsualInstrument,
  type Wifi,
} from '@shared/types'

export const INSTRUMENT_NAMES: Record<InstrumentGroup, string> = {
  guitar: 'Guitar',
  bass: 'Bass',
  drums: 'Drums',
  keys: 'Keys',
  vocals: 'Vocals',
}

/** What somebody can say they usually play here: whatever the room has, or anything. */
export const usualChoices = (queue: QueueState): UsualInstrument[] => [
  ...INSTRUMENT_GROUPS.filter((group) => queue.slots[group] > 0),
  'any',
]

export const waitingSongs = (queue: QueueState) =>
  queue.entries.filter((entry) => entry.startedAt === null)

export const playingSong = (queue: QueueState) =>
  queue.entries.find((entry) => entry.startedAt !== null) ?? null

/** A song on screen, whether or not it came from the queue. */
export interface NowSong {
  name: string
  artist: string
  hash: string | null
  /** Null when the host put on something nobody picked. */
  entry: QueueEntry | null
}

/** What to show as playing: the queue's own song, or else whatever YARG says. */
export function nowSong(queue: QueueState, { playing, song }: NowPlaying): NowSong | null {
  const entry = playingSong(queue)
  if (entry) return { name: entry.name, artist: entry.artist, hash: entry.hash, entry }
  if (!playing || !song) return null
  return { name: song.name, artist: song.artist, hash: song.hash, entry: null }
}

export const nameOf = (queue: QueueState, personId: string) =>
  queue.people.find(({ id }) => id === personId)?.name ?? 'Someone'

export const seatOf = (entry: QueueEntry, personId: string | null) =>
  entry.players.find((player) => player.personId === personId)?.instrument ?? null

/** The instruments somebody could still take in this song. */
export function openGroups(entry: QueueEntry, queue: QueueState): InstrumentGroup[] {
  const open = openSpots(entry, queue.slots)
  return entry.instruments.filter((group) => (open[group] ?? 0) > 0)
}

/** This person's songs that haven't been played yet. */
export const picksOf = (queue: QueueState, personId: string) =>
  waitingSongs(queue).filter((entry) => entry.pickedBy.includes(personId))

/**
 * Who should be asked to fill the open spots in a song: for each one, the
 * person who usually plays it and has had the least of the night so far. People
 * who play anything are asked too, for one spot in a song at most.
 *
 * Songs still to come count as well as songs played, or the first person to sit
 * out would be named beside every song in the list. People already holding that
 * instrument in enough songs are left out, because the server would refuse them.
 */
export function suggestions(
  entry: QueueEntry,
  queue: QueueState,
): { person: Person; instrument: InstrumentGroup }[] {
  const waiting = waitingSongs(queue)
  const regulars = (group: InstrumentGroup) =>
    queue.people.filter((person) => person.instrument === group)
  const flexible = queue.people.filter((person) => person.instrument === 'any')
  const asked = new Set<string>()
  // Scarcest first, so that somebody who plays anything goes where they are missed.
  const groups = openGroups(entry, queue).sort((a, b) => regulars(a).length - regulars(b).length)

  return groups.flatMap((instrument) => {
    let best: { person: Person; turns: number } | null = null
    for (const person of [...regulars(instrument), ...flexible]) {
      if (asked.has(person.id) || seatOf(entry, person.id) !== null) continue

      const seats = queue.entries.filter((other) => seatOf(other, person.id) !== null)
      const held = waiting.filter(
        (other) => seatOf(other, person.id) === instrument && !other.pickedBy.includes(person.id),
      )
      if (held.length >= queue.spots && !entry.pickedBy.includes(person.id)) continue

      const turns = person.played + seats.length
      if (best === null || turns < best.turns) best = { person, turns }
    }
    if (best === null) return []
    asked.add(best.person.id)
    return [{ person: best.person, instrument }]
  })
}

/** The one line a phone's owner opens the app for. */
export function headline(queue: QueueState, personId: string | null): string {
  if (personId !== null) {
    const playing = playingSong(queue)
    if (playing && seatOf(playing, personId)) return 'You’re on now'

    const index = waitingSongs(queue).findIndex((entry) => seatOf(entry, personId) !== null)
    if (index === 0) return 'You’re up next'
    if (index > 0) return `You’re up in ${index + 1} songs`
  }
  return waitingSongs(queue).length > 0 ? 'Jump in on a song' : 'Pick the first song'
}

/** What phone cameras read as "join this network". */
export function wifiCode({ name, password }: Wifi): string {
  const escape = (text: string) => text.replace(/[\\;,:"]/g, '\\$&')
  return password === ''
    ? `WIFI:T:nopass;S:${escape(name)};;`
    : `WIFI:T:WPA;S:${escape(name)};P:${escape(password)};;`
}
