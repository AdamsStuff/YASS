/**
 * "Is this request from the machine running the server?"
 *
 * Configuration is host-only: it exposes absolute filesystem paths (which leak
 * the user's account name) and lets the caller repoint the app. Nobody browsing
 * from a phone should see or change it.
 *
 * The reverse-proxy case is the whole difficulty. A proxy connects over
 * loopback, so remote-address alone reports every LAN visitor as local — it
 * fails *open*, which is the wrong direction. Any sign of a proxy hop therefore
 * counts as remote, even though that also hides settings from a host browsing
 * through its own domain. Losing access on the host is recoverable; exposing
 * configuration to the party is not.
 */

import { BlockList, isIPv6 } from 'node:net'
import { networkInterfaces } from 'node:os'

import type { Context, MiddlewareHandler } from 'hono'

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/** Headers a proxy adds. Any of them means the request was forwarded. */
const PROXY_HEADERS = [
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
]

/** Dig the peer address out of the Node request @hono/node-server exposes. */
function remoteAddress(c: Context): string | null {
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
    ?.incoming

  return incoming?.socket?.remoteAddress ?? null
}

export function isLocalRequest(c: Context): boolean {
  for (const header of PROXY_HEADERS) {
    if (c.req.header(header)) return false
  }

  const address = remoteAddress(c)
  if (!address) return false

  return LOOPBACK.has(address)
}

/** Private and link-local addresses, which only something in the building can have. */
const PRIVATE_ADDRESS =
  /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)|^f[cd][0-9a-f]{2}:|^fe[89ab][0-9a-f]:/i

/**
 * Private, or on a network this computer is on itself: IPv6 gives everything in
 * the house a public address. Read each time, because laptops change networks.
 */
function isHomeAddress(raw: string): boolean {
  const address = raw.replace(/^::ffff:/i, '').replace(/%.*$/, '')
  if (PRIVATE_ADDRESS.test(address)) return true

  const networks = new BlockList()
  for (const { cidr, family } of Object.values(networkInterfaces()).flatMap((all) => all ?? [])) {
    const [base, prefix] = cidr?.split('/') ?? []
    if (base && prefix) networks.addSubnet(base, Number(prefix), family === 'IPv6' ? 'ipv6' : 'ipv4')
  }
  return networks.check(address, isIPv6(address) ? 'ipv6' : 'ipv4')
}

/**
 * For what guests in the house may see and nobody else: this computer, or one
 * on the same network. The same rule about proxies, for the same reason, since
 * a tunnel's visitors all arrive from this machine.
 */
export const homeOnly: MiddlewareHandler = async (c, next) => {
  const forwarded = PROXY_HEADERS.some((header) => c.req.header(header))
  const isHome = !forwarded && isHomeAddress(remoteAddress(c) ?? '')
  if (!isHome && !isLocalRequest(c)) return c.json({ error: 'Not found' }, 404)

  await next()
}

/**
 * 404 rather than 403 for remote callers — a "forbidden" reply confirms there
 * is a settings endpoint worth probing.
 */
export function requireLocal(c: Context): Response | null {
  return isLocalRequest(c) ? null : c.json({ error: 'Not found' }, 404)
}

/**
 * `requireLocal` as middleware, which is the form these routes want.
 *
 * Passing `requireLocal` itself to `app.post(path, …)` looks like it works and
 * does not: returning `null` for an allowed request neither finalizes the
 * context nor calls `next()`, so Hono raises "Context is not finalized" and
 * every *permitted* caller gets a 500 while blocked ones get their 404. The
 * guard has to hand control on explicitly.
 */
export const localOnly: MiddlewareHandler = async (c, next) => {
  const denied = requireLocal(c)
  if (denied) return denied

  await next()
}
