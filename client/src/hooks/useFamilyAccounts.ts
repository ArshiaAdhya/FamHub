import { useCallback, useEffect, useState } from 'react'
import type { FamilyAccount } from '@famhub/shared'
import { api } from '../lib/api'

interface ApiEnvelope<T> {
  success: boolean
  data?: T
  error?: string
}

export function useFamilyAccounts() {
  const [accounts, setAccounts] = useState<FamilyAccount[]>([])
  const [loading, setLoading] = useState(true)

  const refetch = useCallback(async () => {
    setLoading(true)
    try {
      const response = await api.get<ApiEnvelope<{ accounts: FamilyAccount[] }>>('/api/auth/family-accounts')
      if (response.success && response.data) {
        setAccounts(response.data.accounts)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refetch()
  }, [refetch])

  return { accounts, loading, refetch }
}