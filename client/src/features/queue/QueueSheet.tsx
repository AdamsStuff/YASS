/**
 * The queue and the party behind it, over whatever else is on screen.
 *
 * The same sheet the song details use, at every width: people open this to see
 * whose turn it is, and then put it away.
 */

import { useLayoutEffect, useRef, useState } from 'react'

import {
  INSTRUMENT_GROUPS,
  MAX_SLOTS,
  openSpots,
  type BandSlots,
  type InstrumentGroup,
  type QueueEntry,
  type QueueState,
} from '@shared/types'
import { Badge, Button, ToggleChip, cx } from '../../ui'
import { ArtistName, SongTitle } from '../../ui/library'
import { LENS_LABELS } from '../../lib/difficulty'
import {
  leaveEntry,
  moveEntry,
  removeEntry,
  removePerson,
  setSlots,
  skipEntry,
  startNewParty,
  type Problem,
} from '../../lib/queueStore'
import { SongDetailSheet } from '../library/SongDetailSheet'
import { AddPerson } from './AddPerson'
import { SharedSwitch, SignUp } from './SignUp'
import { instrumentLabel } from './queueView'

export type QueueTab = 'queue' | 'party'

export function QueueSheet({
  queue,
  tab,
  onTabChange,
  isHost,
  onShowSong,
  onClose,
}: {
  queue: QueueState
  tab: QueueTab
  onTabChange: (tab: QueueTab) => void
  /** On the computer running the app, where the party is set up and the order changed. */
  isHost: boolean
  /** Opens a queued song's details, or null when the library no longer has it. */
  onShowSong: (entry: QueueEntry) => (() => void) | null
  onClose: () => void
}) {
  return (
    <SongDetailSheet
      label="Party queue"
      closeLabel="Close queue"
      onClose={onClose}
      leading={
        <span className="flex gap-[10px]">
          <ToggleChip active={tab === 'queue'} onClick={() => onTabChange('queue')}>
            queue
          </ToggleChip>
          <ToggleChip active={tab === 'party'} onClick={() => onTabChange('party')}>
            party
          </ToggleChip>
        </span>
      }
    >
      <div className="px-[25px] pt-[15px] short:px-[15px] short:pt-[5px]">
        {tab === 'queue' ? (
          <Entries queue={queue} isHost={isHost} onShowSong={onShowSong} />
        ) : (
          <Party queue={queue} isHost={isHost} onDone={onClose} />
        )}
      </div>
    </SongDetailSheet>
  )
}

// --- The queue --------------------------------------------------------------

function Entries({
  queue,
  isHost,
  onShowSong,
}: {
  queue: QueueState
  isHost: boolean
  onShowSong: (entry: QueueEntry) => (() => void) | null
}) {
  /** The one entry with its sign-up open. */
  const [joining, setJoining] = useState<string | null>(null)

  if (queue.entries.length === 0) {
    return (
      <div className="flex flex-col items-center gap-[10px] py-[35px] text-center">
        <p className="yarg-label text-[17px] text-content">nothing queued yet</p>
        <p className="text-[15px] text-content-muted">Pick a song from the list to start.</p>
      </div>
    )
  }

  let place = 0
  return (
    <ol className="flex flex-col">
      {queue.entries.map((entry) => (
        <Entry
          key={entry.id}
          entry={entry}
          place={entry.startedAt === null ? ++place : null}
          queue={queue}
          isHost={isHost}
          joining={joining === entry.id}
          onJoin={() => setJoining(joining === entry.id ? null : entry.id)}
          onShow={onShowSong(entry)}
        />
      ))}
    </ol>
  )
}

