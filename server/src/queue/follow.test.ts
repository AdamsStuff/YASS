/**
 * The queue following a real `currentSong.json`, through the real watcher.
 *
 * The rules themselves are tested in `queue.test.ts`. This is about the two
 * being joined up, above all across a restart, where the saved queue and the
 * file can disagree about whether a song is still going.
 */

import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'

import type { QueueEntry } from '@shared/types.js'
import { NowPlayingWatcher } from '../core/nowPlaying.js'
import { followGame } from './follow.js'
import { emptyQueue, PartyQueue } from './queue.js'

const HASH = 'AB'.repeat(20)
const FILE = JSON.stringify({ Name: 'Song', Artist: 'Artist', Hash: HASH })
const START = 1_000_000

let dir: string
let watcher: NowPlayingWatcher
let clock: number

const entry = (startedAt: number | null): QueueEntry => ({
  id: 'e1',
  songId: HASH,
  hash: HASH,
  name: 'Song',
  artist: 'Artist',
  isMaster: true,
  lengthSeconds: 200,
  instruments: ['guitar'],
  pickedBy: ['p'],
  players: [{ personId: 'p', instrument: 'guitar' }],
  startedAt,
})

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'yass-follow-'))
  clock = START
})

afterEach(async () => {
  watcher.stop()
  await rm(dir, { recursive: true, force: true })
})

async function start(startedAt: number | null): Promise<PartyQueue> {
  const queue = new PartyQueue({
    initial: { ...emptyQueue(), entries: [entry(startedAt)] },
    now: () => clock,
  })
  watcher = new NowPlayingWatcher({
    getDataDir: () => dir,
    getPollIntervalMs: () => 60_000,
    resolveLibraryId: (hash) => hash,
  })
  await watcher.start()
  followGame(queue, watcher)
  return queue
}

async function waitFor(what: string, predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 4000
  while (!predicate()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const write = (text: string) => writeFile(join(dir, 'currentSong.json'), text)

describe('followGame', () => {
  it('marks a queued song as playing, and removes it once finished', async () => {
    await write('')
    const queue = await start(null)
    await watcher.firstRead

    await write(FILE)
    await waitFor('the song to start', () => queue.state.entries[0]?.startedAt === START)

    clock += 200_000
    await write('')
    await waitFor('the song to leave', () => queue.state.entries.length === 0)
  })

  it('clears a song that finished while the app was closed', async () => {
    await write('')
    const queue = await start(START - 300_000)
    await waitFor('the song to leave', () => queue.state.entries.length === 0)
  })

  it('keeps the start time of a song still going after a restart', async () => {
    await write(FILE)
    const queue = await start(START - 60_000)
    await watcher.firstRead
    // A turn for `followGame` to act on that same promise.
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(queue.state.entries[0]?.startedAt, START - 60_000)
  })
})
