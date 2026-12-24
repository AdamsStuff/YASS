/** A chip that turns into a field for one more name. */

import { useState } from 'react'

import { MAX_NAME_LENGTH, type Person } from '@shared/types'
import { Button, TextField, ToggleChip } from '../../ui'
import { addPerson, type Problem } from '../../lib/queueStore'

export function AddPerson({
  startOpen = false,
  stayOpen = false,
  onAdded,
}: {
  /** Skip the chip, for a list with nobody on it yet. */
  startOpen?: boolean
  /** Keep the field for the next name, for the host typing in the whole room. */
  stayOpen?: boolean
  onAdded?: (person: Person) => void
}) {
  const [open, setOpen] = useState(startOpen || stayOpen)
  const [name, setName] = useState('')
  const [problem, setProblem] = useState<Problem>(null)

  if (!open) {
    return (
      <ToggleChip active={false} onClick={() => setOpen(true)}>
        + new name
      </ToggleChip>
    )
  }

  const submit = async () => {
    const result = await addPerson(name)
    setProblem(result.problem)
    if (result.problem !== null) return

    setName('')
    if (!stayOpen) setOpen(false)
    if (result.person) onAdded?.(result.person)
  }

  return (
    <form
      className="flex w-full flex-col gap-[5px]"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <div className="flex gap-[10px]">
        <TextField
          className="min-w-0 flex-1"
          value={name}
          maxLength={MAX_NAME_LENGTH}
          onChange={(event) => setName(event.target.value)}
          placeholder="Name"
          aria-label="Name"
          autoComplete="off"
          // Only once somebody has asked for the field: focusing it unasked
          // would throw a keyboard over the song they just opened.
          autoFocus={!startOpen && !stayOpen}
        />
        <Button type="submit" tone="accent" disabled={name.trim() === ''}>
          add
        </Button>
      </div>
      <p role="alert" className="text-[13px] text-content-muted empty:hidden">
        {problem}
      </p>
    </form>
  )
}
