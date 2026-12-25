/** The list everyone spends the night on: what is playing, what is coming up, and Join. */

import { useLayoutEffect, useRef, useState } from 'react'

import type { InstrumentGroup, Person, QueueEntry, QueueState } from '@shared/types'
import {
  joinEntry,
  leaveEntry,
  moveEntry,
  removeEntry,
  reseat,
  skipEntry,
  unpickSong,
  type Problem as Trouble,
} from '../../lib/queueStore'
import { useNowPlaying } from '../../lib/useNowPlaying'
import { Bubbles, Cover, Glow, Problem, Tap, type Spot } from './parts'
import {
  headline,
  INSTRUMENT_NAMES,
  nameOf,
  nowSong,
  picksOf,
  seatOf,
  suggestions,
  waitingSongs,
} from './partyView'
import { useDrag, type Drop } from './useDrag'

/** Open spots only get a name beside them this close to being played. */
const SOON = 3

export function Home({
  queue,
  me,
  isHost,
}: {
  queue: QueueState
  /** Whose phone this is, or null on a shared laptop. */
  me: Person | null
  isHost: boolean
}) {
  const [arranging, setArranging] = useState(false)
  const playing = nowSong(queue, useNowPlaying().nowPlaying)
  const waiting = waitingSongs(queue)
  const left = me ? queue.picks - picksOf(queue, me.id).length : 0

  const page = useRef<HTMLElement>(null)
  const [problem, setProblem] = useState<Trouble>(null)
  useDrag(page, async ({ held, target, after }: Drop) => {
    if (held.kind === 'song') {
      const from = waiting.findIndex(({ id }) => id === held.entry)
      const onto = waiting.findIndex(({ id }) => id === target.entry)
      const before = onto + (after ? 1 : 0)
      // Either side of itself is where it already is.
      if (from === -1 || onto === -1 || before === from || before === from + 1) return
      setProblem((await moveEntry(held.entry!, waiting[before]?.id ?? null)).problem)
    } else {
      const { problem } = await reseat(
        { entryId: held.entry!, personId: held.person! },
        {
          entryId: target.entry!,
          instrument: target.instrument as InstrumentGroup,
          swapWith: target.person ?? null,
        },
      )
      setProblem(problem)
    }
  })

  return (
    <main ref={page} className="party">
      <header className="home-head">
        <h1>{headline(queue, me?.id ?? null)}</h1>
        <nav>
          {me ? (
            <a className="tap" href="#me">
              {me.name}
            </a>
          ) : isHost ? null : (
            <a className="tap" href="#tv">
              TV screen
            </a>
          )}
          {isHost ? (
            <a className="tap" href="#setup">
              Set up
            </a>
          ) : null}
        </nav>
      </header>

      {playing ? (
        <section className="now" aria-label="Playing now">
          <Glow hash={playing.hash} />
          <Cover hash={playing.hash} name={playing.name} />
          <div className="song-text">
            <span className="now-label">Playing now</span>
            <strong dir="auto">{playing.name}</strong>
            <span dir="auto">{playing.artist}</span>
            </div>
          {playing.entry ? (
            <Bubbles entry={playing.entry} queue={queue} me={me} onlyTaken />
          ) : null}
        </section>
      ) : null}

      {waiting.length > 0 ? (
        <>
          <div className="list-head">
            <h2>Coming up</h2>
            {isHost ? (
              <Tap look="text" aria-pressed={arranging} onClick={() => setArranging(!arranging)}>
                {arranging ? 'Done' : 'Change order'}
              </Tap>
            ) : null}
          </div>
          <ol className="cards">
            {waiting.map((entry, index) => (
              <Upcoming
                key={entry.id}
                entry={entry}
                index={index}
                queue={queue}
                me={me}
                isHost={isHost}
                arranging={arranging && isHost}
              />
            ))}
          </ol>
          <p className="soft">
            {isHost
              ? 'Hold a name or a song to drag it somewhere else.'
              : 'Hold a name to drag it to another spot.'}
          </p>
        </>
      ) : (
        <p className="soft">Songs people pick show up here, mixed so everyone gets a turn.</p>
      )}

      <div className="bottom">
        <Problem>{problem}</Problem>
        <a className={`tap ${waiting.length === 0 ? 'tap-go' : 'tap-plain'}`} href="#pick">
          {me ? (left > 0 ? `Pick songs · ${left} left` : 'See your picks') : 'Pick songs'}
        </a>
      </div>
    </main>
  )
}

