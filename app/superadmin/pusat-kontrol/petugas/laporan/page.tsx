'use client'

// app/superadmin/pusat-kontrol/petugas/laporan/page.tsx
// Manifest untuk Petugas Terminal Keberangkatan (dibuka dari Pusat Kontrol
// Superadmin, atau langsung oleh petugas sendiri).
//
// Memakai <ManifestKeberangkatan /> — komponen yang sama dengan /syahbandar
// dan /superadmin/pusat-kontrol/admin/manifest — supaya isi manifest petugas
// TIDAK LAGI BERBEDA dari manifest Admin Utama & Syahbandar:
//   No | Nama | L/P/A/B | No Tiket | No Telp + kepala manifest & rekap Dewasa/Balita.

import { useEffect, useState, Suspense } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import MemuatPenuh from '@/components/MemuatPenuh'
import ManifestKeberangkatan from '@/components/ManifestKeberangkatan'

function PetugasLaporanContent() {
  const router = useRouter()
  const searchParams = useSearchParams()

  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [isSuperadmin, setIsSuperadmin] = useState(false)
  const [lokasi, setLokasi] = useState('')
  const [operatorId, setOperatorId] = useState<string | null>(null)

  useEffect(() => {
    async function init() {
      let p = await getProfile()
      if (!p) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) p = sesiLokal as unknown as Profile
      }
      if (!p) { router.push('/superadmin'); return }

      setProfile(p)

      // LOGIKA PINTU GANDA
      if (p.role === 'superadmin') {
        setIsSuperadmin(true)
        // Superadmin memakai URL (untuk simulasi per daerah / per operator).
        setLokasi(searchParams.get('lokasi') || 'Tarakan')
        setOperatorId(searchParams.get('operator') || null)
      } else {
        setIsSuperadmin(false)
        // Petugas dikunci ke profilnya sendiri.
        setLokasi(p.lokasi || 'Tarakan')
        setOperatorId(p.operator_id || p.id)
      }

      setLoading(false)
    }
    init()
  }, [router, searchParams])

  const handleKembali = () => {
    if (isSuperadmin) {
      router.push('/superadmin/pusat-kontrol')
    } else {
      router.push('/dashboard/keberangkatan')
    }
  }

  if (loading) return <MemuatPenuh />
  if (!profile) return null

  return (
    <ManifestKeberangkatan
      lokasi={lokasi}
      operatorId={operatorId}
      judul="Manifest"
      onKembali={handleKembali}
    />
  )
}

export default function PetugasLaporanPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <PetugasLaporanContent />
    </Suspense>
  )
}
