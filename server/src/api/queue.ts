/**
 * The party queue over HTTP, mounted at `/api/queue`.
 *
 * Anyone in the room may sign anyone up or take them off again: people share a
 * laptop, and there are no accounts to check against. What stays with the host
 * is the setup, meaning the instruments and limits, removing people from the party, and
 * starting a new one, and the running order: moving and removing whole
 * songs. Those use the same `localOnly` guard as the settings.
 *
 * Every success answers with the whole queue, so a browser whose event stream
 * is held up by a proxy still sees the result of its own tap.
 */

import { Hono, type Context } from 'hono'

import type { QueueRefusal, Song } from '@shared/types.js'
import type { PartyQueue } from '../queue/queue.js'
import { isInstrument, isUsualInstrument, parseSetup } from '../queue/store.js'
import { parseWifi, type WifiStore } from '../queue/wifi.js'
import { homeOnly, localOnly } from './local.js'

const NOT_FOUND: ReadonlySet<QueueRefusal> = new Set([
  'unknownEntry',
  'unknownPerson',
  'unknownSong',
])

/** The body as an object, or an empty one, whose missing fields the route then rejects. */
async function readBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await c.req.json()
    return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function createQueueRoutes(
  queue: PartyQueue,
  findSong: (id: string) => Song | undefined,
  wifi: WifiStore,
): Hono {
  const api = new Hono()

  const refused = (c: Context, reason: QueueRefusal) =>
    c.json({ reason }, NOT_FOUND.has(reason) ? 404 : 409)
  const malformed = (c: Context) => c.json({ error: 'Missing or invalid fields.' }, 400)

  api.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })

  api.get('/', (c) => c.json(queue.state))

  // --- Anyone at home -------------------------------------------------------

  /** A password, though one that whoever may ask for it is already using. */
  api.get('/wifi', homeOnly, (c) => c.json({ wifi: wifi.value }))

  // --- Anyone ---------------------------------------------------------------

  api.post('/people', async (c) => {
    const { name, instrument } = await readBody(c)
    if (typeof name !== 'string') return malformed(c)

    const result = queue.addPerson(name, isUsualInstrument(instrument) ? instrument : null)
    if (!result.ok) return refused(c, result.reason)
    return c.json({ person: result.person, queue: queue.state })
  })

  api.put('/people/:id/instrument', async (c) => {
    const { instrument } = await readBody(c)
    if (!isUsualInstrument(instrument)) return malformed(c)
    if (!queue.setInstrument(c.req.param('id'), instrument)) return refused(c, 'unknownPerson')
    return c.json({ queue: queue.state })
  })

  /** Pick a song. */
  api.post('/entries', async (c) => {
    const { songId, personId } = await readBody(c)
    if (typeof songId !== 'string' || typeof personId !== 'string') return malformed(c)

    const song = findSong(songId)
    if (!song) return refused(c, 'unknownSong')
    const result = queue.pick(song, personId)
    return result.ok ? c.json({ queue: queue.state }) : refused(c, result.reason)
  })

  api.delete('/entries/:id/picks/:personId', (c) => {
    queue.unpick(c.req.param('id'), c.req.param('personId'))
    return c.json({ queue: queue.state })
  })

  api.post('/entries/:id/players', async (c) => {
    const { instrument, personId } = await readBody(c)
    if (typeof personId !== 'string' || !isInstrument(instrument)) return malformed(c)

    const result = queue.join(c.req.param('id'), instrument, personId)
    return result.ok ? c.json({ queue: queue.state }) : refused(c, result.reason)
  })

  // Leaving a spot that is already gone is a success: two taps, or two people
  // removing the same name, both end where they meant to.
  api.delete('/entries/:id/players/:personId', (c) => {
    queue.leave(c.req.param('id'), c.req.param('personId'))
    return c.json({ queue: queue.state })
  })

  /** Move someone to another spot, trading places with whoever has it. */
  api.put('/entries/:id/players/:personId', async (c) => {
    const { entryId, instrument, swapWith } = await readBody(c)
    if (
      typeof entryId !== 'string' ||
      !isInstrument(instrument) ||
      (swapWith !== null && typeof swapWith !== 'string')
    ) {
      return malformed(c)
    }
    const to = { entryId, instrument, swapWith }
    const result = queue.reseat(c.req.param('id'), c.req.param('personId'), to)
    return result.ok ? c.json({ queue: queue.state }) : refused(c, result.reason)
  })

  // --- The host -------------------------------------------------------------

  api.put('/setup', localOnly, async (c) => {
    queue.setUp(parseSetup(await readBody(c)))
    return c.json({ queue: queue.state })
  })

  api.put('/wifi', localOnly, async (c) => {
    const { wifi: raw } = await readBody(c)
    const next = parseWifi(raw)
    // Null is a real answer, "none", and anything unusable must not become it.
    if (next === null && raw !== null) return malformed(c)
    await wifi.set(next)
    queue.wifiChanged(next !== null)
    return c.json({ queue: queue.state })
  })

  api.delete('/people/:id', localOnly, (c) => {
    queue.removePerson(c.req.param('id'))
    return c.json({ queue: queue.state })
  })

  // `PUT`, for the reason given at the new party below.
  api.put('/entries/:id/before', localOnly, async (c) => {
    const { beforeId } = await readBody(c)
    // Null is a real answer, "last", so a missing field can't be read as one.
    if (typeof beforeId !== 'string' && beforeId !== null) return malformed(c)

    const result = queue.move(c.req.param('id'), beforeId)
    return result.ok ? c.json({ queue: queue.state }) : refused(c, result.reason)
  })

  // Already gone is a success, as it is for leaving a spot.
  api.delete('/entries/:id', localOnly, (c) => {
    queue.remove(c.req.param('id'))
    return c.json({ queue: queue.state })
  })

  /**
   * A new party. `DELETE` rather than `POST` because a browser won't let some
   * other website's page send one here without asking this server first.
   */
  api.delete('/', localOnly, (c) => {
    queue.reset()
    return c.json({ queue: queue.state })
  })

  return api
}
