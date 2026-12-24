import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { QueueEntry, QueueState } from '@shared/types'
import { buttonLabel, songsBefore, turnLabel, waitingEntry } from './queueView'

const entry = (id: string, personId: string, startedAt: number | null = null): QueueEntry => ({
  id,
  songId: `song-${id}`,
  hash: `hash-${id}`,
  name: id,
  artist: '',
  isMaster: true,
  lengthSeconds: 200,
  instruments: ['guitar5'],
  players: [{ personId, instrument: 'guitar5' }],
  startedAt,
})

const queue = (...entries: QueueEntry[]): QueueState => ({
  setupDone: true,
  slots: { guitar: 1, bass: 1, drums: 1, keys: 0, vocals: 1 },
  people: [],
  entries,
})

describe('turns', () => {
  it('counts only waiting songs', () => {
    const state = queue(entry('a', 'ann', 5), entry('b', 'bob'), entry('c', 'cat'))
    assert.equal(songsBefore(state, 'a'), null)
    assert.equal(turnLabel(songsBefore(state, 'b')!), 'up next')
    assert.equal(turnLabel(songsBefore(state, 'c')!), 'up in 2 songs')
  })

  it('tells the owner of a phone when they are on, or next', () => {
    const state = queue(entry('a', 'ann', 5), entry('b', 'bob'), entry('c', 'cat'))
    assert.deepEqual(buttonLabel(state, 'ann'), { text: 'you’re on', yours: true })
    assert.deepEqual(buttonLabel(state, 'bob'), { text: 'you’re next', yours: true })
    assert.deepEqual(buttonLabel(state, 'cat'), { text: 'queue 2', yours: false })
    assert.deepEqual(buttonLabel(state, null), { text: 'queue 2', yours: false })
    assert.deepEqual(buttonLabel(queue(), null), { text: 'queue', yours: false })
  })
})

describe('waitingEntry', () => {
  it('finds a waiting copy by hash, and never the one being played', () => {
    const other = { id: 'another-copy', hash: 'hash-a' }
    assert.equal(waitingEntry(queue(entry('a', 'ann')), other)?.id, 'a')
    assert.equal(waitingEntry(queue(entry('a', 'ann', 5)), other), null)
    assert.equal(waitingEntry(queue(entry('a', 'ann')), { id: 'song-a', hash: null })?.id, 'a')
  })
})
