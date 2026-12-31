'use client'

// app/laporan-analisa/page.tsx
// Pintu masuk Laporan Analisa Penjualan.
//
// Permintaan pemilik (31 Des 2026): kartu "Analisa Penjualan Harian" dan
// "Analisa Penjualan Bulanan" TIDAK ADA LAGI. Halaman ini hanya berisi 2 kartu
// (Penjualan & Kapal); begitu diklik, laporannya langsung terbuka dalam
// tampilan HARIAN dan pilihan Harian/Bulanan ada di ikon di kepala laporan.
//
// Tautan lama (?menu=penjualan-harian / penjualan-bulanan / kapal-harian /
// kapal-bulanan) tetap dilayani supaya bookmark & riwayat browser tidak rusak.
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import LaporanAnalisaPenjualan, { type ModeAnalisa } from '@/components/analisa/LaporanAnalisaPenjualan'
import LaporanAnalisaKapal from '@/components/analisa/LaporanAnalisaKapal'
import MemuatPenuh from '@/components/MemuatPenuh'

type KartuAnalisa = {
  menu: string
  label: string
  color: string
}

const WARNA_KARTU = [
  'bg-blue-50 border-blue-200 text-blue-800 hover:bg-blue-100',
  'bg-teal-50 border-teal-200 text-teal-800 hover:bg-teal-100'
]

const KARTU: KartuAnalisa[] = [
  { menu: 'penjualan', label: 'Laporan Analisa Penjualan', color: WARNA_KARTU[0] },
  { menu: 'kapal', label: 'Laporan Analisa Penjualan Kapal', color: WARNA_KARTU[1] }
]

function LaporanAnalisaContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const menu = (searchParams.get('menu') || '').trim()
  const modeParam = (searchParams.get('mode') || '').trim()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    async function init() {
      let currentProfile = await getProfile()
      if (!currentProfile) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) currentProfile = sesiLokal
      }
      if (!currentProfile) {
        router.push('/login')
        return
      }
      if (currentProfile.role !== 'admin_utama' && currentProfile.role !== 'superadmin') {
        setError('Anda tidak punya akses ke halaman ini')
        setLoading(false)
        return
      }
      setProfile(currentProfile)
      setLoading(false)
    }
    init()
  }, [router])

  if (loading) return <MemuatPenuh />
  if (error) return <p className="p-6 text-center text-red-600 mt-10">{error}</p>
  if (!profile) return null

  // Laporan Penjualan (harian/bulanan dalam satu halaman).
  if (menu === 'penjualan' || menu === 'penjualan-harian' || menu === 'penjualan-bulanan') {
    const mode: ModeAnalisa =
      menu === 'penjualan-bulanan' || modeParam === 'bulanan' ? 'bulanan' : 'harian'
    return <LaporanAnalisaPenjualan profile={profile} mode={mode} />
  }

  // Laporan Penjualan Kapal (harian/bulanan dalam satu halaman).
  if (menu === 'kapal' || menu === 'kapal-harian' || menu === 'kapal-bulanan') {
    const mode: ModeAnalisa =
      menu === 'kapal-bulanan' || modeParam === 'bulanan' ? 'bulanan' : 'harian'
    return <LaporanAnalisaKapal profile={profile} mode={mode} />
  }

  return (
    <div className="min-h-screen bg-gray-100 p-4 md:p-6">
      <div className="max-w-5xl mx-auto">
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 md:p-5 mb-4">
          <div className="flex flex-wrap justify-between items-start gap-3">
            <div>
              <h1 className="text-xl md:text-2xl font-bold text-gray-900">Laporan Analisa Penjualan</h1>
            </div>
            <button
              onClick={() => router.push('/dashboard')}
              className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-3 py-2 rounded text-xs md:text-sm font-bold transition"
            >
              &larr; Kembali
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 md:gap-4">
          {KARTU.map((item) => (
            <button
              key={item.menu}
              onClick={() => router.push(`/laporan-analisa?menu=${item.menu}`)}
              className={`flex flex-col items-start p-5 rounded-xl border-2 transition-all shadow-sm text-left ${item.color}`}
            >
              <h2 className="text-base md:text-lg font-bold mb-1.5">{item.label}</h2>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

export default function LaporanAnalisaPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <LaporanAnalisaContent />
    </Suspense>
  )
}
