import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  INSTRUMENTS,
  MAX_NAME_LENGTH,
  openSpots,
  type InstrumentGroup,
  type InstrumentKey,
  type QueueEntry,
  type QueueState,
  type Song,
} from '@shared/types.js'
import {
  DEFAULT_BAND_SLOTS,
  emptyQueue,
  PartyQueue,
  tidyName,
  type PersonResult,
  type QueueResult,
} from './queue.js'

const FULL_BAND: InstrumentKey[] = ['guitar5', 'bass5', 'drums4', 'proDrums', 'vocals']

/** A song of 200 seconds, so half of it is a round number. */
function song(id: string, instruments = FULL_BAND, extra: Partial<Song> = {}): Song {
  return {
    id,
    hash: id,
    name: `Song ${id}`,
    artist: 'Artist',
    lengthSeconds: 200,
    difficulties: Object.fromEntries(
      INSTRUMENTS.map(({ key }) => [key, instruments.includes(key) ? 3 : null]),
    ),
    ...extra,
  } as Song
}

/** In these tests a person's id is their name, so line-ups read as what they are. */
const ann = 'Ann'
const bob = 'Bob'
const cat = 'Cat'
const people = [ann, bob, cat].map((name) => ({ id: name, name, instrument: null, played: 0, lastTurn: null }))

function setup(state: Partial<QueueState> = {}) {
  let nextId = 1
  const clock = { ms: 1_000_000 }
  // Nobody has a usual instrument here, so a pick on its own seats no one, and
  // one person can queue as much as a test needs.
  const queue = new PartyQueue({
    initial: { ...emptyQueue(), picks: 20, people, ...state },
    now: () => clock.ms,
    newId: () => `e${nextId++}`,
  })
  const add = (what: Song, instrument: InstrumentGroup, who: string) => {
    const picked = queue.pick(what, who)
    return picked.ok ? queue.join(picked.entry.id, instrument, who) : picked
  }
  return {
    queue,
    add,
    pick: (who: string, ...ids: string[]) => ids.map((id) => ok(queue.pick(song(id), who))),
    pass: (seconds: number) => void (clock.ms += seconds * 1000),
    order: () => queue.state.entries.map((entry) => entry.songId),
    playing: () => queue.state.entries.find((entry) => entry.startedAt !== null)?.songId ?? null,
    played: () => Object.fromEntries(queue.state.people.map((p) => [p.name, p.played])),
    /** Queue songs A, B, C… each picked by Ann, on guitar. */
    fill: (...ids: string[]) => ids.map((id) => ok(add(song(id), 'guitar', ann))),
  }
}

function ok(result: QueueResult): QueueEntry {
  assert.ok(result.ok, result.ok ? '' : `refused: ${result.reason}`)
  return result.entry
}

function refused(result: QueueResult | PersonResult): string {
  assert.ok(!result.ok, 'expected a refusal')
  return result.reason
}

const lineUp = (entry: QueueEntry | undefined) =>
  entry?.players.map((player) => `${player.personId}:${player.instrument}`)

const key = (id: string) => ({ hash: id, id, name: `Song ${id}`, artist: 'Artist' })

