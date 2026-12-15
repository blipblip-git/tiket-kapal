'use client'

// app/dashboard-superadmin/penyewa/daftar/page.tsx
// Menu Daftar Penyewa Real (dibuka dari Data Penyewa -> Daftar Penyewa Real).
// Dua kartu: Daftar Penyewa (akun pemilik kapal) dan Daftar Syahbandar (akun
// syahbandar + setting jam kerjanya). Database REAL saja.
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import MemuatPenuh from '@/components/MemuatPenuh'

export default function DaftarPenyewaRealMenuPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function cekSesi() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        router.push('/superadmin')
        return
      }
      setLoading(false)
    }
    cekSesi()
  }, [router])

  if (loading) return <MemuatPenuh gelap />

  return (
    <div className="min-h-screen bg-gray-900 p-6 flex flex-col items-center justify-center">
      <div className="w-full max-w-4xl">

        <div className="flex justify-between items-center mb-8">
          <div>
            <h1 className="text-2xl font-bold text-white">Daftar Penyewa Real</h1>
            <p className="text-sm text-gray-400">Database produksi. Pilih daftar penyewa atau daftar syahbandar.</p>
          </div>
          <button onClick={() => router.push('/dashboard-superadmin/penyewa')} className="bg-gray-700 text-white px-4 py-2 rounded hover:bg-gray-600 text-sm font-medium">
            &larr; Kembali
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

          <button
            onClick={() => router.push('/dashboard-superadmin/penyewa/daftar/penyewa')}
            className="bg-gray-800 border border-gray-700 p-8 rounded-xl hover:bg-gray-750 transition text-left flex flex-col items-start h-48 justify-center shadow-lg group"
          >
            <div className="text-5xl mb-4 group-hover:scale-110 transition">🏢</div>
            <h2 className="text-xl font-bold text-white mb-2">1. Daftar Penyewa</h2>
            <p className="text-sm text-gray-400">Pemilik Kapal di database produksi. Buat akun, atur akses, dan kelola penyewa real.</p>
          </button>

          <button
            onClick={() => router.push('/dashboard-superadmin/penyewa/daftar/syahbandar')}
            className="bg-gray-800 border border-gray-700 p-8 rounded-xl hover:bg-gray-750 transition text-left flex flex-col items-start h-48 justify-center shadow-lg group"
          >
            <div className="text-5xl mb-4 group-hover:scale-110 transition">⚓</div>
            <h2 className="text-xl font-bold text-white mb-2">2. Daftar Syahbandar</h2>
            <p className="text-sm text-gray-400">Akun login syahbandar + setting jam kerja syahbandar di database real.</p>
          </button>

        </div>
      </div>
    </div>
  )
}
