/**
 * Keeps the party queue on disk, so a restart mid-party loses nobody's place.
 *
 * One small JSON file in the app's own config folder, never in YARG's. Saves
 * follow every change; a failed one is logged and the party carries on from
 * memory, because a full disk is no reason to refuse a sign-up.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import {
  INSTRUMENT_GROUPS,
  MAX_LIMIT,
  MAX_SLOTS,
  type BandSlots,
  type InstrumentGroup,
  type Person,
  type QueueEntry,
  type QueuePlayer,
  type QueueState,
  type UsualInstrument,
} from '@shared/types.js'
import { queueFilePath } from '../core/paths.js'
import {
  DEFAULT_BAND_SLOTS,
  DEFAULT_PICKS,
  DEFAULT_SPOTS,
  emptyQueue,
  PartyQueue,
  type PartyQueueOptions,
  type PartySetup,
} from './queue.js'

/** Bump when the shape changes in a way `parseQueue` can't read. */
const FORMAT_VERSION = 2

export interface OpenQueue {
  queue: PartyQueue
  /** Resolves once everything changed so far has been written, or has failed to be. */
  flush: () => Promise<void>
}

/** Load the saved queue and save it again whenever it changes. */
export async function openQueue(
  path: string = queueFilePath(),
  options: Omit<PartyQueueOptions, 'initial'> = {},
): Promise<OpenQueue> {
  const queue = new PartyQueue({ ...options, initial: await loadQueue(path) })

  // One write at a time, or two could share the temp file. Changes that arrive
  // during a write are covered by a single write of the newest state after it.
  let writing: Promise<void> | null = null
  let dirty = false

  const writeAll = async (): Promise<void> => {
    while (dirty) {
      dirty = false
      try {
        await saveQueue(path, queue.state)
      } catch (error) {
        console.error(`[queue] could not save ${path}:`, error)
      }
    }
    writing = null
  }

  queue.subscribe(() => {
    dirty = true
    writing ??= writeAll()
  })

  return { queue, flush: async () => writing ?? undefined }
}

async function loadQueue(path: string): Promise<QueueState> {
  try {
    return parseQueue(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    // No file is the normal first run. Anything else starts an empty queue
    // rather than refusing to start the app.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn(`[queue] could not read ${path}, starting empty:`, error)
    }
    return parseQueue(null)
  }
}

/** Write to a temp file and rename, so an interrupted save can't truncate the queue. */
async function saveQueue(path: string, state: QueueState): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tempPath = `${path}.${process.pid}.tmp`
  await writeFile(
    tempPath,
    `${JSON.stringify({ version: FORMAT_VERSION, ...state }, null, 2)}\n`,
    'utf8',
  )
  await rename(tempPath, path)
}

// --- Reading back -----------------------------------------------------------

type Raw = Record<string, unknown>

const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const GROUPS: ReadonlySet<unknown> = new Set(INSTRUMENT_GROUPS)
export const isInstrument = (value: unknown): value is InstrumentGroup => GROUPS.has(value)
export const isUsualInstrument = (value: unknown): value is UsualInstrument =>
  value === 'any' || isInstrument(value)

/**
 * Turn a saved file back into a queue, keeping whatever is usable.
 *
 * Someone may have edited it by hand, so each entry stands alone: one that
 * can't be read is dropped, and everybody else keeps their place.
 */
export function parseQueue(raw: unknown): QueueState {
  if (!isObject(raw) || raw.version !== FORMAT_VERSION) {
    if (raw !== null) console.warn('[queue] saved queue is not in a known format, starting empty')
    return emptyQueue()
  }

  const people = (Array.isArray(raw.people) ? raw.people : [])
    .map(parsePerson)
    .filter((person) => person !== null)
  const known = new Set(people.map((person) => person.id))

  const entries: QueueEntry[] = []
  const seen = new Set<string>()
  for (const item of Array.isArray(raw.entries) ? raw.entries : []) {
    const entry = parseEntry(item, known)
    if (!entry || seen.has(entry.id)) {
      console.warn('[queue] dropped an unreadable entry from the saved queue')
      continue
    }
    seen.add(entry.id)
    // `PartyQueue` relies on only the first entry ever being the one playing.
    entries.push(entries.length === 0 ? entry : { ...entry, startedAt: null })
  }

  return { setupDone: raw.setupDone === true, ...parseSetup(raw), wifi: isNumber(raw.wifi) ? raw.wifi : 0, people, entries }
}

/** The host's choices from outside, each falling back to its default on its own. */
export function parseSetup(raw: Raw): PartySetup {
  const limit = (value: unknown, fallback: number) =>
    isNumber(value) && Number.isInteger(value) && value >= 1 && value <= MAX_LIMIT ? value : fallback
  return {
    slots: parseSlots(raw.slots),
    picks: limit(raw.picks, DEFAULT_PICKS),
    spots: limit(raw.spots, DEFAULT_SPOTS),
  }
}

/** Slot counts from outside, falling back to the default for any that make no sense. */
function parseSlots(raw: unknown): BandSlots {
  const slots = { ...DEFAULT_BAND_SLOTS }
  if (!isObject(raw)) return slots
  for (const group of INSTRUMENT_GROUPS) {
    const count = raw[group]
    if (isNumber(count) && Number.isInteger(count) && count >= 0 && count <= MAX_SLOTS) {
      slots[group] = count
    }
  }
  return slots
}

function parsePerson(raw: unknown): Person | null {
  if (!isObject(raw) || !isText(raw.id) || !isText(raw.name)) return null
  return {
    id: raw.id,
    name: raw.name,
    instrument: isUsualInstrument(raw.instrument) ? raw.instrument : null,
    played: isNumber(raw.played) ? raw.played : 0,
    lastTurn: isNumber(raw.lastTurn) ? raw.lastTurn : null,
  }
}

function parseEntry(raw: unknown, people: ReadonlySet<string>): QueueEntry | null {
  if (!isObject(raw) || !isText(raw.id) || !isText(raw.songId)) return null
  if (!Array.isArray(raw.instruments) || !Array.isArray(raw.players)) return null

  const players = raw.players
    .map(parsePlayer)
    .filter((player) => player !== null)
    .filter((player) => people.has(player.personId))
  const pickedBy = (Array.isArray(raw.pickedBy) ? raw.pickedBy : []).filter(
    (id): id is string => typeof id === 'string' && people.has(id),
  )
  if (players.length === 0 && pickedBy.length === 0) return null

  return {
    id: raw.id,
    songId: raw.songId,
    hash: isText(raw.hash) ? raw.hash : null,
    name: isText(raw.name) ? raw.name : '',
    artist: isText(raw.artist) ? raw.artist : '',
    isMaster: raw.isMaster !== false,
    lengthSeconds: isNumber(raw.lengthSeconds) ? raw.lengthSeconds : null,
    instruments: raw.instruments.filter(isInstrument),
    pickedBy,
    players,
    startedAt: isNumber(raw.startedAt) ? raw.startedAt : null,
  }
}

function parsePlayer(raw: unknown): QueuePlayer | null {
  if (!isObject(raw) || !isText(raw.personId) || !isInstrument(raw.instrument)) return null
  return { personId: raw.personId, instrument: raw.instrument }
}
