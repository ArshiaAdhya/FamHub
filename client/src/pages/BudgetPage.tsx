import { useMemo, useState, type FormEvent } from 'react'
import type { BudgetEntryType } from '@famhub/shared'
import type { FamilyAccount } from '@famhub/shared'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Dialog } from '../components/ui/Dialog'
import { Input } from '../components/ui/Input'
import { useAuth } from '../contexts/AuthContext'
import { useBudget } from '../hooks/useBudget'
import { useFamilyAccounts } from '../hooks/useFamilyAccounts'
import { useBudgetGroup, useBudgetGroupSummary, useChildAllowance } from '../hooks/useBudgetSharing'
import { BUDGET_CATEGORIES } from '../lib/budgetCategories'

const SELECT_CLASS =
  'h-10 rounded-lg border border-line bg-surface px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand'

function today() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function BudgetLedger({ownerId, title, readOnly=false}: {ownerId?: string, title: string, readOnly?: boolean}) {
  const { user } = useAuth()
  const canEdit = !readOnly
  const currency = user?.currency ?? 'INR'
  const money = useMemo(() => new Intl.NumberFormat(undefined, { style: 'currency', currency }), [currency])

  const [month, setMonth] = useState(today().slice(0, 7))
  const { transactions, summary, loading, error, addTransaction, deleteTransaction, saveLimit, removeLimit } =
    useBudget(month, ownerId)

  const [txOpen, setTxOpen] = useState(false)
  const [type, setType] = useState<BudgetEntryType>('expense')
  const [amount, setAmount] = useState('')
  const [category, setCategory] = useState(BUDGET_CATEGORIES[0])
  const [description, setDescription] = useState('')
  const [date, setDate] = useState(today())

  const [limitOpen, setLimitOpen] = useState(false)
  const [limitCategory, setLimitCategory] = useState(BUDGET_CATEGORIES[0])
  const [limitAmount, setLimitAmount] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  async function handleTxSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitting(true)
    setFormError(null)
    try {
      await addTransaction({
        type,
        amount: Number(amount),
        category,
        description: description.trim() || undefined,
        date,
      })
      setAmount('')
      setDescription('')
      setTxOpen(false)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not add transaction')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleLimitSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitting(true)
    setFormError(null)
    try {
      await saveLimit(limitCategory, Number(limitAmount))
      setLimitAmount('')
      setLimitOpen(false)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save limit')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-medium">{title}</h2>
        <div className="flex items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => e.target.value && setMonth(e.target.value)}
            className={SELECT_CLASS}
            aria-label="Month"
          />
          {canEdit && (
            <>
              <Button variant="secondary" onClick={() => { setFormError(null); setLimitOpen(true) }}>
                Set limit
              </Button>
              <Button onClick={() => { setFormError(null); setTxOpen(true) }}>Add transaction</Button>
            </>
          )}
        </div>
      </div>

      {loading && <p className="text-sm text-muted">Loading budget...</p>}
      {error && <p className="text-sm text-danger">{error}</p>}

      {summary && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Card className="p-4">
            <p className="text-sm text-muted">Income</p>
            <p className="text-xl font-semibold">{money.format(summary.income)}</p>
          </Card>
          <Card className="p-4">
            <p className="text-sm text-muted">Expenses</p>
            <p className="text-xl font-semibold">{money.format(summary.expenses)}</p>
          </Card>
          <Card className="p-4">
            <p className="text-sm text-muted">Balance</p>
            <p className={`text-xl font-semibold ${summary.balance < 0 ? 'text-danger' : ''}`}>
              {money.format(summary.balance)}
            </p>
          </Card>
        </div>
      )}
      {summary?.allowance != null && (
        <p className="text-sm text-muted">Your monthly allowance is {money.format(summary.allowance)}.</p>
      )}

      {summary && summary.byCategory.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-medium">By category</h2>
          {summary.byCategory.map((item) => {
            const over = item.limit !== null && item.spent > item.limit
            const pct = item.limit ? Math.min(100, (item.spent / item.limit) * 100) : 0
            return (
              <Card key={item.category} className="space-y-2 p-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">{item.category}</span>
                  <span className={over ? 'text-danger' : 'text-muted'}>
                    {money.format(item.spent)}
                    {item.limit !== null && ` / ${money.format(item.limit)}`}
                    {over && ' - over limit'}
                  </span>
                </div>
                {item.limit !== null && (
                  <div className="h-2 overflow-hidden rounded-full bg-line">
                    <div
                      className={`h-full rounded-full ${over ? 'bg-danger' : 'bg-brand'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
                {canEdit && item.limit !== null && (
                  <button
                    type="button"
                    onClick={() => void removeLimit(item.category)}
                    className="text-xs text-muted hover:text-danger"
                  >
                    Remove limit
                  </button>
                )}
              </Card>
            )
          })}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-lg font-medium">Transactions</h2>
        {!loading && transactions.length === 0 && (
          <Card>
            <p className="text-sm text-muted">No transactions this month.</p>
          </Card>
        )}
        <ul className="space-y-2">
          {transactions.map((t) => (
            <li key={t.id}>
              <Card className="flex items-center justify-between p-3">
                <div>
                  <p className="text-sm font-medium">{t.description || t.category}</p>
                  <p className="text-xs text-muted">
                    {t.category} - {t.date}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className={t.type === 'income' ? 'text-brand' : ''}>
                    {t.type === 'income' ? '+' : '-'}
                    {money.format(t.amount)}
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => void deleteTransaction(t.id)}
                      className="text-sm text-muted hover:text-danger"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <Dialog open={txOpen} onClose={() => setTxOpen(false)} title="Add transaction">
        <form onSubmit={handleTxSubmit} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Type</span>
            <select value={type} onChange={(e) => setType(e.target.value as BudgetEntryType)} className={SELECT_CLASS}>
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </select>
          </label>
          <Input
            label="Amount"
            type="number"
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Category</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)} className={SELECT_CLASS}>
              {BUDGET_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <Input label="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
          <Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          {formError && <p className="text-sm text-danger">{formError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setTxOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Adding...' : 'Add'}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={limitOpen} onClose={() => setLimitOpen(false)} title="Set monthly limit">
        <form onSubmit={handleLimitSubmit} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Category</span>
            <select value={limitCategory} onChange={(e) => setLimitCategory(e.target.value)} className={SELECT_CLASS}>
              {BUDGET_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <Input
            label="Monthly limit"
            type="number"
            min="0.01"
            step="0.01"
            value={limitAmount}
            onChange={(e) => setLimitAmount(e.target.value)}
            required
          />
          {formError && <p className="text-sm text-danger">{formError}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setLimitOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save limit'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  )
}

function AllowanceManager({ child, money }: { child: FamilyAccount; money: Intl.NumberFormat }) {
  const { user } = useAuth()
  const { amount, proposal, guardianCount, setOrPropose, decide } = useChildAllowance(child.id)
  const [value, setValue] = useState('')
  const [hours, setHours] = useState('72')
  const [error, setError] = useState<string | null>(null)

  async function run(action: () => Promise<unknown>) {
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    }
  }

  const iAgreed = proposal?.approved_by.includes(user?.id ?? '')

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center justify-between">
        <p className="font-medium">{child.name}</p>
        <p className="text-sm text-muted">{money.format(amount)} / month</p>
      </div>

      {proposal ? (
        <div className="space-y-2 rounded-lg border border-line p-3 text-sm">
          <p>
            Proposed {money.format(proposal.amount ?? 0)} by{' '}
            {proposal.proposed_by === user?.id ? 'you' : proposal.proposed_by_name ?? 'a guardian'} (
            {proposal.approved_by.length}/{guardianCount} agreed, expires{' '}
            {new Date(proposal.expires_at).toLocaleDateString()})
          </p>
          <div className="flex gap-2">
            {!iAgreed && <Button size="sm" onClick={() => void run(() => decide(proposal.id, 'approve'))}>Agree</Button>}
            <Button size="sm" variant="secondary" onClick={() => void run(() => decide(proposal.id, 'veto'))}>Veto</Button>
            {proposal.proposed_by === user?.id && (
              <Button size="sm" variant="secondary" onClick={() => void run(() => decide(proposal.id, 'withdraw'))}>
                Withdraw
              </Button>
            )}
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => {
              await setOrPropose(Number(value), guardianCount > 1 ? Number(hours) || undefined : undefined)
              setValue('')
            })
          }}
          className="flex flex-wrap items-end gap-2"
        >
          <Input label="New monthly amount" type="number" min="0" step="0.01" value={value} onChange={(e) => setValue(e.target.value)} required />
          {guardianCount > 1 && (
            <Input label="Open for (hours)" type="number" min="1" value={hours} onChange={(e) => setHours(e.target.value)} />
          )}
          <Button type="submit" size="sm">{guardianCount > 1 ? 'Propose' : 'Set'}</Button>
        </form>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </Card>
  )
}

function BudgetGroupSection({ money }: { money: Intl.NumberFormat }) {
  const { user } = useAuth()
  const { accounts } = useFamilyAccounts()
  const { info, createGroup, invite, decide, leave, cancelLeave, setShare } = useBudgetGroup()
  const [month, setMonth] = useState(today().slice(0, 7))
  const { summary, refetch: refetchSummary } = useBudgetGroupSummary(month, Boolean(info))
  const [name, setName] = useState('')
  const [inviteId, setInviteId] = useState('')
  const [error, setError] = useState<string | null>(null)

  async function run(action: () => Promise<unknown>) {
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    }
  }

  if (!info) {
    return (
      <Card className="space-y-3 p-4">
        <p className="text-sm text-muted">
          Not in a budget group. A group pools the budgets of the adults in it. Anyone joining needs every current
          member's agreement, and leaving takes a week's notice.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <Input label="Group name (optional)" value={name} onChange={(e) => setName(e.target.value)} />
          <Button size="sm" onClick={() => void run(() => createGroup(name))}>Start a group</Button>
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
      </Card>
    )
  }

  const inviteable = accounts.filter((a) => a.role !== 'child' && !info.members.some((m) => m.user_id === a.id))
  const leaving = info.membership.leaves_at

  return (
    <div className="space-y-3">
      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <p className="font-medium">{info.group.name || 'Budget group'}</p>
          {leaving ? (
            <Button size="sm" variant="secondary" onClick={() => void run(cancelLeave)}>
              Cancel leaving (effective {new Date(leaving).toLocaleDateString()})
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => void run(leave)}>Leave group</Button>
          )}
        </div>

        <ul className="space-y-1 text-sm">
          {info.members.map((m) => (
            <li key={m.user_id} className="flex justify-between">
              <span>{m.name}{m.user_id === user?.id ? ' (you)' : ''}</span>
              <span className="text-muted">{m.share_entries ? 'Shares entries' : 'Total only'}</span>
            </li>
          ))}
        </ul>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={info.membership.share_entries}
            onChange={(e) => void run(async () => { await setShare(e.target.checked); await refetchSummary() })}
          />
          Share my entries with members who also share theirs
        </label>

        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Invite an adult</span>
            <select value={inviteId} onChange={(e) => setInviteId(e.target.value)} className={SELECT_CLASS}>
              <option value="">Choose…</option>
              {inviteable.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </label>
          <Button
            size="sm"
            disabled={!inviteId}
            onClick={() => void run(async () => { await invite(inviteId); setInviteId(''); await refetchSummary() })}
          >
            Invite
          </Button>
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
      </Card>

      {info.pending.length > 0 && (
        <Card className="space-y-2 p-4">
          <p className="text-sm font-medium">Pending invitations</p>
          {info.pending.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2 text-sm">
              <span>{p.subject_name} ({p.approved_by.length}/{info.members.length} agreed)</span>
              <span className="flex gap-2">
                {!p.approved_by.includes(user?.id ?? '') && (
                  <Button size="sm" onClick={() => void run(() => decide(p.id, 'approve'))}>Agree</Button>
                )}
                <Button size="sm" variant="secondary" onClick={() => void run(() => decide(p.id, 'veto'))}>Veto</Button>
                {p.proposed_by === user?.id && (
                  <Button size="sm" variant="secondary" onClick={() => void run(() => decide(p.id, 'withdraw'))}>Withdraw</Button>
                )}
              </span>
            </div>
          ))}
        </Card>
      )}

      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Combined total</p>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className={SELECT_CLASS} aria-label="Month" />
        </div>
        {summary && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <div><p className="text-xs text-muted">Income</p><p className="font-semibold">{money.format(summary.income)}</p></div>
              <div><p className="text-xs text-muted">Expenses</p><p className="font-semibold">{money.format(summary.expenses)}</p></div>
              <div><p className="text-xs text-muted">Balance</p><p className="font-semibold">{money.format(summary.balance)}</p></div>
            </div>
            {summary.shared_entries && (
              <div className="space-y-1 border-t border-line pt-3 text-sm">
                <p className="text-xs text-muted">Entries shared with you</p>
                {summary.shared_entries.length === 0 ? (
                  <p className="text-muted">No one else is sharing their entries yet.</p>
                ) : (
                  summary.shared_entries.map((t) => (
                    <div key={t.id} className="flex justify-between">
                      <span>{t.owner_name}: {t.description || t.category}</span>
                      <span>{t.type === 'income' ? '+' : '-'}{money.format(t.amount)}</span>
                    </div>
                  ))
                )}
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  )
}

export function BudgetPage() {
  const { user } = useAuth()
  const { accounts } = useFamilyAccounts()
  const currency = user?.currency ?? 'INR'
	const money = useMemo(() => new Intl.NumberFormat(undefined, { style: 'currency', currency }), [currency])
	const isChild = user?.role === 'child'
  const wards = accounts.filter((a) => a.guardian_ids.includes(user?.id ?? ''))

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Budget</h1>
        <p className="text-sm text-muted">Your budget is personal. Only you see it unless you join a budget group.</p>
      </div>

      <BudgetLedger title="My budget" />

      {wards.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">Children you guard</h2>
          {wards.map((child) => (
            <div key={child.id} className="space-y-3">
              <AllowanceManager child={child} money={money} />
              <BudgetLedger ownerId={child.id} title={`${child.name}'s spending`} readOnly />
            </div>
          ))}
        </section>
      )}

      {!isChild && <section className="space-y-3">
        <h2 className="text-xl font-semibold">Budget group</h2>
        <BudgetGroupSection money={money} />
      </section>}
    </div>
  )
}