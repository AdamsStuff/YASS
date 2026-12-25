import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'

import { INSTRUMENTS, type Song } from '@shared/types.js'
import { DEFAULT_BAND_SLOTS, emptyQueue, type PartyQueue } from './queue.js'
import { openQueue, parseQueue } from './store.js'

const song = (id: string): Song =>
  ({
    id,
    hash: id,
    name: `Song ${id}`,
    artist: 'Artist',
    lengthSeconds: 200,
    isMaster: true,
    difficulties: Object.fromEntries(INSTRUMENTS.map(({ key }) => [key, 3])),
  }) as Song

/** Add Ann to the party and return the new id. */
function addAnn(queue: PartyQueue): string {
  const result = queue.addPerson('Ann')
  assert.ok(result.ok)
  return result.person.id
}

let dir: string
let path: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'yass-queue-'))
  // A folder that doesn't exist yet, as on a first run.
  path = join(dir, 'config', 'queue.json')
})

afterEach(() => rm(dir, { recursive: true, force: true }))

describe('openQueue', () => {
  it('starts empty, without a warning, when nothing was saved', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {})
    const { queue } = await openQueue(path)
    assert.deepEqual(queue.state, emptyQueue())
    assert.equal(warn.mock.callCount(), 0)
  })

  it('brings back the queue, the slots and the song being played', async () => {
    const first = await openQueue(path)
    const ann = addAnn(first.queue)
    first.queue.setUp({ slots: { ...DEFAULT_BAND_SLOTS, guitar: 2 }, picks: 7, spots: 3 })
    first.queue.pick(song('A'), ann)
    first.queue.pick(song('B'), ann)
    first.queue.songStarted({ hash: 'B', id: 'B', name: 'B', artist: '' })
    await first.flush()

    const second = await openQueue(path)
    assert.deepEqual(second.queue.state, first.queue.state)
    assert.notEqual(second.queue.state.entries[0]!.startedAt, null)
  })

  it('finishes a song that ended while the app was closed', async () => {
    const first = await openQueue(path, { now: () => 0 })
    const ann = addAnn(first.queue)
    first.queue.pick(song('A'), ann)
    first.queue.songStarted({ hash: 'A', id: 'A', name: 'A', artist: '' })
    await first.flush()

    const second = await openQueue(path, { now: () => 200_000 })
    second.queue.songEnded()
    assert.deepEqual(second.queue.state.entries, [])
  })

  it('saves the newest state when changes arrive during a write', async () => {
    const { queue, flush } = await openQueue(path)
    const ann = addAnn(queue)
    for (const id of ['A', 'B', 'C', 'D']) queue.pick(song(id), ann)
    await flush()

    const saved = JSON.parse(await readFile(path, 'utf8'))
    assert.deepEqual(
      saved.entries.map((entry: { songId: string }) => entry.songId),
      ['A', 'B', 'C', 'D'],
    )
    assert.deepEqual(await readdir(join(dir, 'config')), ['queue.json'], 'no temp file left')
  })

  it('carries on from memory when saving fails, and saves again once it can', async (t) => {
    const error = t.mock.method(console, 'error', () => {})
    // A file where the folder should be, so creating it fails.
    await writeFile(join(dir, 'config'), '')
    t.mock.method(console, 'warn', () => {})
    const { queue, flush } = await openQueue(path)

    const ann = addAnn(queue)
    queue.pick(song('A'), ann)
    await flush()
    assert.notEqual(error.mock.callCount(), 0)
    assert.equal(queue.state.entries.length, 1)

    await rm(join(dir, 'config'))
    queue.pick(song('B'), ann)
    await flush()
    assert.equal((await openQueue(path)).queue.state.entries.length, 2)
  })

  it('starts empty from a file that is not JSON', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {})
    await mkdir(join(dir, 'config'))
    await writeFile(path, '{"version": 1, "entr')
    assert.deepEqual((await openQueue(path)).queue.state.entries, [])
    assert.equal(warn.mock.callCount(), 1)
  })
})

describe('parseQueue', () => {
  const people = [{ id: 'p', name: 'Ann' }]
  const entry = (id: string, extra = {}) => ({
    id,
    songId: 'A',
    hash: 'A',
    name: 'Song A',
    artist: 'Artist',
    lengthSeconds: 200,
    instruments: ['guitar'],
    players: [{ personId: 'p', instrument: 'guitar' }],
    startedAt: null,
    ...extra,
  })

  it('drops only the entries it cannot use', (t) => {
    t.mock.method(console, 'warn', () => {})
    const { entries } = parseQueue({
      version: 2,
      people,
      entries: [null, entry('1'), entry('2', { players: [] }), entry('1'), entry('3')],
    })
    assert.deepEqual(
      entries.map(({ id }) => id),
      ['1', '3'],
    )
  })

  it('remembers someone who plays anything, and asks again after a value it does not know', () => {
    const saved = ['any', 'kazoo'].map((instrument) => ({ id: instrument, name: instrument, instrument }))
    const { people } = parseQueue({ version: 2, people: saved, entries: [] })
    assert.deepEqual(people.map((person) => person.instrument), ['any', null])
  })

  it('drops players who are not on the list of people', () => {
    const { entries } = parseQueue({
      version: 2,
      people,
      entries: [
        entry('1', {
          players: [
            { personId: 'gone', instrument: 'guitar' },
            { personId: 'p', instrument: 'guitar' },
          ],
        }),
      ],
    })
    assert.deepEqual(entries[0]!.players, [{ personId: 'p', instrument: 'guitar' }])
  })

  it('lets only the first entry be the one playing', () => {
    const { entries } = parseQueue({
      version: 2,
      people,
      entries: [entry('1'), entry('2', { startedAt: 5 })],
    })
    assert.equal(entries[1]!.startedAt, null)
  })

  it('keeps a song nobody has joined while it is still a pick', () => {
    const { entries } = parseQueue({
      version: 2,
      people,
      entries: [entry('1', { players: [], pickedBy: ['p', 'gone'] })],
    })
    assert.deepEqual(entries[0]!.pickedBy, ['p'])
  })

  it('falls back to the default for a slot count that makes no sense', () => {
    const { slots } = parseQueue({ version: 2, slots: { guitar: 2, bass: -1, drums: 1.5 } })
    assert.deepEqual(slots, { ...DEFAULT_BAND_SLOTS, guitar: 2 })
  })

  it('starts empty from a newer format', (t) => {
    t.mock.method(console, 'warn', () => {})
    assert.deepEqual(parseQueue({ version: 3, entries: [entry('1')] }).entries, [])
  })
})
