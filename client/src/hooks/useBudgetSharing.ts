import { useCallback, useEffect, useState } from 'react'
import type { BudgetGroupInfo, BudgetGroupSummary, BudgetProposal } from '@famhub/shared'
import { api } from '../lib/api'

interface ApiEnvelope<T> {
  success: boolean
  data?: T
  error?: string
}

async function send(call: Promise<ApiEnvelope<unknown>>) {
  const response = await call
  if (!response.success) throw new Error(response.error || 'Something went wrong')
}

export function useChildAllowance(childId: string) {
  const [amount, setAmount] = useState(0)
  const [proposal, setProposal] = useState<BudgetProposal | null>(null)
  const [guardianCount, setGuardianCount] = useState(1)

  const refetch = useCallback(async () => {
    const response = await api.get<
      ApiEnvelope<{ amount: number; proposal: BudgetProposal | null; guardian_count: number }>
    >(`/api/budget/allowance/${childId}`)
    if (response.success && response.data) {
      setAmount(response.data.amount)
      setProposal(response.data.proposal)
      setGuardianCount(response.data.guardian_count)
    }
  }, [childId])

  useEffect(() => {
    void refetch()
  }, [refetch])

  const setOrPropose = useCallback(
    async (value: number, expiresInHours?: number) => {
      await send(api.post(`/api/budget/allowance/${childId}`, { amount: value, expires_in_hours: expiresInHours }))
      await refetch()
    },
    [childId, refetch]
  )

  const decide = useCallback(
    async (proposalId: string, action: 'approve' | 'veto' | 'withdraw') => {
      await send(api.post(`/api/budget/proposals/${proposalId}/${action}`, {}))
      await refetch()
    },
    [refetch]
  )

  return { amount, proposal, guardianCount, setOrPropose, decide }
}

export function useBudgetGroup() {
  const [info, setInfo] = useState<BudgetGroupInfo | null>(null)

  const refetch = useCallback(async () => {
    const response = await api.get<ApiEnvelope<BudgetGroupInfo | null>>('/api/budget/group')
    if (response.success) setInfo(response.data ?? null)
  }, [])

  useEffect(() => {
    void refetch()
  }, [refetch])

  const act = useCallback(
    async (call: Promise<ApiEnvelope<unknown>>) => {
      await send(call)
      await refetch()
    },
    [refetch]
  )

  return {
    info,
    createGroup: (name: string) => act(api.post('/api/budget/group', { name })),
    invite: (candidateId: string) => act(api.post('/api/budget/group/invite', { candidate_id: candidateId })),
    decide: (proposalId: string, action: 'approve' | 'veto' | 'withdraw') =>
      act(api.post(`/api/budget/proposals/${proposalId}/${action}`, {})),
    leave: () => act(api.post('/api/budget/group/leave', {})),
    cancelLeave: () => act(api.post('/api/budget/group/leave/cancel', {})),
    setShare: (share: boolean) => act(api.put('/api/budget/group/share', { share_entries: share })),
  }
}

export function useBudgetGroupSummary(month: string, enabled: boolean) {
  const [summary, setSummary] = useState<BudgetGroupSummary | null>(null)

  const refetch = useCallback(async () => {
    if (!enabled) {
      setSummary(null)
      return
    }
    const response = await api.get<ApiEnvelope<BudgetGroupSummary>>(`/api/budget/group/summary?month=${month}`)
    if (response.success && response.data) setSummary(response.data)
  }, [month, enabled])

  useEffect(() => {
    void refetch()
  }, [refetch])

  return { summary, refetch }
}