describe('picking', () => {
  it('goes round the room, one song each, whatever order people picked in', () => {
    const { pick, order } = setup()
    pick(ann, 'A1', 'A2', 'A3')
    pick(bob, 'B1', 'B2')
    pick(cat, 'C1')
    assert.deepEqual(order(), ['A1', 'B1', 'C1', 'A2', 'B2', 'A3'])
  })

  it('puts a latecomer in the round that is on now', () => {
    const { queue, pick, pass, order } = setup()
    pick(ann, 'A1', 'A2', 'A3')
    pick(bob, 'B1', 'B2', 'B3')
    queue.songStarted(key('A1'))
    pass(200)
    queue.songEnded()
    pick(cat, 'C1', 'C2')
    assert.deepEqual(order(), ['B1', 'C1', 'A2', 'B2', 'C2', 'A3', 'B3'])
  })

  it('puts whoever has played less first in a round, but never before the next song', () => {
    const played = (name: string, count: number) => ({ id: name, name, instrument: null, played: count, lastTurn: null })
    const { pick, order } = setup({ people: [played(ann, 4), played(bob, 4), played(cat, 1)] })
    pick(ann, 'A1', 'A2')
    pick(bob, 'B1', 'B2')
    pick(cat, 'C1', 'C2')
    assert.deepEqual(order(), ['A1', 'C1', 'B1', 'C2', 'A2', 'B2'])
  })

  it('gives someone picking one song at a time no more turns than anyone else', () => {
    // Ann and Bob play in every song, Cat only in Cat's own.
    const { queue, pick, pass, order } = setup()
    pick(ann, 'A1', 'A2', 'A3', 'A4')
    pick(bob, 'B1', 'B2', 'B3', 'B4')
    pick(cat, 'C1')
    const turns: string[] = []
    for (let next = 2; next <= 4; ) {
      const [entry] = queue.state.entries
      queue.join(entry!.id, 'guitar', ann)
      queue.join(entry!.id, 'bass', bob)
      queue.songStarted(key(entry!.songId))
      turns.push(entry!.songId)
      // Even while the last one is still being played.
      if (entry!.pickedBy.includes(cat)) pick(cat, `C${next++}`)
      pass(200)
      queue.songEnded()
    }
    assert.deepEqual([...turns, ...order()].slice(0, 9), ['A1', 'B1', 'C1', 'A2', 'B2', 'C2', 'A3', 'B3', 'C3'])
  })

  it('stays behind the song being played and the one up next', () => {
    const { queue, pick, order } = setup()
    pick(ann, 'A1', 'A2', 'A3')
    queue.songStarted(key('A1'))
    pick(bob, 'B1')
    assert.deepEqual(order(), ['A1', 'A2', 'B1', 'A3'])
  })

  it('queues a song two people picked once, and moves it up', () => {
    const { queue, pick, order } = setup()
    pick(ann, 'A1', 'A2', 'X')
    pick(cat, 'C1', 'C2')
    pick(bob, 'X')
    assert.deepEqual(order(), ['A1', 'C1', 'X', 'A2', 'C2'])
    assert.deepEqual(queue.state.entries[2]!.pickedBy, [ann, bob])
    pick(bob, 'X')
    assert.equal(queue.state.entries.length, 5)
  })

  it('treats two copies of one chart as the same song', () => {
    const { queue } = setup()
    ok(queue.pick(song('A'), ann))
    ok(queue.pick(song('A#2', FULL_BAND, { hash: 'A' }), bob))
    assert.equal(queue.state.entries.length, 1)
  })

  it('never moves a song down when someone else picks it too', () => {
    const { pick, order } = setup()
    pick(ann, 'A1', 'A2')
    pick(bob, 'B1', 'A1')
    assert.deepEqual(order(), ['A1', 'B1', 'A2'])
  })

  it('stops at the limit, and frees a pick once the song starts', () => {
    const { queue, pick } = setup({ picks: 2 })
    pick(ann, 'A1', 'A2')
    assert.equal(refused(queue.pick(song('A3'), ann)), 'outOfPicks')
    queue.songStarted(key('A1'))
    pick(ann, 'A3')
    pick(bob, 'B1')
  })

  it('seats the picker on what they usually play, when that is open', () => {
    const { queue } = setup()
    queue.setInstrument(ann, 'drums')
    queue.setInstrument(bob, 'drums')
    ok(queue.pick(song('A'), ann))
    ok(queue.pick(song('A'), bob))
    ok(queue.pick(song('B', ['guitar5']), ann))
    assert.deepEqual(queue.state.entries.map(lineUp), [['Ann:drums'], []])
  })

  it('puts someone who plays anything where the band is short, and moves them around', () => {
    const { queue, pick } = setup()
    queue.setInstrument(ann, 'any')
    queue.setInstrument(bob, 'guitar')
    pick(ann, 'A', 'B', 'C')
    assert.deepEqual(queue.state.entries.map(lineUp), [['Ann:bass'], ['Ann:drums'], ['Ann:vocals']])
    ok(queue.pick(song('D', ['guitar5']), ann))
    assert.deepEqual(lineUp(queue.state.entries.at(-1)), ['Ann:guitar'])
  })

  it('takes a pick back, keeping the song while anyone else wants it', () => {
    const { queue, pick, order } = setup()
    const [a, b] = pick(ann, 'A', 'B')
    ok(queue.join(b!.id, 'bass', bob))
    assert.equal(queue.unpick(a!.id, ann), true)
    assert.equal(queue.unpick(b!.id, ann), true)
    assert.equal(queue.unpick(b!.id, ann), false)
    assert.deepEqual(order(), ['B'])
    queue.leave(b!.id, bob)
    assert.deepEqual(order(), [])
  })

  it('refuses someone who is not at the party', () => {
    const { queue } = setup()
    assert.equal(refused(queue.pick(song('A'), 'Zed')), 'unknownPerson')
  })

  it('queues a song again while it is being played', () => {
    const { queue, fill } = setup()
    const [playing] = fill('A')
    queue.songStarted(key('A'))
    const again = ok(queue.pick(song('A'), bob))
    assert.notEqual(again.id, playing!.id)
    assert.equal(refused(queue.join(playing!.id, 'drums', bob)), 'alreadyPlaying')
  })
})

