'use client'

// app/dashboard-superadmin/penyewa/demo/syahbandar/page.tsx
// Menu Akun Syahbandar DEMO (dibuka dari Data Penyewa -> Daftar Penyewa Demo).
// Dua kartu: 1. Akun Syahbandar Demo dan 2. Setting Jam Kerja Syahbandar.
// Keduanya membaca/menulis database DEMO lewat server, bukan database REAL.
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import MemuatPenuh from '@/components/MemuatPenuh'

export default function MenuSyahbandarDemoPage() {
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
            <h1 className="text-2xl font-bold text-white">Akun Syahbandar</h1>
            <p className="text-sm text-gray-400">Environment demo. Database REAL tidak disentuh.</p>
          </div>
          <button onClick={() => router.push('/dashboard-superadmin/penyewa/demo')} className="bg-gray-700 text-white px-4 py-2 rounded hover:bg-gray-600 text-sm font-medium">
            &larr; Kembali
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

          <button
            onClick={() => router.push('/dashboard-superadmin/penyewa/demo/syahbandar/akun')}
            className="bg-amber-950 border border-amber-800 p-8 rounded-xl hover:bg-amber-900 transition text-left flex flex-col items-start h-48 justify-center shadow-lg group"
          >
            <div className="text-5xl mb-4 group-hover:scale-110 transition">⚓</div>
            <h2 className="text-xl font-bold text-white mb-2">1. Akun Syahbandar Demo</h2>
            <p className="text-sm text-amber-200">Tambah, edit, nonaktifkan, dan hapus akun login syahbandar demo.</p>
          </button>

          <button
            onClick={() => router.push('/dashboard-superadmin/penyewa/demo/syahbandar/jam-kerja')}
            className="bg-gray-800 border border-gray-700 p-8 rounded-xl hover:bg-gray-750 transition text-left flex flex-col items-start h-48 justify-center shadow-lg group"
          >
            <div className="text-5xl mb-4 group-hover:scale-110 transition">⏰</div>
            <h2 className="text-xl font-bold text-white mb-2">2. Setting Jam Kerja Syahbandar</h2>
            <p className="text-sm text-gray-400">Jam mulai-selesai kerja dan auto-logout syahbandar di database demo.</p>
          </button>

        </div>
      </div>
    </div>
  )
}
