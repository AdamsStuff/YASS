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

describe('from any device', () => {
  it('adds people, queues a song, joins it and leaves it', async () => {
    const ann = await join('Ann')
    const bob = await join('Bob')

    const added = await send('POST', '/entries', {
      songId: 'A',
      instrument: 'guitar5',
      personId: ann,
    })
    assert.equal(added.status, 200)
    const { id } = added.body.queue.entries[0]

    await send('POST', `/entries/${id}/players`, { instrument: 'bass5', personId: bob })
    const { body } = await send('GET', '/')
    assert.deepEqual((body as QueueState).entries[0]!.players, [
      { personId: ann, instrument: 'guitar5' },
      { personId: bob, instrument: 'bass5' },
    ])

    await send('DELETE', `/entries/${id}/players/${ann}`)
    const last = await send('DELETE', `/entries/${id}/players/${bob}`)
    assert.deepEqual(last.body.queue.entries, [])
    assert.equal((await send('DELETE', `/entries/${id}/players/${bob}`)).status, 200)
  })

  it('says why it refused', async () => {
    const ann = await join('Ann')
    const bob = await join('Bob')
    const ask = (songId: string, instrument: string, personId: string) =>
      send('POST', '/entries', { songId, instrument, personId })

    assert.deepEqual(await send('POST', '/people', { name: 'ann' }), {
      status: 409,
      body: { reason: 'nameTaken' },
    })
    assert.deepEqual(await ask('Z', 'guitar5', ann), {
      status: 404,
      body: { reason: 'unknownSong' },
    })
    await ask('A', 'guitar5', ann)
    assert.deepEqual(await ask('A', 'guitar5', bob), {
      status: 409,
      body: { reason: 'spotTaken' },
    })
  })

  it('rejects a body it cannot read', async () => {
    assert.equal((await send('POST', '/people')).status, 400)
    assert.equal((await send('POST', '/people', { name: 5 })).status, 400)
    assert.equal(
      (await send('POST', '/entries', { songId: 'A', instrument: 'kazoo', personId: 'x' })).status,
      400,
    )
  })
})

describe('host only', () => {
  it('hides the setup from phones', async () => {
    const ann = await join('Ann')
    const before = queue.state
    assert.equal((await send('PUT', '/slots', { guitar: 2 })).status, 404)
    assert.equal((await send('DELETE', `/people/${ann}`)).status, 404)
    assert.equal((await send('DELETE', '/')).status, 404)
    assert.equal(queue.state, before)
  })

  it('lets the host set the instruments, remove someone and start over', async () => {
    const ann = await join('Ann')
    const { body } = await send('PUT', '/slots', { guitar: 2, keys: 1 }, HOST)
    assert.equal(body.queue.setupDone, true)
    assert.equal(body.queue.slots.guitar, 2)
    assert.equal(body.queue.slots.keys, 1)

    await send('DELETE', `/people/${ann}`, undefined, HOST)
    assert.deepEqual(queue.state.people, [])
    await send('DELETE', '/', undefined, HOST)
    assert.equal(queue.state.setupDone, false)
  })
})
