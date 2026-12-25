/**
 * The party queue: who is playing what, and in which order.
 *
 * Everyone picks a few songs up front, `#placeFor` mixes them so that turns go
 * round the room, and the rest of the night is people joining each other's
 * songs. Two limits keep it even without a referee: how many songs a person can
 * have waiting, and how many upcoming songs they can hold one instrument in.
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
  bestSpot,
  holdsEnough,
  MAX_NAME_LENGTH,
  openSpots,
  songGroups,
  type BandSlots,
  type InstrumentGroup,
  type Person,
  type QueueEntry,
  type QueuePlayer,
  type QueueRefusal,
  type QueueState,
  type Song,
  type UsualInstrument,
} from '@shared/types.js'

export const DEFAULT_BAND_SLOTS: Readonly<BandSlots> = {
  guitar: 1,
  bass: 1,
  drums: 1,
  keys: 0,
  vocals: 1,
}

export const DEFAULT_PICKS = 5
export const DEFAULT_SPOTS = 2

/** What the host decides about the party. */
export interface PartySetup {
  slots: BandSlots
  picks: number
  spots: number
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
  name: string
  artist: string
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
export function emptyQueue({
  slots = DEFAULT_BAND_SLOTS,
  picks = DEFAULT_PICKS,
  spots = DEFAULT_SPOTS,
  wifi = 0,
}: Partial<Pick<QueueState, 'slots' | 'picks' | 'spots' | 'wifi'>> = {}): QueueState {
  return { setupDone: false, slots, picks, spots, wifi, people: [], entries: [] }
}

/**
 * Hash first, because two copies of one chart share a hash but have different
 * ids (see `library.ts`), and YARG only reports the hash.
 */
function sameSong(entry: QueueEntry, song: Pick<SongKey, 'hash' | 'id'>): boolean {
  if (entry.hash !== null && song.hash !== null) return entry.hash === song.hash
  return entry.songId === song.id
}

const titleOf = ({ name, artist }: Pick<SongKey, 'name' | 'artist'>) =>
  `${name.trim()}\n${artist.trim()}`.toLowerCase()

/**
 * The entry for what YARG started: that chart, or else another chart of the song.
 *
 * Libraries often hold a song twice, from two charters, and in YARG's list the
 * two look alike. The band is up there playing it either way. The exact chart is
 * looked for everywhere first, in case both are queued.
 */
function findStarted(entries: readonly QueueEntry[], song: SongKey): QueueEntry | undefined {
  return (
    entries.find((entry) => sameSong(entry, song)) ??
    (song.name.trim() === ''
      ? undefined
      : entries.find((entry) => titleOf(entry) === titleOf(song)))
  )
}

/** One line, no control characters, no longer than a phone can show. */
export function tidyName(name: string): string {
  const oneLine = name.replace(/[\p{Cc}\s]+/gu, ' ').trim()
  // By code point, so the cut can't land in the middle of an emoji.
  return [...oneLine].slice(0, MAX_NAME_LENGTH).join('').trim()
}

/** Whether anybody still has a stake in this song. */
const wanted = (entry: QueueEntry) => entry.players.length > 0 || entry.pickedBy.length > 0

/** The entry with one person out of it altogether. */
const dropped = (entry: QueueEntry, personId: string): QueueEntry => ({
  ...entry,
  pickedBy: entry.pickedBy.filter((id) => id !== personId),
  players: entry.players.filter((player) => player.personId !== personId),
})

const refuse = (reason: QueueRefusal): Refused => ({ ok: false, reason })

export class PartyQueue {
  /** Replaced, never mutated, so a state handed to a subscriber stays as it was. */
  #state: QueueState
  #now: () => number
  #newId: () => string
  /** The last song to leave as finished, in case it turns out to be a restart. */
  #finished: { entry: QueueEntry; at: number } | null = null
  /**
   * What was ahead of the song being played when it started. Lost if this app
   * closes, and then a song that ends early just stays at the front.
   */
  #jumped: ReadonlySet<string> = new Set()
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
  addPerson(name: string, instrument: UsualInstrument | null = null): PersonResult {
    const tidy = tidyName(name)
    if (tidy === '') return refuse('invalidName')

    const { people } = this.#state
    const key = tidy.toLowerCase()
    if (people.some((other) => other.name.toLowerCase() === key)) return refuse('nameTaken')

    const person: Person = { id: this.#newId(), name: tidy, instrument, played: 0, lastTurn: null }
    this.#setState({ ...this.#state, people: [...people, person] })
    return { ok: true, person }
  }

  /** Change what someone usually plays. Songs they are already in stay as they are. */
  setInstrument(personId: string, instrument: UsualInstrument): boolean {
    const { people } = this.#state
    if (!people.some((person) => person.id === personId)) return false
    this.#setState({
      ...this.#state,
      people: people.map((person) => (person.id === personId ? { ...person, instrument } : person)),
    })
    return true
  }

