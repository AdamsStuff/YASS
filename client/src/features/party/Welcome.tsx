/**
 * The once-a-night part: your name, then what you play. Picking songs follows
 * on its own page, because people come back to that one.
 *
 * It is also the first thing a guest sees, so it is the one place that shows
 * off: the library's own covers behind it, and a poster for each instrument.
 */

import { useMemo, useState, type FormEvent, type ReactNode } from 'react'

import {
  INSTRUMENT_GROUPS,
  MAX_NAME_LENGTH,
  type Person,
  type QueueState,
  type UsualInstrument,
} from '@shared/types'
import { GROUP_ART } from '../../design/assets'
import { artUrl } from '../../lib/api'
import { setDeviceOwner } from '../../lib/deviceOwner'
import { addPerson, setInstrument, type Problem as Trouble } from '../../lib/queueStore'
import { useLibrary } from '../../lib/useLibrary'
import { Problem, Tap } from './parts'
import { UsePhone } from './Phones'
import { INSTRUMENT_NAMES, usualChoices } from './partyView'

/** Enough to cover the top of a wide screen twice over, so the drift has somewhere to go. */
const WALL_COVERS = 24

/**
 * A step with the library's covers drifting behind its top. Fetching the
 * library here costs nothing extra: picking songs is next and needs it anyway.
 */
function Step({ aside, children }: { aside?: ReactNode; children: ReactNode }) {
  const { library } = useLibrary()
  const covers = useMemo(() => {
    const hashes = new Set<string>()
    const withArt = (library?.songs ?? []).filter((song) => song.hasArt && song.hash !== null)
    // Evenly through the list, which is by artist, so that it isn't one album.
    const stride = Math.max(1, Math.floor(withArt.length / WALL_COVERS))
    for (let i = 0; i < withArt.length && hashes.size < WALL_COVERS; i += stride) {
      hashes.add(withArt[i]!.hash!)
    }
    return [...hashes]
  }, [library])

  return (
    <main className={aside ? 'party party-step party-shared' : 'party party-step'}>
      <div className="wall" aria-hidden>
        <div>
          {covers.map((hash) => (
            <img
              key={hash}
              src={artUrl(hash)}
              alt=""
              onError={(event) => event.currentTarget.remove()}
            />
          ))}
        </div>
      </div>
      {children}
      {aside}
    </main>
  )
}

/** One big button for each instrument in the room, and one for whatever is needed. */
function InstrumentTiles({
  queue,
  onPick,
}: {
  queue: QueueState
  onPick: (instrument: UsualInstrument) => void
}) {
  return (
    <div className="tiles">
      {usualChoices(queue).map((choice) => (
        <button
          key={choice}
          type="button"
          className={`tile disc-${choice}`}
          onClick={() => onPick(choice)}
        >
          <strong>{choice === 'any' ? 'Any instrument' : INSTRUMENT_NAMES[choice]}</strong>
          {choice === 'any' ? <span>Put me where I’m needed</span> : <Art instrument={choice} />}
        </button>
      ))}
    </div>
  )
}

/** YARG's instrument art as a shape, in whatever colour the text is. */
function Art({ instrument }: { instrument: (typeof INSTRUMENT_GROUPS)[number] }) {
  return <i aria-hidden className="art" style={{ maskImage: `url(${GROUP_ART[instrument]})` }} />
}

/** Everyone at the party, each as what they play in its colour, or else their initial. */
function People({ people, onPick }: { people: readonly Person[]; onPick: (person: Person) => void }) {
  return (
    <div className="people">
      {people.map((person) => (
        <button key={person.id} type="button" onClick={() => onPick(person)}>
          <span aria-hidden className={`face disc-${person.instrument ?? 'none'}`}>
            {person.instrument && person.instrument !== 'any' ? (
              <Art instrument={person.instrument} />
            ) : (
              [...person.name][0]!.toUpperCase()
            )}
          </span>
          <span className="people-name">{person.name}</span>
        </button>
      ))}
    </div>
  )
}

export function Welcome({
  queue,
  shared,
  guestUrl,
  person,
  onDone,
}: {
  queue: QueueState
  shared: boolean
  guestUrl: string
  /** Somebody we know who hasn't said what they play. Skips the name. */
  person?: Person
  onDone?: (personId: string, next: 'pick' | '') => void
}) {
  const [name, setName] = useState('')
  const [chosen, setChosen] = useState<Person | null>(person ?? null)
  const [problem, setProblem] = useState<Trouble>(null)

  const choose = (someone: Person) => {
    // Somebody who has been here before, on another device, is ready to go.
    if (someone.instrument) onDone?.(someone.id, shared ? 'pick' : '')
    else setChosen(someone)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const answer = await addPerson(name)
    setProblem(answer.problem)
    if (answer.person) choose(answer.person)
  }

  if (chosen) {
    return (
      <Step>
        <h1>What do you play, {chosen.name}?</h1>
        <p className="soft">This is your usual spot. You can switch on any song.</p>
        <InstrumentTiles
          queue={queue}
          onPick={async (instrument) => {
            const { problem } = await setInstrument(chosen.id, instrument)
            setProblem(problem)
            if (problem === null) onDone?.(chosen.id, 'pick')
          }}
        />
        <Problem>{problem}</Problem>
      </Step>
    )
  }

  const form = (
    <form className="name-form" onSubmit={(event) => void submit(event)}>
      <input
        aria-label="Your name"
        placeholder={shared ? 'New here? Type your name' : 'Your name'}
        autoComplete="off"
        enterKeyHint="go"
        maxLength={MAX_NAME_LENGTH}
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <Tap type="submit" look="go" disabled={name.trim() === ''}>
        Next
      </Tap>
    </form>
  )
  const known = queue.people.length > 0 ? <People people={queue.people} onPick={choose} /> : null

  // On a shared laptop most answers are a name already on the list, so those
  // come first. On somebody's own phone most answers are new.
  if (shared) {
    return (
      <Step aside={<UsePhone queue={queue} guestUrl={guestUrl} />}>
        <h1>Who’s picking?</h1>
        {known}
        {form}
        <Problem>{problem}</Problem>
        <a className="tap tap-text" href="#">
          Cancel
        </a>
      </Step>
    )
  }
  return (
    <Step>
      <h1>What’s your name?</h1>
      {form}
      <Problem>{problem}</Problem>
      {known ? <p className="soft">Already on the list? Tap your name</p> : null}
      {known}
      <Tap
        look="text"
        className="step-end not-on-phones"
        onClick={() => setDeviceOwner({ shared: true, personId: null })}
      >
        Everyone shares this screen
      </Tap>
    </Step>
  )
}