describe('joining', () => {
  it('refuses an instrument the song does not have, or that nobody owns', () => {
    const { queue, pick } = setup()
    const [entry] = pick(ann, 'A')
    assert.equal(refused(queue.join(entry!.id, 'keys', ann)), 'notInSong')
    const keys = ok(queue.pick(song('K', ['proKeys']), ann))
    assert.equal(refused(queue.join(keys.id, 'keys', ann)), 'spotTaken')
  })

  it('refuses a taken spot', () => {
    const { queue, fill } = setup()
    const [entry] = fill('A')
    assert.equal(refused(queue.join(entry!.id, 'guitar', bob)), 'spotTaken')
  })

  it('moves someone who chooses another instrument, unless that is refused', () => {
    const { queue, fill } = setup()
    const [entry] = fill('A')
    ok(queue.join(entry!.id, 'bass', bob))
    assert.equal(refused(queue.join(entry!.id, 'bass', ann)), 'spotTaken')
    assert.deepEqual(lineUp(queue.state.entries[0]), ['Ann:guitar', 'Bob:bass'])
    assert.deepEqual(lineUp(ok(queue.join(entry!.id, 'drums', ann))), ['Ann:drums', 'Bob:bass'])
  })

  it('holds one instrument in only so many songs, besides your own picks', () => {
    const { queue, pick } = setup()
    const [a, b, c] = pick(ann, 'A', 'B', 'C')
    ok(queue.join(ok(queue.pick(song('Mine'), bob)).id, 'drums', bob))
    ok(queue.join(a!.id, 'drums', bob))
    ok(queue.join(b!.id, 'drums', bob))
    assert.equal(refused(queue.join(c!.id, 'drums', bob)), 'enoughSpots')
    ok(queue.join(c!.id, 'bass', bob))
    ok(queue.join(a!.id, 'drums', bob))

    queue.songStarted(key('A'))
    ok(queue.join(c!.id, 'drums', bob))
  })

  it('moves someone to any open spot, and drops a song left with nobody', () => {
    const { queue, pick } = setup()
    const [a, b] = pick(ann, 'A', 'B')
    ok(queue.join(a!.id, 'drums', bob))
    ok(queue.reseat(a!.id, bob, { entryId: a!.id, instrument: 'bass', swapWith: null }))
    assert.deepEqual(queue.state.entries.map(lineUp), [['Bob:bass'], []])
    queue.unpick(a!.id, ann)
    ok(queue.reseat(a!.id, bob, { entryId: b!.id, instrument: 'bass', swapWith: null }))
    assert.deepEqual(queue.state.entries.map(lineUp), [['Bob:bass']])
  })

  it('swaps two people, in one song or between two', () => {
    const { queue, pick } = setup()
    const [a, b] = pick(ann, 'A', 'B')
    ok(queue.join(a!.id, 'drums', ann))
    ok(queue.join(a!.id, 'bass', bob))
    ok(queue.join(b!.id, 'vocals', cat))
    ok(queue.reseat(a!.id, ann, { entryId: a!.id, instrument: 'bass', swapWith: bob }))
    ok(queue.reseat(a!.id, ann, { entryId: b!.id, instrument: 'vocals', swapWith: cat }))
    assert.deepEqual(queue.state.entries.map(lineUp), [['Bob:drums', 'Cat:bass'], ['Ann:vocals']])
  })

  it('changes nothing when a move is refused', () => {
    const { queue, pick } = setup({ spots: 1 })
    const [a, b, c] = pick(ann, 'A', 'B', 'C')
    ok(queue.join(a!.id, 'drums', bob))
    ok(queue.join(b!.id, 'drums', cat))
    ok(queue.join(b!.id, 'bass', bob))
    const before = queue.state
    const move = (entryId: string, instrument: InstrumentGroup, swapWith: string | null) =>
      refused(queue.reseat(a!.id, bob, { entryId, instrument, swapWith }))
    assert.equal(move(b!.id, 'vocals', null), 'inSongAlready')
    assert.equal(move(c!.id, 'bass', null), 'enoughSpots')
    assert.equal(move(c!.id, 'drums', cat), 'spotTaken')
    assert.equal(move(c!.id, 'keys', null), 'notInSong')
    assert.equal(move('nope', 'drums', null), 'unknownEntry')
    queue.songStarted(key('B'))
    assert.equal(move(b!.id, 'vocals', null), 'alreadyPlaying')
    assert.deepEqual(before.entries.find((e) => e.id === a!.id), queue.state.entries.find((e) => e.id === a!.id))
  })

  it('refuses to join an entry that is gone, or as nobody', () => {
    const { queue, pick } = setup()
    const [entry] = pick(ann, 'A')
    assert.equal(refused(queue.join('nope', 'guitar', ann)), 'unknownEntry')
    assert.equal(refused(queue.join(entry!.id, 'guitar', 'Zed')), 'unknownPerson')
  })
})

