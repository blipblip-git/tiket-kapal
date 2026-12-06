'use client'

import { useEffect, useState, Suspense } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import SpinTombol from '@/components/SpinTombol'
import MemuatPenuh from '@/components/MemuatPenuh'
import PeringatanModal from '@/components/PeringatanModal'
import { keJudul } from '@/lib/teks'
import { bersihkanNik, nikTersamar, pesanNikTidakValid, pesanNomorHpWajib } from '@/lib/nik'
import { simpanNikUtuh } from '@/lib/nikSimpan'

type Kursi = {
  id: string
  nomor_kursi: string
  status: string
}

type Penumpang = {
  nama: string
  /**
   * NIK opsional untuk penjualan offline (sistem Syahbandar belum aktif).
   * Kalau diisi harus 16 digit; yang disimpan ke database versi tersamar.
   */
  nik: string
  /** 'L' | 'P' - wajib, dipakai cetak tiket & kolom manifest. */
  jenis_kelamin: string
  /** true = kursi ini untuk ANAK > 3 th (bayar penuh 1 tiket, kode ANK-). */
  is_anak: boolean
  balita: string[]
}


function FormPetugasSuperadminContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const jadwalId = searchParams.get('jadwal')
  const kursiIdStr = searchParams.get('kursi')

  const [profile, setProfile] = useState<Profile | null>(null)
  const [jadwal, setJadwal] = useState<any>(null)
  const [kursiList, setKursiList] = useState<Kursi[]>([])
  const [loading, setLoading] = useState(true)
  const [proses, setProses] = useState(false)
  const [error, setError] = useState('')

  const [penumpangList, setPenumpangList] = useState<Penumpang[]>([])
  const [noHp, setNoHp] = useState('')
  /** Popup peringatan (mis. Nomor HP belum diisi) — transaksi ditahan. */
  const [peringatan, setPeringatan] = useState<{ judul: string; pesan: string } | null>(null)

  const kursiIds = kursiIdStr ? kursiIdStr.split(',') : []

  useEffect(() => {
    if (!jadwalId || kursiIds.length === 0) {
      router.push('/superadmin/pusat-kontrol')
      return
    }

    async function init() {
      let p = await getProfile()
      if (!p) {
        const sesiLokal = getOperatorSession()
        if (sesiLokal) p = sesiLokal as unknown as Profile
      }
      if (!p) {
        router.push('/superadmin')
        return
      }
      setProfile(p)

      try {
        const { data: jData, error: errJ } = await supabase
          .from('jadwal')
          .select(`*, kapal:kapal_id (nama)`)
          .eq('id', jadwalId)
          .maybeSingle()
        
        const { data: kData, error: errK } = await supabase
          .from('kursi')
          .select('*')
          .in('id', kursiIds)

        if (errJ || errK) throw new Error('Gagal mengambil data jadwal atau kursi.')
        if (!jData) throw new Error('Jadwal tidak ditemukan.')
        if (!kData || kData.length === 0) throw new Error('Kursi tidak ditemukan.')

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

    init()
  }, [jadwalId, kursiIdStr, router])

  const updatePenumpang = (idx: number, field: keyof Penumpang, value: any) => {
    // Nama penumpang dirapikan saat diketik: \"WAWAN\" -> \"Wawan\".
    const nilai = field === 'nama' ? keJudul(String(value)) : value
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], [field]: nilai }
    setPenumpangList(baru)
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!profile) return
    
    if (!jadwal || kursiList.length === 0) {
      setError('Data jadwal atau kursi belum siap.')
      return
    }
    
    for (let i = 0; i < penumpangList.length; i++) {
      if (!penumpangList[i].nama) {
        setError(`Nama penumpang #${i + 1} wajib diisi.`)
        return
      }
      // NIK opsional: hanya diperiksa kalau penjual memang mengisinya.
      const pesanNik = pesanNikTidakValid(penumpangList[i].nik, `penumpang #${i + 1}`)
      if (pesanNik) {
        setError(pesanNik)
        return
      }
      if (penumpangList[i].jenis_kelamin !== 'L' && penumpangList[i].jenis_kelamin !== 'P') {
        setError(`Jenis kelamin penumpang #${i + 1} wajib dipilih (L/P).`)
        return
      }
      const balitaKosong = penumpangList[i].balita.findIndex((n) => !n.trim())
      if (balitaKosong !== -1) {
        const labelBalita = penumpangList[i].balita.length > 1 ? ` ${balitaKosong + 1}` : ''
        setError(`Nama bayi${labelBalita} untuk penumpang #${i + 1} wajib diisi.`)
        return
      }
    }

    // Bayi (< 3 th) dipangku & gratis: transaksi wajib punya minimal 1 DEWASA.
    if (!penumpangList.some((p) => !p.is_anak)) {
      setError(
        'Setiap penjualan wajib ada minimal 1 penumpang DEWASA. ' +
          'Kalau penumpang di kursi ini sebenarnya dewasa, hapus centang "Anak". ' +
          'Kalau memang anak (> 3 th), kembali ke denah kursi dan pilih 1 kursi lagi untuk pendampingnya.'
      )
      return
    }

    // Nomor HP WAJIB untuk semua penjualan offline (petugas & agen):
    // kalau kosong/tidak valid, transaksi ditahan dan muncul popup peringatan.
    const pesanHp = pesanNomorHpWajib(noHp)
    if (pesanHp) {
      setError(pesanHp)
      setPeringatan({
        judul: !noHp.trim() ? 'Nomor HP Wajib Diisi' : 'Nomor HP Tidak Valid',
        pesan: pesanHp,
      })
      return
    }

    setProses(true)
    setError('')

    try {
      const grupTransaksiId = crypto.randomUUID()
      const waktuSekarang = new Date().toISOString()
      // Toleransi bayar 5 MENIT (sesuai revisi)
      const waktuExpired = new Date(Date.now() + 5 * 60 * 1000).toISOString()

      const pesananPayload: any[] = []
      // NIK utuh (16 digit) ditulis ke tabel tertutup pesanan_nik setelah baris
      // pesanan tersimpan. Kolom pesanan.nik tetap versi TERSAMAR.
      const nikList: { id: string; nik: string }[] = []

      penumpangList.forEach((p, idx) => {
        const kursiId = kursiList[idx]?.id
        if (!kursiId) throw new Error(`Kursi untuk penumpang #${idx + 1} tidak ditemukan.`)

        const indukId = crypto.randomUUID()
        if (p.nik) nikList.push({ id: indukId, nik: p.nik })

        // DEWASA
        pesananPayload.push({
          id: indukId,
          jadwal_id: jadwalId,
          kursi_id: kursiId,
          nama_penumpang: keJudul(p.nama),
          jenis_kelamin: p.jenis_kelamin,
          // NIK opsional (Syahbandar belum aktif): null kalau kosong,
          // tersamar ****************1234 kalau diisi 16 digit.
          nik: nikTersamar(p.nik),
          nomor_hp: noHp,
          kanal: 'petugas',
          status: 'pending',
          // ANAK (> 3 th) dapat kode ANK- supaya di manifest/e-tiket jelas.
          kode_tiket: (p.is_anak ? 'ANK-' : 'TKT-') + Math.random().toString(36).substring(2, 8).toUpperCase(),
          grup_transaksi_id: grupTransaksiId,
          waktu_pesan: waktuSekarang,
          waktu_expired: waktuExpired,
          is_balita: false,
          is_anak: p.is_anak,
          induk_id: null,
          petugas_jual: profile.nomor_hp || profile.email,
        })

        // BAYI (< 3 th, gratis dipangku, menempel di tiket orang tua)
        p.balita.forEach((namaBalita, bIdx) => {
          const namaRapiBalita = keJudul(namaBalita.trim())
          if (!namaRapiBalita) return

          pesananPayload.push({
            id: crypto.randomUUID(),
            jadwal_id: jadwalId,
            kursi_id: null,
            nama_penumpang: namaRapiBalita,
            jenis_kelamin: null,
            nik: null, // balita tidak memakai NIK
            nomor_hp: noHp,
            kanal: 'petugas',
            status: 'pending',
            kode_tiket: 'BALITA-' + Math.random().toString(36).substring(2, 8).toUpperCase() + '-B' + bIdx,
            grup_transaksi_id: grupTransaksiId,
            waktu_pesan: waktuSekarang,
            waktu_expired: waktuExpired,
            is_balita: true,
            is_anak: false,
            induk_id: indukId,
            petugas_jual: profile.nomor_hp || profile.email,
          })
        })
      })

      const { data: insertedPesanan, error: errPesanan } = await supabase
        .from('pesanan')
        .insert(pesananPayload)
        .select()

      if (errPesanan) throw errPesanan

      // NIK utuh disimpan setelah pesanan ada (tabel tertutup, RPC security definer).
      await simpanNikUtuh(nikList)

      if (insertedPesanan && insertedPesanan.length > 0) {
        const idList = insertedPesanan.map(p => p.id).join(',')
        // REDIRECT DENGAN PARAMETER KANAL=PETUGAS DAN DARI=PETUGAS
        router.push(`/superadmin/pusat-kontrol/pembayaran?pesanan=${idList}&kanal=petugas&dari=petugas`)
      } else {
        throw new Error('Gagal insert pesanan (data kosong)')
      }

    } catch (err: any) {
      console.error('Error saat insert:', err)
      setError('Gagal memproses pesanan: ' + err.message)
      setProses(false)
    }
  }

  if (loading) return <MemuatPenuh teks="Memuat data..." />

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
        <div className="bg-white p-6 rounded-xl shadow-md text-center max-w-sm w-full">
          <p className="text-red-600 font-bold mb-4">{error}</p>
          <button onClick={() => router.push('/superadmin/pusat-kontrol')} className="bg-blue-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-blue-700 transition">
            Kembali ke Pusat Kontrol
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
              </div>

              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-gray-700">Nama Lengkap</label>
                    <input
                      type="text"
                      required
                      className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500 text-sm"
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
                      {/* BAYI (< 3 th): gratis, dipangku, tanpa kursi. */}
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
                          <span className="text-[10px] text-orange-800 leading-tight">&lt; 3 th, free, dipangku</span>
                          {p.balita.length > 0 && (
                            <span className="text-[10px] text-orange-700 leading-tight">{p.balita.length} bayi</span>
                          )}
                        </div>
                      </button>

                      {/* ANAK (> 3 th): bayar penuh 1 tiket, kode ANK- sendiri. */}
                      <button
                        type="button"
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
                          <span className="text-[10px] text-gray-600 leading-tight">&gt; 3 th, 1 tiket</span>
                        </div>
                      </button>
                    </div>
                    <p className="mt-1 text-[10px] leading-snug text-gray-500">
                      Centang <b>Anak</b> kalau kursi ini untuk anak &gt; 3 th (bayar penuh, tiket sendiri).
                      Bayi &lt; 3 th gratis dipangku, ikut di e-tiket penumpang ini.
                    </p>
                  </div>
                </div>

                {/* Nama bayi ditaruh TEPAT di bawah nama orang tua (bukan di
                    bawah NIK) supaya langsung terlihat begitu kotak "Bayi"
                    dicentang. Bayi ikut tiket ortu, tanpa kursi. */}
                {p.balita.length > 0 && (
                  <div className="bg-orange-50 p-3 rounded-md border border-orange-200 mt-2 space-y-2">
                    <p className="text-xs font-bold text-orange-900">
                      Nama Bayi{' '}
                      <span className="font-normal">(ikut tiket orang tua &mdash; dipangku)</span>
                    </p>
                    {p.balita.map((namaBalita, bIdx) => (
                      <div key={bIdx} className="flex items-center gap-2">
                        <input
                          type="text"
                          className="block w-full px-3 py-2 border border-orange-300 rounded-md shadow-sm text-gray-900 focus:ring-orange-500 focus:border-orange-500 text-sm"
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

                {/* NIK opsional: sistem Syahbandar belum aktif. Kalau diisi
                    harus 16 digit; tersimpan tersamar (****1234). */}
                <div className="mt-3">
                  <label className="block text-xs font-medium text-gray-700">
                    NIK (Opsional)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={16}
                    className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500 text-sm"
                    value={p.nik}
                    onChange={(e) => updatePenumpang(idx, 'nik', bersihkanNik(e.target.value))}
                    placeholder="16 digit KTP — boleh dikosongkan"
                  />
                  <p className="mt-1 text-[11px] text-gray-500">
                    Belum wajib (Syahbandar belum aktif). Kalau diisi harus 16 digit.
                  </p>
                </div>

                <div className="mt-3">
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
              </div>
            </div>
          ))}

          <div className="border-t pt-4">
            <label className="block text-sm font-medium text-gray-700">
              Nomor HP <span className="text-red-600">*</span>
            </label>
            <input
              id="input-nomor-hp"
              type="tel"
              inputMode="numeric"
              maxLength={15}
              className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500"
              value={noHp}
              onChange={(e) => setNoHp(e.target.value.replace(/\D/g, '').slice(0, 15))}
              placeholder="Contoh: 081234567890"
            />
            <p className="mt-1 text-[11px] text-gray-500">Wajib diisi — tanpa nomor HP tiket tidak bisa diproses.</p>
          </div>

          {error && <p className="text-red-500 text-sm">{error}</p>}

          <button
            type="submit"
            disabled={proses}
            className="w-full flex justify-center py-2.5 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-green-600 hover:bg-green-700 focus:outline-none disabled:opacity-50"
          >
            {proses ? <SpinTombol teks="Memproses..." /> : 'Lanjut ke Pembayaran'}
          </button>
        </form>

        <div className="text-center">
          <a href={`/superadmin/pusat-kontrol/petugas/loket-jual?jadwal=${jadwalId}`} className="text-sm text-gray-500 hover:text-gray-800">
            &larr; Kembali pilih kursi
          </a>
        </div>
      </div>

      {/* POPUP PERINGATAN — transaksi ditahan sampai data wajib diisi. */}
      {peringatan && (
        <PeringatanModal
          judul={peringatan.judul}
          pesan={peringatan.pesan}
          idFokus="input-nomor-hp"
          onTutup={() => setPeringatan(null)}
        />
      )}
    </div>
  )
}

export default function FormPetugasSuperadminPage() {
  return (
    <Suspense fallback={<MemuatPenuh teks="Memuat form..." />}>
      <FormPetugasSuperadminContent />
    </Suspense>
  )
}