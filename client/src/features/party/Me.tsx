/** Your own page: what you play, what you picked, and a way out if this isn't you. */

import { useState } from 'react'

import type { Person, QueueState } from '@shared/types'
import { setDeviceOwner } from '../../lib/deviceOwner'
import { setInstrument, unpickSong, type Problem as Trouble } from '../../lib/queueStore'
import { BackLink, Cover, InstrumentPicker, Problem, Tap } from './parts'
import { picksOf } from './partyView'

export function Me({ queue, me }: { queue: QueueState; me: Person }) {
  const [problem, setProblem] = useState<Trouble>(null)
  const picks = picksOf(queue, me.id)

  return (
    <main className="party">
      <BackLink>Queue</BackLink>
      <h1>{me.name}</h1>
      <p className="soft">
        {me.played === 0 ? 'No songs played yet' : `${me.played} ${me.played === 1 ? 'song' : 'songs'} played`}
      </p>

      <h2>You play</h2>
      <InstrumentPicker
        queue={queue}
        value={me.instrument}
        onPick={async (instrument) => setProblem((await setInstrument(me.id, instrument)).problem)}
      />

      <h2>Your picks</h2>
      {picks.length === 0 ? <p className="soft">None waiting</p> : null}
      <ul className="songs">
        {picks.map((entry) => (
          <li key={entry.id} className="song">
            <Cover hash={entry.hash} name={entry.name} />
            <div className="song-text">
              <strong dir="auto">{entry.name}</strong>
              <span dir="auto">{entry.artist}</span>
            </div>
            <Tap onClick={async () => setProblem((await unpickSong(entry.id, me.id)).problem)}>
              Remove
            </Tap>
          </li>
        ))}
      </ul>
      <Problem>{problem}</Problem>
      <a className="tap tap-plain" href="#pick">
        Pick songs
      </a>
      <Tap
        look="text"
        onClick={() => {
          setDeviceOwner({ shared: false, personId: null })
          window.location.hash = ''
        }}
      >
        I’m not {me.name}
      </Tap>
    </main>
  )
}
