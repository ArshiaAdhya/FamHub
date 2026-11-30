import { useCallback, useEffect, useState } from 'react'
import type { CreateFamilyMemberInput, FamilyMember, UpdateFamilyMemberInput, MemberInviteLink } from '@famhub/shared'
import { api } from '../lib/api'

interface ApiEnvelope<T> {
  success: boolean
  data?: T
  error?: string
}

export function useFamily() {
  const [members, setMembers] = useState<FamilyMember[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchMembers = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await api.get<ApiEnvelope<FamilyMember[]>>('/api/family')
      if (response.success && response.data) {
        setMembers(response.data)
      } else {
        setError(response.error || 'Failed to load family members')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load family members')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchMembers()
  }, [fetchMembers])

  const createMember = useCallback(async (input: CreateFamilyMemberInput) => {
    const response = await api.post<ApiEnvelope<FamilyMember>>('/api/family', input)
    if (response.success && response.data) {
      setMembers((prev) => [...prev, response.data!].sort((a, b) => a.name.localeCompare(b.name)))
      return response.data
    }
    throw new Error(response.error || 'Failed to create family member')
  }, [])

  const updateMember = useCallback(async (id: string, input: UpdateFamilyMemberInput) => {
    const response = await api.put<ApiEnvelope<FamilyMember>>(`/api/family/${id}`, input)
    if (response.success && response.data) {
      setMembers((prev) => prev.map((m) => (m.id === id ? response.data! : m)))
      return response.data
    }
    throw new Error(response.error || 'Failed to update family member')
  }, [])

  const deleteMember = useCallback(async (id: string) => {
    const response = await api.delete<ApiEnvelope<null>>(`/api/family/${id}`)
    if (response.success) {
      setMembers((prev) => prev.filter((m) => m.id !== id))
      return
    }
    throw new Error(response.error || 'Failed to delete family member')
  }, [])

  const createInvite = useCallback(async (id: string, accountType: 'adult' | 'child') => {
    const response = await api.post<ApiEnvelope<MemberInviteLink>>(`/api/family/${id}/invite`, {
      account_type: accountType,
    })
    if (response.success && response.data) return response.data
    throw new Error(response.error || 'Could not create invite')
  }, [])

  const inviteNew = useCallback(async (accountType: 'adult' | 'child') => {
    const response = await api.post<ApiEnvelope<MemberInviteLink>>('/api/family/invite', { account_type: accountType })
    if (response.success && response.data) return response.data
    throw new Error(response.error || 'Could not create invite')
  }, [])

  const linkAccount = useCallback(
    async (id: string, userId: string) => {
      const response = await api.post<ApiEnvelope<null>>(`/api/family/${id}/link-account`, { user_id: userId })
      if (!response.success) throw new Error(response.error || 'Could not link account')
      await fetchMembers()
    },
    [fetchMembers]
  )

  const addGuardian = useCallback(async (id: string, userId: string) => {
    const response = await api.post<ApiEnvelope<null>>(`/api/family/${id}/guardians`, { user_id: userId })
    if (!response.success) throw new Error(response.error || 'Could not add guardian')
  }, [])

  return { members, loading, error, refetch: fetchMembers, createMember, updateMember, deleteMember, createInvite, inviteNew, linkAccount, addGuardian  }
}