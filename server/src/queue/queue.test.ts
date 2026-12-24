import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { INSTRUMENTS, type InstrumentKey, type Song } from '@shared/types.js'
import {
  DEFAULT_BAND_SLOTS,
  MAX_NAME_LENGTH,
  openSpots,
  PartyQueue,
  tidyName,
  type Guest,
  type QueueEntry,
  type QueueResult,
  type QueueState,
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

const ann: Guest = { id: 'guest-ann', name: 'Ann' }
const bob: Guest = { id: 'guest-bob', name: 'Bob' }
const cat: Guest = { id: 'guest-cat', name: 'Cat' }

function setup() {
  let nextId = 1
  const clock = { ms: 1_000_000 }
  const queue = new PartyQueue({ now: () => clock.ms, newId: () => `e${nextId++}` })
  return {
    queue,
    pass: (seconds: number) => void (clock.ms += seconds * 1000),
    order: () => queue.state.entries.map((entry) => entry.songId),
    playing: () => queue.state.entries.find((entry) => entry.startedAt !== null)?.songId ?? null,
    /** Queue songs A, B, C… each with Ann on guitar. */
    fill: (...ids: string[]) => ids.map((id) => ok(queue.add(song(id), 'guitar5', ann))),
  }
}

function ok(result: QueueResult): QueueEntry {
  assert.ok(result.ok, result.ok ? '' : `refused: ${result.reason}`)
  return result.entry
}

function refused(result: QueueResult): string {
  assert.ok(!result.ok, 'expected a refusal')
  return result.reason
}

const lineUp = (entry: QueueEntry | undefined) =>
  entry?.players.map((player) => `${player.name}:${player.instrument}`)

const key = (id: string) => ({ hash: id, id })

describe('signing up', () => {
  it('adds songs in the order they were asked for', () => {
    const { fill, order } = setup()
    fill('A', 'B', 'C')
    assert.deepEqual(order(), ['A', 'B', 'C'])
  })

  it('joins the waiting entry when the song is already queued', () => {
    const { queue } = setup()
    queue.add(song('A'), 'guitar5', ann)
    queue.add(song('A'), 'drums4', bob)
    assert.equal(queue.state.entries.length, 1)
    assert.deepEqual(lineUp(queue.state.entries[0]), ['Ann:guitar5', 'Bob:drums4'])
  })

  it('treats two copies of one chart as the same song', () => {
    const { queue } = setup()
    queue.add(song('A'), 'guitar5', ann)
    queue.add(song('A#2', FULL_BAND, { hash: 'A' }), 'drums4', bob)
    assert.equal(queue.state.entries.length, 1)
  })

  it('queues a song again while it is being played', () => {
    const { queue, fill } = setup()
    const [playing] = fill('A')
    queue.songStarted(key('A'))
    const again = ok(queue.add(song('A'), 'guitar5', bob))
    assert.notEqual(again.id, playing!.id)
    assert.equal(refused(queue.join(playing!.id, 'drums4', bob)), 'alreadyPlaying')
  })

  it('refuses an instrument the song does not have', () => {
    const { queue } = setup()
    assert.equal(refused(queue.add(song('A', ['guitar5']), 'vocals', ann)), 'notInSong')
    assert.equal(queue.state.entries.length, 0)
  })

  it('refuses a taken spot, counting both kinds of drums as one kit', () => {
    const { queue } = setup()
    const entry = ok(queue.add(song('A'), 'drums4', ann))
    assert.equal(refused(queue.join(entry.id, 'proDrums', bob)), 'spotTaken')
  })

  it('refuses an instrument nobody owns', () => {
    const { queue } = setup()
    assert.equal(refused(queue.add(song('A', ['keys']), 'keys', ann)), 'spotTaken')
  })

  it('moves a guest who picks a second instrument', () => {
    const { queue } = setup()
    const { id } = ok(queue.add(song('A'), 'drums4', ann))
    assert.deepEqual(lineUp(ok(queue.join(id, 'proDrums', ann))), ['Ann:proDrums'])
    assert.deepEqual(lineUp(ok(queue.join(id, 'bass5', ann))), ['Ann:bass5'])
  })

  it('leaves a guest where they were when the move is refused', () => {
    const { queue } = setup()
    const { id } = ok(queue.add(song('A'), 'guitar5', ann))
    queue.join(id, 'bass5', bob)
    assert.equal(refused(queue.join(id, 'bass5', ann)), 'spotTaken')
    assert.deepEqual(lineUp(queue.state.entries[0]), ['Ann:guitar5', 'Bob:bass5'])
  })

  it('tells apart two guests with the same name', () => {
    const { queue } = setup()
    const { id } = ok(queue.add(song('A'), 'guitar5', { id: '1', name: 'Mike' }))
    queue.join(id, 'bass5', { id: '2', name: 'Mike' })
    queue.leave(id, '1')
    assert.deepEqual(lineUp(queue.state.entries[0]), ['Mike:bass5'])
  })

  it('refuses a blank name and tidies the rest', () => {
    const { queue } = setup()
    assert.equal(refused(queue.add(song('A'), 'guitar5', { id: '1', name: ' \n ' })), 'invalidName')
    assert.equal(tidyName('  Ann\n\tB '), 'Ann B')
    assert.equal(tidyName('🎸'.repeat(50)), '🎸'.repeat(MAX_NAME_LENGTH))
  })

  it('refuses to join an entry that is gone', () => {
    const { queue } = setup()
    assert.equal(refused(queue.join('nope', 'guitar5', ann)), 'unknownEntry')
  })
})

describe('leaving', () => {
  it('keeps the song while anyone is left, then removes it', () => {
    const { queue } = setup()
    const { id } = ok(queue.add(song('A'), 'guitar5', ann))
    queue.join(id, 'bass5', bob)
    assert.equal(queue.leave(id, ann.id), true)
    assert.deepEqual(lineUp(queue.state.entries[0]), ['Bob:bass5'])
    assert.equal(queue.leave(id, bob.id), true)
    assert.equal(queue.state.entries.length, 0)
  })

  it('does nothing for someone who is not in the song', () => {
    const { queue, fill } = setup()
    const [entry] = fill('A')
    assert.equal(queue.leave(entry!.id, cat.id), false)
    assert.equal(queue.leave('nope', ann.id), false)
    assert.equal(queue.state.entries.length, 1)
  })
})

describe('the instruments in the room', () => {
  it('lists open spots only for what the song and the room both have', () => {
    const { queue } = setup()
    const entry = ok(queue.add(song('A', ['guitar5', 'drums4', 'keys']), 'guitar5', ann))
    assert.deepEqual(openSpots(entry, DEFAULT_BAND_SLOTS), { guitar: 0, drums: 1 })
  })

  it('opens another spot in songs already queued when a guitar is added', () => {
    const { queue, fill } = setup()
    const [entry] = fill('A')
    queue.setSlots({ ...DEFAULT_BAND_SLOTS, guitar: 2 })
    assert.deepEqual(lineUp(ok(queue.join(entry!.id, 'guitar5', bob))), [
      'Ann:guitar5',
      'Bob:guitar5',
    ])
  })

  it('keeps people signed up when an instrument goes away', () => {
    const { queue, fill } = setup()
    const [entry] = fill('A')
    queue.setSlots({ ...DEFAULT_BAND_SLOTS, guitar: 0 })
    assert.deepEqual(lineUp(queue.state.entries[0]), ['Ann:guitar5'])
    assert.equal(refused(queue.join(entry!.id, 'guitar5', bob)), 'spotTaken')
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

  it('assumes a length for a chart that gave none', () => {
    const { queue, order, pass } = setup()
    queue.add(song('A', FULL_BAND, { lengthSeconds: null }), 'guitar5', ann)
    queue.songStarted(key('A'))
    pass(89)
    queue.songEnded()
    assert.deepEqual(order(), ['A'])
    queue.songStarted(key('A'))
    pass(90)
    queue.songEnded()
    assert.deepEqual(order(), [])
  })

  it('brings a song from further down to the front, and keeps it there if it ends early', () => {
    const { queue, fill, order, playing } = setup()
    fill('A', 'B', 'C')
    queue.songStarted(key('C'))
    assert.equal(playing(), 'C')
    assert.deepEqual(order(), ['C', 'A', 'B'])
    queue.songEnded()
    assert.deepEqual(order(), ['C', 'A', 'B'])
  })

  it('leaves the queue alone for a song nobody queued', () => {
    const { queue, fill, playing } = setup()
    fill('A')
    const before = queue.state
    queue.songStarted(key('Z'))
    queue.songStarted({ hash: null, id: null })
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

  it('skips a song back by one place, and no further than last', () => {
    const { queue, fill, order } = setup()
    const [a] = fill('A', 'B', 'C')
    queue.skip(a!.id)
    assert.deepEqual(order(), ['B', 'A', 'C'])
    queue.skip(a!.id)
    assert.deepEqual(order(), ['B', 'C', 'A'])
    queue.skip(a!.id)
    assert.deepEqual(order(), ['B', 'C', 'A'])
  })

  it('will not move the song being played, or anything ahead of it', () => {
    const { queue, fill, order } = setup()
    const [a, b] = fill('A', 'B')
    queue.songStarted(key('A'))
    assert.equal(refused(queue.move(a!.id, null)), 'alreadyPlaying')
    assert.equal(refused(queue.skip(a!.id)), 'alreadyPlaying')
    assert.equal(refused(queue.move(b!.id, a!.id)), 'alreadyPlaying')
    assert.deepEqual(order(), ['A', 'B'])
  })

  it('refuses to move an entry that is gone, or next to one', () => {
    const { queue, fill, order } = setup()
    const [a] = fill('A', 'B')
    assert.equal(refused(queue.move('nope', a!.id)), 'unknownEntry')
    assert.equal(refused(queue.move(a!.id, 'nope')), 'unknownEntry')
    assert.equal(refused(queue.skip('nope')), 'unknownEntry')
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

    const { id } = ok(queue.add(song('A'), 'guitar5', ann))
    queue.join(id, 'guitar5', bob)
    queue.join(id, 'bass5', bob)
    stop()
    queue.leave(id, bob.id)

    assert.deepEqual(
      seen.map((state) => state.entries[0]!.players.length),
      [1, 2],
    )
  })

  it('do not stop each other when one throws', (t) => {
    t.mock.method(console, 'error', () => {})
    const { queue, fill } = setup()
    let told = 0
    queue.subscribe(() => {
      throw new Error('broken stream')
    })
    queue.subscribe(() => told++)
    fill('A')
    assert.equal(told, 1)
  })
})
