/**
 * The party queue: who is playing what, and in which order.
 *
 * Pure state. No HTTP, no disk, no watcher: the clock and the id generator are
 * passed in, every change goes out through `subscribe`, and `store.ts` is just
 * one subscriber. That is what lets the rules below be tested without a server
 * or a game.
 *
 * YARG cannot be told what to play, so this list only ever *follows* it. Two
 * facts from `currentSong.json` drive everything automatic here, "this song
 * started" and "nothing is playing", and the second does not say whether the
 * song was finished or quit. `songEnded` guesses from the time elapsed.
 *
 * The entry YARG is playing, when there is one, is always first in the list.
 * Every method that reorders keeps that true, so "up next" is simply whatever
 * comes after it.
 */

import { randomUUID } from 'node:crypto'

import {
  INSTRUMENTS,
  type InstrumentGroup,
  type InstrumentKey,
  type Song,
} from '@shared/types.js'

/**
 * How many people can play each group of instruments at once.
 *
 * Counted by group rather than by instrument because the limit is the plastic
 * in the room: Drums and Pro Drums are two charts for the same kit. A second
 * guitar controller is `guitar: 2`; `0` means nobody owns one.
 */
export type BandSlots = Record<InstrumentGroup, number>

export const DEFAULT_BAND_SLOTS: Readonly<BandSlots> = {
  guitar: 1,
  bass: 1,
  drums: 1,
  keys: 0,
  vocals: 1,
}

/**
 * The share of a song that has to elapse before its end counts as finished.
 *
 * Half, not most: this is wall-clock time, and a song played at a faster speed
 * is genuinely over well before its listed length.
 */
export const FINISHED_FRACTION = 0.5

/** Stands in for the length of a chart that never gave one. */
export const ASSUMED_LENGTH_SECONDS = 180

export const MAX_NAME_LENGTH = 24

export interface Guest {
  /**
   * The random id the guest's phone made up and remembers.
   *
   * It is the only thing proving a spot is theirs, so it works like a password:
   * **never send one guest's id to another guest.**
   */
  id: string
  name: string
}

export interface QueuePlayer {
  guestId: string
  name: string
  instrument: InstrumentKey
}

/**
 * One queued song.
 *
 * The song's details are copied in rather than looked up, so that an entry
 * survives a rescan, a restart, or a library that failed to load.
 */
export interface QueueEntry {
  id: string
  songId: string
  hash: string | null
  name: string
  artist: string
  lengthSeconds: number | null
  /** The instruments this song has a chart for. */
  instruments: readonly InstrumentKey[]
  /** In the order they signed up. Never empty. */
  players: readonly QueuePlayer[]
  /** Epoch ms when YARG started this song, or null while it waits. */
  startedAt: number | null
}

export interface QueueState {
  slots: Readonly<BandSlots>
  entries: readonly QueueEntry[]
}

export type QueueRefusal =
  /** The entry is gone: played, removed, or its last player left. */
  | 'unknownEntry'
  /** The name is empty once tidied. */
  | 'invalidName'
  /** The song has no chart for that instrument. */
  | 'notInSong'
  /** Everyone's spot for that kind of instrument is taken, or there are none. */
  | 'spotTaken'
  /** The song is already being played, so its line-up and place are fixed. */
  | 'alreadyPlaying'

export type QueueResult = { ok: true; entry: QueueEntry } | { ok: false; reason: QueueRefusal }

/** What identifies a song to the queue. `Song` and the now-playing song both fit. */
export interface SongKey {
  hash: string | null
  /** `Song.id`, or null for a song that isn't in the library. */
  id: string | null
}

export interface PartyQueueOptions {
  initial?: QueueState
  now?: () => number
  newId?: () => string
}

const GROUP_OF = new Map<InstrumentKey, InstrumentGroup>(
  INSTRUMENTS.map(({ key, group }) => [key, group]),
)

function groupOf(instrument: InstrumentKey): InstrumentGroup {
  return GROUP_OF.get(instrument)!
}

/**
 * Hash first, because two copies of one chart share a hash but have different
 * ids (see `library.ts`), and YARG only reports the hash.
 */
function sameSong(entry: QueueEntry, song: SongKey): boolean {
  if (entry.hash !== null && song.hash !== null) return entry.hash === song.hash
  return entry.songId === song.id
}

/** One line, no control characters, no longer than a phone can show. */
export function tidyName(name: string): string {
  const oneLine = name.replace(/[\p{Cc}\s]+/gu, ' ').trim()
  // By code point, so the cut can't land in the middle of an emoji.
  return [...oneLine].slice(0, MAX_NAME_LENGTH).join('').trim()
}