function Upcoming({
  entry,
  index,
  queue,
  me,
  isHost,
  arranging,
}: {
  entry: QueueEntry
  index: number
  queue: QueueState
  me: Person | null
  isHost: boolean
  arranging: boolean
}) {
  /** The bubble whose tap needs an answer first. */
  const [asking, setAsking] = useState<Spot | null>(null)
  const [problem, setProblem] = useState<Trouble>(null)

  const act = async (request: Promise<{ problem: Trouble }>) => {
    const { problem } = await request
    setProblem(problem)
    if (problem === null) setAsking(null)
  }

  const tap = (spot: Spot) => {
    // On a phone we know who and what, so an open bubble is the whole sign-up.
    if (me && spot.personId === null) void act(joinEntry(entry.id, spot.instrument, me.id))
    else {
      const again =
        asking?.instrument === spot.instrument && asking.personId === spot.personId
      setAsking(again ? null : spot)
    }
  }

  return (
    <li
      className={me && seatOf(entry, me.id) ? 'card card-mine' : 'card'}
      data-kind="song"
      data-entry={entry.id}
    >
      <Glow hash={entry.hash} />
      <div
        className="card-head"
        {...(isHost ? { 'data-kind': 'song', 'data-entry': entry.id, 'data-held': '' } : {})}
      >
        <Cover hash={entry.hash} name={entry.name} />
        <div className="song-text">
          <strong dir="auto">{entry.name}</strong>
          <span dir="auto">{entry.artist}</span>
        </div>
        {index === 0 ? <span className="card-next">Next</span> : null}
      </div>
      {arranging ? (
        <Arrange entry={entry} index={index} queue={queue} onProblem={setProblem} />
      ) : (
        <Bubbles
          entry={entry}
          queue={queue}
          me={me}
          asked={index < SOON ? suggestions(entry, queue) : []}
          onTap={tap}
        />
      )}
      {asking && !arranging ? (
        <div className="choices">
          {asking.personId === null ? (
            <WhoJoins entry={entry} instrument={asking.instrument} queue={queue} act={act} />
          ) : (
            <>
              <Tap onClick={() => void act(leaveEntry(entry.id, asking.personId!))}>
                {me ? 'Leave this song' : `Take ${nameOf(queue, asking.personId)} off`}
              </Tap>
              {me && entry.pickedBy.includes(me.id) ? (
                <Tap onClick={() => void act(unpickSong(entry.id, me.id))}>Take back my pick</Tap>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      <Problem>{problem}</Problem>
    </li>
  )
}

/** On a shared laptop: tap a bubble, then your name. */
function WhoJoins({
  entry,
  instrument,
  queue,
  act,
}: {
  entry: QueueEntry
  instrument: InstrumentGroup
  queue: QueueState
  act: (request: Promise<{ problem: Trouble }>) => Promise<void>
}) {
  // The people who usually play it first, then those who play anything, so most
  // answers are the first name.
  // Anyone in the song already is left out, or a wrong tap would move them.
  const rank = ({ instrument: usual }: Person) => (usual === instrument ? 0 : usual === 'any' ? 1 : 2)
  const people = queue.people
    .filter((person) => seatOf(entry, person.id) === null)
    .sort((a, b) => rank(a) - rank(b))
  return (
    <>
      <p className="soft">Who’s on {INSTRUMENT_NAMES[instrument].toLowerCase()}?</p>
      {people.map((person) => (
        <Tap key={person.id} onClick={() => void act(joinEntry(entry.id, instrument, person.id))}>
          {person.name}
        </Tap>
      ))}
      <a className="tap tap-text" href="#new">
        I’m new
      </a>
    </>
  )
}

/**
 * The host's say over one song. Dragging does the same on a list that isn't
 * moving; buttons also work without a pointer. The first one down says "skip":
 * that is what the host is thinking when a band isn't ready.
 */
function Arrange({
  entry,
  index,
  queue,
  onProblem,
}: {
  entry: QueueEntry
  index: number
  queue: QueueState
  onProblem: (problem: Trouble) => void
}) {
  const [removing, setRemoving] = useState(false)
  const moved = useRef<HTMLButtonElement | null>(null)

  // Moving a row in the page drops its focus, which would send somebody using
  // the keyboard back to the top after every step.
  useLayoutEffect(() => {
    moved.current?.focus()
    moved.current = null
  }, [index])

  const waiting = waitingSongs(queue)
  const above = waiting[index - 1]

  const change = async (button: HTMLButtonElement, request: Promise<{ problem: Trouble }>) => {
    moved.current = button
    const { problem } = await request
    if (problem !== null) moved.current = null
    onProblem(problem)
  }

  return (
    <div role="group" aria-label={`Change ${entry.name}`} className="arrange">
      {above ? (
        <Tap onClick={(event) => void change(event.currentTarget, moveEntry(entry.id, above.id))}>Up</Tap>
      ) : null}
      {index < waiting.length - 1 ? (
        <Tap onClick={(event) => void change(event.currentTarget, skipEntry(entry.id))}>
          {index === 0 ? 'Skip' : 'Down'}
        </Tap>
      ) : null}
      <Tap
        className={removing ? 'tap-danger' : ''}
        onBlur={() => setRemoving(false)}
        onClick={async () => {
          setRemoving(!removing)
          if (removing) onProblem((await removeEntry(entry.id)).problem)
        }}
      >
        {removing ? 'Really remove?' : 'Remove'}
      </Tap>
    </div>
  )
}
