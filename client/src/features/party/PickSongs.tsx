/**
 * Picking songs, a few at once.
 *
 * Nobody scrolls four thousand songs at a party, so before anything is typed
 * this offers a short handful that have a part for the person picking. The full
 * browser, with its filters and previews, is a link away.
 */

import { useDeferredValue, useMemo, useState } from 'react'

import { songGroups, type Person, type QueueEntry, type QueueState, type Song } from '@shared/types'
import { pickSong, unpickSong, type Problem as Trouble } from '../../lib/queueStore'
import { useLibrary } from '../../lib/useLibrary'
import { EMPTY_FILTERS, filterSongs } from '../library/filtering'
import { BackLink, Cover, Problem, Tap } from './parts'
import { INSTRUMENT_NAMES, nameOf, picksOf, waitingSongs } from './partyView'

const HANDFUL = 12
/** Past this, typing another word is quicker than scrolling. */
const MOST_RESULTS = 60

const isSong = (entry: QueueEntry, song: Song) =>
  entry.hash !== null && song.hash !== null ? entry.hash === song.hash : entry.songId === song.id

/** A few songs at random. Drawn by index, so a big library costs no more than a small one. */
function handful(songs: readonly Song[]): Song[] {
  const drawn = new Set<Song>()
  while (drawn.size < Math.min(HANDFUL, songs.length)) {
    drawn.add(songs[Math.floor(Math.random() * songs.length)]!)
  }
  return [...drawn]
}

export function PickSongs({ queue, me }: { queue: QueueState; me: Person }) {
  const { library, error } = useLibrary()
  const [search, setSearch] = useState('')
  const [draw, setDraw] = useState(0)
  const [problem, setProblem] = useState<Trouble>(null)
  const query = useDeferredValue(search.trim())

  const songs = library?.songs
  const ideas = useMemo(() => {
    void draw
    return handful(
      (songs ?? []).filter(
        (song) => me.instrument === null || songGroups(song).includes(me.instrument),
      ),
    )
  }, [songs, me.instrument, draw])
  const found = useMemo(
    () => (query === '' ? null : filterSongs(songs ?? [], { ...EMPTY_FILTERS, search: query }, 'band')),
    [songs, query],
  )

  const mine = picksOf(queue, me.id)
  const left = queue.picks - mine.length
  const shown = found?.slice(0, MOST_RESULTS) ?? ideas

  return (
    <main className="party">
      <header className="pick-head">
        <BackLink>Queue</BackLink>
        <h1>{left > 0 ? `Pick ${left}${mine.length > 0 ? ' more' : ''}` : 'You’re all set'}</h1>
        <div className="dots" role="img" aria-label={`${mine.length} of ${queue.picks} picked`}>
          {Array.from({ length: queue.picks }, (_, index) => (
            <span key={index} className={index < mine.length ? 'dot dot-on' : 'dot'} />
          ))}
        </div>
        <input
          type="search"
          aria-label="Search songs"
          placeholder="Search songs or artists"
          autoComplete="off"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </header>

      <Problem>{problem ?? error}</Problem>

      <div className="list-head">
        <h2>
          {found === null
            ? me.instrument
              ? `Ideas with ${INSTRUMENT_NAMES[me.instrument].toLowerCase()}`
              : 'Ideas'
            : found.length === 0
              ? 'Nothing found'
              : 'Results'}
        </h2>
        {found === null ? (
          <Tap look="text" onClick={() => setDraw(draw + 1)}>
            Show others
          </Tap>
        ) : null}
      </div>
      <ul className="songs">
        {shown.map((song) => (
          <PickRow key={song.id} song={song} me={me} queue={queue} onProblem={setProblem} />
        ))}
      </ul>
      {songs === undefined && error === null ? <p className="soft">Loading songs…</p> : null}
      {found !== null && found.length > MOST_RESULTS ? (
        <p className="soft">There are more. Add a word to narrow it down.</p>
      ) : null}
      <a className="tap tap-text" href="#browse">
        Browse everything
      </a>

      <div className="bottom">
        <a className={`tap ${mine.length > 0 ? 'tap-go' : 'tap-plain'}`} href="#">
          {mine.length > 0 ? 'Done' : 'Skip for now'}
        </a>
      </div>
    </main>
  )
}

function usePick(song: Song, me: Person, queue: QueueState) {
  const entry = waitingSongs(queue).find((other) => isSong(other, song))
  const mine = entry?.pickedBy.includes(me.id) === true
  const others = entry?.pickedBy.filter((id) => id !== me.id) ?? []
  return {
    mine,
    note: others.length > 0 ? `${nameOf(queue, others[0]!)} picked this too` : null,
    full: !mine && picksOf(queue, me.id).length >= queue.picks,
    toggle: () => (mine ? unpickSong(entry.id, me.id) : pickSong(song.id, me.id)),
  }
}

function PickRow({
  song,
  me,
  queue,
  onProblem,
}: {
  song: Song
  me: Person
  queue: QueueState
  onProblem: (problem: Trouble) => void
}) {
  const { mine, note, full, toggle } = usePick(song, me, queue)
  const noPart = me.instrument !== null && !songGroups(song).includes(me.instrument)

  return (
    <li>
      <button
        type="button"
        className="song pick"
        aria-pressed={mine}
        disabled={full}
        onClick={async () => onProblem((await toggle()).problem)}
      >
        <Cover hash={song.hasArt ? song.hash : null} name={song.name} />
        <span className="song-text">
          <strong dir="auto">{song.name}</strong>
          <span dir="auto">{song.artist}</span>
          {note ? <em>{note}</em> : null}
          {noPart && me.instrument ? <span>No {INSTRUMENT_NAMES[me.instrument].toLowerCase()} part</span> : null}
        </span>
        <span className="pick-mark" aria-hidden>
          {mine ? '✓' : '+'}
        </span>
      </button>
    </li>
  )
}

/** The same choice, inside YASS's own song details. */
export function PickAction({ song, me, queue }: { song: Song; me: Person; queue: QueueState }) {
  const { mine, note, full, toggle } = usePick(song, me, queue)
  const [problem, setProblem] = useState<Trouble>(null)
  return (
    <div className="pick-action">
      <Tap
        look={mine ? 'on' : 'go'}
        disabled={full}
        onClick={async () => setProblem((await toggle()).problem)}
      >
        {mine ? 'Picked ✓' : full ? 'No picks left' : 'Pick this song'}
      </Tap>
      {note ? <p className="soft">{note}</p> : null}
      <Problem>{problem}</Problem>
    </div>
  )
}
