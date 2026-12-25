'use client'

// app/approval-manifest/page.tsx
// APPROVAL MANIFEST untuk Admin Utama & Petugas Keberangkatan (petugas kapal):
// arsip PDF manifest yang sudah ditandatangani petugas Syahbandar untuk
// kapal-kapal milik operator ini. Hanya melihat & mengunduh.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { getOperatorSession, getProfile, type Profile } from '@/lib/supabase'
import { idOperator } from '@/lib/tenant'
import MemuatPenuh from '@/components/MemuatPenuh'
import ApprovalManifest from '@/components/ApprovalManifest'

export default function ApprovalManifestPage() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    async function init() {
      let currentProfile = getOperatorSession()
      if (!currentProfile) {
        const p = await getProfile()
        if (p) currentProfile = p
      }
      if (!currentProfile) {
        router.push('/login')
        return
      }
      const role = currentProfile.role
      if (role !== 'admin_utama' && role !== 'terminal_keberangkatan' && role !== 'asisten') {
        setError('Akses Ditolak: halaman ini untuk Admin Utama dan Petugas Keberangkatan.')
        setLoading(false)
        return
      }
      setProfile(currentProfile)
      setLoading(false)
    }
    init()
  }, [router])

  if (loading) return <MemuatPenuh />
  if (error) {
    return (
      <div className="h-[100dvh] bg-gray-100 flex justify-center items-center p-6">
        <div className="bg-white p-8 rounded-xl shadow-lg max-w-md text-center">
          <h2 className="text-xl font-bold text-red-600 mb-4">Akses Ditolak</h2>
          <p className="text-gray-700 mb-6">{error}</p>
          <button
            onClick={() => router.push('/dashboard')}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg font-bold"
          >
            Kembali
          </button>
        </div>
      </div>
    )
  }
  if (!profile) return null

  const operatorId = idOperator(profile) || ''
  const kembali = profile.role === 'terminal_keberangkatan' ? '/dashboard/keberangkatan' : '/dashboard'
  const namaOperator = profile.nama_perusahaan || profile.nama || 'Operator'

  return (
    <ApprovalManifest
      filter={{ jenis: 'operator', operatorId }}
      subjudul={`Arsip manifest bertanda tangan Syahbandar — ${namaOperator}`}
      onKembali={() => router.push(kembali)}
    />
  )
}