describe('counting who has played', () => {
  it('counts everyone in a finished song, and nobody in one that stopped early', () => {
    const { queue, fill, pass, played } = setup()
    const [entry] = fill('A')
    ok(queue.join(entry!.id, 'bass', bob))
    queue.songStarted(key('A'))
    pass(20)
    queue.songEnded()
    assert.deepEqual(played(), { Ann: 0, Bob: 0, Cat: 0 })
    queue.songStarted(key('A'))
    pass(200)
    queue.songEnded()
    assert.deepEqual(played(), { Ann: 1, Bob: 1, Cat: 0 })
  })

  it('counts a song restarted after halfway once', () => {
    const { queue, fill, pass, played } = setup()
    fill('A')
    queue.songStarted(key('A'))
    pass(150)
    queue.songEnded()
    pass(5)
    queue.songStarted(key('A'))
    assert.equal(played().Ann, 0)
    pass(200)
    queue.songEnded()
    assert.equal(played().Ann, 1)
  })
})

describe('the people at the party', () => {
  it('adds a latecomer, who can sign up', () => {
    const { queue } = setup()
    const result = queue.addPerson('  Dee\n')
    assert.ok(result.ok)
    assert.equal(result.person.name, 'Dee')
    ok(queue.pick(song('A'), result.person.id))
  })

  it('refuses a blank name, and one already on the list', () => {
    const { queue } = setup()
    assert.equal(refused(queue.addPerson(' \n ')), 'invalidName')
    assert.equal(refused(queue.addPerson('ann')), 'nameTaken')
    assert.equal(queue.state.people.length, 3)
  })

  it('tidies names without cutting an emoji in half', () => {
    assert.equal(tidyName('  Ann\n\tB '), 'Ann B')
    assert.equal(tidyName('🎸'.repeat(50)), '🎸'.repeat(MAX_NAME_LENGTH))
  })

  it('takes a removed person out of every song, and drops songs left empty', () => {
    const { queue, fill, order } = setup()
    const [, b] = fill('A', 'B')
    queue.join(b!.id, 'bass', bob)
    assert.equal(queue.removePerson(ann), true)
    assert.equal(queue.removePerson(ann), false)
    assert.deepEqual(order(), ['B'])
    assert.deepEqual(lineUp(queue.state.entries[0]), ['Bob:bass'])
  })

  it('never gives a new Wi-Fi the number of an old one', () => {
    const { queue, pass } = setup()
    queue.wifiChanged(true)
    const { wifi } = queue.state
    pass(60)
    queue.wifiChanged(false)
    assert.equal(queue.state.wifi, 0)
    queue.wifiChanged(true)
    assert.notEqual(queue.state.wifi, wifi)
  })

  it('starts a new party with the same setup', () => {
    const { queue, fill } = setup()
    const setUp = { slots: { ...DEFAULT_BAND_SLOTS, guitar: 2 }, picks: 3, spots: 1 }
    queue.setUp(setUp)
    assert.equal(queue.state.setupDone, true)
    fill('A')
    queue.reset()
    assert.deepEqual(queue.state, { setupDone: false, ...setUp, wifi: 0, people: [], entries: [] })
  })
})

