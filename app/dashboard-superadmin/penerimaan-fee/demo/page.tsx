'use client'

// app/dashboard-superadmin/penerimaan-fee/demo/page.tsx
// Superadmin REAL melihat fee platform yang benar-benar tercatat di database DEMO.
// Tidak ada angka contoh: demo kosong = semua nol.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { bulanSekarang, formatAngka, labelBulan } from '@/lib/periode'
import MemuatPenuh from '@/components/MemuatPenuh'
import JudulCetak, { SatuanRupiah } from '@/components/JudulCetak'
import { useSaklarPlatform } from '@/lib/useSaklarPlatform'

const langgananBulan = () => () => {}
const bacaBulanBrowser = () => bulanSekarang()
const bacaBulanServer = () => ''

type RingkasPenyewa = {
  operatorId: string
  namaPenyewa: string
  feeOnline: number
  feeOffline: number
  tiket: number
  total: number
}

type HasilFeeDemo = {
  bulan: string
  totalTiket: number
  totalFee: number
  penyewa: RingkasPenyewa[]
}

/** Profil yang sedang dipegang browser (Superadmin, atau staf hasil /login). */
type ProfilSesi = {
  id: string
  role: string | null
  nama: string | null
  nama_perusahaan: string | null
}

export default function PenerimaanFeeDemoPage() {
  const router = useRouter()
  // Server snapshot kosong supaya prerender tidak memanggil new Date(); browser
  // memakai bulan lokal. Pilihan bulan disimpan terpisah.
  const [bulanPilihan, setBulanPilihan] = useState<string | null>(null)
  const bulanBrowser = useSyncExternalStore(
    langgananBulan,
    bacaBulanBrowser,
    bacaBulanServer
  )
  const bulan = bulanPilihan ?? bulanBrowser
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Alasan sesi ditolak (bukan error baca data). Ditampilkan sebagai penjelasan
  // + tombol login, bukan tendangan diam-diam ke /superadmin seperti dulu.
  const [pesanSesi, setPesanSesi] = useState('')
  const [hasil, setHasil] = useState<HasilFeeDemo | null>(null)

  // Saklar pemilik: saat "Koneksi Penjualan Online" mati, kolom FEE ONLINE
  // disembunyikan (permintaan pemilik, 29 Des 2026).
  const { onlineAktif: saklarOnlineAktif } = useSaklarPlatform()

  useEffect(() => {
    if (!bulan) return

    async function loadData() {
      setLoading(true)
      setError('')
      setPesanSesi('')

      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setPesanSesi(
          'Browser ini tidak memegang sesi Superadmin. Supabase hanya menyimpan SATU sesi login per browser: ' +
          'kalau tadi kamu login sebagai Admin Utama / agen / petugas di browser yang sama, sesi Superadmin ikut tertimpa. ' +
          'Login Superadmin lagi, atau pakai jendela incognito terpisah khusus Superadmin.'
        )
        setLoading(false)
        return
      }

      // Akun staf memakai Supabase Auth terpisah (profiles.auth_user_id), jadi
      // sesi staf pun bisa muncul di sini. Keduanya sama-sama bukan Superadmin.
      const kolomProfil = 'id, role, nama, nama_perusahaan'
      const { data: profilId } = await supabase
        .from('profiles')
        .select(kolomProfil)
        .eq('id', session.user.id)
        .maybeSingle()

      let profil = (profilId as ProfilSesi | null) || null
      if (!profil) {
        const { data: profilAuth } = await supabase
          .from('profiles')
          .select(kolomProfil)
          .eq('auth_user_id', session.user.id)
          .maybeSingle()
        profil = (profilAuth as ProfilSesi | null) || null
      }

      const role = (profil?.role || '').trim().toLowerCase()
      if (role !== 'superadmin') {
        const siapa = profil
          ? `${String(profil.nama_perusahaan || profil.nama || 'akun lain').trim()} (role ${profil.role || '-'})`
          : 'akun lain'
        setPesanSesi(
          `Browser ini sedang login sebagai ${siapa}, bukan Superadmin. ` +
          'Supabase hanya menyimpan satu sesi per browser, jadi login penyewa/staf tadi menimpa sesi Superadmin. ' +
          'Logout dulu, lalu login Superadmin untuk membuka halaman ini.'
        )
        setLoading(false)
        return
      }

      try {
        const response = await fetch(`/api/superadmin/demo/fee?bulan=${encodeURIComponent(bulan)}`, {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: 'no-store'
        })
        const data = await response.json()
        if (!response.ok) throw new Error(data.error || 'Gagal memuat fee demo.')
        setHasil(data as HasilFeeDemo)
      } catch (err: unknown) {
        setHasil(null)
        setError(err instanceof Error ? err.message : 'Gagal memuat fee demo.')
      } finally {
        setLoading(false)
      }
    }
    loadData()
  }, [bulan, router])

  return (
    <div className="min-h-screen bg-gray-900 p-6 text-white print:bg-white print:p-0 print:text-black">
      {/* Aturan cetak. Halaman ini bertema gelap (bg-gray-900 + teks putih),
          sedangkan browser TIDAK mencetak latar belakang — jadi hasil cetak/PDF
          sebelumnya nyaris kosong (teks putih di kertas putih). Semua kartu
          dipaksa putih + teks hitam lewat kelas .kartu-cetak, dan identitas
          laporan dibuat khusus untuk kertas (.print-hidden di sisi layar). */}
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page { size: A4 portrait; margin: 12mm; }
          body { background: white !important; color: black !important; }
          .print-hidden { display: none !important; }
          .kartu-cetak {
            background: #fff !important;
            color: #111 !important;
            border: 1px solid #9ca3af !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            padding: 8px !important;
          }
          .kartu-cetak * { color: #111 !important; }
          .tabel-cetak { width: 100% !important; font-size: 9px !important; border-collapse: collapse !important; }
          .tabel-cetak th, .tabel-cetak td {
            border: 1px solid #9ca3af !important;
            padding: 3px 6px !important;
          }
          .tabel-cetak thead th { background: #e5e7eb !important; color: #111 !important; }
          .tabel-cetak tfoot td { background: #f3f4f6 !important; color: #111 !important; font-weight: bold !important; }
        }
      `}} />

      <div className="max-w-5xl mx-auto">

        {/* Kepala cetak (kertas/PDF saja). */}
        <div className="hidden print:block mb-2">
          <JudulCetak>Penerimaan Fee Demo — {labelBulan(bulan)}</JudulCetak>
          <div className="text-sm text-left mt-2 grid grid-cols-[120px_10px_1fr] gap-y-1">
            <span>Sumber data</span><span>:</span><span>Database DEMO (bukan data real)</span>
            <span>Bulan</span><span>:</span><span>{labelBulan(bulan)}</span>
            <span>Penyewa demo</span><span>:</span><span>{hasil?.penyewa.length || 0}</span>
            <span>Total tiket</span><span>:</span><span>{hasil?.totalTiket || 0}</span>
            <span>Total fee</span><span>:</span><span>{formatAngka(hasil?.totalFee || 0)}</span>
          </div>
          <p className="mt-2 border-2 border-gray-900 px-2 py-1 text-center text-[11px] font-black">
            SIMULASI — BUKAN PENDAPATAN NYATA
          </p>
        </div>

        <div className="flex flex-wrap justify-between items-center gap-3 mb-6 bg-amber-950 border border-amber-800 p-5 rounded-xl print-hidden">
          <div>
            <h1 className="text-2xl font-bold">Penerimaan Fee Demo</h1>
            <p className="text-sm text-amber-200">Dibaca dari database demo terpisah, bukan dari database real.</p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <p className="text-[11px] text-amber-200">Semua angka dalam Rp (Rupiah)</p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => router.push('/dashboard-superadmin/penyewa/demo/penyewa')}
                className="text-sm bg-amber-900 text-white px-3 py-2 rounded hover:bg-amber-800 border border-amber-700 font-bold"
              >
                Penyewa Demo
              </button>
              <button
                onClick={() => router.push('/dashboard-superadmin/penerimaan-fee')}
                className="text-sm bg-gray-800 text-white px-3 py-2 rounded hover:bg-gray-700 border border-gray-700 font-bold"
              >
                &larr; Kembali
              </button>
            </div>
          </div>
        </div>

        <div className="bg-amber-500 text-gray-950 rounded-xl p-4 mb-6 font-black tracking-wide text-center print-hidden">
          SIMULASI — BUKAN PENDAPATAN NYATA
        </div>

        <div className="bg-gray-800 border border-gray-700 rounded-xl p-4 mb-6 flex flex-wrap items-center gap-3 print-hidden">
          <label className="text-sm font-bold text-gray-300" htmlFor="bulan-demo">Bulan</label>
          <input
            id="bulan-demo"
            type="month"
            value={bulan}
            onChange={(e) => setBulanPilihan(e.target.value || null)}
            className="border border-gray-600 bg-gray-900 text-white rounded px-3 py-2 text-sm"
          />
          <p className="text-xs text-gray-400">Data demo dihitung ulang saat bulan diganti.</p>
        </div>

        {pesanSesi ? (
          <div className="bg-red-950 border border-red-800 rounded-xl p-5">
            <p className="text-sm font-bold text-red-200">Sesi Superadmin tidak aktif di browser ini</p>
            <p className="text-xs text-red-100 mt-2 leading-relaxed">{pesanSesi}</p>
            <div className="flex flex-wrap gap-2 mt-4">
              <button
                onClick={() => router.push('/superadmin')}
                className="bg-red-600 hover:bg-red-700 text-white px-3 py-2 rounded text-xs font-bold"
              >
                Login Superadmin
              </button>
              <button
                onClick={() => router.push('/dashboard-superadmin/penerimaan-fee')}
                className="bg-gray-800 text-white px-3 py-2 rounded text-xs font-bold border border-gray-700 hover:bg-gray-700"
              >
                &larr; Kembali ke Penerimaan Fee
              </button>
            </div>
          </div>
        ) : loading ? (
          <MemuatPenuh teks="Memuat fee demo..." />
        ) : error ? (
          <div className="bg-red-950 border border-red-800 rounded-xl p-5">
            <p className="text-sm font-bold text-red-200">Demo belum bisa dibaca</p>
            <p className="text-xs text-red-100 mt-2 whitespace-pre-wrap">{error}</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
              <div className="bg-gray-800 border border-gray-700 rounded-xl p-4 kartu-cetak">
                <p className="text-xs text-gray-400">Tiket Demo</p>
                <p className="text-2xl font-bold text-white">{hasil?.totalTiket || 0}</p>
              </div>
              <div className="bg-gray-800 border border-gray-700 rounded-xl p-4 kartu-cetak">
                <p className="text-xs text-gray-400">Fee Demo {labelBulan(bulan)}</p>
                <p className="text-2xl font-bold text-amber-300">{formatAngka(hasil?.totalFee || 0)}</p>
              </div>
              <div className="bg-gray-800 border border-gray-700 rounded-xl p-4 kartu-cetak">
                <p className="text-xs text-gray-400">Penyewa Demo</p>
                <p className="text-2xl font-bold text-white">{hasil?.penyewa.length || 0}</p>
              </div>
            </div>

            {/* Catatan satuan uang: elemen terakhir sebelum tabel (lihat JudulCetak). */}
            <div className="hidden print:block">
              <SatuanRupiah />
            </div>

            <div className="bg-gray-800 rounded-xl shadow-lg border border-gray-700 overflow-hidden kartu-cetak print:overflow-visible">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-gray-300 tabel-cetak">
                  <thead className="bg-gray-900 text-xs uppercase text-gray-400 border-b border-gray-700">
                    <tr>
                      <th className="px-6 py-4">Penyewa Demo</th>
                      <th className="px-6 py-4 text-right">Tiket</th>
                      {saklarOnlineAktif && <th className="px-6 py-4 text-right">Fee Online</th>}
                      <th className="px-6 py-4 text-right">Fee Offline</th>
                      <th className="px-6 py-4 text-right">Fee</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-700">
                    {!hasil || hasil.penyewa.length === 0 ? (
                      <tr>
                        <td colSpan={saklarOnlineAktif ? 5 : 4} className="px-6 py-10 text-center text-gray-500 italic">
                          Belum ada transaksi demo pada {labelBulan(bulan)}. Database demo masih bersih.
                        </td>
                      </tr>
                    ) : (
                      hasil.penyewa.map((p) => (
                        <tr key={p.operatorId} className="hover:bg-gray-750 transition">
                          <td className="px-6 py-4 font-bold text-white">{p.namaPenyewa}</td>
                          <td className="px-6 py-4 text-right">{p.tiket}</td>
                          {saklarOnlineAktif && (
                            <td className="px-6 py-4 text-right text-gray-400">{formatAngka(p.feeOnline)}</td>
                          )}
                          <td className="px-6 py-4 text-right text-gray-400">{formatAngka(p.feeOffline)}</td>
                          <td className="px-6 py-4 text-right font-bold text-amber-300">{formatAngka(p.total)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {hasil && hasil.penyewa.length > 0 && (
                    <tfoot className="bg-gray-900 border-t border-gray-700">
                      <tr>
                        <td className="px-6 py-4 font-bold text-white">Total</td>
                        <td className="px-6 py-4 text-right font-bold text-white">{hasil.totalTiket}</td>
                        <td className="px-6 py-4 text-right text-gray-400"></td>
                        {saklarOnlineAktif && <td className="px-6 py-4 text-right text-gray-400"></td>}
                        <td className="px-6 py-4 text-right font-bold text-amber-300">{formatAngka(hasil.totalFee)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