function Entry({
  entry,
  place,
  queue,
  isHost,
  joining,
  onJoin,
  onShow,
}: {
  entry: QueueEntry
  /** 1 is next up. Null for the song being played. */
  place: number | null
  queue: QueueState
  isHost: boolean
  joining: boolean
  onJoin: () => void
  onShow: (() => void) | null
}) {
  const [problem, setProblem] = useState<Problem>(null)
  const open = openSpots(entry, queue.slots)
  const groups = INSTRUMENT_GROUPS.filter((group) => (open[group] ?? 0) > 0)

  const title = (
    <>
      <span dir="auto" className="block text-[17px] leading-tight font-semibold break-words text-white">
        <SongTitle song={entry} />
      </span>
      <span dir="auto" className="mt-[5px] block text-[14px] leading-tight font-medium break-words text-content-secondary italic">
        <ArtistName song={entry} />
      </span>
    </>
  )

  return (
    <li
      className="flex flex-col gap-[10px] py-[15px] first:pt-0 [&:not(:last-child)]:border-b"
      style={{ borderColor: 'var(--color-border-row)' }}
    >
      <div className="flex items-start gap-[15px]">
        {place === null ? (
          <Badge tone="accent">playing</Badge>
        ) : (
          <span className="font-numeric w-[20px] shrink-0 text-[16px] leading-tight text-count">
            {place}
          </span>
        )}
        {onShow ? (
          <button type="button" onClick={onShow} className="yarg-focusable min-w-0 flex-1 cursor-pointer text-left">
            {title}
          </button>
        ) : (
          <div className="min-w-0 flex-1">{title}</div>
        )}
        {place !== null && (groups.length > 0 || joining) ? (
          <Button onClick={onJoin} aria-expanded={joining}>
            {joining ? 'done' : 'join'}
          </Button>
        ) : null}
      </div>

      <ul className="flex flex-wrap gap-[10px]">
        {entry.players.map((player) => {
          const name = queue.people.find(({ id }) => id === player.personId)?.name ?? '?'
          return (
            <li key={player.personId}>
              <RemoveChip
                name={name}
                detail={instrumentLabel(player.instrument)}
                onRemove={async () =>
                  setProblem((await leaveEntry(entry.id, player.personId)).problem)
                }
              />
            </li>
          )
        })}
      </ul>

      {place !== null && groups.length > 0 && !joining ? (
        <p className="text-[13px] text-content-muted">
          Open: {groups.map((group) => LENS_LABELS[group]).join(', ')}
        </p>
      ) : null}
      {joining && place !== null ? (
        <SignUp
          queue={queue}
          songId={entry.songId}
          instruments={entry.instruments}
          entry={entry}
        />
      ) : null}
      {isHost ? (
        <HostControls entry={entry} place={place} queue={queue} onProblem={setProblem} />
      ) : null}
      <p role="alert" className="text-[13px] text-content-muted empty:hidden">
        {problem}
      </p>
    </li>
  )
}

/**
 * The host's say over one song. Buttons rather than dragging, because the list
 * scrolls and moves by itself when YARG starts something.
 *
 * On the song that is up next, "down" reads "skip": that is what the host is
 * thinking when a band isn't ready. The song being played can only be removed,
 * since its place is wherever YARG says it is.
 */
function HostControls({
  entry,
  place,
  queue,
  onProblem,
}: {
  entry: QueueEntry
  place: number | null
  queue: QueueState
  onProblem: (problem: Problem) => void
}) {
  const [removing, setRemoving] = useState(false)
  const moved = useRef<HTMLButtonElement | null>(null)

  // Moving a row in the page drops its focus, which would send somebody using
  // the keyboard back to the top after every step.
  useLayoutEffect(() => {
    moved.current?.focus()
    moved.current = null
  }, [place])

  const index = queue.entries.indexOf(entry)
  const above = place !== null && place > 1 ? queue.entries[index - 1] : undefined
  const canDrop = place !== null && index < queue.entries.length - 1

  const change = async (button: HTMLButtonElement, request: Promise<{ problem: Problem }>) => {
    moved.current = button
    const { problem } = await request
    if (problem !== null) moved.current = null
    onProblem(problem)
  }

  return (
    <div role="group" aria-label={`Host controls: ${entry.name}`} className="flex flex-wrap gap-[10px]">
      {above ? (
        <Button onClick={(event) => void change(event.currentTarget, moveEntry(entry.id, above.id))}>
          up
        </Button>
      ) : null}
      {canDrop ? (
        <Button onClick={(event) => void change(event.currentTarget, skipEntry(entry.id))}>
          {place === 1 ? 'skip' : 'down'}
        </Button>
      ) : null}
      <Button
        tone={removing ? 'danger' : 'neutral'}
        onBlur={() => setRemoving(false)}
        onClick={async () => {
          setRemoving(!removing)
          if (removing) onProblem((await removeEntry(entry.id)).problem)
        }}
      >
        {removing ? 'remove this song?' : 'remove'}
      </Button>
    </div>
  )
}

/**
 * A name that takes two taps to remove.
 *
 * Anyone can remove anyone, so the first tap only asks. The question goes away
 * by itself when focus moves on, rather than lying in wait for the next thumb.
 */