describe('leaving', () => {
  it('keeps the song, which is still the pick of whoever chose it', () => {
    const { queue, fill } = setup()
    const [entry] = fill('A')
    assert.equal(queue.leave(entry!.id, ann), true)
    assert.equal(queue.leave(entry!.id, ann), false)
    assert.deepEqual(lineUp(queue.state.entries[0]), [])
  })
})

describe('the instruments in the room', () => {
  it('lists open spots only for what the song and the room both have', () => {
    const { add } = setup()
    const entry = ok(add(song('A', ['guitar5', 'drums4', 'keys']), 'guitar', ann))
    assert.deepEqual(openSpots(entry, DEFAULT_BAND_SLOTS), { guitar: 0, drums: 1 })
  })

  it('opens another spot in songs already queued when a guitar is added', () => {
    const { queue, fill } = setup()
    const [entry] = fill('A')
    queue.setUp({ slots: { ...DEFAULT_BAND_SLOTS, guitar: 2 }, picks: 20, spots: 2 })
    assert.deepEqual(lineUp(ok(queue.join(entry!.id, 'guitar', bob))), [
      'Ann:guitar',
      'Bob:guitar',
    ])
  })

  it('keeps people signed up when an instrument goes away', () => {
    const { queue, fill } = setup()
    const [entry] = fill('A')
    queue.setUp({ slots: { ...DEFAULT_BAND_SLOTS, guitar: 0 }, picks: 20, spots: 2 })
    assert.deepEqual(lineUp(queue.state.entries[0]), ['Ann:guitar'])
    assert.equal(refused(queue.join(entry!.id, 'guitar', bob)), 'spotTaken')
  })
})

