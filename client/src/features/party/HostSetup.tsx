/** The host's one page, on the computer running the app: what there is to play on, and who's here. */

import { useEffect, useState, type FocusEvent, type FormEvent } from 'react'

import { INSTRUMENT_GROUPS, MAX_LIMIT, MAX_NAME_LENGTH, MAX_SLOTS, type QueueState } from '@shared/types'
import {
  addPerson,
  removePerson,
  setUpParty,
  setWifi,
  startNewParty,
  useWifi,
  type Problem as Trouble,
} from '../../lib/queueStore'
import { Problem, Tap } from './parts'
import { INSTRUMENT_NAMES } from './partyView'

export function HostSetup({ queue }: { queue: QueueState }) {
  const { slots, picks, spots, people, setupDone } = queue
  const [name, setName] = useState('')
  const [ending, setEnding] = useState(false)
  const [problem, setProblem] = useState<Trouble>(null)

  // Kept here until Start, because saving is what tells the app setup is done.
  const [draft, setDraft] = useState({ slots, picks, spots })
  const change = (next: typeof draft) => {
    setDraft(next)
    if (setupDone) void setUpParty(next).then((answer) => setProblem(answer.problem))
  }

  const add = async (event: FormEvent) => {
    event.preventDefault()
    const answer = await addPerson(name)
    setProblem(answer.problem)
    if (answer.problem === null) setName('')
  }

  return (
    <main className="party">
      <h1>Set up the party</h1>

      <h2>What can people play?</h2>
      <ul className="steppers">
        {INSTRUMENT_GROUPS.map((group) => (
          <Stepper
            key={group}
            label={INSTRUMENT_NAMES[group]}
            value={draft.slots[group]}
            min={0}
            max={MAX_SLOTS}
            onChange={(count) => change({ ...draft, slots: { ...draft.slots, [group]: count } })}
          />
        ))}
      </ul>

      <h2>Who’s here?</h2>
      <p className="soft">Optional. People can add themselves on their phones.</p>
      <form className="name-form" onSubmit={(event) => void add(event)}>
        <input
          aria-label="Name"
          placeholder="Name"
          autoComplete="off"
          maxLength={MAX_NAME_LENGTH}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Tap type="submit" disabled={name.trim() === ''}>
          Add
        </Tap>
      </form>
      <div className="choices">
        {people.map((person) => (
          <RemoveName
            key={person.id}
            name={person.name}
            onRemove={async () => setProblem((await removePerson(person.id)).problem)}
          />
        ))}
      </div>

      <WifiForm queue={queue} onProblem={setProblem} />

      <details>
        <summary>Keep it fair</summary>
        <ul className="steppers">
          <Stepper
            label="Songs each person can have waiting"
            value={draft.picks}
            min={1}
            max={MAX_LIMIT}
            onChange={(count) => change({ ...draft, picks: count })}
          />
          <Stepper
            label="Upcoming spots per instrument, besides your own picks"
            value={draft.spots}
            min={1}
            max={MAX_LIMIT}
            onChange={(count) => change({ ...draft, spots: count })}
          />
        </ul>
      </details>

      <a className="tap" href="#tv" target="_blank" rel="noreferrer">
        Open the TV screen
      </a>

      <Problem>{problem}</Problem>
      <div className="bottom">
        <Tap
          look="go"
          onClick={async () => {
            const answer = await setUpParty(draft)
            setProblem(answer.problem)
            if (answer.problem === null) window.location.hash = ''
          }}
        >
          {setupDone ? 'Done' : 'Start the party'}
        </Tap>
        {setupDone ? (
          <Tap
            className={ending ? 'tap-danger' : ''}
            onBlur={() => setEnding(false)}
            onClick={async () => {
              if (ending) setProblem((await startNewParty()).problem)
              setEnding(!ending)
            }}
          >
            {ending ? 'Clear all names and songs?' : 'New party'}
          </Tap>
        ) : null}
      </div>
    </main>
  )
}

/**
 * Saved on the way out rather than with a button, like everything else here.
 * The way out of the two fields together, or it would save a name with no
 * password on the way from one to the other.
 */
function WifiForm({
  queue,
  onProblem,
}: {
  queue: QueueState
  onProblem: (problem: Trouble) => void
}) {
  const saved = useWifi(queue)
  const [draft, setDraft] = useState({ name: '', password: '' })
  useEffect(() => {
    if (saved) setDraft(saved)
  }, [saved])

  const save = async () => {
    const next = { name: draft.name.trim(), password: draft.password.trim() }
    if (next.name === (saved?.name ?? '') && next.password === (saved?.password ?? '')) return
    if (next.name === '' && next.password !== '') return onProblem('Add the name of the Wi-Fi too.')
    if (next.password !== '' && next.password.length < 8) {
      return onProblem('Wi-Fi passwords have at least 8 characters. Check it and try again.')
    }
    onProblem((await setWifi(next.name === '' ? null : next)).problem)
  }

  return (
    <>
      <h2>Wi-Fi for guests</h2>
      <p className="soft">
        Optional. The TV and shared laptop then show a code that joins it. Anyone who can see those
        screens can use it.
      </p>
      <div
        className="wifi-form"
        onBlur={(event: FocusEvent) => {
          if (!event.currentTarget.contains(event.relatedTarget)) void save()
        }}
      >
        <input
          aria-label="Wi-Fi name"
          placeholder="Wi-Fi name"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={32}
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
        <input
          aria-label="Wi-Fi password"
          placeholder="Password"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={63}
          value={draft.password}
          onChange={(event) => setDraft({ ...draft, password: event.target.value })}
        />
      </div>
    </>
  )
}

/** Taking someone out of the party takes them out of every song, so it asks once. */
function RemoveName({ name, onRemove }: { name: string; onRemove: () => void }) {
  const [asking, setAsking] = useState(false)
  return (
    <Tap
      className={asking ? 'tap-danger' : ''}
      aria-label={asking ? `Yes, remove ${name}` : `${name}. Remove?`}
      onBlur={() => setAsking(false)}
      onClick={() => {
        if (asking) onRemove()
        setAsking(!asking)
      }}
    >
      {asking ? `Remove ${name}?` : `${name} ✕`}
    </Tap>
  )
}

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  return (
    <li>
      <span>{label}</span>
      <Tap aria-label={`Fewer: ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </Tap>
      <output aria-label={label}>{value}</output>
      <Tap aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </Tap>
    </li>
  )
}
