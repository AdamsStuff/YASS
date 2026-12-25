/**
 * The screen for the room: who is on, who should be getting ready, and how to
 * join. Nobody touches it, so it has no buttons, and it fits on one screen.
 */

import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

import type { QueueState } from '@shared/types'
import { useNowPlaying } from '../../lib/useNowPlaying'
import { Bubbles } from './parts'
import { nowSong, suggestions, waitingSongs } from './partyView'

/** As many as fit beside a large title without scrolling. */
const COMING_UP = 3

export function Tv({ queue, guestUrl }: { queue: QueueState; guestUrl: string }) {
  const { nowPlaying } = useNowPlaying()
  const waiting = waitingSongs(queue)
  const now = nowSong(queue, nowPlaying)
  // Between songs the next band is the news, so it takes the big spot.
  const next = now === null ? (waiting[0] ?? null) : null
  const main = now ?? next
  const band = now ? now.entry : next
  const later = (next ? waiting.slice(1) : waiting).slice(0, COMING_UP)

  return (
    <main className="party tv">
      <section className="tv-main">
        {main ? (
          <>
            <p className="tv-label">{now ? 'Playing now' : 'Get ready'}</p>
            <h1 dir="auto">{main.name}</h1>
            <p className="tv-artist" dir="auto">
              {main.artist}
            </p>
            {band ? (
              <Bubbles
                entry={band}
                queue={queue}
                asked={next ? suggestions(next, queue) : []}
                onlyTaken={now !== null}
              />
            ) : null}
          </>
        ) : (
          <h1>Pick the first song</h1>
        )}
      </section>

      <ol className="tv-list" aria-label="Coming up">
        {later.map((entry, index) => (
          <li key={entry.id}>
            {index === 0 ? <p className="tv-label">{next ? 'After that' : 'Up next'}</p> : null}
            <strong dir="auto">{entry.name}</strong>
            {/* Only the next song asks for people. Every song at once is a crowd, not a nudge. */}
            <Bubbles
              entry={entry}
              queue={queue}
              asked={index === 0 ? suggestions(entry, queue) : []}
            />
          </li>
        ))}
      </ol>

      <footer className="tv-join">
        <Qr value={guestUrl} />
        <div>
          <p>
            <strong>Scan to join in</strong>
          </p>
          <p className="soft">{guestUrl.replace(/^https?:\/\//, '')}</p>
        </div>
      </footer>
    </main>
  )
}

/** Dark on light, because some phones can't read the reverse. Drawn here so it works offline. */
function Qr({ value }: { value: string }) {
  const { path, span } = useMemo(() => {
    const code = qrcode(0, 'L')
    code.addData(value)
    code.make()

    const count = code.getModuleCount()
    const parts: string[] = []
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        // Four empty modules all round is what the standard asks for.
        if (code.isDark(row, col)) parts.push(`M${col + 4} ${row + 4}h1v1h-1z`)
      }
    }
    return { path: parts.join(''), span: count + 8 }
  }, [value])

  return (
    <svg
      viewBox={`0 0 ${span} ${span}`}
      role="img"
      aria-label={`QR code for ${value}`}
      shapeRendering="crispEdges"
    >
      <path d={`M0 0h${span}v${span}H0z`} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}
