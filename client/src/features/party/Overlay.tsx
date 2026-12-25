/**
 * The next song, for the tray app to draw on top of YARG. See `overlay.ts` in
 * `desktop/`, whose window this fills: a see-through one, in a corner, that
 * nobody can click. It is a page like the others, so it can also be opened in a
 * browser to see what it looks like, or used as a source in OBS.
 */

import { useEffect } from 'react'

import { OVERLAY_TITLE, type QueueState } from '@shared/types'
import { useNowPlaying } from '../../lib/useNowPlaying'
import { Bubbles, Cover, Glow } from './parts'
import { nowSong, suggestions, waitingSongs } from './partyView'
import { PhoneCodes } from './Phones'

export function Overlay({
  queue,
  guestUrl,
  corner,
}: {
  /** Null until the server has answered. */
  queue: QueueState | null
  guestUrl: string
  corner: string
}) {
  const { nowPlaying, settled } = useNowPlaying()
  // Not until YARG's side is known either, or it would flash up over a song.
  const shown = queue !== null && settled && nowSong(queue, nowPlaying) === null

  // How the window learns that a song has started. See `OVERLAY_TITLE`.
  useEffect(() => {
    document.title = shown ? OVERLAY_TITLE.shown : OVERLAY_TITLE.hidden
  }, [shown])

  // The page behind has a colour of its own, which would fill the window.
  useEffect(() => {
    document.documentElement.classList.add('see-through')
    return () => document.documentElement.classList.remove('see-through')
  }, [])

  if (!shown) return null
  const [next, after] = waitingSongs(queue)

  return (
    <main className={`party overlay ${corner.startsWith('bottom') ? 'overlay-bottom' : ''}`}>
      <section className="card">
        {next ? (
          <>
            <Glow hash={next.hash} />
            <div className="card-head">
              <Cover hash={next.hash} name={next.name} />
              <div className="song-text">
                <span className="now-label">Up next</span>
                <strong dir="auto">{next.name}</strong>
                <span dir="auto">{next.artist}</span>
              </div>
            </div>
            <Bubbles entry={next} queue={queue} asked={suggestions(next, queue)} />
            {after ? (
              <p className="soft">
                Then <strong dir="auto">{after.name}</strong>
              </p>
            ) : null}
          </>
        ) : (
          <h1>Pick the first song</h1>
        )}
        <PhoneCodes guestUrl={guestUrl} wifi={null} />
      </section>
    </main>
  )
}
