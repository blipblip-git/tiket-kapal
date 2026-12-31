'use client'

import { useState, useRef, Suspense } from 'react'
import { cariTiketPublik } from '@/lib/publikPesanan'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import { namaBerkode, daftarBalitaBerkode } from '@/lib/kodePenumpang'
import { singkatRute } from '@/lib/lokasi'

type Tiket = {
  id: string
  nama_penumpang: string
  jenis_kelamin: string | null
  kode_tiket: string
  status: string
  waktu_pesan: string
  /** Batas bayar online (15 menit dari waktu_pesan) — dari server. */
  waktu_expired?: string | null
  grup_transaksi_id: string
  jadwal_id: string
  is_balita: boolean
  /** true = ANAK (> 3 th): bayar penuh, punya etiket ANK- sendiri. */
  is_anak?: boolean
  induk_id: string | null
  jadwal?: {
    rute_asal: string
    rute_tujuan: string
    tanggal: string
    jam_berangkat: string
  }
}

type KartuTiket = {
  utama: Tiket
  balita: Tiket[]
}

/** Masa bayar online (sama dengan `waktu_expired` yang ditulis /api/publik/pesan). */
const MENIT_BAYAR = 15

/**
 * Batas waktu tiket `pending` boleh dibuka & dibayar.
 * Utamakan `waktu_expired` dari server; kalau kolom itu kosong (tiket lama /
 * RPC versi lama) pakai `waktu_pesan` + 15 menit. Dulu batasnya 10 menit
 * sehingga pembeli yang menutup halaman lalu membuka lagi pada menit ke-11..15
 * kehilangan tombol "Lanjutkan Pembayaran" padahal kursinya masih dikunci.
 */
function batasBayarMs(t: { waktu_expired?: string | null; waktu_pesan?: string }): number {
  const exp = Date.parse(String(t?.waktu_expired || ''))
  if (Number.isFinite(exp)) return exp
  const pesan = Date.parse(String(t?.waktu_pesan || ''))
  return Number.isFinite(pesan) ? pesan + MENIT_BAYAR * 60 * 1000 : 0
}

/** Jam batas bayar untuk ditampilkan ke pembeli (mis. "14:35"). */
function jamBatasBayar(t: Tiket): string {
  const ms = batasBayarMs(t)
  if (!ms) return ''
  return new Date(ms).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
}

// Pintu rahasia: 3x klik tombol "Cari Tiket" (jeda antar klik maksimal 2 detik)
// membuka /superadmin. Aktif di REAL. Di DEMO pintu ini dimatikan — area
// Superadmin demo dibuka lewat URL /superadmin langsung (lihat proxy.ts), supaya
// pengunjung demo tidak tersandung ke pintu pemilik platform.
const MODE_DEMO = process.env.NEXT_PUBLIC_DEMO_MODE === 'true'
const JEDA_KLIK_MS = 2000
/**
 * Satu kartu = satu tiket dewasa + balita yang menempel padanya.
 * Baris balita tidak ditampilkan sebagai kartu terpisah supaya pembeli
 * cukup melihat/menyimpan satu boarding pass per orang tua.
 */
function susunKartu(daftar: Tiket[]): KartuTiket[] {
  const dewasa = daftar.filter((t) => !t.is_balita)
  const balita = daftar.filter((t) => t.is_balita)
  const terpakai = new Set<string>()

  const kartu = dewasa.map((utama) => {
    const anak = balita.filter((b) => {
      if (terpakai.has(b.id)) return false
      if (b.induk_id) return b.induk_id === utama.id
      // Data lama: induk_id kosong. Tempelkan ke dewasa pertama di grup yang sama.
      if (!b.grup_transaksi_id) return false
      const dewasaPertama = dewasa.find((d) => d.grup_transaksi_id === b.grup_transaksi_id)
      return dewasaPertama?.id === utama.id
    })
    anak.forEach((b) => terpakai.add(b.id))
    return { utama, balita: anak }
  })

  // Balita yatim (tanpa baris dewasa) tetap ditampilkan apa adanya.
  const sisa = balita.filter((b) => !terpakai.has(b.id))
  return [...kartu, ...sisa.map((b) => ({ utama: b, balita: [] as Tiket[] }))]
}