/**
 * How many more people can join, for each instrument group the song has.
 *
 * Groups with no slots at all are left out, so everything listed is something
 * the room could play. Can't go below zero, even when the host has since
 * lowered the limit under people already signed up.
 */
export function openSpots(
  entry: QueueEntry,
  slots: Readonly<BandSlots>,
): Partial<Record<InstrumentGroup, number>> {
  const open: Partial<Record<InstrumentGroup, number>> = {}
  for (const group of new Set(entry.instruments.map(groupOf))) {
    if (slots[group] === 0) continue
    const taken = entry.players.filter((player) => groupOf(player.instrument) === group).length
    open[group] = Math.max(0, slots[group] - taken)
  }
  return open
}

const refuse = (reason: QueueRefusal): QueueResult => ({ ok: false, reason })

export class PartyQueue {
  /** Replaced, never mutated, so a state handed to a subscriber stays as it was. */
  #state: QueueState
  #now: () => number
  #newId: () => string
  #subscribers = new Set<(state: QueueState) => void>()

  constructor({ initial, now = Date.now, newId = randomUUID }: PartyQueueOptions = {}) {
    this.#state = initial ?? { slots: DEFAULT_BAND_SLOTS, entries: [] }
    this.#now = now
    this.#newId = newId
  }

  get state(): QueueState {
    return this.#state
  }

  subscribe(listener: (state: QueueState) => void): () => void {
    this.#subscribers.add(listener)
    return () => this.#subscribers.delete(listener)
  }

  // --- Guests ---------------------------------------------------------------

  /**
   * Queue a song, or join it if it is already waiting.
   *
   * The copy being played right now doesn't count: nobody can join that one, so
   * asking for the song again means playing it again later.
   */
  add(song: Song, instrument: InstrumentKey, guest: Guest): QueueResult {
    const waiting = this.#state.entries.find(
      (entry) => entry.startedAt === null && sameSong(entry, song),
    )
    if (waiting) return this.join(waiting.id, instrument, guest)

