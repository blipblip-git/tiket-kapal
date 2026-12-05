'use client'

import { useEffect, useState, Suspense } from 'react'
import dynamic from 'next/dynamic'
import { useSearchParams, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { fetchPublik } from '@/lib/publikFetch'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import { keJudul } from '@/lib/teks'
import { bersihkanNik } from '@/lib/nik'
import { SCAN_KTP_AKTIF } from '@/lib/fiturKtp'

// Panel Scan KTP dimuat BELAKANGAN (bukan ikut bundle awal): mesin OCR
// (tesseract.js) dan kamera (react-webcam) berat, sedangkan pembeli yang
// mengetik NIK manual tidak perlu mengunduhnya. Panel baru diambil saat
// tombol "📸 Scan KTP" ditekan.
//
// 5 Des 2026: fitur ini DIMATIKAN lewat `SCAN_KTP_AKTIF` (lib/fiturKtp.ts).
// Hasil baca kamera HP untuk KTP asli belum layak, jadi pembeli mengisi Nama &
// NIK manual. Tombol & panel di bawah sengaja tidak dihapus supaya mudah
// dihidupkan lagi, tetapi TIDAK PERNAH dirender selama saklarnya mati (bundle
// OCR pun tidak terunduh).
const KtpScanner = dynamic(() => import('@/components/KtpScanner'), {
  ssr: false,
  loading: () => (
    <p className="py-4 text-center text-xs text-gray-500">Menyiapkan kamera & mesin baca KTP...</p>
  ),
})

type Kursi = {
  id: string
  nomor_kursi: string
  status: string
}

type Penumpang = {
  nama: string
  nik: string
  jenis_kelamin: string
  /** true = kursi ini untuk ANAK > 3 th (bayar penuh 1 tiket, tiket sendiri). */
  is_anak: boolean
  balita: string[]
}


// Catatan: /form dipakai PEMBELI (bukan petugas), jadi NIK di sini WAJIB dan
// tidak pernah ditampilkan tersamar di layar pembeli — pembeli sedang mengisi
// KTP-nya sendiri. Yang tersamar adalah tampilan di sisi petugas/laporan.
function LayarMemuat({ teks }: { teks: string }) {
  return (
    <MemuatPenuh teks={teks} />
  )
}

function FormContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const jadwalId = searchParams.get('jadwal')
  const kursiIdStr = searchParams.get('kursi')

  const [jadwal, setJadwal] = useState<any>(null)
  const [kursiList, setKursiList] = useState<Kursi[]>([])
  const [loading, setLoading] = useState(true)
  const [proses, setProses] = useState(false)
  const [error, setError] = useState('')

  const [penumpangList, setPenumpangList] = useState<Penumpang[]>([])
  const [noHp, setNoHp] = useState('')
  // Panel "Scan KTP" yang sedang terbuka (indeks penumpang). Pembeli bisa
  // memotret KTP-nya supaya Nama & NIK terisi otomatis, lalu mengoreksi bila
  // ada yang salah baca.
  // Selalu `null` selama lib/fiturKtp: SCAN_KTP_AKTIF = false — pembeli
  // mengisi Nama & NIK manual dan state ini tidak pernah berubah.
  const [showScannerIndex, setShowScannerIndex] = useState<number | null>(null)

  // Dua jenis kesalahan dibedakan supaya isian pembeli tidak pernah hilang:
  // - `error`      : jadwal/kursi gagal dimuat -> form memang tidak bisa dipakai.
  // - `errorForm`  : isian kurang tepat atau server menolak (NIK, kuota pending)
  //                  -> form TETAP tampil lengkap dengan semua data yang sudah
  //                     diketik, hanya pesannya yang muncul di dekat tombol.
  const [errorForm, setErrorForm] = useState('')

  const kursiIds = kursiIdStr ? kursiIdStr.split(',') : []

  useEffect(() => {
    if (!jadwalId || kursiIds.length === 0) {
      router.push('/')
      return
    }

    const fetchData = async () => {
      setLoading(true)
      setError('')
      
      try {
        const { data: jData, error: errJ } = await supabase
          .from('jadwal')
          .select(`*, kapal:kapal_id (nama)`)
          .eq('id', jadwalId)
          .single()
        
        const { data: kData, error: errK } = await supabase
          .from('kursi')
          .select('*')
          .in('id', kursiIds)

        if (errJ || errK) throw new Error('Gagal mengambil data jadwal atau kursi.')
        if (!jData) throw new Error('Jadwal tidak ditemukan.')
        if (!kData || kData.length === 0) throw new Error('Kursi tidak ditemukan.')
        if (kData.length !== kursiIds.length) throw new Error('Beberapa kursi tidak valid.')

        setJadwal(jData)
        setPenumpangList(
          kData.map(() => ({ nama: '', nik: '', jenis_kelamin: '', is_anak: false, balita: [] as string[] }))
        )
        setKursiList(kData)
      } catch (err: any) {
        setError(err.message)
      } finally {
        setLoading(false)
      }
    }

    fetchData()
  }, [jadwalId, kursiIdStr, router])

  const updatePenumpang = (idx: number, field: keyof Penumpang, value: any) => {
    // Nama penumpang dirapikan saat diketik: \"WAWAN\" -> \"Wawan\".
    const nilai = field === 'nama' ? keJudul(String(value)) : value
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], [field]: nilai }
    setPenumpangList(baru)
  }

  /**
   * Hasil "Scan KTP" (components/KtpScanner): Nama & NIK penumpang yang
   * panelnya sedang terbuka. Keduanya diubah dalam SATU setPenumpangList —
   * kalau dipanggil dua kali berturut-turut, perubahan nama bisa tertimpa
   * perubahan NIK karena state lama dipakai sebagai dasar.
   */
  const handleKtpScanSuccess = (nama: string, nik: string) => {
    if (showScannerIndex === null) return
    const idx = showScannerIndex
    const baru = [...penumpangList]
    const lama = baru[idx]
    if (!lama) {
      setShowScannerIndex(null)
      return
    }
    baru[idx] = {
      ...lama,
      nama: nama ? keJudul(nama) : lama.nama,
      nik: bersihkanNik(nik) || lama.nik,
    }
    setPenumpangList(baru)
    setShowScannerIndex(null)
  }

  const toggleBalita = (idx: number) => {
    const baru = [...penumpangList]
    baru[idx] = {
      ...baru[idx],
      balita: baru[idx].balita.length > 0 ? [] : ['']
    }
    setPenumpangList(baru)
  }

  const tambahBalita = (idx: number) => {
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], balita: [...baru[idx].balita, ''] }
    setPenumpangList(baru)
  }

  const updateBalita = (idx: number, balitaIdx: number, value: string) => {
    const baru = [...penumpangList]
    const listBaru = [...baru[idx].balita]
    listBaru[balitaIdx] = keJudul(value)
    baru[idx] = { ...baru[idx], balita: listBaru }
    setPenumpangList(baru)
  }

  const hapusBalita = (idx: number, balitaIdx: number) => {
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], balita: baru[idx].balita.filter((_, i) => i !== balitaIdx) }
    setPenumpangList(baru)
  }

  // Arahkan pengguna ke kolom yang bermasalah tanpa membuang isian lainnya.
  const fokusKolom = (id: string) => {
    if (typeof document === 'undefined') return
    const el = document.getElementById(id) as HTMLInputElement | null
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.focus({ preventScroll: true })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorForm('')
    
    if (!jadwal || kursiList.length === 0) {
      setErrorForm('Data jadwal atau kursi belum siap. Muat ulang halaman ini.')
      return
    }
    
    for (let i = 0; i < penumpangList.length; i++) {
      if (!penumpangList[i].nama.trim()) {
        setErrorForm(`Nama penumpang #${i + 1} wajib diisi.`)
        fokusKolom(`nama-${i}`)
        return
      }
      if (penumpangList[i].nik.length !== 16) {
        setErrorForm(
          `NIK penumpang #${i + 1} harus 16 digit, sekarang ${penumpangList[i].nik.length} digit. ` +
            `Isian lain tetap tersimpan - perbaiki NIK-nya lalu tekan tombol lagi.`
        )
        fokusKolom(`nik-${i}`)
        return
      }
      if (penumpangList[i].jenis_kelamin !== 'L' && penumpangList[i].jenis_kelamin !== 'P') {
        setErrorForm(
          `Jenis kelamin penumpang #${i + 1} wajib dipilih (Laki-laki / Perempuan). ` +
            `Isian lain tetap tersimpan.`
        )
        fokusKolom(`jk-${i}-L`)
        return
      }
      const balitaKosong = penumpangList[i].balita.findIndex((n) => !n.trim())
      if (balitaKosong !== -1) {
        const labelBalita = penumpangList[i].balita.length > 1 ? ` ${balitaKosong + 1}` : ''
        setErrorForm(`Nama bayi${labelBalita} untuk penumpang #${i + 1} wajib diisi.`)
        fokusKolom(`balita-${i}-${balitaKosong}`)
        return
      }
    }

    // Bayi (< 3 th) dipangku & gratis, jadi transaksi WAJIB punya minimal 1
    // penumpang DEWASA yang memangku. Anak (> 3 th) selalu punya kursi sendiri,
    // sehingga transaksi berisi anak saja tidak sah.
    if (!penumpangList.some((p) => !p.is_anak)) {
      setErrorForm(
        'Setiap pembelian wajib ada minimal 1 penumpang DEWASA. ' +
          'Anak (> 3 th) harus punya kursi sendiri — tambahkan 1 kursi lagi di halaman pilih kursi untuk dewasa.'
      )
      fokusKolom('anak-0')
      return
    }

    if (!noHp.trim()) {
      setErrorForm('Nomor HP wajib diisi supaya e-tiket bisa dikirim.')
      fokusKolom('hp')
      return
    }

    setProses(true)
    setErrorForm('')

    try {
      const payload = {
        jadwal_id: jadwalId,
        kursi_ids: kursiList.map((k) => k.id),
        nomor_hp: noHp,
        penumpang: penumpangList.map((p) => ({
          nama: p.nama,
          nik: p.nik,
          jenis_kelamin: p.jenis_kelamin,
          // 'anak' (> 3 th) = bayar penuh, dapat kode tiket ANK- sendiri.
          kategori: p.is_anak ? 'anak' : 'dewasa',
          balita: p.balita
        }))
      }

      // Pesanan dibuat oleh SERVER. Browser tidak lagi punya izin menulis ke
      // tabel pesanan, jadi harga/kanal/kode tiket tidak bisa dipalsukan.
      const response = await fetchPublik('/api/publik/pesan', {
        method: 'POST',
        body: JSON.stringify(payload)
      })

      const hasil = await response.json()
      if (!response.ok) throw new Error(hasil.error || 'Gagal memproses pesanan.')
      if (!hasil.ids || hasil.ids.length === 0) throw new Error('Gagal insert pesanan (data kosong)')

      router.push(`/pembayaran?pesanan=${hasil.ids.join(',')}`)

    } catch (err: any) {
      console.error('Error saat insert:', err)
      setErrorForm(err?.message ? String(err.message) : 'Gagal memproses pesanan. Coba lagi.')
      setProses(false)
    }
  }

  if (loading) return <LayarMemuat teks="Menyiapkan form penumpang..." />

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
        <div className="bg-white p-6 rounded-xl shadow-md text-center max-w-sm w-full">
          <p className="text-red-600 font-bold mb-4">{error}</p>
          <button onClick={() => router.push('/')} className="bg-blue-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-blue-700 transition">
            Kembali ke Beranda
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8 flex flex-col items-center">
      <div className="max-w-md w-full space-y-6 bg-white p-8 rounded-xl shadow-md">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-gray-900">Data Penumpang</h2>
          <p className="mt-1 text-sm text-gray-600">
            {jadwal?.rute_asal} &rarr; {jadwal?.rute_tujuan} | Total {kursiList.length} tiket
          </p>
        </div>

        <form className="space-y-6" onSubmit={handleSubmit}>
          {penumpangList.map((p, idx) => (
            <div key={idx} className="border-t pt-4 first:border-0 first:pt-0">
              <div className="flex justify-between items-center mb-2">
                <p className="font-bold text-gray-900">
                  Penumpang #{idx + 1} 
                  {kursiList[idx] && <span className="text-sm font-normal text-gray-500 ml-2">(Kursi {kursiList[idx].nomor_kursi})</span>}
                </p>
                {SCAN_KTP_AKTIF && showScannerIndex !== idx && (
                  <button
                    type="button"
                    onClick={() => setShowScannerIndex(idx)}
                    className="text-[10px] sm:text-xs bg-blue-100 text-blue-700 px-2 py-1 rounded hover:bg-blue-200 font-bold"
                  >
                    📸 Scan KTP
                  </button>
                )}
              </div>

              {/* Scan KTP: foto kartu -> Nama & NIK terisi otomatis.
                  Foto TIDAK dikirim ke server; hasil bacanya tetap bisa
                  dikoreksi sebelum lanjut ke pembayaran.
                  Mati selama lib/fiturKtp: SCAN_KTP_AKTIF = false. */}
              {SCAN_KTP_AKTIF && showScannerIndex === idx && (
                <div className="mb-3">
                  <KtpScanner onScanSuccess={handleKtpScanSuccess} />
                  <button
                    type="button"
                    onClick={() => setShowScannerIndex(null)}
                    className="mt-1 text-[10px] sm:text-xs text-gray-600 hover:underline"
                  >
                    Tutup panel scan
                  </button>
                </div>
              )}

              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-700">Nama Lengkap</label>
                    <input
                      type="text"
                      required
                      className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500 text-sm"
                      id={`nama-${idx}`}
                      value={p.nama}
                      onChange={(e) => updatePenumpang(idx, 'nama', e.target.value)}
                      placeholder="Sesuai KTP"
                    />
                  </div>
                  
                  <div>
                    <label className="block text-xs font-medium text-gray-700">
                      Apakah bawa anak / balita ?
                    </label>
                    <div className="mt-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {/* BAYI (< 3 th): gratis, dipangku, tanpa kursi. Nama
                          bayinya diisi di kotak oranye di bawah dan boarding
                          pass-nya menempel di e-tiket penumpang ini. */}
                      <button
                        type="button"
                        onClick={() => toggleBalita(idx)}
                        aria-pressed={p.balita.length > 0}
                        className={`flex items-start gap-2 w-full text-left p-2 rounded-md border transition-colors ${
                          p.balita.length > 0
                            ? 'bg-orange-50 border-orange-300'
                            : 'bg-white border-gray-300 hover:bg-gray-50'
                        }`}
                      >
                        <div
                          className={`w-4 h-4 mt-0.5 rounded border flex items-center justify-center flex-shrink-0 ${
                            p.balita.length > 0 ? 'bg-orange-600 border-orange-600' : 'bg-white border-gray-300'
                          }`}
                        >
                          {p.balita.length > 0 && (
                            <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </div>
                        <div className="flex flex-col">
                          <span className="text-xs font-bold text-orange-900 leading-tight">Bayi</span>
                          <span className="text-[10px] text-orange-800 leading-tight">
                            &lt; 3 th, free, dipangku
                          </span>
                          {p.balita.length > 0 && (
                            <span className="text-[10px] text-orange-700 leading-tight">
                              {p.balita.length} bayi
                            </span>
                          )}
                        </div>
                      </button>

                      {/* ANAK (> 3 th): BAYAR PENUH 1 tiket. Penanda ini
                          membuat kursi ini dicetak sebagai tiket anak dengan
                          kode ANK- sendiri. */}
                      <button
                        type="button"
                        id={`anak-${idx}`}
                        onClick={() => updatePenumpang(idx, 'is_anak', !p.is_anak)}
                        aria-pressed={p.is_anak}
                        className={`flex items-start gap-2 w-full text-left p-2 rounded-md border transition-colors ${
                          p.is_anak ? 'bg-aqua-muda border-aqua' : 'bg-white border-gray-300 hover:bg-gray-50'
                        }`}
                      >
                        <div
                          className={`w-4 h-4 mt-0.5 rounded border flex items-center justify-center flex-shrink-0 ${
                            p.is_anak ? 'bg-aqua-tua border-aqua-tua' : 'bg-white border-gray-300'
                          }`}
                        >
                          {p.is_anak && (
                            <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </div>
                        <div className="flex flex-col">
                          <span className={`text-xs font-bold leading-tight ${p.is_anak ? 'text-aqua-tua' : 'text-gray-800'}`}>
                            Anak
                          </span>
                          <span className="text-[10px] text-gray-600 leading-tight">
                            &gt; 3 th, 1 tiket
                          </span>
                        </div>
                      </button>
                    </div>
                    <p className="mt-1 text-[10px] leading-snug text-gray-500">
                      Centang <b>Anak</b> kalau kursi ini untuk anak &gt; 3 th (bayar penuh, tiket sendiri).
                      Bayi &lt; 3 th gratis dipangku, ikut di e-tiket penumpang ini.
                    </p>
                  </div>
                </div>

                {p.balita.length > 0 && (
                  <div className="bg-orange-50 p-3 rounded-md border border-orange-200 mt-2 space-y-2">
                    {p.balita.map((namaBalita, bIdx) => (
                      <div key={bIdx} className="flex items-center gap-2">
                        <input
                          type="text"
                          className="block w-full px-3 py-2 border border-orange-300 rounded-md shadow-sm text-gray-900 focus:ring-orange-500 focus:border-orange-500 text-sm"
                          id={`balita-${idx}-${bIdx}`}
                          value={namaBalita}
                          onChange={(e) => updateBalita(idx, bIdx, e.target.value)}
                          placeholder={p.balita.length > 1 ? `Nama Bayi ${bIdx + 1}` : 'Nama Bayi'}
                        />
                        <button
                          type="button"
                          onClick={() => hapusBalita(idx, bIdx)}
                          className="text-xs font-bold text-red-600 border border-red-200 bg-white hover:bg-red-50 px-2 py-2 rounded-md flex-shrink-0"
                        >
                          Hapus
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => tambahBalita(idx)}
                      className="text-xs font-bold text-orange-700 hover:underline"
                    >
                      + Tambah Bayi
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-gray-700">
                    Jenis Kelamin <span className="text-red-600">*</span>
                  </label>
                  <div className="mt-1 grid grid-cols-2 gap-2">
                    {[
                      { nilai: 'L', label: 'Laki-laki' },
                      { nilai: 'P', label: 'Perempuan' },
                    ].map((opsi) => {
                      const aktif = p.jenis_kelamin === opsi.nilai
                      return (
                        <button
                          key={opsi.nilai}
                          type="button"
                          id={`jk-${idx}-${opsi.nilai}`}
                          aria-pressed={aktif}
                          onClick={() => updatePenumpang(idx, 'jenis_kelamin', opsi.nilai)}
                          className={`px-3 py-2 rounded-md border text-sm font-bold transition-colors ${
                            aktif
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                          }`}
                        >
                          {opsi.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-700">NIK (16 digit)</label>
                  <input
                    type="text"
                    required
                    maxLength={16}
                    className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500 text-sm"
                    id={`nik-${idx}`}
                    inputMode="numeric"
                    value={p.nik}
                    onChange={(e) => updatePenumpang(idx, 'nik', e.target.value.replace(/\D/g, '').slice(0, 16))}
                    placeholder="Pastikan 16 digit angka sesuai KTP anda"
                  />
                </div>
              </div>
            </div>
          ))}

          <div className="border-t pt-4">
            <label className="block text-sm font-medium text-gray-700">Nomor HP (Aktif)</label>
            <input
              type="tel"
              required
              className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500"
              id="hp"
              value={noHp}
              onChange={(e) => setNoHp(e.target.value.replace(/\D/g, ''))}
              placeholder="Pastikan No HP anda benar"
            />
          </div>

          {errorForm && (
            <p
              role="alert"
              className="text-red-700 text-sm font-medium bg-red-50 border border-red-200 rounded-md px-3 py-2 leading-snug"
            >
              {errorForm}
            </p>
          )}

          <button
            type="submit"
            disabled={proses}
            className="w-full flex justify-center py-2.5 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-green-600 hover:bg-green-700 focus:outline-none disabled:opacity-50"
          >
            {proses ? <SpinTombol teks="Memproses..." /> : 'Lanjut ke Pembayaran'}
          </button>
        </form>

        <div className="text-center">
          <a href={`/kursi?jadwal=${jadwalId}`} className="text-sm text-gray-500 hover:text-gray-800">
            &larr; Kembali pilih kursi
          </a>
        </div>
      </div>
    </div>
  )
}

export default function FormPage() {
  return (
    <Suspense fallback={<LayarMemuat teks="Menyiapkan form penumpang..." />}>
      <FormContent />
    </Suspense>
  )
}