describe('following YARG', () => {
  it('plays a song with open spots, and drops it once finished', () => {
    const { queue, fill, order, playing, pass } = setup()
    fill('A', 'B')
    queue.songStarted(key('A'))
    assert.equal(playing(), 'A')
    pass(200)
    queue.songEnded()
    assert.deepEqual(order(), ['B'])
    assert.equal(playing(), null)
  })

  it('counts exactly half the song as finished, and less as an early end', () => {
    for (const [seconds, left] of [
      [100, []],
      [99, ['A']],
    ] as const) {
      const { queue, fill, order, playing, pass } = setup()
      fill('A')
      queue.songStarted(key('A'))
      pass(seconds)
      queue.songEnded()
      assert.deepEqual(order(), left, `${seconds}s`)
      assert.equal(playing(), null)
    }
  })

  it('times a restarted song from the restart', () => {
    const { queue, fill, order, pass } = setup()
    fill('A')
    queue.songStarted(key('A'))
    pass(60)
    queue.songEnded()
    queue.songStarted(key('A'))
    pass(60)
    queue.songEnded()
    assert.deepEqual(order(), ['A'])
  })

  it('brings back a song restarted after the halfway point', () => {
    const { queue, fill, order, playing, pass } = setup()
    fill('A', 'B')
    queue.songStarted(key('A'))
    pass(160)
    queue.songEnded()
    assert.deepEqual(order(), ['B'])
    pass(5)
    queue.songStarted(key('A'))
    assert.equal(playing(), 'A')
    assert.deepEqual(order(), ['A', 'B'])
    pass(200)
    queue.songEnded()
    assert.deepEqual(order(), ['B'])
  })

  it('does not take a later replay, or another song, for a restart', () => {
    const { queue, fill, order, pass } = setup()
    fill('A', 'B')
    queue.songStarted(key('A'))
    pass(200)
    queue.songEnded()
    pass(31)
    queue.songStarted(key('A'))
    assert.deepEqual(order(), ['B'])
    queue.songStarted(key('B'))
    assert.deepEqual(order(), ['B'])
  })

  it('assumes a length for a chart that gave none', () => {
    const { queue, add, order, pass } = setup()
    add(song('A', FULL_BAND, { lengthSeconds: null }), 'guitar', ann)
    queue.songStarted(key('A'))
    pass(89)
    queue.songEnded()
    assert.deepEqual(order(), ['A'])
    queue.songStarted(key('A'))
    pass(90)
    queue.songEnded()
    assert.deepEqual(order(), [])
  })

  it('brings a song from further down to the front, and puts it back if it ends early', () => {
    const { queue, fill, pick, order, playing, pass } = setup()
    const [a] = fill('A', 'B', 'C', 'D')
    queue.songStarted(key('C'))
    assert.equal(playing(), 'C')
    assert.deepEqual(order(), ['C', 'A', 'B', 'D'])
    queue.songEnded()
    assert.deepEqual(order(), ['A', 'B', 'C', 'D'])

    // Also when the list has changed in the meantime.
    queue.songStarted(key('C'))
    queue.remove(a!.id)
    queue.songEnded()
    assert.deepEqual(order(), ['B', 'C', 'D'])

    // The one that was next stays next, whatever was jumped before it.
    queue.songStarted(key('B'))
    queue.songEnded()
    assert.deepEqual(order(), ['B', 'C', 'D'])
    pick(bob, 'E')
    queue.songStarted(key('C'))
    pass(200)
    queue.songEnded()
    assert.equal(order().includes('C'), false)
  })

  it('knows a song by its name when another chart of it is started', () => {
    const { queue, fill, order, playing, played, pass } = setup()
    fill('A', 'B')
    const copy = { hash: 'other', id: 'other', name: 'song b ', artist: 'ARTIST' }
    queue.songStarted(copy)
    assert.equal(playing(), 'B')
    pass(150)
    // Reported again, as a library reload does, and then restarted.
    queue.songStarted(copy)
    pass(10)
    queue.songEnded()
    assert.equal(played().Ann, 1)
    queue.songStarted(copy)
    assert.equal(playing(), 'B')
    pass(200)
    queue.songEnded()
    assert.equal(played().Ann, 1)
    assert.deepEqual(order(), ['A'])
  })

  it('prefers the exact chart when two of one song are queued', () => {
    const { queue, playing, pass } = setup()
    const other = song('A2', FULL_BAND, { name: 'Song A' })
    ok(queue.pick(song('A'), ann))
    ok(queue.pick(other, bob))
    queue.songStarted({ hash: 'A2', id: 'A2', name: 'Song A', artist: 'Artist' })
    assert.equal(playing(), 'A2')
    pass(200)
    queue.songEnded()
    // Straight after, which must not look like a restart of the first.
    queue.songStarted(key('A'))
    assert.equal(playing(), 'A')
  })

  it('leaves the queue alone for a song nobody queued', () => {
    const { queue, fill, playing } = setup()
    fill('A')
    const before = queue.state
    queue.songStarted(key('Z'))
    queue.songStarted({ hash: null, id: null, name: '', artist: '' })
    queue.songEnded()
    assert.equal(playing(), null)
    assert.equal(queue.state, before)
  })

  it('ends the old song when a new one starts with no gap', () => {
    const { queue, fill, order, playing, pass } = setup()
    fill('A', 'B')
    queue.songStarted(key('A'))
    pass(200)
    queue.songStarted(key('B'))
    assert.deepEqual(order(), ['B'])
    assert.equal(playing(), 'B')
  })

  it('keeps the start time when the same song is reported again', () => {
    const { queue, fill, order, pass } = setup()
    fill('A')
    queue.songStarted(key('A'))
    pass(150)
    queue.songStarted(key('A'))
    pass(10)
    queue.songEnded()
    assert.deepEqual(order(), [])
  })
})