    return this.#seat(
      {
        id: this.#newId(),
        songId: song.id,
        hash: song.hash,
        name: song.name,
        artist: song.artist,
        lengthSeconds: song.lengthSeconds,
        instruments: INSTRUMENTS.map(({ key }) => key).filter(
          (key) => song.difficulties[key] !== null,
        ),
        players: [],
        startedAt: null,
      },
      instrument,
      guest,
    )
  }

  /**
   * Take a spot in a queued song.
   *
   * A guest has one spot per song, so picking a second instrument moves them.
   * If that move is refused they keep the spot they had.
   */
  join(entryId: string, instrument: InstrumentKey, guest: Guest): QueueResult {
    const entry = this.#find(entryId)
    if (!entry) return refuse('unknownEntry')
    if (entry.startedAt !== null) return refuse('alreadyPlaying')
    return this.#seat(entry, instrument, guest)
  }

  /**
   * Give up a spot. The song goes too when nobody is left to play it.
   *
   * False when there was no spot to give up, which a double tap makes ordinary.
   */
  leave(entryId: string, guestId: string): boolean {
    const entry = this.#find(entryId)
    if (!entry?.players.some((player) => player.guestId === guestId)) return false

    const players = entry.players.filter((player) => player.guestId !== guestId)
    this.#setEntries(
      players.length === 0
        ? this.#without(entryId)
        : this.#state.entries.map((other) => (other === entry ? { ...entry, players } : other)),
    )
    return true
  }

  // --- The host -------------------------------------------------------------

  /** Take a song off the queue, playing or not. */
  remove(entryId: string): boolean {
    if (!this.#find(entryId)) return false
    this.#setEntries(this.#without(entryId))
    return true
  }

  /** Let the song behind this one go first, for a band that isn't ready yet. */
  skip(entryId: string): QueueResult {
    const { entries } = this.#state
    const index = entries.findIndex((entry) => entry.id === entryId)
    // Two along, because `move` puts it *before* what it is given.
    return this.move(entryId, entries[index + 2]?.id ?? null)
  }

  /**
   * Put a song directly before another, or last when `beforeId` is null.
   *
   * Named by neighbour rather than by position because the list can advance
   * while the host is still dragging, and a position would then mean a
   * different place from the one they were looking at.
   */
  move(entryId: string, beforeId: string | null): QueueResult {
    const entry = this.#find(entryId)
    if (!entry) return refuse('unknownEntry')
    if (entry.startedAt !== null) return refuse('alreadyPlaying')
    if (beforeId === entryId) return { ok: true, entry }

    const rest = this.#without(entryId)
    let index = rest.length
    if (beforeId !== null) {
      index = rest.findIndex((other) => other.id === beforeId)
      if (index === -1) return refuse('unknownEntry')
      // Nothing goes ahead of the song being played.
      if (rest[index]!.startedAt !== null) return refuse('alreadyPlaying')
    }

    this.#setEntries(rest.toSpliced(index, 0, entry))
    return { ok: true, entry }
  }

  /**
   * Change what the room has to play on.
   *
   * People already signed up keep their spots even if there is no longer room
   * for them; sorting that out is a conversation, not something to do silently.
   */
  setSlots(slots: BandSlots): void {
    this.#setState({ ...this.#state, slots: { ...slots } })
  }

  // --- The game -------------------------------------------------------------

  /**
   * YARG started a song.
   *
   * If it is queued, wherever it is, it becomes the one playing and goes to the
   * front. If not, the host is playing something else and the queue waits.
   *
   * Safe to repeat for a song already playing, which is ordinary: the watcher
   * also reports the current song after a library reload, and again after a
   * restart of this app. The original start time is kept.
   */
  songStarted(song: SongKey): void {
    const playing = this.#playing()
    if (playing && sameSong(playing, song)) return
    // One song straight into another, with the blank in between never seen.
    if (playing) this.songEnded()

    const entry = this.#state.entries.find((other) => sameSong(other, song))
    if (!entry) return
    this.#setEntries([{ ...entry, startedAt: this.#now() }, ...this.#without(entry.id)])
  }

  /**
   * YARG is playing nothing.
   *
   * A song that ran long enough is done and leaves the queue. One that stopped
   * early was probably restarted or picked by mistake, so it waits at the front
   * with its players, and the host can remove it if they really did give up.
   *
   * Must also be called once at startup if nothing is playing then: a song that
   * was playing when this app closed is still marked so in the saved queue, and
   * the watcher only reports changes.
   */
  songEnded(): void {
    const playing = this.#playing()
    if (!playing) return

    const elapsedSeconds = (this.#now() - playing.startedAt!) / 1000
    const lengthSeconds = playing.lengthSeconds ?? ASSUMED_LENGTH_SECONDS
    const rest = this.#without(playing.id)

    this.#setEntries(
      elapsedSeconds >= lengthSeconds * FINISHED_FRACTION
        ? rest
        : [{ ...playing, startedAt: null }, ...rest],
    )
  }

  // --------------------------------------------------------------------------

  /** Put a guest in an entry, adding the entry to the end if it is new. */
  #seat(entry: QueueEntry, instrument: InstrumentKey, guest: Guest): QueueResult {
    const name = tidyName(guest.name)
    if (name === '') return refuse('invalidName')
    if (!entry.instruments.includes(instrument)) return refuse('notInSong')

    const others = entry.players.filter((player) => player.guestId !== guest.id)
    const open = openSpots({ ...entry, players: others }, this.#state.slots)
    if (!open[groupOf(instrument)]) return refuse('spotTaken')

    const player: QueuePlayer = { guestId: guest.id, name, instrument }
    const index = entry.players.findIndex((other) => other.guestId === guest.id)
    const seated: QueueEntry = {
      ...entry,
      players: index === -1 ? [...others, player] : entry.players.with(index, player),
    }

    const { entries } = this.#state
    this.#setEntries(
      entries.includes(entry)
        ? entries.map((other) => (other === entry ? seated : other))
        : [...entries, seated],
    )
    return { ok: true, entry: seated }
  }

  #find(entryId: string): QueueEntry | undefined {
    return this.#state.entries.find((entry) => entry.id === entryId)
  }

  #without(entryId: string): QueueEntry[] {
    return this.#state.entries.filter((entry) => entry.id !== entryId)
  }

  #playing(): QueueEntry | undefined {
    return this.#state.entries.find((entry) => entry.startedAt !== null)
  }

  #setEntries(entries: readonly QueueEntry[]): void {
    this.#setState({ ...this.#state, entries })
  }

  #setState(state: QueueState): void {
    this.#state = state
    for (const listener of this.#subscribers) {
      // Same contract as the library fan-out in `state.ts`: one broken stream
      // must not stop the rest of the room from being told.
      try {
        listener(state)
      } catch (error) {
        console.error('[queue] subscriber:', error)
      }
    }
  }
}