function RemoveChip({
  name,
  detail,
  onRemove,
}: {
  name: string
  detail?: string
  onRemove: () => void
}) {
  const [asking, setAsking] = useState(false)

  return (
    <button
      type="button"
      onClick={() => {
        if (asking) onRemove()
        setAsking(!asking)
      }}
      onBlur={() => setAsking(false)}
      aria-label={asking ? `Yes, remove ${name}` : `${[name, detail].filter(Boolean).join(', ')}. Remove?`}
      className={cx(
        'yarg-focusable inline-flex cursor-pointer items-center gap-[8px] px-[15px] py-[6px] text-[14px]',
        'transition-[filter] duration-160 hover:brightness-115 pointer-coarse:min-h-[44px]',
        asking ? 'text-white' : 'text-content',
      )}
      style={{
        borderRadius: 'var(--radius-pill)',
        background: asking
          ? 'color-mix(in srgb, var(--yarg-imperial-red) 75%, transparent)'
          : 'var(--yarg-surface-sunken)',
        boxShadow: `inset 0 0 0 var(--stroke) ${asking ? 'transparent' : 'var(--color-border-strong)'}`,
      }}
    >
      {asking ? (
        `Remove ${name}?`
      ) : (
        <>
          {name}
          {detail ? <span className="text-content-muted">{detail}</span> : null}
          <span aria-hidden className="text-content-muted">×</span>
        </>
      )}
    </button>
  )
}

// --- The party --------------------------------------------------------------

function Party({
  queue,
  isHost,
  onDone,
}: {
  queue: QueueState
  isHost: boolean
  onDone: () => void
}) {
  const [problem, setProblem] = useState<Problem>(null)
  const [ending, setEnding] = useState(false)

  const change = async (slots: BandSlots) => setProblem((await setSlots(slots)).problem)

  return (
    <div className="flex flex-col gap-[25px]">
      {isHost ? (
        <section className="flex flex-col gap-[10px]">
          <h3 className="yarg-label text-[13px] text-content">what can people play?</h3>
          <ul className="flex flex-col gap-[5px]">
            {INSTRUMENT_GROUPS.map((group) => (
              <Stepper
                key={group}
                group={group}
                count={queue.slots[group]}
                onChange={(count) => void change({ ...queue.slots, [group]: count })}
              />
            ))}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-col gap-[10px]">
        <h3 className="yarg-label text-[13px] text-content">who’s here?</h3>
        <AddPerson stayOpen />
        <ul className="flex flex-wrap gap-[10px]">
          {queue.people.map(({ id, name }) => (
            <li key={id}>
              {isHost ? (
                <RemoveChip
                  name={name}
                  onRemove={async () => setProblem((await removePerson(id)).problem)}
                />
              ) : (
                <span className="inline-flex px-[5px] py-[6px] text-[15px] text-content">{name}</span>
              )}
            </li>
          ))}
        </ul>
        <SharedSwitch />
      </section>

      <p role="alert" className="text-[13px] text-content-muted empty:hidden">
        {problem}
      </p>

      {isHost ? (
        <div className="flex flex-wrap gap-[10px]">
          <Button
            tone="accent"
            onClick={async () => {
              // Leaving the instruments as they were is an answer too.
              if (!queue.setupDone) await change(queue.slots)
              onDone()
            }}
          >
            done
          </Button>
          <Button
            tone={ending ? 'danger' : 'neutral'}
            onBlur={() => setEnding(false)}
            onClick={async () => {
              if (ending) setProblem((await startNewParty()).problem)
              setEnding(!ending)
            }}
          >
            {ending ? 'clear all names and songs?' : 'new party'}
          </Button>
        </div>
      ) : (
        <p className="text-[13px] text-content-muted">
          Instruments are set on the computer running the game.
        </p>
      )}
    </div>
  )
}

function Stepper({
  group,
  count,
  onChange,
}: {
  group: InstrumentGroup
  count: number
  onChange: (count: number) => void
}) {
  const label = LENS_LABELS[group]

  return (
    <li className="flex items-center gap-[10px]">
      <span className="flex-1 text-[15px] text-content">{label}</span>
      <Button
        aria-label={`Fewer: ${label}`}
        disabled={count === 0}
        onClick={() => onChange(count - 1)}
      >
        −
      </Button>
      <span
        role="status"
        aria-label={`${label}: ${count}`}
        className="font-numeric w-[24px] text-center text-[16px] text-count"
      >
        {count}
      </span>
      <Button
        aria-label={`More: ${label}`}
        disabled={count === MAX_SLOTS}
        onClick={() => onChange(count + 1)}
      >
        +
      </Button>
    </li>
  )
}
