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
  instrumentGroup,
  MAX_NAME_LENGTH,
  openSpots,
  songInstruments,
  type BandSlots,
  type InstrumentKey,
  type Person,
  type QueueEntry,
  type QueuePlayer,
  type QueueRefusal,
  type QueueState,
  type Song,
} from '@shared/types.js'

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

export type Refused = { ok: false; reason: QueueRefusal }
export type QueueResult = { ok: true; entry: QueueEntry } | Refused
export type PersonResult = { ok: true; person: Person } | Refused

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

/**
 * How soon the same song has to start again to be the same turn.
 *
 * YARG blanks its file when a song is restarted, exactly as it does at the end,
 * so a band that fails at 80% and hits Restart looks like one that finished.
 * Reloading the song takes seconds, even on a slow disk.
 */
export const RESTART_WINDOW_SECONDS = 30

/** What a party starts from, before anybody has touched anything. */
export function emptyQueue(slots: Readonly<BandSlots> = DEFAULT_BAND_SLOTS): QueueState {
  return { setupDone: false, slots, people: [], entries: [] }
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

const refuse = (reason: QueueRefusal): Refused => ({ ok: false, reason })

export class PartyQueue {
  /** Replaced, never mutated, so a state handed to a subscriber stays as it was. */
  #state: QueueState
  #now: () => number
  #newId: () => string
  /** The last song to leave as finished, in case it turns out to be a restart. */
  #finished: { entry: QueueEntry; at: number } | null = null
  #subscribers = new Set<(state: QueueState) => void>()

  constructor({ initial, now = Date.now, newId = randomUUID }: PartyQueueOptions = {}) {
    this.#state = initial ?? emptyQueue()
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

  // --- People ---------------------------------------------------------------

  /** Put someone on the list, whether the host at the start or a latecomer. */
  addPerson(name: string): PersonResult {
    const tidy = tidyName(name)
    if (tidy === '') return refuse('invalidName')

    const { people } = this.#state
    const key = tidy.toLowerCase()
    if (people.some((other) => other.name.toLowerCase() === key)) return refuse('nameTaken')

    const person: Person = { id: this.#newId(), name: tidy }
    this.#setState({ ...this.#state, people: [...people, person] })
    return { ok: true, person }
  }

  /** Take someone off the list, and out of every song they were in. */
  removePerson(personId: string): boolean {
    const { people, entries } = this.#state
    if (!people.some((person) => person.id === personId)) return false

    this.#setState({
      ...this.#state,
      people: people.filter((person) => person.id !== personId),
      entries: entries
        .map((entry) => ({
          ...entry,
          players: entry.players.filter((player) => player.personId !== personId),
        }))
        .filter((entry) => entry.players.length > 0),
    })
    return true
  }

  // --- Signing up -----------------------------------------------------------

  /**
   * Queue a song, or join it if it is already waiting.
   *
   * The copy being played right now doesn't count: nobody can join that one, so
   * asking for the song again means playing it again later.
   */
  add(song: Song, instrument: InstrumentKey, personId: string): QueueResult {
    const waiting = this.#state.entries.find(
      (entry) => entry.startedAt === null && sameSong(entry, song),
    )
    if (waiting) return this.join(waiting.id, instrument, personId)

    return this.#seat(
      {
        id: this.#newId(),
        songId: song.id,
        hash: song.hash,
        name: song.name,
        artist: song.artist,
        isMaster: song.isMaster,
        lengthSeconds: song.lengthSeconds,
        instruments: songInstruments(song),
        players: [],
        startedAt: null,
      },
      instrument,
      personId,
    )
  }

  /**
   * Take a spot in a queued song.
   *
   * A person has one spot per song, so picking a second instrument moves them.
   * If that move is refused they keep the spot they had.
   */
  join(entryId: string, instrument: InstrumentKey, personId: string): QueueResult {
    const entry = this.#find(entryId)
    if (!entry) return refuse('unknownEntry')
    if (entry.startedAt !== null) return refuse('alreadyPlaying')
    return this.#seat(entry, instrument, personId)
  }

  /**
   * Give up a spot. The song goes too when nobody is left to play it.
   *
   * False when there was no spot to give up, which a double tap makes ordinary.
   */
  leave(entryId: string, personId: string): boolean {
    const entry = this.#find(entryId)
    if (!entry?.players.some((player) => player.personId === personId)) return false

    const players = entry.players.filter((player) => player.personId !== personId)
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
    this.#setState({ ...this.#state, setupDone: true, slots: { ...slots } })
  }

  /** Clear everything for the next party. The instruments probably haven't changed. */
  reset(): void {
    this.#setState(emptyQueue(this.#state.slots))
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

    const finished = this.#finished
    this.#finished = null
    const restarted =
      finished !== null &&
      sameSong(finished.entry, song) &&
      this.#now() - finished.at <= RESTART_WINDOW_SECONDS * 1000

    // The turn that just ended comes before a later one for the same song.
    const entry = restarted
      ? this.#stillHere(finished.entry)
      : this.#state.entries.find((other) => sameSong(other, song))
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
    const waiting = { ...playing, startedAt: null }

    if (elapsedSeconds >= lengthSeconds * FINISHED_FRACTION) {
      this.#finished = { entry: waiting, at: this.#now() }
      this.#setEntries(rest)
    } else {
      this.#setEntries([waiting, ...rest])
    }
  }

  // --------------------------------------------------------------------------

  /** Put someone in an entry, adding the entry to the end if it is new. */
  #seat(entry: QueueEntry, instrument: InstrumentKey, personId: string): QueueResult {
    if (!this.#state.people.some((person) => person.id === personId)) return refuse('unknownPerson')
    if (!entry.instruments.includes(instrument)) return refuse('notInSong')

    const others = entry.players.filter((player) => player.personId !== personId)
    const open = openSpots({ ...entry, players: others }, this.#state.slots)
    if (!open[instrumentGroup(instrument)]) return refuse('spotTaken')

    const player: QueuePlayer = { personId, instrument }
    const index = entry.players.findIndex((other) => other.personId === personId)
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

  /** The entry without anyone the host has since removed, or undefined if that is everyone. */
  #stillHere(entry: QueueEntry): QueueEntry | undefined {
    const known = new Set(this.#state.people.map((person) => person.id))
    const players = entry.players.filter((player) => known.has(player.personId))
    return players.length === 0 ? undefined : { ...entry, players }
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
