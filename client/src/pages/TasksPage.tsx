import { useState, type FormEvent } from 'react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Dialog } from '../components/ui/Dialog'
import { Input } from '../components/ui/Input'
import { useFamily } from '../hooks/useFamily'
import { useTasks } from '../hooks/useTasks'
import { useAuth } from '../contexts/AuthContext'
import { useFamilyAccounts } from '../hooks/useFamilyAccounts'
import { HideFromPicker } from '@/components/common/HideFromPicker'

const PRIORITIES = ['High', 'Medium', 'Low']

export function TasksPage() {
  const { tasks, loading, error, createTask, toggleComplete, deleteTask } = useTasks()
  const { members } = useFamily()
  const { user } = useAuth()
  const { accounts } = useFamilyAccounts()
  const [hiddenFrom, setHiddenFrom] = useState<string[]>([])
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState('')
  const [points, setPoints] = useState('')
  const [assignedTo, setAssignedTo] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [onlyMine, setOnlyMine] = useState(false)
  const visibleTasks = onlyMine ? tasks.filter((t) => t.assigned_to === user?.profile_id) : tasks

  const memberName = (id: string | null) => members.find((m) => m.id === id)?.name

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const cleanedTitle = title.trim()
    if (!cleanedTitle) return

    const pointValue = points === '' ? 0 : Number(points)
    if (!Number.isInteger(pointValue) || pointValue < 0 || pointValue > 1000) {
      setFormError('Points must be a whole number from 0 to 1000')
      return
    }
    if (pointValue > 0 && !assignedTo) {
      setFormError('Choose who earns the points')
      return
    }

    setSubmitting(true)
    setFormError(null)
    try {
      await createTask({
        title: cleanedTitle,
        priority: priority || undefined,
        points: pointValue,
        assigned_to: assignedTo || null,
        hidden_from: hiddenFrom,
      })
      setTitle('')
      setPriority('')
      setPoints('')
      setAssignedTo('')
      setOpen(false)
      setHiddenFrom([])
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create task')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggle(task: (typeof tasks)[number]) {
    setActionError(null)
    try {
      await toggleComplete(task)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update task')
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Tasks</h1>
        <Button onClick={() => setOpen(true)}>New task</Button>
      </div>
      {user?.profile_id && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />
          Assigned to me
        </label>
      )}

      {loading && <p className="text-sm text-muted">Loading tasks…</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
      {actionError && <p className="text-sm text-danger">{actionError}</p>}

      {!loading && tasks.length === 0 && (
        <Card>
          <p className="text-sm text-muted">No tasks yet — add your first one.</p>
        </Card>
      )}

      <ul className="space-y-2">
        {visibleTasks.map((task) => (
          <li key={task.id}>
            <Card className="flex items-center justify-between p-3">
              <label className="flex flex-1 flex-wrap items-center gap-3">
                <input
                  type="checkbox"
                  checked={task.is_completed}
                  disabled={task.pending_approval}
                  onChange={() => void handleToggle(task)}
                />
                <span className={task.is_completed ? 'text-muted line-through' : ''}>{task.title}</span>
                {task.priority && (
                  <span className="rounded-lg bg-brand/10 px-2 py-0.5 text-xs text-brand">{task.priority}</span>
                )}
                {task.points > 0 && (
                  <span className="rounded-lg bg-brand/10 px-2 py-0.5 text-xs text-brand">{task.points} pts</span>
                )}
                {task.assigned_to && memberName(task.assigned_to) && (
                  <span className="rounded-lg border border-line px-2 py-0.5 text-xs text-muted">
                    {task.assigned_to === user?.profile_id ? 'You' : memberName(task.assigned_to)}
                  </span>
                )}
                {task.pending_approval && (
                  <span className="rounded-lg border border-line px-2 py-0.5 text-xs text-muted">
                    Waiting for approval
                  </span>
                )}
              </label>
              <button
                type="button"
                onClick={() => void deleteTask(task.id)}
                className="text-sm text-muted hover:text-danger"
              >
                Delete
              </button>
            </Card>
          </li>
        ))}
      </ul>

      <Dialog open={open} onClose={() => setOpen(false)} title="New task">
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <Input label="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />

          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Priority</span>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="h-10 rounded-lg border border-line bg-surface px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand"
            >
              <option value="">None</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>

          <Input
            label="Reward points (optional)"
            type="number"
            min={0}
            max={1000}
            value={points}
            onChange={(e) => setPoints(e.target.value)}
          />

          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Who earns the points?</span>
            <select
              value={assignedTo}
              onChange={(e) => setAssignedTo(e.target.value)}
              className="h-10 rounded-lg border border-line bg-surface px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand"
            >
              <option value="">Nobody</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <HideFromPicker
            accounts={accounts}
            selected={hiddenFrom}
            onChange={setHiddenFrom}
            lockedIds={user?.guardian_ids ?? []}
            currentUserId={user?.id}
          />
          {formError && <p className="text-sm text-danger">{formError}</p>}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Adding…' : 'Add task'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  )
}
