/**
 * The party: what everybody sees.
 *
 * The whole idea is that a guest sets up once, in three taps and a few songs,
 * and from then on opens this to one list and taps Join. So there is one home
 * screen, and everything else is a page you go to and come back from. YASS's
 * full song browser is one of those pages now rather than the front door.
 *
 * The page is in the address's hash, so that Back on a phone goes back to the
 * list instead of leaving the app.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'

import { App } from '../../App'
import { setDeviceOwner, useDeviceOwner } from '../../lib/deviceOwner'
import { askHost, useQueue } from '../../lib/queueStore'
import { Home } from './Home'
import { HostSetup } from './HostSetup'
import { Me } from './Me'
import { Overlay } from './Overlay'
import { PickAction, PickSongs } from './PickSongs'
import { Tv } from './Tv'
import { Welcome } from './Welcome'
import './party.css'

function subscribeHash(listener: () => void): () => void {
  window.addEventListener('hashchange', listener)
  return () => window.removeEventListener('hashchange', listener)
}

export function PartyApp() {
  const queue = useQueue()
  const owner = useDeviceOwner()
  const page = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1))
  const [{ isHost, guestUrl }, setHost] = useState({
    isHost: false,
    guestUrl: window.location.origin,
  })
  /** Who is picking on a shared laptop, for as long as they are. */
  const [guest, setGuest] = useState<string | null>(null)

  useEffect(() => {
    void askHost().then(setHost)
  }, [])

  useEffect(() => {
    if (page === '') setGuest(null)
    window.scrollTo(0, 0)
  }, [page])

  if (page.startsWith('overlay')) {
    return (
      <Overlay queue={queue} guestUrl={guestUrl} corner={page.slice('overlay-'.length)} />
    )
  }
  if (queue === null) return <main className="party party-center">Connecting…</main>

  const personId = owner.personId ?? guest
  const me = queue.people.find(({ id }) => id === personId) ?? null

  if (page === 'browse') {
    return (
      <App
        trailing={
          <a className="party-link-button" href="#">
            Back to the party
          </a>
        }
        songAction={me ? (song) => <PickAction song={song} me={me} queue={queue} /> : undefined}
      />
    )
  }
  if (page === 'tv') return <Tv queue={queue} guestUrl={guestUrl} />
  if (isHost && (page === 'setup' || (!queue.setupDone && page === ''))) {
    return <HostSetup queue={queue} />
  }

  // A phone asks who it belongs to before anything else; a shared laptop asks
  // each time somebody does something, and `#new` is how it adds a person.
  if (page === 'new' || (!owner.shared && !me) || (page === 'pick' && !me)) {
    return (
      <Welcome
        queue={queue}
        shared={owner.shared}
        guestUrl={guestUrl}
        onDone={(person, next) => {
          if (owner.shared) setGuest(person)
          else setDeviceOwner({ shared: false, personId: person })
          window.location.hash = next
        }}
      />
    )
  }
  if (me && !me.instrument) return (
    <Welcome queue={queue} shared={owner.shared} guestUrl={guestUrl} person={me} />
  )
  if (page === 'pick' && me) return <PickSongs queue={queue} me={me} />
  if (page === 'me' && me) return <Me queue={queue} me={me} />
  return <Home queue={queue} me={owner.shared ? null : me} isHost={isHost} guestUrl={guestUrl} />
}
