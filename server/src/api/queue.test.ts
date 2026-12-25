import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'

import { INSTRUMENTS, type QueueState, type Song } from '@shared/types.js'
import { PartyQueue } from '../queue/queue.js'
import { createQueueRoutes } from './queue.js'

const song = {
  id: 'A',
  hash: 'A',
  name: 'Song A',
  artist: 'Artist',
  isMaster: true,
  lengthSeconds: 200,
  difficulties: Object.fromEntries(
    INSTRUMENTS.map(({ key }) => [key, key === 'guitar5' || key === 'bass5' ? 3 : null]),
  ),
} as Song

let queue: PartyQueue
let api: ReturnType<typeof createQueueRoutes>

beforeEach(() => {
  queue = new PartyQueue()
  api = createQueueRoutes(queue, (id) => (id === song.id ? song : undefined))
})

/** A request from a phone, or from the host's own machine. */
async function send(method: string, path: string, body?: unknown, from = '192.168.1.20') {
  const response = await api.request(
    path,
    { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
    { incoming: { socket: { remoteAddress: from } } },
  )
  return { status: response.status, body: (await response.json()) as Record<string, any> }
}

const HOST = '127.0.0.1'

async function join(name: string): Promise<string> {
  const { status, body } = await send('POST', '/people', { name })
  assert.equal(status, 200)
  return body.person.id
}

/** Three songs in the queue, by entry id. */
async function fill(): Promise<string[]> {
  const ann = await join('Ann')
  return ['A', 'B', 'C'].map((id) => {
    const result = queue.pick({ ...song, id, hash: id }, ann)
    assert.ok(result.ok)
    return result.entry.id
  })
}

describe('from any device', () => {
  it('adds people, picks a song, joins it and leaves it', async () => {
    const ann = await join('Ann')
    assert.equal((await send('PUT', `/people/${ann}/instrument`, { instrument: 'any' })).status, 200)
    await send('PUT', `/people/${ann}/instrument`, { instrument: 'guitar' })
    const bob = await join('Bob')

    const added = await send('POST', '/entries', { songId: 'A', personId: ann })
    assert.equal(added.status, 200)
    const { id } = added.body.queue.entries[0]

    await send('POST', `/entries/${id}/players`, { instrument: 'bass', personId: bob })
    const { body } = await send('GET', '/')
    assert.deepEqual((body as QueueState).entries[0]!.players, [
      { personId: ann, instrument: 'guitar' },
      { personId: bob, instrument: 'bass' },
    ])

    const moved = { entryId: id, instrument: 'guitar', swapWith: ann }
    assert.equal((await send('PUT', `/entries/${id}/players/${bob}`, moved)).status, 200)
    assert.equal((await send('PUT', `/entries/${id}/players/${bob}`, { entryId: id })).status, 400)

    await send('DELETE', `/entries/${id}/picks/${ann}`)
    const last = await send('DELETE', `/entries/${id}/players/${bob}`)
    assert.deepEqual(last.body.queue.entries, [])
    assert.equal((await send('DELETE', `/entries/${id}/players/${bob}`)).status, 200)
  })

  it('says why it refused', async () => {
    const ann = await join('Ann')
    const bob = await join('Bob')
    const ask = (songId: string, personId: string) =>
      send('POST', '/entries', { songId, personId })

    assert.deepEqual(await send('POST', '/people', { name: 'ann' }), {
      status: 409,
      body: { reason: 'nameTaken' },
    })
    assert.deepEqual(await ask('Z', ann), { status: 404, body: { reason: 'unknownSong' } })

    const { id } = (await ask('A', ann)).body.queue.entries[0]
    const take = (personId: string) =>
      send('POST', `/entries/${id}/players`, { instrument: 'guitar', personId })
    assert.equal((await take(ann)).status, 200)
    assert.deepEqual(await take(bob), { status: 409, body: { reason: 'spotTaken' } })
  })

  it('rejects a body it cannot read', async () => {
    assert.equal((await send('POST', '/people')).status, 400)
    assert.equal((await send('POST', '/people', { name: 5 })).status, 400)
    assert.equal(
      (await send('POST', '/entries/x/players', { instrument: 'kazoo', personId: 'x' })).status,
      400,
    )
  })
})

describe('host only', () => {
  it('hides the setup from phones', async () => {
    const ann = await join('Ann')
    const before = queue.state
    assert.equal((await send('PUT', '/setup', { slots: { guitar: 2 } })).status, 404)
    assert.equal((await send('DELETE', `/people/${ann}`)).status, 404)
    assert.equal((await send('DELETE', '/')).status, 404)
    assert.equal(queue.state, before)
  })

  it('keeps the running order from phones', async () => {
    const [a, b] = await fill()
    const before = queue.state
    assert.equal((await send('PUT', `/entries/${a}/skip`)).status, 404)
    assert.equal((await send('PUT', `/entries/${b}/before`, { beforeId: a })).status, 404)
    assert.equal((await send('DELETE', `/entries/${a}`)).status, 404)
    assert.equal(queue.state, before)
  })

  it('lets the host skip, move and remove songs', async () => {
    const [a, b, c] = await fill()
    const order = () => queue.state.entries.map((entry) => entry.id)

    assert.equal((await send('PUT', `/entries/${a}/skip`, undefined, HOST)).status, 200)
    assert.deepEqual(order(), [b, a, c])
    await send('PUT', `/entries/${c}/before`, { beforeId: b }, HOST)
    assert.deepEqual(order(), [c, b, a])
    await send('PUT', `/entries/${c}/before`, { beforeId: null }, HOST)
    assert.deepEqual(order(), [b, a, c])
    assert.equal((await send('PUT', `/entries/${c}/before`, {}, HOST)).status, 400)

    const { body } = await send('DELETE', `/entries/${a}`, undefined, HOST)
    assert.deepEqual((body as { queue: QueueState }).queue.entries.map(({ id }) => id), [b, c])
    assert.equal((await send('DELETE', `/entries/${a}`, undefined, HOST)).status, 200)
    assert.deepEqual(await send('PUT', `/entries/${a}/skip`, undefined, HOST), {
      status: 404,
      body: { reason: 'unknownEntry' },
    })
  })

  it('lets the host set the instruments, remove someone and start over', async () => {
    const ann = await join('Ann')
    const { body } = await send('PUT', '/setup', { slots: { guitar: 2, keys: 1 }, picks: 3, spots: 99 }, HOST)
    assert.equal(body.queue.setupDone, true)
    assert.equal(body.queue.slots.guitar, 2)
    assert.equal(body.queue.slots.keys, 1)
    assert.equal(body.queue.picks, 3)
    assert.equal(body.queue.spots, 2, 'a limit that makes no sense keeps the default')

    await send('DELETE', `/people/${ann}`, undefined, HOST)
    assert.deepEqual(queue.state.people, [])
    await send('DELETE', '/', undefined, HOST)
    assert.equal(queue.state.setupDone, false)
  })
})