/**
 * Urutan kartu hasil pencarian: BELUM BAYAR (pending) dulu, lalu tiket TERBARU
 * di atas (pakai waktu pesan paling akhir milik grup transaksi supaya
 * dewasa/balita/anak satu pemesanan tetap berdempetan).
 * Sama dengan urutan /api/publik/cek-tiket; diulang di sini supaya jalur RPC
 * (cadangan) juga menampilkan tiket yang baru dibuat paling atas.
 */
function urutkanTiket(daftar: Tiket[]): Tiket[] {
  const waktuGrup = new Map<string, number>()
  for (const t of daftar) {
    const w = Date.parse(String(t.waktu_pesan || ''))
    if (!Number.isFinite(w)) continue
    const kunci = t.grup_transaksi_id || t.id
    waktuGrup.set(kunci, Math.max(waktuGrup.get(kunci) || 0, w))
  }
  const waktuDari = (t: Tiket) => waktuGrup.get(t.grup_transaksi_id || t.id) || 0
  return daftar.slice().sort(
    (a, b) =>
      Number(a.status === 'paid') - Number(b.status === 'paid') ||
      waktuDari(b) - waktuDari(a) ||
      Number(Boolean(a.is_anak)) - Number(Boolean(b.is_anak)) ||
      String(a.induk_id || a.id).localeCompare(String(b.induk_id || b.id)) ||
      Number(Boolean(a.is_balita)) - Number(Boolean(b.is_balita)) ||
      String(a.waktu_pesan || '').localeCompare(String(b.waktu_pesan || ''))
  )
}