  /** Take someone off the list, and out of every song they were in or picked. */
  removePerson(personId: string): boolean {
    const { people, entries } = this.#state
    if (!people.some((person) => person.id === personId)) return false

    this.#setState({
      ...this.#state,
      people: people.filter((person) => person.id !== personId),
      entries: entries.map((entry) => dropped(entry, personId)).filter(wanted),
    })
    return true
  }

  // --- Picking --------------------------------------------------------------

  /**
   * Pick a song, which queues it and seats the picker on their usual instrument.
   *
   * A song somebody else has waiting is queued once and shared. It may move up,
   * because it now counts as this person's turn too, and never moves down.
   *
   * The seat is a convenience, so not getting one is no reason to refuse: the
   * song may have no part for them, or somebody else may be on it already.
   *
   * The copy being played right now doesn't count as waiting: nobody can join
   * that one, so asking for the song again means playing it again later.
   */
  pick(song: Song, personId: string): QueueResult {
    const person = this.#state.people.find(({ id }) => id === personId)
    if (!person) return refuse('unknownPerson')

    const waiting = this.#state.entries.find(
      (entry) => entry.startedAt === null && sameSong(entry, song),
    )
    if (waiting?.pickedBy.includes(personId)) return { ok: true, entry: waiting }
    const picked = this.#state.entries.filter(
      (entry) => entry.startedAt === null && entry.pickedBy.includes(personId),
    )
    if (picked.length >= this.#state.picks) return refuse('outOfPicks')

    const entry: QueueEntry = waiting ?? {
      id: this.#newId(),
      songId: song.id,
      hash: song.hash,
      name: song.name,
      artist: song.artist,
      isMaster: song.isMaster,
      lengthSeconds: song.lengthSeconds,
      instruments: songGroups(song),
      pickedBy: [],
      players: [],
      startedAt: null,
    }
    let mine: QueueEntry = { ...entry, pickedBy: [...entry.pickedBy, personId] }
    const seated = mine.players.some((player) => player.personId === personId)
    const instrument = seated ? null : bestSpot(mine, this.#state, person)
    if (instrument) mine = { ...mine, players: [...mine.players, { personId, instrument }] }

    const place = this.#placeFor(person)
    const { entries } = this.#state
    const now = waiting ? entries.indexOf(waiting) : Infinity
    this.#setEntries(
      now <= place
        ? entries.map((other) => (other === waiting ? mine : other))
        : entries.toSpliced(place, 0, mine).filter((other) => other !== waiting),
    )
    return { ok: true, entry: mine }
  }

  /** Take a pick back, and its seat. The song stays if anyone else wants it. */
  unpick(entryId: string, personId: string): boolean {
    const entry = this.#find(entryId)
    if (!entry?.pickedBy.includes(personId) || entry.startedAt !== null) return false
    this.#replace(entry, dropped(entry, personId))
    return true
  }

  /**
   * Where this person's next pick goes.
   *
   * Songs are in rounds: everyone's first waiting song, then everyone's second,
   * and so on, so nobody's picks bunch up however early they chose them. A
   * latecomer therefore lands in the round that is on now rather than at the end
   * of the night. Inside a round, whoever's last pick was longest ago goes first,
   * and between two who haven't had one, whoever has played less.
   *
   * Not simply whoever has played less: everybody joins everybody's songs, so
   * someone who only plays their own stays behind all night. Picking those one
   * at a time then put each one next, and got them every second song.
   *
   * Counted from what is waiting instead of being stored, so it stays right
   * after songs are played, skipped or taken back. Songs already queued are
   * only ever pushed along by one, and the one that is up next not even that:
   * its band may already be holding their instruments.
   */
  #placeFor(person: Person): number {
    const { entries, people } = this.#state
    const byId = new Map(people.map((other) => [other.id, other]))
    const playing = this.#playing()
    // A turn that is going on now is the latest there is.
    const turnOf = (id: string) =>
      playing?.pickedBy.includes(id) ? Infinity : (byId.get(id)?.lastTurn ?? 0)
    const seen = new Map<string, number>()
    const waiting = entries.filter((entry) => entry.startedAt === null)
    const round = 1 + waiting.filter((entry) => entry.pickedBy.includes(person.id)).length

    let place = entries.length
    entries.forEach((entry, index) => {
      if (entry.startedAt !== null || entry.pickedBy.length === 0) return
      for (const id of entry.pickedBy) seen.set(id, (seen.get(id) ?? 0) + 1)
      const itsRound = Math.min(...entry.pickedBy.map((id) => seen.get(id)!))
      const itsTurn = Math.min(...entry.pickedBy.map(turnOf))
      const itsPlayed = Math.min(...entry.pickedBy.map((id) => byId.get(id)?.played ?? 0))
      const goesAfter =
        itsRound > round ||
        (itsRound === round &&
          (itsTurn > turnOf(person.id) ||
            (itsTurn === turnOf(person.id) && itsPlayed > person.played)))
      if (goesAfter && place === entries.length) place = index
    })

    const upNext = entries.findIndex((entry) => entry.startedAt === null)
    return upNext === -1 ? place : Math.max(place, upNext + 1)
  }

  // --- Joining --------------------------------------------------------------

  /**
   * Take a spot in a waiting song, or move to another one in it.
   *
   * If a move is refused they keep the spot they had. The limit on holding one
   * instrument leaves out a person's own picks, which the mix has already
   * spread through the night.
   */
  join(entryId: string, instrument: InstrumentGroup, personId: string): QueueResult {
    const entry = this.#find(entryId)
    if (!entry) return refuse('unknownEntry')
    if (entry.startedAt !== null) return refuse('alreadyPlaying')
    if (!this.#state.people.some((person) => person.id === personId)) return refuse('unknownPerson')
    if (!entry.instruments.includes(instrument)) return refuse('notInSong')

    const others = entry.players.filter((player) => player.personId !== personId)
    if (!openSpots({ ...entry, players: others }, this.#state.slots)[instrument]) {
      return refuse('spotTaken')
    }
    if (holdsEnough(personId, instrument, entry, this.#state)) return refuse('enoughSpots')

    const player: QueuePlayer = { personId, instrument }
    const index = entry.players.findIndex((other) => other.personId === personId)
    const seated: QueueEntry = {
      ...entry,
      players: index === -1 ? [...others, player] : entry.players.with(index, player),
    }
    this.#replace(entry, seated)
    return { ok: true, entry: seated }
  }

  /**
   * Move somebody from their spot to any other, in the same song or not.
   *
   * `swapWith` is who the mover saw in that spot, or null for an open one. They
   * trade places. Naming them means that a spot which changed hands during the
   * drag is refused instead of moving whoever is there now.
   *
   * One change rather than a leave and a join, so a refusal leaves everybody
   * where they were. Songs picked stay picked: only the seats move.
   */
  reseat(
    fromId: string,
    personId: string,
    to: { entryId: string; instrument: InstrumentGroup; swapWith: string | null },
  ): QueueResult {
    const from = this.#find(fromId)
    const target = this.#find(to.entryId)
    if (!from || !target) return refuse('unknownEntry')
    if (from.startedAt !== null || target.startedAt !== null) return refuse('alreadyPlaying')
    const seat = from.players.find((player) => player.personId === personId)
    if (!seat) return refuse('unknownPerson')
    if (!target.instruments.includes(to.instrument)) return refuse('notInSong')
    if (to.swapWith === personId) return { ok: true, entry: target }

    const other = target.players.find((player) => player.personId === to.swapWith)
    if (to.swapWith !== null && other?.instrument !== to.instrument) return refuse('spotTaken')
    if (from !== target) {
      const isIn = (entry: QueueEntry, id: string) => entry.players.some((p) => p.personId === id)
      if (isIn(target, personId) || (other && isIn(from, other.personId))) {
        return refuse('inSongAlready')
      }
      if (other && !from.instruments.includes(seat.instrument)) return refuse('notInSong')
    }
    if (!other) {
      const staying = target.players.filter((player) => player.personId !== personId)
      if (!openSpots({ ...target, players: staying }, this.#state.slots)[to.instrument]) {
        return refuse('spotTaken')
      }
    }
    if (
      holdsEnough(personId, to.instrument, target, this.#state, from) ||
      (other && holdsEnough(other.personId, seat.instrument, from, this.#state, target))
    ) {
      return refuse('enoughSpots')
    }

    const mover: QueuePlayer = { personId, instrument: to.instrument }
    const swapped = other && { personId: other.personId, instrument: seat.instrument }
    const change = (entry: QueueEntry): QueueEntry => {
      if (entry !== from && entry !== target) return entry
      let players = entry.players.flatMap((player) => {
        if (player === seat) return swapped ? [swapped] : []
        return player === other ? [mover] : [player]
      })
      if (entry === target && !other) players = [...players, mover]
      return { ...entry, players }
    }
    this.#setEntries(this.#state.entries.map(change).filter(wanted))
    return { ok: true, entry: this.#find(target.id)! }
  }

  /**
   * Give up a spot. The song stays while it is still somebody's pick.
   *
   * False when there was no spot to give up, which a double tap makes ordinary.
   */
  leave(entryId: string, personId: string): boolean {
    const entry = this.#find(entryId)
    if (!entry?.players.some((player) => player.personId === personId)) return false
    this.#replace(entry, {
      ...entry,
      players: entry.players.filter((player) => player.personId !== personId),
    })
    return true
  }

  // --- The host -------------------------------------------------------------

  /** Take a song off the queue, playing or not. */
  remove(entryId: string): boolean {
    if (!this.#find(entryId)) return false
    this.#setEntries(this.#without(entryId))
    return true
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
   * Change what the room has to play on, and how much each person can ask for.
   *
   * People already signed up keep their spots even if there is no longer room
   * for them; sorting that out is a conversation, not something to do silently.
   */
  setUp({ slots, picks, spots }: PartySetup): void {
    this.#setState({ ...this.#state, setupDone: true, slots: { ...slots }, picks, spots })
  }

  /** Tell every screen that the Wi-Fi changed, without saying what it is. */
  wifiChanged(isSet: boolean): void {
    // The time, not a count: a count starts over when the Wi-Fi is taken away, and
    // a phone that slept through that would take the new one for the old.
    this.#setState({ ...this.#state, wifi: isSet ? this.#now() : 0 })
  }

  /** Clear everything for the next party. The setup probably hasn't changed. */
  reset(): void {
    this.#setState(emptyQueue(this.#state))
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
    if (playing && findStarted(this.#state.entries, song) === playing) return
    // One song straight into another, with the blank in between never seen.
    if (playing) this.songEnded()

    const finished = this.#finished
    this.#finished = null
    const { entries } = this.#state
    const recent =
      finished !== null && this.#now() - finished.at <= RESTART_WINDOW_SECONDS * 1000
        ? [finished.entry]
        : []

    // The turn that just ended comes before a later one for the same song.
    const found = findStarted([...recent, ...entries], song)
    const restarted = found !== undefined && found === finished?.entry
    const entry = restarted ? this.#stillHere(found) : found
    if (!entry) return
    this.#jumped = new Set(entries.slice(0, Math.max(0, entries.indexOf(entry))).map(({ id }) => id))
    // It counted as played when it seemed to be over, and it wasn't.
    if (restarted) this.#countPlayed(entry, -1)
    this.#setEntries([{ ...entry, startedAt: this.#now() }, ...this.#without(entry.id)])
  }

  /**
   * YARG is playing nothing.
   *
   * A song that ran long enough is done and leaves the queue. One that stopped
   * early was probably restarted or picked by mistake, so it goes back to where
   * it was: at the front if it was up next, and otherwise behind the songs it
   * had jumped, whose bands are still waiting. The host can remove it if they
   * really did give up.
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
      this.#countPlayed(playing, 1)
      this.#setEntries(rest)
    } else {
      const place = rest.findLastIndex((entry) => this.#jumped.has(entry.id)) + 1
      this.#setEntries(rest.toSpliced(place, 0, waiting))
    }
  }

  // --------------------------------------------------------------------------

  /** Swap one entry for its newer self, or drop it when nobody wants it any more. */
  #replace(entry: QueueEntry, next: QueueEntry): void {
    this.#setEntries(
      wanted(next)
        ? this.#state.entries.map((other) => (other === entry ? next : other))
        : this.#without(entry.id),
    )
  }

  /** `lastTurn` isn't put back for a restart: the song is on again, and ending it sets it anew. */
  #countPlayed(entry: QueueEntry, change: 1 | -1): void {
    const ids = new Set(entry.players.map((player) => player.personId))
    this.#state = {
      ...this.#state,
      people: this.#state.people.map((person) => ({
        ...person,
        played: person.played + (ids.has(person.id) ? change : 0),
        lastTurn:
          change === 1 && entry.pickedBy.includes(person.id) ? this.#now() : person.lastTurn,
      })),
    }
  }

  /** The entry without anyone the host has since removed, or undefined if that is everyone. */
  #stillHere(entry: QueueEntry): QueueEntry | undefined {
    const known = new Set(this.#state.people.map((person) => person.id))
    const left = {
      ...entry,
      pickedBy: entry.pickedBy.filter((id) => known.has(id)),
      players: entry.players.filter((player) => known.has(player.personId)),
    }
    return wanted(left) ? left : undefined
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
