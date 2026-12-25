/** The few pieces the party screens share. */

import { useState, type ButtonHTMLAttributes } from 'react'

import type {
  InstrumentGroup,
  Person,
  QueueEntry,
  QueueState,
  UsualInstrument,
} from '@shared/types'
import { bestSpot, INSTRUMENT_GROUPS } from '@shared/types'
import { GROUP_ART } from '../../design/assets'
import { artUrl } from '../../lib/api'
import { INSTRUMENT_NAMES, nameOf, openGroups } from './partyView'

type Look = 'go' | 'plain' | 'on' | 'text'

export function Tap({
  look = 'plain',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { look?: Look }) {
  return <button type="button" className={`tap tap-${look} ${className}`} {...props} />
}

/** A song's cover, or its first letter where there isn't one. */
export function Cover({ hash, name }: { hash: string | null; name: string }) {
  const [missing, setMissing] = useState(false)
  return (
    <span className="cover" aria-hidden>
      {hash === null || missing ? (
        ([...name][0] ?? '♪')
      ) : (
        <img src={artUrl(hash)} alt="" loading="lazy" onError={() => setMissing(true)} />
      )}
    </span>
  )
}

/** The colour a song's card takes from its cover. Nothing, where there is no cover. */
export function Glow({ hash }: { hash: string | null }) {
  if (hash === null) return null
  return <span aria-hidden className="card-glow" style={{ backgroundImage: `url("${artUrl(hash)}")` }} />
}

export interface Spot {
  instrument: InstrumentGroup
  /** Null while the spot is open. */
  personId: string | null
}

/**
 * The band as a row of bubbles: one for each spot the song and the room both
 * have, filled in with whoever took it. The bubble is also the button, so
 * joining is a tap on the instrument itself.
 */
export function Bubbles({
  entry,
  queue,
  me = null,
  asked = [],
  onlyTaken = false,
  onTap,
}: {
  entry: QueueEntry
  queue: QueueState
  /** Whose phone this is. Marks their own bubble, and the one they'd usually take. */
  me?: Person | null
  /** Who should be asked to fill the open ones. See `suggestions`. */
  asked?: readonly { person: Person; instrument: InstrumentGroup }[]
  /** For a song already being played, when an empty spot is no longer an offer. */
  onlyTaken?: boolean
  onTap?: (spot: Spot) => void
}) {
  const open = openGroups(entry, queue)
  const seated = entry.players.some((player) => player.personId === me?.id)
  const myTurn = asked.find((ask) => ask.person.id === me?.id)?.instrument
  const mySpot = me && !seated ? (myTurn ?? bestSpot(entry, queue, me)) : null
  const spots = INSTRUMENT_GROUPS.flatMap((instrument): Spot[] => {
    const taken = entry.players.filter((player) => player.instrument === instrument)
    const free = open.includes(instrument) ? queue.slots[instrument] - taken.length : 0
    return [
      ...taken,
      ...Array.from({ length: onlyTaken ? 0 : free }, () => ({ instrument, personId: null })),
    ]
  })

  return (
    <div className="bubbles">
      {spots.map((spot, index) => {
        const { instrument, personId } = spot
        const name = INSTRUMENT_NAMES[instrument]
        // Only the first open one of a kind speaks up; two guitars asking for
        // the same person would be asking them twice.
        const first = personId === null && spots.findIndex((s) => s.instrument === instrument && s.personId === null) === index
        const nudge = first ? asked.find((ask) => ask.instrument === instrument) : undefined
        const forMe = first && mySpot === instrument
        const mine = personId !== null && personId === me?.id

        let label = name
        if (mine) label = 'You'
        else if (personId !== null) label = nameOf(queue, personId)
        else if (forMe) label = myTurn ? 'Your turn' : 'Join'
        else if (nudge && me === null) label = `${nudge.person.name}?`

        const look = [
          'bubble',
          `bubble-${instrument}`,
          personId !== null && 'bubble-taken',
          mine && 'bubble-mine',
          (forMe || (nudge && me === null)) && 'bubble-ask',
        ]
        // What `useDrag` reads: any spot can be dropped on, and people picked up.
        const drag = onTap && {
          'data-kind': 'seat',
          'data-entry': entry.id,
          'data-instrument': instrument,
          ...(personId === null ? {} : { 'data-person': personId, 'data-held': '' }),
        }
        const content = (
          <>
            <span className="bubble-disc">
              <span style={{ maskImage: `url(${GROUP_ART[instrument]})` }} />
            </span>
            <span className="bubble-name">{label}</span>
          </>
        )
        // A tap on somebody else's spot does nothing on a phone. Moving them takes
        // a hold, which nobody does by accident.
        const tappable = onTap && (me === null || personId === null || mine)
        return tappable ? (
          <button
            key={index}
            {...drag}
            type="button"
            className={look.filter(Boolean).join(' ')}
            aria-label={personId === null ? `Join on ${name}` : `${label}, ${name}`}
            onClick={() => onTap(spot)}
          >
            {content}
          </button>
        ) : (
          <span key={index} {...drag} className={look.filter(Boolean).join(' ')} title={name}>
            {content}
          </span>
        )
      })}
    </div>
  )
}

/** What somebody usually plays: every instrument in the room, or whatever is needed. */
export function InstrumentPicker({
  queue,
  value,
  onPick,
}: {
  queue: QueueState
  value: UsualInstrument | null
  onPick: (instrument: UsualInstrument) => void
}) {
  const choices: UsualInstrument[] = [
    ...INSTRUMENT_GROUPS.filter((group) => queue.slots[group] > 0),
    'any',
  ]
  return (
    <div className="choices">
      {choices.map((group) => (
        <Tap
          key={group}
          look={value === group ? 'on' : 'plain'}
          aria-pressed={value === group}
          onClick={() => onPick(group)}
        >
          {group === 'any' ? 'Any instrument' : INSTRUMENT_NAMES[group]}
        </Tap>
      ))}
    </div>
  )
}

/** Goes back to the list. A link, so it works like one. */
export function BackLink({ children = 'Back' }: { children?: string }) {
  return (
    <a className="back" href="#">
      ← {children}
    </a>
  )
}

/** What went wrong, read out as it appears. */
export function Problem({ children }: { children: string | null }) {
  return (
    <p role="alert" className="problem">
      {children}
    </p>
  )
}
