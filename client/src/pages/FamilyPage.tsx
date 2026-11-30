import { useState, type FormEvent } from 'react'
import type { FamilyAccount, FamilyMember } from '@famhub/shared'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Dialog } from '../components/ui/Dialog'
import { Input } from '../components/ui/Input'
import { useAuth } from '../contexts/AuthContext'
import { useFamily } from '../hooks/useFamily'
import { useFamilyAccounts } from '../hooks/useFamilyAccounts'

const emptyForm = {
  name: '',
  role: '',
  color: '#3B82F6',
  birthdate: '',
  allergies: '',
  medications: '',
  emergency_contact_name: '',
  emergency_contact_phone: '',
  notes: '',
}

function toList(value: string): string[] {
  return value
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)
}

function PersonStatus({
  member,
  accounts,
  canManage,
  onInvite,
  onLink,
}: {
  member: FamilyMember
  accounts: FamilyAccount[]
  canManage: boolean
  onInvite: (id: string, accountType: 'adult' | 'child') => void
  onLink: (memberId: string, userId: string) => Promise<void>
}) {
  const [selected, setSelected] = useState('')
  const [error, setError] = useState<string | null>(null)

  const account = accounts.find((a) => a.id === member.linked_user_id)
  if (account) {
    return (
      <span className="mt-1 inline-block rounded-lg bg-brand/10 px-2 py-0.5 text-xs text-brand">
        {account.role === 'child' ? 'Child login' : 'Adult login'}
      </span>
    )
  }
  if (!canManage) return <span className="text-xs text-muted">No login</span>

  async function handleLink() {
    if (!selected) return
    setError(null)
    try {
      await onLink(member.id, selected)
      setSelected('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not link account')
    }
  }

  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
      <span className="text-muted">No login</span>
      <button type="button" onClick={() => onInvite(member.id, 'adult')} className="text-brand hover:underline">
        Invite as adult
      </button>
      <button type="button" onClick={() => onInvite(member.id, 'child')} className="text-brand hover:underline">
        Invite as child
      </button>
      {accounts.length > 0 && (
        <>
          <select
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            aria-label={`Link ${member.name} to an existing account`}
            className="h-8 rounded-lg border border-line bg-surface px-2 text-xs"
          >
            <option value="">Link to an existing account…</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
          <Button size="sm" variant="secondary" onClick={() => void handleLink()} disabled={!selected}>
            Link
          </Button>
        </>
      )}
      {error && <span className="text-danger">{error}</span>}
    </div>
  )
}

