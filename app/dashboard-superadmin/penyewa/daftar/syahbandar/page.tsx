'use client'

// app/dashboard-superadmin/penyewa/daftar/syahbandar/page.tsx
// Menu Daftar Syahbandar (database REAL, khusus Superadmin).
// Dua kartu: 1. Akun Syahbandar (buat/edit/nonaktifkan akun) dan
// 2. Setting Jam Kerja Syahbandar (jam kerja platform yang dipakai semua
// akun syahbandar saat login & auto-logout).
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import MemuatPenuh from '@/components/MemuatPenuh'

export default function DaftarSyahbandarMenuPage() {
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
            <h1 className="text-2xl font-bold text-white">Daftar Syahbandar</h1>
            <p className="text-sm text-gray-400">Akun lintas penyewa (platform). Kelola akun dan jam kerjanya di sini.</p>
          </div>
          <button onClick={() => router.push('/dashboard-superadmin/penyewa/daftar')} className="bg-gray-700 text-white px-4 py-2 rounded hover:bg-gray-600 text-sm font-medium">
            &larr; Kembali
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

          <button
            onClick={() => router.push('/dashboard-superadmin/penyewa/daftar/syahbandar/akun')}
            className="bg-gray-800 border border-gray-700 p-8 rounded-xl hover:bg-gray-750 transition text-left flex flex-col items-start h-48 justify-center shadow-lg group"
          >
            <div className="text-5xl mb-4 group-hover:scale-110 transition">⚓</div>
            <h2 className="text-xl font-bold text-white mb-2">1. Akun Syahbandar</h2>
            <p className="text-sm text-gray-400">Tambah, edit, nonaktifkan, dan hapus akun login syahbandar.</p>
          </button>

          <button
            onClick={() => router.push('/dashboard-superadmin/penyewa/daftar/syahbandar/jam-kerja')}
            className="bg-gray-800 border border-gray-700 p-8 rounded-xl hover:bg-gray-750 transition text-left flex flex-col items-start h-48 justify-center shadow-lg group"
          >
            <div className="text-5xl mb-4 group-hover:scale-110 transition">⏰</div>
            <h2 className="text-xl font-bold text-white mb-2">2. Setting Jam Kerja Syahbandar</h2>
            <p className="text-sm text-gray-400">Jam mulai-selesai kerja dan auto-logout untuk semua akun syahbandar.</p>
          </button>

        </div>
      </div>
    </div>
  )
}