function CekTiketContent() {
  const router = useRouter()
  const [noHp, setNoHp] = useState('')
  const [nik4, setNik4] = useState('')
  const [loading, setLoading] = useState(false)
  const [hasil, setHasil] = useState<Tiket[]>([])
  const [error, setError] = useState('')
  const [sudahCari, setSudahCari] = useState(false)

  // Pintu 3x di tombol Cari (khusus REAL, dimatikan di DEMO).
  const klikCari = useRef(0)
  const timerCari = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handleTombolCariKlik = (e: React.MouseEvent) => {
    if (MODE_DEMO) return

    klikCari.current += 1
    if (timerCari.current) clearTimeout(timerCari.current)

    if (klikCari.current >= 3) {
      e.preventDefault()
      klikCari.current = 0
      router.push('/superadmin')
      return
    }

    timerCari.current = setTimeout(() => {
      klikCari.current = 0
    }, JEDA_KLIK_MS)
  }

  const handleCari = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!noHp) return
    if (nik4.length !== 4) {
      setError('Masukkan 4 karakter terakhir NIK (KTP) atau nomor paspor pemesan untuk membuka tiket.')
      return
    }

    setLoading(true)
    setError('')
    setHasil([])
    setSudahCari(true)

    const { data, error: err } = await cariTiketPublik(noHp, nik4)

    if (err) {
      setError('Gagal mencari tiket: ' + err)
    } else if (data) {
      const sekarang = Date.now()
      const validTiket = data.filter(t => {
        if (t.status === 'paid') return true
        // Tiket pending tampil selama masa bayar belum lewat (15 menit) supaya
        // pembeli tetap bisa menekan "Lanjutkan Pembayaran" / melihat VA-nya.
        return batasBayarMs(t) > sekarang
      })
      setHasil(urutkanTiket(validTiket as unknown as Tiket[]))
    }
    
    setLoading(false)
  }

  const handleLanjutBayar = (grupId: string) => {
    const tiketGrup = hasil.filter(t => t.grup_transaksi_id === grupId && t.status === 'pending')
    const ids = tiketGrup.map(t => t.id).join(',')
    router.push(`/pembayaran?pesanan=${ids}`)
  }

  const handleLihatEtiket = (utama: Tiket, balita: Tiket[]) => {
    // Satu grup transaksi = orang tua + bayi + SEMUA anak (> 3 th, kode ANK-).
    // Etiket anak tidak boleh tertinggal saat pembeli membuka tiket dari kartu
    // orang tuanya, jadi seluruh baris segrup ikut dikirim ke /etiket.
    const sekelompok = utama.grup_transaksi_id
      ? hasil.filter((t) => t.grup_transaksi_id === utama.grup_transaksi_id)
      : []
    const ids = [...new Set([utama, ...balita, ...sekelompok].map((t) => t.id))].join(',')
    router.push(`/etiket?pesanan=${ids}`)
  }

  const kartu = susunKartu(hasil)

  return (
    <div className="min-h-[100dvh] bg-gray-100 flex flex-col items-center pt-12 pb-8 px-4 overflow-y-auto">
      <div className="max-w-md w-full bg-white p-6 md:p-8 rounded-xl shadow-md mb-4">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-bold text-gray-900">Cek Tiket</h1>
          <p className="text-sm text-gray-600 mt-2">
            Masukkan Nomor HP dan 4 karakter terakhir NIK (KTP) atau nomor paspor yang digunakan saat pembelian.
          </p>
        </div>

        <form onSubmit={handleCari} className="space-y-4">
          <div>
            <label htmlFor="cek-nomor-hp" className="block text-sm font-medium text-gray-700 mb-1">Nomor HP</label>
            <input
              id="cek-nomor-hp"
              name="no_hp"
              type="tel"
              required
              className="w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500"
              value={noHp}
              onChange={(e) => setNoHp(e.target.value.replace(/\D/g, ''))}
              placeholder="Contoh: 081234567890"
            />
          </div>
          <div>
            <label htmlFor="cek-nik-4" className="block text-sm font-medium text-gray-700 mb-1">
              4 Karakter Terakhir NIK / Paspor
            </label>
            <input
              id="cek-nik-4"
              name="nik_4"
              type="text"
              required
              inputMode="text"
              autoCapitalize="characters"
              maxLength={4}
              className="w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500 tracking-[0.4em] font-mono"
              value={nik4}
              onChange={(e) => setNik4(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))}
              placeholder="1234"
            />
            <p className="text-[11px] text-gray-500 mt-1">
              Dipakai untuk memastikan tiket hanya bisa dibuka oleh pemilik identitas (NIK / No. Paspor).
            </p>
          </div>
          <button
            type="submit"
            onClick={handleTombolCariKlik}
            disabled={loading}
            className="w-full bg-blue-600 text-white py-2.5 rounded-md font-medium hover:bg-blue-700 disabled:bg-gray-400"
          >
            {loading ? <SpinTombol teks="Mencari..." /> : 'Cari Tiket'}
          </button>
        </form>

        {error && <p className="text-red-600 text-sm mt-4 text-center">{error}</p>}

        {sudahCari && !loading && hasil.length === 0 && !error && (
          <div className="mt-6 text-center text-gray-500 text-sm">
            Tidak ada tiket aktif untuk nomor HP dan 4 digit NIK tersebut.
            Periksa kembali keduanya, atau hubungi loket.
          </div>
        )}
      </div>

      {/* HASIL PENCARIAN DIPISAH DARI FORM UTAMA */}
      {hasil.length > 0 && (
        <div className="w-full max-w-md space-y-3">
          <h2 className="font-bold text-gray-900 px-1">Hasil Pencarian:</h2>
          <p className="text-[11px] text-gray-500 px-1">
            BELUM BAYAR di urutan paling atas, lalu tiket terbaru. Tiket yang batas
            bayarnya (15 menit) sudah lewat tidak ditampilkan.
          </p>
          {kartu.map(({ utama, balita }) => {
            const semuaLunas = utama.status === 'paid' && balita.every((b) => b.status === 'paid')
            const jumlahOrang = 1 + balita.length
            // Anak (> 3 th) tidak menempel di kartu orang tuanya (etiketnya
            // sendiri, kode ANK-), tetapi tetap dihitung supaya pembeli tahu
            // tiket anaknya ikut terbuka di tombol Lihat E-Tiket.
            const jumlahAnak = utama.grup_transaksi_id
              ? hasil.filter(
                  (t) =>
                    t.grup_transaksi_id === utama.grup_transaksi_id && t.is_anak && !t.is_balita
                ).length
              : 0
            return (
              <div key={utama.id} className="bg-white p-4 rounded-xl shadow-sm border border-gray-200">
                <div className="flex justify-between items-center mb-1">
                  <span className="font-bold text-gray-900">
                    {namaBerkode(utama.nama_penumpang, utama)}
                    {utama.is_anak && !utama.is_balita && (
                      <span className="text-[10px] font-bold text-aqua-tua ml-1">(Anak &gt; 3 th)</span>
                    )}
                  </span>
                  <span className={`text-[10px] px-2 py-0.5 rounded font-bold ${
                    semuaLunas ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'
                  }`}>
                    {semuaLunas ? 'LUNAS' : 'BELUM BAYAR'}
                  </span>
                </div>
                <p className="text-xs text-gray-500 font-mono mb-1">Kode: {utama.kode_tiket}</p>

                {balita.length > 0 && (
                  <div className="text-[11px] text-orange-700 bg-orange-50 border border-orange-100 rounded px-2 py-1 mb-2">
                    <p className="font-semibold">Balita: {daftarBalitaBerkode(balita.map((b) => b.nama_penumpang))}</p>
                    <p className="text-[10px] text-orange-600">{jumlahOrang} orang (1 dewasa + {balita.length} balita)</p>
                  </div>
                )}

                {jumlahAnak > 0 && (
                  <div className="text-[11px] text-aqua-tua bg-aqua-muda border border-aqua-garis rounded px-2 py-1 mb-2">
                    <p className="font-semibold">{jumlahAnak} anak (&gt; 3 th): e-tiket ANK- sendiri</p>
                    <p className="text-[10px]">Tiket anak ikut terbuka di tombol Lihat E-Tiket.</p>
                  </div>
                )}

                {utama.jadwal && (
                  <p className="text-[11px] text-blue-700 font-medium mb-3">
                    {singkatRute(utama.jadwal.rute_asal, utama.jadwal.rute_tujuan)} <br/>
                    {new Date(utama.jadwal.tanggal).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })} | {utama.jadwal.jam_berangkat.substring(0, 5)}
                  </p>
                )}

                {semuaLunas ? (
                  <button
                    onClick={() => handleLihatEtiket(utama, balita)}
                    className="w-full bg-blue-600 text-white py-2 rounded-md text-sm font-bold hover:bg-blue-700 transition-colors"
                  >
                    Lihat E-Tiket
                  </button>
                ) : (
                  <>
                    {jamBatasBayar(utama) && (
                      <p className="text-[11px] text-orange-700 bg-orange-50 border border-orange-100 rounded px-2 py-1 mb-2">
                        Batas bayar <b>{jamBatasBayar(utama)}</b> — kursi masih dikunci.
                        Tekan Lanjutkan Pembayaran untuk membuka lagi nomor VA / QR-nya.
                      </p>
                    )}
                    <button
                      onClick={() => handleLanjutBayar(utama.grup_transaksi_id)}
                      className="w-full bg-orange-500 text-white py-2 rounded-md text-sm font-bold hover:bg-orange-600 transition-colors"
                    >
                      Lanjutkan Pembayaran
                    </button>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="mt-8 text-center w-full max-w-md">
        <Link href="/" className="text-sm text-blue-600 hover:underline font-medium">
          ← Kembali ke Beranda
        </Link>
      </div>
    </div>
  )
}

export default function CekTiketPage() {
  return (
    <Suspense fallback={<MemuatPenuh />}>
      <CekTiketContent />
    </Suspense>
  )
}