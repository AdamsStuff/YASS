/**
 * The once-a-night part: your name, then what you play. Picking songs follows
 * on its own page, because people come back to that one.
 */

import { useState, type FormEvent } from 'react'

import { MAX_NAME_LENGTH, type Person, type QueueState } from '@shared/types'
import { setDeviceOwner } from '../../lib/deviceOwner'
import { addPerson, setInstrument, type Problem as Trouble } from '../../lib/queueStore'
import { InstrumentPicker, Problem, Tap } from './parts'

export function Welcome({
  queue,
  shared,
  person,
  onDone,
}: {
  queue: QueueState
  shared: boolean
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
      <main className="party party-step">
        <h1>What do you play, {chosen.name}?</h1>
        <p className="soft">Joining a song puts you on this. You can switch any time.</p>
        <InstrumentPicker
          queue={queue}
          value={null}
          onPick={async (instrument) => {
            const { problem } = await setInstrument(chosen.id, instrument)
            setProblem(problem)
            if (problem === null) onDone?.(chosen.id, 'pick')
          }}
        />
        <Problem>{problem}</Problem>
      </main>
    )
  }

  return (
    <main className="party party-step">
      <h1>{shared ? 'Who’s picking?' : 'What’s your name?'}</h1>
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
      <Problem>{problem}</Problem>
      {queue.people.length > 0 ? (
        <>
          <p className="soft">{shared ? 'Or tap your name' : 'Already on the list? Tap your name'}</p>
          <div className="choices">
            {queue.people.map((someone) => (
              <Tap key={someone.id} onClick={() => choose(someone)}>
                {someone.name}
              </Tap>
            ))}
          </div>
        </>
      ) : null}
      {shared ? (
        <a className="tap tap-text" href="#">
          Cancel
        </a>
      ) : (
        <Tap
          look="text"
          className="step-end"
          onClick={() => setDeviceOwner({ shared: true, personId: null })}
        >
          This is a laptop everyone shares
        </Tap>
      )}
    </main>
  )
}
