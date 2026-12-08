'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase, logout, type Profile } from '@/lib/supabase'
import MemuatPenuh from '@/components/MemuatPenuh'

// Kantor Pusat Platform = menu utama Superadmin (lintas penyewa).
//
// Permintaan pemilik (9 Des 2026):
//   1. Semua keterangan kecil di bawah judul kartu DIHAPUS — kartu cukup
//      ikon + judul, jadi layar tidak penuh tulisan yang tidak dibaca.
//   2. Kartu disusun TEPAT 3 kolom di desktop (2 kolom tablet, 1 kolom HP).
//      Sebelumnya ada 3 kartu yang melebar 2 kolom (md:col-span-2) sehingga
//      susunannya jadi tidak rata.
//   3. Tema gelap (bg-gray-900) diganti terang (abu muda + kartu putih):
//      mata cepat lelah melihat layar gelap berlama-lama.
// Teks keterangan lama tidak disimpan di sini lagi; kalau suatu saat perlu,
// tinggal lihat riwayat git file ini.
type MenuPlatform = {
  path: string
  ikon: string
  judul: string
}

const MENU: MenuPlatform[] = [
  { path: '/dashboard-superadmin/penyewa', ikon: '🔑', judul: 'Data Penyewa' },
  { path: '/superadmin/pusat-kontrol', ikon: '🎛️', judul: 'Pusat Kontrol Website' },
  { path: '/superadmin/pusat-kontrol/online', ikon: '🌐', judul: 'Pusat Kendali Lintasair' },
  // Penjualan tiket SEMUA penyewa — untuk mencocokkan jumlah tiket dengan fee
  // yang dibayarkan (deteksi penyewa kurang setor).
  { path: '/dashboard-superadmin/laporan-semua', ikon: '📊', judul: 'Laporan Penjualan Tiket Semua Kapal' },
  // Fee platform dari semua penjualan offline.
  { path: '/dashboard-superadmin/penerimaan-fee', ikon: '💰', judul: 'Penerimaan Fee Real & Demo' },
  // Uang pemilik kapal — tutup wadah, lalu transfer per PT.
  { path: '/superadmin/wadah-kapal', ikon: '🧾', judul: 'Closing Wadah Kapal' },
  { path: '/superadmin/transfer-pemilik', ikon: '🏦', judul: 'Transfer ke Pemilik' },
  // Backup data semua tenant (1 file Excel).
  { path: '/backup-data', ikon: '💾', judul: 'Backup Data (Excel)' },
]

export default function DashboardSuperadminPage() {
  const router = useRouter()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    async function loadData() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.push('/superadmin'); return }

      const { data: p, error: errP } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single()

      if (errP || !p) {
        setError('Gagal memuat profil Superadmin.')
        setLoading(false)
        return
      }

      if (p.role !== 'superadmin') {
        await supabase.auth.signOut()
        router.push('/superadmin')
        return
      }

      setProfile(p as Profile)
      setLoading(false)
    }
    loadData()
  }, [router])

  async function handleLogout() {
    await logout()
    router.push('/superadmin')
  }

  // Tema terang: layar tunggu & pesan error juga pakai latar putih/abu muda,
  // bukan `gelap` lagi.
  if (loading) return <MemuatPenuh teks="Memuat kantor pusat..." />
  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6">
        <p className="text-red-600 font-bold text-center">{error}</p>
      </div>
    )
  }
  if (!profile) return null

  return (
    <div className="min-h-screen bg-gray-100 p-4 sm:p-6">
      <div className="max-w-5xl mx-auto">

        {/* HEADER */}
        <div className="flex flex-wrap justify-between items-center gap-3 mb-6 bg-white p-5 rounded-2xl shadow-sm border border-gray-200">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-wider text-gray-900">
              KANTOR PUSAT PLATFORM
            </h1>
            <p className="text-sm text-gray-500 mt-1">Super Admin: {profile.nama}</p>
          </div>
          <button
            onClick={handleLogout}
            className="text-sm bg-red-600 text-white px-4 py-2 rounded-lg hover:bg-red-700 font-bold shadow-sm"
          >
            LOGOUT
          </button>
        </div>

        {/* MENU KHUSUS SUPERADMIN — 3 kolom di desktop, tanpa keterangan */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
          {MENU.map((m) => (
            <button
              key={m.path}
              onClick={() => router.push(m.path)}
              title={m.judul}
              className="group flex items-center gap-3 min-h-[76px] rounded-xl border border-gray-200 bg-white px-4 py-4 text-left shadow-sm transition hover:border-aqua hover:bg-aqua-muda hover:shadow-md active:scale-[0.99] focus:outline-none focus-visible:ring-2 focus-visible:ring-aqua"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-gray-50 text-2xl ring-1 ring-gray-200 transition group-hover:bg-white group-hover:ring-aqua">
                {m.ikon}
              </span>
              <span className="text-sm font-bold leading-snug text-gray-800">{m.judul}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
