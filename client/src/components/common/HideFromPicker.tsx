import type { FamilyAccount } from '@famhub/shared'

type HideFromPickerProps = {
  accounts: FamilyAccount[]
  selected: string[]
  onChange: (ids: string[]) => void
  lockedIds?: string[]
  currentUserId?: string
}

export function HideFromPicker({
  accounts,
  selected,
  onChange,
  lockedIds = [],
  currentUserId,
}: HideFromPickerProps) {
  const options = accounts.filter((a) => a.id !== currentUserId)
  const pickable = options.filter((a) => !lockedIds.includes(a.id))
  const allPickableSelected = pickable.length > 0 && pickable.every((a) => selected.includes(a.id))

  if (options.length === 0) return null

  function toggle(id: string) {
    onChange(selected.includes(id) ? selected.filter((v) => v !== id) : [...selected, id])
  }

  function toggleAll() {
    onChange(allPickableSelected ? [] : pickable.map((a) => a.id))
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">Hide from</span>
      <label className="flex items-center gap-2 text-sm text-muted">
        <input type="checkbox" checked={allPickableSelected} onChange={toggleAll} disabled={pickable.length === 0} />
        Hide from everyone
      </label>
      <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border border-line p-2">
        {options.map((account) => {
          const locked = lockedIds.includes(account.id)
          return (
            <label key={account.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!locked && selected.includes(account.id)}
                  disabled={locked}
                  onChange={() => toggle(account.id)}
                />
                {account.name}
              </span>
              {locked && <span className="text-xs text-muted">Always sees this</span>}
            </label>
          )
        })}
      </div>
    </div>
  )
}