function GuardianSection({
  member,
  accounts,
  currentUserId,
  onAdd,
}: {
  member: FamilyMember
  accounts: FamilyAccount[]
  currentUserId?: string
  onAdd: (memberId: string, userId: string) => Promise<void>
}) {
  const [selected, setSelected] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const childAccount = accounts.find((a) => a.id === member.linked_user_id)
  if (!childAccount || childAccount.role !== 'child') return null

  const guardianNames = childAccount.guardian_ids
    .map((id) => accounts.find((a) => a.id === id)?.name)
    .filter(Boolean)
    .join(', ')

  const candidates = accounts.filter((a) => a.role !== 'child' && !childAccount.guardian_ids.includes(a.id))
  const canAdd = childAccount.guardian_ids.length === 0 || childAccount.guardian_ids.includes(currentUserId ?? '')

  async function handleAdd() {
    if (!selected) return
    setSaving(true)
    setError(null)
    try {
      await onAdd(member.id, selected)
      setSelected('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add guardian')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-3 space-y-2 border-t border-line pt-3 text-xs">
      <p className="text-muted">Guardians: {guardianNames || 'none'}</p>

      {canAdd && candidates.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            aria-label={`Add a guardian for ${member.name}`}
            className="h-8 rounded-lg border border-line bg-surface px-2 text-xs focus-visible:outline-2 focus-visible:outline-brand"
          >
            <option value="">Choose an adult…</option>
            {candidates.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
          <Button size="sm" onClick={() => void handleAdd()} disabled={!selected || saving}>
            {saving ? 'Adding…' : 'Add guardian'}
          </Button>
        </div>
      )}

      {error && <p className="text-danger">{error}</p>}
    </div>
  )
}

export function FamilyPage() {
  const { user } = useAuth()
  const { members, loading, error, createMember, updateMember, deleteMember, createInvite, inviteNew, linkAccount, addGuardian } = useFamily()
  const { accounts, refetch: refetchAccounts } = useFamilyAccounts()
  const canManage = user?.role !== 'child'

  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [inviteLink, setInviteLink] = useState<string | null>(null)
  const [inviteError, setInviteError] = useState<string | null>(null)
	
  function openCreate() {
    setEditingId(null)
    setForm(emptyForm)
    setFormError(null)
    setOpen(true)
  }

  function openEdit(member: FamilyMember) {
    setEditingId(member.id)
    setForm({
      name: member.name,
      role: member.role,
      color: member.color,
      birthdate: member.birthdate ?? '',
      allergies: member.allergies.join(', '),
      medications: member.medications.join(', '),
      emergency_contact_name: member.emergency_contact_name ?? '',
      emergency_contact_phone: member.emergency_contact_phone ?? '',
      notes: member.notes ?? '',
    })
    setFormError(null)
    setOpen(true)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = form.name.trim()
    if (!name) return

    setSubmitting(true)
    setFormError(null)
    try {
      const input = {
        name,
        role: form.role.trim() || undefined,
        color: form.color,
        birthdate: form.birthdate || undefined,
        allergies: toList(form.allergies),
        medications: toList(form.medications),
        emergency_contact_name: form.emergency_contact_name.trim() || undefined,
        emergency_contact_phone: form.emergency_contact_phone.trim() || undefined,
        notes: form.notes.trim() || undefined,
      }

      if (editingId) {
        await updateMember(editingId, input)
      } else {
        await createMember(input)
      }
      setOpen(false)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save family member')
    } finally {
      setSubmitting(false)
    }
  }

  async function showInvite(create: () => Promise<{ link: string }>) {
    setInviteError(null)
    try {
      const { link } = await create()
      setInviteLink(link)
      try {
        await navigator.clipboard?.writeText(link)
      } catch {
        // Copying is a convenience; the link is shown on screen anyway.
      }
    } catch (err) {
      setInviteLink(null)
      setInviteError(err instanceof Error ? err.message : 'Could not create invite')
    }
  }

  async function handleLink(memberId: string, userId: string) {
    await linkAccount(memberId, userId)
    await refetchAccounts()
  }

  async function handleAddGuardian(memberId: string, userId: string) {
    await addGuardian(memberId, userId)
    await refetchAccounts()
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Family</h1>
        {canManage && (
            <div className="flex gap-2">
            <Button variant="secondary" onClick={() => void showInvite(() => inviteNew('adult'))}>Invite an adult</Button>
            <Button variant="secondary" onClick={() => void showInvite(() => inviteNew('child'))}>Invite a child</Button>
            <Button onClick={openCreate}>New member</Button>
            </div>
        )}
      </div>

      {loading && <p className="text-sm text-muted">Loading family members…</p>}
      {error && <p className="text-sm text-danger">{error}</p>}

      {!loading && members.length === 0 && (
        <Card>
          <p className="text-sm text-muted">No family members yet — add your first one.</p>
        </Card>
      )}

      {inviteError && <p className="text-sm text-danger">{inviteError}</p>}
      {inviteLink && (
            <Card className="space-y-1 p-4">
            <p className="text-sm font-medium">Login invitation (valid for 7 days)</p>
            <p className="break-all text-xs text-muted">{inviteLink}</p>
            </Card>
      )}
      <ul className="space-y-2">
        {members.map((member) => (
          <li key={member.id}>
            <Card className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{ backgroundColor: member.color }}
                    aria-hidden
                  />
                  <div>
                    <p className="flex items-center gap-2 font-medium">
                    {member.name}
                    {member.linked_user_id === user?.id && (
                        <span className="rounded-lg border border-line px-2 py-0.5 text-xs font-normal text-muted">You</span>
                    )}
                    </p>
                    <p className="text-xs text-muted">
                    {member.role}
                    {member.birthdate ? ` · born ${member.birthdate}` : ''}
                    </p>
                    <PersonStatus
                    member={member}
                    accounts={accounts}
                    canManage={canManage}
                    onInvite={(id, type) => void showInvite(() => createInvite(id, type))}
                    onLink={handleLink}
                    />
                  </div>
                </div>

                {canManage && (
                  <div className="flex gap-3 text-sm">
                    <button type="button" onClick={() => openEdit(member)} className="text-muted hover:text-ink">
                      Edit
                    </button>
                    {!member.has_login && (
                      <button
                        type="button"
                        onClick={() => void deleteMember(member.id)}
                        className="text-muted hover:text-danger"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                )}
              </div>

              {(member.allergies.length > 0 || member.medications.length > 0) && (
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                  {member.allergies.length > 0 && <span>Allergies: {member.allergies.join(', ')}</span>}
                  {member.medications.length > 0 && <span>Medications: {member.medications.join(', ')}</span>}
                </div>
              )}

              {(member.emergency_contact_name || member.emergency_contact_phone) && (
                <p className="mt-2 text-xs text-muted">
                  Emergency: {[member.emergency_contact_name, member.emergency_contact_phone].filter(Boolean).join(' · ')}
                </p>
              )}

              {member.notes && <p className="mt-2 text-sm">{member.notes}</p>}

              {canManage && (
                <GuardianSection
                  member={member}
                  accounts={accounts}
                  currentUserId={user?.id}
                  onAdd={handleAddGuardian}
                />
              )}
					
            </Card>
          </li>
        ))}
      </ul>

      <Dialog open={open} onClose={() => setOpen(false)} title={editingId ? 'Edit family member' : 'New family member'}>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            <Input
              label="Role"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              placeholder="Parent, Child, Pet…"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Birthdate"
              type="date"
              value={form.birthdate}
              onChange={(e) => setForm({ ...form, birthdate: e.target.value })}
            />
            <Input label="Color" type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} />
          </div>

          <Input
            label="Allergies"
            value={form.allergies}
            onChange={(e) => setForm({ ...form, allergies: e.target.value })}
            placeholder="Peanuts, pollen (comma separated)"
          />
          <Input
            label="Medications"
            value={form.medications}
            onChange={(e) => setForm({ ...form, medications: e.target.value })}
            placeholder="Comma separated"
          />

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Emergency contact name"
              value={form.emergency_contact_name}
              onChange={(e) => setForm({ ...form, emergency_contact_name: e.target.value })}
            />
            <Input
              label="Emergency contact phone"
              value={form.emergency_contact_phone}
              onChange={(e) => setForm({ ...form, emergency_contact_phone: e.target.value })}
            />
          </div>

          <Input label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />

          {formError && <p className="text-sm text-danger">{formError}</p>}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving…' : editingId ? 'Save changes' : 'Add member'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  )
}