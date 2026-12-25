import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  bestSpot,
  type InstrumentGroup,
  type Person,
  type QueueEntry,
  type QueueState,
  type UsualInstrument,
} from '@shared/types'
import { headline, nowSong, openGroups, suggestions, wifiCode } from './partyView'

const person = (name: string, instrument: UsualInstrument, played = 0): Person => ({
  id: name,
  name,
  instrument,
  played,
  lastTurn: null,
})

const entry = (
  id: string,
  players: Record<string, InstrumentGroup> = {},
  extra: Partial<QueueEntry> = {},
): QueueEntry => ({
  id,
  songId: id,
  hash: id,
  name: id,
  artist: '',
  isMaster: true,
  lengthSeconds: 200,
  instruments: ['guitar', 'drums'],
  pickedBy: [],
  players: Object.entries(players).map(([personId, instrument]) => ({ personId, instrument })),
  startedAt: null,
  ...extra,
})

const queue = (people: Person[], ...entries: QueueEntry[]): QueueState => ({
  setupDone: true,
  slots: { guitar: 1, bass: 1, drums: 1, keys: 0, vocals: 1 },
  picks: 5,
  spots: 2,
  wifi: 0,
  people,
  entries,
})

const asks = (x: QueueEntry, state: QueueState) =>
  suggestions(x, state).map(({ person, instrument }) => `${person.name} on ${instrument}`)

describe('headline', () => {
  it('counts down to the next song somebody is in', () => {
    const playing = entry('a', { Ann: 'guitar' }, { startedAt: 5 })
    const state = queue([], playing, entry('b', { Bob: 'drums' }), entry('c'), entry('d', { Cat: 'drums' }))
    assert.equal(headline(state, 'Ann'), 'You’re on now')
    assert.equal(headline(state, 'Bob'), 'You’re up next')
    assert.equal(headline(state, 'Cat'), 'You’re up in 3 songs')
    assert.equal(headline(state, null), 'Jump in on a song')
    assert.equal(headline(queue([]), 'Ann'), 'Pick the first song')
  })
})

describe('who is asked to fill a spot', () => {
  const ann = person('Ann', 'drums', 3)
  const bob = person('Bob', 'drums', 1)
  const cat = person('Cat', 'guitar')

  it('names whoever plays it and has had the fewest turns', () => {
    assert.deepEqual(asks(entry('x'), queue([ann, bob, cat])), ['Cat on guitar', 'Bob on drums'])
  })

  it('counts songs still to come, so the asking goes round', () => {
    const coming = ['a', 'b', 'c'].map((id) => entry(id, { Bob: 'drums' }, { pickedBy: ['Bob'] }))
    const x = entry('x')
    assert.deepEqual(asks(x, queue([ann, bob], ...coming, x)), ['Ann on drums'])
  })

  it('asks someone who plays anything once a song, where nobody else would', () => {
    const dan = person('Dan', 'any')
    assert.deepEqual(asks(entry('x'), queue([dan, bob])), ['Dan on guitar', 'Bob on drums'])
    assert.deepEqual(asks(entry('x'), queue([dan])), ['Dan on guitar'])
  })

  it('leaves out anyone in the song already, or holding all the spots they can', () => {
    const x = entry('x', { Cat: 'guitar' })
    assert.deepEqual(asks(x, queue([cat, ann], x)), ['Ann on drums'])
    const held = ['a', 'b'].map((id) => entry(id, { Ann: 'drums' }))
    assert.deepEqual(asks(x, queue([ann], ...held, x)), [])
  })
})

describe('the spot a phone lights up', () => {
  it('is never one the server would refuse', () => {
    const held = ['a', 'b'].map((id) => entry(id, { Ann: 'drums', Dan: 'drums' }))
    const x = entry('x')
    const state = queue([], ...held, x)
    assert.equal(bestSpot(x, state, person('Ann', 'drums')), null)
    assert.equal(bestSpot(x, state, person('Bob', 'drums')), 'drums')
    assert.equal(bestSpot(x, state, person('Dan', 'any')), 'guitar')
    // Their own pick is outside the limit.
    assert.equal(bestSpot(entry('x', {}, { pickedBy: ['Ann'] }), state, person('Ann', 'drums')), 'drums')
  })
})

describe('the Wi-Fi code', () => {
  it('escapes what the format uses itself, and says when there is no password', () => {
    assert.equal(
      wifiCode({ name: 'Bob; "Home"', password: 'a\\b:c,d12' }),
      'WIFI:T:WPA;S:Bob\\; \\"Home\\";P:a\\\\b\\:c\\,d12;;',
    )
    assert.equal(wifiCode({ name: 'Open', password: '' }), 'WIFI:T:nopass;S:Open;;')
  })
})

describe('songs', () => {
  it('lists only spots the song has and the room can fill', () => {
    const x = entry('x', { Cat: 'guitar' }, { instruments: ['guitar', 'drums', 'keys'] })
    assert.deepEqual(openGroups(x, queue([], x)), ['drums'])
  })

  it('shows a song nobody picked as playing, without a band', () => {
    const song = { name: 'Z', artist: 'Y', hash: 'H' } as never
    assert.equal(nowSong(queue([]), { playing: false, song: null, updatedAt: 0 }), null)
    assert.deepEqual(nowSong(queue([]), { playing: true, song, updatedAt: 0 }), {
      name: 'Z',
      artist: 'Y',
      hash: 'H',
      entry: null,
    })
  })
})
