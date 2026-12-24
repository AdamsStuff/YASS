/**
 * Signing someone up for a song: who, then what they play.
 *
 * Tapping an instrument is the sign-up. There is no confirm button, because the
 * undo is tapping it again, and because the room wants people looking at each
 * other rather than at this. On a phone that knows its owner the names aren't
 * drawn at all, so picking a song and an instrument is the whole job.
 *
 * Used in the song's details and in the queue, so there is one way to do it.
 */

import { useState } from 'react'

import {
  instrumentGroup,
  openSpots,
  type InstrumentKey,
  type QueueEntry,
  type QueueState,
} from '@shared/types'
import { ToggleChip } from '../../ui'
import { setDeviceOwner, useDeviceOwner } from '../../lib/deviceOwner'
import { joinEntry, leaveEntry, queueSong, type Problem } from '../../lib/queueStore'
import { AddPerson } from './AddPerson'
import { instrumentLabel, songsBefore, turnLabel } from './queueView'

export function SignUp({
  queue,
  songId,
  instruments,
  entry,
}: {
  queue: QueueState
  songId: string
  instruments: readonly InstrumentKey[]
  /** The waiting entry to join, or null to put the song in the queue. */
  entry: QueueEntry | null
}) {
  const owner = useDeviceOwner()
  /** Who is signing up right now, on a device that asks every time. */
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Problem>(null)

  const chosenId = owner.shared ? picked : owner.personId
  // Null too once the host takes them off the list, which brings the names back.
  const person = queue.people.find(({ id }) => id === chosenId) ?? null
  const spot = entry?.players.find(({ personId }) => personId === person?.id) ?? null

  const choose = (id: string | null) => {
    setMessage(null)
    if (owner.shared) setPicked(id)
    else setDeviceOwner({ shared: false, personId: id })
  }

  const playable = instruments.filter((key) => queue.slots[instrumentGroup(key)] > 0)
  // Your own spot is open to you, or you couldn't swap Drums for Pro Drums.
  const open = openSpots(
    { instruments, players: entry?.players.filter((player) => player !== spot) ?? [] },
    queue.slots,
  )

  const tap = async (instrument: InstrumentKey) => {
    if (person === null || busy) return
    const leaving = spot?.instrument === instrument

    setBusy(true)
    const { problem } =
      entry === null
        ? await queueSong(songId, instrument, person.id)
        : leaving
          ? await leaveEntry(entry.id, person.id)
          : await joinEntry(entry.id, instrument, person.id)
    setBusy(false)

    setMessage(
      problem ??
        (leaving
          ? `${person.name} is off this song.`
          : `${person.name} is on ${instrumentLabel(instrument)}.`),
    )
    // Ready for whoever walks up to the laptop next.
    if (problem === null && owner.shared) setPicked(null)
  }

  const before = entry === null ? null : songsBefore(queue, entry.id)

  return (
    <section aria-label="Sign up" className="flex flex-col gap-[10px]">
      <div className="flex min-h-[24px] flex-wrap items-center justify-between gap-x-[15px] gap-y-[5px]">
        <h3 className="yarg-label text-[13px] text-content">
          {!owner.shared && person ? `sign up ${person.name}` : 'who’s playing?'}
        </h3>
        {before !== null ? (
          <span className="yarg-label text-[11px] text-count-muted">{turnLabel(before)}</span>
        ) : null}
      </div>

      {owner.shared || person === null ? (
        <div className="flex flex-wrap gap-[10px]">
          {queue.people.map(({ id, name }) => (
            <ToggleChip
              key={id}
              active={id === person?.id}
              onClick={() => choose(id === person?.id ? null : id)}
            >
              {name}
            </ToggleChip>
          ))}
          <AddPerson
            startOpen={queue.people.length === 0}
            onAdded={(added) => choose(added.id)}
          />
        </div>
      ) : null}

      {playable.length === 0 ? (
        <p className="text-[15px] text-content-muted">
          This song has no part for the instruments at this party.
        </p>
      ) : (
        <div className="flex flex-wrap gap-[10px]">
          {playable.map((key) => {
            const mine = spot?.instrument === key
            const full = !open[instrumentGroup(key)]
            return (
              <ToggleChip
                key={key}
                active={mine}
                disabled={person === null || full || busy}
                onClick={() => void tap(key)}
              >
                {instrumentLabel(key)}
                {full ? ' · taken' : ''}
              </ToggleChip>
            )
          })}
        </div>
      )}

      {/* Always present, because a live region added along with its text is not announced. */}
      <p role="status" className="text-[15px] text-content-muted empty:hidden">
        {message ?? (person === null && queue.people.length > 0 ? 'Pick a name, then an instrument.' : '')}
      </p>

      {/* Under the instruments, which on a phone it would push off the screen. */}
      {owner.shared || person === null ? <SharedSwitch /> : null}

      {!owner.shared && person ? (
        <button
          type="button"
          onClick={() => choose(null)}
          className="yarg-focusable cursor-pointer self-start text-[13px] text-content-muted underline pointer-coarse:py-[10px]"
        >
          Not {person.name}?
        </button>
      ) : null}
    </section>
  )
}

/** The guess about whose device this is, where it can be corrected. */
export function SharedSwitch() {
  const owner = useDeviceOwner()

  return (
    <label className="flex cursor-pointer items-center gap-[10px] self-start text-[13px] text-content-muted pointer-coarse:min-h-[44px]">
      <input
        type="checkbox"
        checked={!owner.shared}
        onChange={(event) => setDeviceOwner({ shared: !event.target.checked, personId: null })}
        className="yarg-focusable size-[18px] accent-[var(--yarg-vivid-sky-blue)]"
      />
      Remember who I am on this device
    </label>
  )
}