describe('the host', () => {
  it('moves a song before another, or to the end', () => {
    const { queue, fill, order } = setup()
    const [a, , c] = fill('A', 'B', 'C')
    queue.move(c!.id, a!.id)
    assert.deepEqual(order(), ['C', 'A', 'B'])
    queue.move(c!.id, null)
    assert.deepEqual(order(), ['A', 'B', 'C'])
    queue.move(a!.id, a!.id)
    assert.deepEqual(order(), ['A', 'B', 'C'])
  })

  it('will not move the song being played, or anything ahead of it', () => {
    const { queue, fill, order } = setup()
    const [a, b] = fill('A', 'B')
    queue.songStarted(key('A'))
    assert.equal(refused(queue.move(a!.id, null)), 'alreadyPlaying')
    assert.equal(refused(queue.move(b!.id, a!.id)), 'alreadyPlaying')
    assert.deepEqual(order(), ['A', 'B'])
  })

  it('refuses to move an entry that is gone, or next to one', () => {
    const { queue, fill, order } = setup()
    const [a] = fill('A', 'B')
    assert.equal(refused(queue.move('nope', a!.id)), 'unknownEntry')
    assert.equal(refused(queue.move(a!.id, 'nope')), 'unknownEntry')
    assert.deepEqual(order(), ['A', 'B'])
  })

  it('removes any song, including the one being played', () => {
    const { queue, fill, order } = setup()
    const [a] = fill('A', 'B')
    queue.songStarted(key('A'))
    assert.equal(queue.remove(a!.id), true)
    assert.equal(queue.remove(a!.id), false)
    queue.songEnded()
    assert.deepEqual(order(), ['B'])
  })
})

describe('subscribers', () => {
  it('are told of changes, not refusals, and get states that never change', () => {
    const { queue } = setup()
    const seen: QueueState[] = []
    const stop = queue.subscribe((state) => seen.push(state))

    const { id } = ok(queue.pick(song('A'), ann))
    queue.join(id, 'keys', bob)
    queue.join(id, 'bass', bob)
    stop()
    queue.leave(id, bob)

    assert.deepEqual(
      seen.map((state) => state.entries[0]!.players.length),
      [0, 1],
    )
  })

  it('do not stop each other when one throws', (t) => {
    t.mock.method(console, 'error', () => {})
    const { queue, pick } = setup()
    let told = 0
    queue.subscribe(() => {
      throw new Error('broken stream')
    })
    queue.subscribe(() => told++)
    pick(ann, 'A')
    assert.equal(told, 1)
  })
})
