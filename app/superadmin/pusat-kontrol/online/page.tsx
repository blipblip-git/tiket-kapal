'use client'

// app/superadmin/pusat-kontrol/online/page.tsx
//
// PUSAT KENDALI LINTASAIR - saklar koneksi penjualan ONLINE.
//
// Halaman ini dulu berisi "Cari Jadwal (simulasi)" dan daftar Master Rute.
// Keduanya dipindahkan/dihapus (permintaan pemilik, 8 Des 2026):
//   - simulasi etalase cukup dibuka dari beranda publik,
//   - Master Rute (Daerah) sudah punya kartu sendiri di Pusat Kontrol Website.
//
// Sekarang halaman ini khusus mengatur saklar `online_aktif`:
//   MATI  -> pembeli tidak bisa memesan lewat web (/api/publik/pesan menolak,
//            /pilih-jadwal & /form menampilkan pemberitahuan ditutup sementara).
//            Penjualan offline petugas/agen/loket TIDAK berubah.
//   NYALA -> pembelian online tersambung lagi sejak waktu dinyalakan
//            (tercatat di kolom online_sejak). Data penjualan lama tidak
//            diubah/dihapus - saklar tidak berlaku mundur.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { getOperatorSession, getProfile } from '@/lib/supabase'
import { labelSejak, simpanSaklarPlatform } from '@/lib/saklarPlatform'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'
import MemuatPenuh from '@/components/MemuatPenuh'
import SaklarToggle from '@/components/SaklarToggle'

export default function OnlineSuperadminPage() {
  const router = useRouter()

  const [siap, setSiap] = useState(false)
  const [error, setError] = useState('')
  const [namaAkun, setNamaAkun] = useState('')

  const { onlineAktif, onlineSejak, muat: saklarMuat } = useSaklarPlatform()
  const [sibukSaklar, setSibukSaklar] = useState(false)
  const [pesanSaklar, setPesanSaklar] = useState('')

  useEffect(() => {
    async function init() {
      let p = await getProfile()
      if (!p) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) p = sesiLokal as unknown as typeof p
      }
      if (!p) {
        router.push('/superadmin')
        return
      }
      setNamaAkun(p.nama || '')
      setSiap(true)
    }
    init()
  }, [router])

  async function ubahOnline(nilai: boolean) {
    setSibukSaklar(true)
    setPesanSaklar('')
    const hasil = await simpanSaklarPlatform({ onlineAktif: nilai }, namaAkun)
    if (hasil.error) setPesanSaklar(hasil.error)
    setSibukSaklar(false)
  }

  if (!siap) return <MemuatPenuh gelap />

  return (
    <div className="min-h-screen bg-gray-900 p-6 text-white">
      <div className="max-w-4xl mx-auto">

        <div className="flex justify-between items-center mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">Pusat Kendali Lintasair</h1>
            <p className="text-sm text-gray-400">Koneksi Penjualan Online (Web)</p>
          </div>
          <button
            onClick={() => router.push('/dashboard-superadmin')}
            className="text-sm bg-gray-800 px-4 py-2 rounded hover:bg-gray-700 border border-gray-700"
          >
            &larr; Kembali
          </button>
        </div>

        {error && (
          <div className="mb-4 px-4 py-3 rounded-lg text-sm bg-red-900/50 text-red-300 border border-red-800">
            {error}
          </div>
        )}

        <SaklarToggle
          judul="Koneksi Penjualan Online"
          ket="Matikan = pembelian tiket lewat web diputus (pembeli melihat pemberitahuan ditutup sementara). Penjualan offline petugas, agen, dan loket tetap jalan seperti biasa."
          status={labelSejak(onlineSejak, onlineAktif, 'Online tersambung', 'Online diputus')}
          aktif={onlineAktif}
          sibuk={sibukSaklar || !saklarMuat}
          labelAktif="ONLINE"
          labelMati="PUTUS"
          onUbah={ubahOnline}
        />

        {pesanSaklar && (
          <p className="mt-2 px-4 py-2 rounded-lg text-xs bg-red-900/50 text-red-300 border border-red-800">
            {pesanSaklar}
          </p>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6">

          <div className="bg-gray-800 p-6 rounded-xl shadow-lg border border-gray-700">
            <h2 className="text-lg font-bold mb-3 text-white">Status Sekarang</h2>
            <p className={`text-sm font-bold ${onlineAktif ? 'text-emerald-400' : 'text-red-400'}`}>
              {onlineAktif ? 'Penjualan online TERSAMBUNG' : 'Penjualan online DIPUTUS'}
            </p>
            <ul className="text-xs text-gray-400 mt-3 space-y-1.5 leading-relaxed">
              <li>Daftar jadwal &amp; form pesan web {onlineAktif ? 'terbuka untuk pembeli' : 'ditutup untuk pembeli'}.</li>
              <li>Pesanan online baru {onlineAktif ? 'diterima server' : 'ditolak server'}.</li>
              <li>Penjualan petugas / agen / loket tidak terpengaruh.</li>
              <li>Tiket online yang sudah dibeli tetap bisa dicek &amp; dicetak ulang.</li>
            </ul>
          </div>

          <div className="bg-gray-800 p-6 rounded-xl shadow-lg border border-gray-700 flex flex-col justify-center">
            <div className="text-center">
              <div className="text-6xl mb-4">🛥️</div>
              <h2 className="text-lg font-bold text-white mb-2">Etalase Publik</h2>
              <p className="text-sm text-gray-400 leading-relaxed mb-4">
                Halaman yang dilihat pembeli adalah beranda{' '}
                <code className="bg-gray-900 px-1 rounded text-blue-300">/</code> (pilih rute &amp; tanggal,
                lalu daftar jadwal).
              </p>
              <button
                onClick={() => router.push('/')}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white py-3 rounded-lg font-bold transition-colors"
              >
                Buka Etalase Publik &rarr;
              </button>
            </div>
          </div>

        </div>

      </div>
    </div>
  )
}
