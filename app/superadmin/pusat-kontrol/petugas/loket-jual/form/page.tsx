'use client'

import { useEffect, useState, useMemo, Suspense } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { supabase, getProfile, getOperatorSession, type Profile } from '@/lib/supabase'
import SpinTombol from '@/components/SpinTombol'
import MemuatPenuh from '@/components/MemuatPenuh'
import PeringatanModal from '@/components/PeringatanModal'
import { keJudul } from '@/lib/teks'
import { bersihkanIdentitas, identitasTersamar, pesanIdentitasTidakValid, pesanNomorHpWajib, type JenisIdentitas } from '@/lib/nik'
import { simpanNikUtuh } from '@/lib/nikSimpan'
import { pilihKursiAnak } from '@/lib/kursiAnak'
import { nomorKursiTerpakai } from '@/lib/segmen'

type Kursi = {
  id: string
  nomor_kursi: string
  status: string
}

/**
 * Satu blok form = satu penumpang DEWASA (satu kursi yang dipilih di denah).
 * Bayi (`balita`) gratis dipangku, anak (`anak`) > 3 th bayar penuh dan dapat
 * kursi sendiri di sebelah kursi orang tuanya (lib/kursiAnak.pilihKursiAnak).
 */
type Penumpang = {
  nama: string
  /**
   * NIK (KTP) atau nomor paspor untuk penjualan offline — opsional (sistem
   * Syahbandar belum aktif). Aturan sesuai `jenis_identitas`: KTP harus tepat
   * 16 digit angka; paspor 6–9 karakter huruf/angka. Yang disimpan ke database
   * versi tersamar, versi utuh ke tabel tertutup pesanan_nik.
   */
  nik: string
  /** 'ktp' (WNI) atau 'paspor' (warga negara asing). */
  jenis_identitas: JenisIdentitas
  /** 'L' | 'P' - wajib untuk penumpang DEWASA, dipakai cetak tiket & manifest. */
  jenis_kelamin: string
  /** Nama anak > 3 th (bayar penuh, kursi otomatis sebelah kursi ini). */
  anak: string[]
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
  /** Seluruh kursi jadwal (bukan hanya yang dipilih) — untuk kursi anak. */
  const [semuaKursi, setSemuaKursi] = useState<Kursi[]>([])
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
          .select(`*, kapal:kapal_id (nama, layout_kursi)`)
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
          kData.map(() => ({ nama: '', nik: '', jenis_identitas: 'ktp' as JenisIdentitas, jenis_kelamin: '', anak: [] as string[], balita: [] as string[] }))
        )
        // Urutkan kursi sesuai urutan pilih (?kursi=id1,id2,...) supaya blok
        // penumpang selalu cocok dengan kursinya.
        const petaKursi = new Map((kData as Kursi[]).map((k) => [String(k.id), k]))
        const kursiUrut = kursiIds.map((id) => petaKursi.get(String(id))).filter(Boolean) as Kursi[]
        setKursiList(kursiUrut.length === kData.length ? kursiUrut : (kData as Kursi[]))

        // Semua kursi jadwal + status per potongan jalan (segmen). Dipakai
        // untuk memilih kursi anak otomatis di sebelah kursi orang tuanya.
        const { data: semua } = await supabase
          .from('kursi')
          .select('id, nomor_kursi, status')
          .eq('jadwal_id', jadwalId)

        let terpakai: Set<string> | null = null
        const kapalId = String((jData as any).kapal_id || '')
        if (kapalId) {
          const hasil = await nomorKursiTerpakai(supabase, {
            kapal_id: kapalId,
            tanggal: String((jData as any).tanggal || ''),
            jam_berangkat: String((jData as any).jam_berangkat || ''),
            rute_asal: String((jData as any).rute_asal || ''),
            rute_tujuan: String((jData as any).rute_tujuan || ''),
          })
          if (hasil.aktif) terpakai = hasil.nomor
        }

        const semuaBersih = ((semua || []) as Kursi[]).map((k) => {
          if (terpakai) {
            const dipakai = terpakai.has(String(k.nomor_kursi)) || k.status === 'terisi'
            return { ...k, status: dipakai ? 'terisi' : 'kosong' }
          }
          if (k.status === 'hold') return { ...k, status: 'kosong' }
          return k
        })
        setSemuaKursi(semuaBersih.length > 0 ? semuaBersih : ((kData || []) as Kursi[]))
      } catch (err: any) {
        setError(err.message)
      } finally {
        setLoading(false)
      }
    }

    init()
  }, [jadwalId, kursiIdStr, router])

  /** Kursi dewasa (yang dipilih di denah), urut sesuai blok penumpang. */
  const kursiDipilih = useMemo(() => kursiList.map((k) => String(k.id)), [kursiList])

  /** Kursi yang tidak boleh dipakai kursi anak: terisi orang lain + kursi dewasa. */
  const kursiTidakTersedia = useMemo(() => {
    const terpakai = new Set<string>()
    for (const k of semuaKursi) {
      if (k.status !== 'kosong') terpakai.add(String(k.id))
    }
    for (const id of kursiDipilih) terpakai.add(id)
    return terpakai
  }, [semuaKursi, kursiDipilih])

  /**
   * Kursi otomatis tiap anak (`${indeksBlok}-${indeksAnak}`), aturan sama
   * dengan form pembeli & loket: sebelah kursi orang tuanya; kalau terisi
   * dipakai kursi terdekat yang masih kosong.
   */
  const kursiAnakOtomatis = useMemo(() => {
    const peta = new Map<
      string,
      { id: string; nomor: string; bergeser: boolean; nomorSebelah: string; nomorInduk: string }
    >()
    if (semuaKursi.length === 0 || kursiDipilih.length === 0) return peta

    const terpakai = new Set<string>(kursiTidakTersedia)
    const terpakaiOrangLain = new Set<string>()
    for (const k of semuaKursi) {
      if (k.status !== 'kosong') terpakaiOrangLain.add(String(k.id))
    }

    penumpangList.forEach((p, idx) => {
      const kursiIndukId = kursiDipilih[idx]
      if (!kursiIndukId) return
      p.anak.forEach((_, aIdx) => {
        const hasil = pilihKursiAnak({
          semuaKursi,
          kursiIndukId,
          terpakai,
          layout: String((jadwal as any)?.kapal?.layout_kursi || ''),
        })
        if (hasil.kursi) terpakai.add(String(hasil.kursi.id))
        peta.set(`${idx}-${aIdx}`, {
          id: hasil.kursi ? String(hasil.kursi.id) : '',
          nomor: hasil.kursi ? String(hasil.kursi.nomor_kursi) : '',
          bergeser: Boolean(hasil.kursiSebelah && terpakaiOrangLain.has(String(hasil.kursiSebelah.id))),
          nomorSebelah: String(hasil.kursiSebelah?.nomor_kursi || ''),
          nomorInduk: hasil.nomorInduk,
        })
      })
    })

    return peta
  }, [semuaKursi, kursiDipilih, penumpangList, kursiTidakTersedia, jadwal])

  /** Jumlah anak > 3 th (masing-masing dapat 1 kursi + 1 tiket). */
  const jumlahAnak = penumpangList.reduce((n, p) => n + p.anak.length, 0)
  /** Total tiket = penumpang dewasa + anak (bayi gratis, tanpa kursi). */
  const totalTiket = penumpangList.length + jumlahAnak

  const updatePenumpang = (idx: number, field: keyof Penumpang, value: any) => {
    // Nama penumpang dirapikan saat diketik: \"WAWAN\" -> \"Wawan\".
    const nilai = field === 'nama' ? keJudul(String(value)) : value
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], [field]: nilai }
    setPenumpangList(baru)
  }

  /**
   * Ganti jenis identitas penumpang (KTP <-> Paspor). Isian identitas
   * dikosongkan karena aturannya berbeda (NIK 16 digit vs paspor 6–9 karakter).
   */
  const gantiJenisIdentitas = (idx: number, jenis: JenisIdentitas) => {
    if (penumpangList[idx]?.jenis_identitas === jenis) return
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], jenis_identitas: jenis, nik: '' }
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

  /** ANAK (> 3 th): namanya diisi di kotak aqua, kursinya dipilih sistem. */
  const toggleAnak = (idx: number) => {
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], anak: baru[idx].anak.length > 0 ? [] : [''] }
    setPenumpangList(baru)
  }

  const tambahAnak = (idx: number) => {
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], anak: [...baru[idx].anak, ''] }
    setPenumpangList(baru)
  }

  const updateAnak = (idx: number, anakIdx: number, value: string) => {
    const baru = [...penumpangList]
    const listBaru = [...baru[idx].anak]
    listBaru[anakIdx] = keJudul(value)
    baru[idx] = { ...baru[idx], anak: listBaru }
    setPenumpangList(baru)
  }

  const hapusAnak = (idx: number, anakIdx: number) => {
    const baru = [...penumpangList]
    baru[idx] = { ...baru[idx], anak: baru[idx].anak.filter((_, i) => i !== anakIdx) }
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
      // Identitas (NIK / paspor) opsional: hanya diperiksa kalau penjual
      // memang mengisinya. Aturannya mengikuti jenis identitas yang dipilih.
      const pesanIdentitas = pesanIdentitasTidakValid(
        penumpangList[i].jenis_identitas,
        penumpangList[i].nik,
        `penumpang #${i + 1}`
      )
      if (pesanIdentitas) {
        setError(pesanIdentitas)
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
      // Nama anak (> 3 th) wajib: namanya yang dicetak di tiket ANK- milik anak.
      const anakKosong = penumpangList[i].anak.findIndex((n) => !n.trim())
      if (anakKosong !== -1) {
        const labelAnak = penumpangList[i].anak.length > 1 ? ` ${anakKosong + 1}` : ''
        setError(`Nama anak${labelAnak} untuk penumpang #${i + 1} wajib diisi.`)
        return
      }
      // Kursi anak dipilih sistem: kalau tidak dapat kursi, kapal sudah penuh.
      for (let aIdx = 0; aIdx < penumpangList[i].anak.length; aIdx++) {
        if (!kursiAnakOtomatis.get(`${i}-${aIdx}`)?.id) {
          setError(
            'Tidak ada kursi kosong lagi untuk anak di jadwal ini. ' +
              'Kurangi jumlah anak atau pilih jadwal/kapal lain.'
          )
          return
        }
      }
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
      // Identitas utuh (NIK 16 digit / paspor 6–9 karakter) ditulis ke tabel
      // tertutup pesanan_nik setelah baris pesanan tersimpan. Kolom
      // pesanan.nik tetap versi TERSAMAR.
      const nikList: { id: string; nik: string; jenis: JenisIdentitas }[] = []

      penumpangList.forEach((p, idx) => {
        const kursiId = kursiList[idx]?.id
        if (!kursiId) throw new Error(`Kursi untuk penumpang #${idx + 1} tidak ditemukan.`)

        const indukId = crypto.randomUUID()
        if (p.nik) nikList.push({ id: indukId, nik: p.nik, jenis: p.jenis_identitas })

        // DEWASA
        pesananPayload.push({
          id: indukId,
          jadwal_id: jadwalId,
          kursi_id: kursiId,
          nama_penumpang: keJudul(p.nama),
          jenis_kelamin: p.jenis_kelamin,
          // Identitas opsional (Syahbandar belum aktif): null kalau kosong;
          // tersamar sesuai jenis (1234XXXX5678XXXX / A1****67).
          nik: identitasTersamar(p.jenis_identitas, p.nik),
          jenis_identitas: p.jenis_identitas,
          nomor_hp: noHp,
          kanal: 'petugas',
          status: 'pending',
          kode_tiket: 'TKT-' + Math.random().toString(36).substring(2, 8).toUpperCase(),
          grup_transaksi_id: grupTransaksiId,
          waktu_pesan: waktuSekarang,
          waktu_expired: waktuExpired,
          is_balita: false,
          is_anak: false,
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

        // ANAK (> 3 th): bayar penuh, tiket sendiri (ANK-), kursi dipilih
        // sistem di sebelah kursi orang tuanya. NIK & jenis kelamin tidak
        // diminta — data ortu sudah ada di baris di atasnya.
        p.anak.forEach((namaAnak, aIdx) => {
          const namaRapiAnak = keJudul(namaAnak.trim())
          if (!namaRapiAnak) return

          const kursiAnak = kursiAnakOtomatis.get(`${idx}-${aIdx}`)
          if (!kursiAnak?.id) {
            throw new Error(`Kursi untuk anak ${namaRapiAnak} tidak tersedia — kapal sudah penuh.`)
          }

          pesananPayload.push({
            id: crypto.randomUUID(),
            jadwal_id: jadwalId,
            kursi_id: kursiAnak.id,
            nama_penumpang: namaRapiAnak,
            jenis_kelamin: null,
            nik: null,
            nomor_hp: noHp,
            kanal: 'petugas',
            status: 'pending',
            kode_tiket: 'ANK-' + Math.random().toString(36).substring(2, 8).toUpperCase() + '-A' + aIdx,
            grup_transaksi_id: grupTransaksiId,
            waktu_pesan: waktuSekarang,
            waktu_expired: waktuExpired,
            is_balita: false,
            is_anak: true,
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
        // Kunci tombol DILEPAS sebelum pindah halaman. Dulu `proses` tetap
        // true: kalau halaman pembayaran lambat/dibatalkan, tombol "Lanjut
        // Bayar" berputar selamanya dan pemakai mengira aplikasi macet.
        setProses(false)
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
            {jadwal?.rute_asal} &rarr; {jadwal?.rute_tujuan} | Total {totalTiket} tiket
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
                    <label htmlFor={`p-nama-${idx}`} className="block text-xs font-medium text-gray-700">Nama Lengkap (dewasa)</label>
                    <input id={`p-nama-${idx}`}
                      type="text"
                      required
                      className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500 text-sm"
                      value={p.nama}
                      onChange={(e) => updatePenumpang(idx, 'nama', e.target.value)}
                      placeholder="Sesuai KTP"
                    />
                  </div>

                  {/* Jenis kelamin HANYA untuk penumpang DEWASA, tepat di bawah
                      nama — anak & bayi tidak perlu diisi ulang. */}
                  <div>
                    <span id={`jk-${idx}`} className="block text-xs font-medium text-gray-700">
                      Jenis Kelamin <span className="text-red-600">*</span>
                    </span>
                    <div role="group" aria-labelledby={`jk-${idx}`} className="mt-1 grid grid-cols-2 gap-2">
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

                  <div>
                    <span id={`balita-${idx}`} className="block text-xs font-medium text-gray-700">
                      Apakah bawa anak / balita ?
                    </span>
                    <div role="group" aria-labelledby={`balita-${idx}`} className="mt-1 grid grid-cols-1 sm:grid-cols-2 gap-2">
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

                      {/* ANAK (> 3 th): bayar penuh, tiket & kursi sendiri. */}
                      <button
                        type="button"
                        onClick={() => toggleAnak(idx)}
                        aria-pressed={p.anak.length > 0}
                        className={`flex items-start gap-2 w-full text-left p-2 rounded-md border transition-colors ${
                          p.anak.length > 0 ? 'bg-aqua-muda border-aqua' : 'bg-white border-gray-300 hover:bg-gray-50'
                        }`}
                      >
                        <div
                          className={`w-4 h-4 mt-0.5 rounded border flex items-center justify-center flex-shrink-0 ${
                            p.anak.length > 0 ? 'bg-aqua-tua border-aqua-tua' : 'bg-white border-gray-300'
                          }`}
                        >
                          {p.anak.length > 0 && (
                            <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </div>
                        <div className="flex flex-col">
                          <span className={`text-xs font-bold leading-tight ${p.anak.length > 0 ? 'text-aqua-tua' : 'text-gray-800'}`}>
                            Anak
                          </span>
                          <span className="text-[10px] text-gray-600 leading-tight">&gt; 3 th, bayar penuh</span>
                          {p.anak.length > 0 && (
                            <span className="text-[10px] text-aqua-tua leading-tight">{p.anak.length} anak</span>
                          )}
                        </div>
                      </button>
                    </div>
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
                        <input name="nama-bayi"
                          aria-label={`Nama bayi ${bIdx + 1}`}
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

                {/* Kotak ANAK (> 3 th): modelnya sama dengan kotak bayi, hanya
                    beda warna & penamaan. Tiap nama dapat kursi otomatis di
                    sebelah kursi orang tuanya + tiket sendiri (kode ANK-). */}
                {p.anak.length > 0 && (
                  <div className="bg-aqua-muda border border-aqua rounded-md p-3 mt-2 space-y-2">
                    <p className="text-xs font-bold text-aqua-tua">
                      Nama Anak (&gt; 3 th){' '}
                      <span className="font-normal">(kursi otomatis di sebelah kursi ini)</span>
                    </p>
                    {p.anak.map((namaAnak, aIdx) => {
                      const kursiAnak = kursiAnakOtomatis.get(`${idx}-${aIdx}`)
                      return (
                        <div key={aIdx} className="space-y-1">
                          <div className="flex items-center gap-2">
                            <input name="nama-anak"
                              aria-label={`Nama anak ${aIdx + 1}`}
                              type="text"
                              className="block w-full px-3 py-2 border border-aqua rounded-md shadow-sm text-gray-900 focus:ring-aqua-tua focus:border-aqua-tua text-sm"
                              value={namaAnak}
                              onChange={(e) => updateAnak(idx, aIdx, e.target.value)}
                              placeholder={p.anak.length > 1 ? `Nama Anak ${aIdx + 1}` : 'Nama Anak'}
                            />
                            <span className="text-[10px] font-bold text-aqua-tua whitespace-nowrap flex-shrink-0">
                              {kursiAnak?.nomor ? `Kursi ${kursiAnak.nomor}` : 'Kursi penuh'}
                            </span>
                            <button
                              type="button"
                              onClick={() => hapusAnak(idx, aIdx)}
                              className="text-xs font-bold text-red-600 border border-red-200 bg-white hover:bg-red-50 px-2 py-2 rounded-md flex-shrink-0"
                            >
                              Hapus
                            </button>
                          </div>
                          {kursiAnak?.bergeser && (
                            /* Kursi anak TIDAK di kiri/kanan atau sebaris
                               dengan kursi orang tuanya. Kotak ini berkedip
                               nyala-redup (`.peringatan-kedip`) dengan awalan
                               "Perhatian..!!" supaya orang tua benar-benar
                               membacanya — permintaan pemilik, 6 Des 2026. */
                            <div className="peringatan-kedip rounded-md border-2 px-2 py-1.5">
                              <p className="text-[11px] font-extrabold tracking-wide text-red-700">
                                Perhatian..!!!
                              </p>
                              <p className="text-[10px] leading-snug font-semibold text-orange-900">
                                Kursi anak ini TIDAK di kiri/kanan atau sebaris dengan
                                Kursi Anda (No.{kursiAnak.nomorInduk}) — Kursi No.
                                {kursiAnak.nomorSebelah} sudah terisi orang lain, jadi anak
                                ini mendapat Kursi No.{kursiAnak.nomor}. Silakan lapor
                                petugas untuk menukar kursi.
                              </p>
                            </div>
                          )}
                        </div>
                      )
                    })}
                    <button
                      type="button"
                      onClick={() => tambahAnak(idx)}
                      className="text-xs font-bold text-aqua-tua hover:underline"
                    >
                      + Tambah Anak
                    </button>
                  </div>
                )}

                {/* Identitas opsional: KTP (NIK 16 digit) atau paspor
                    (6–9 huruf/angka, penumpang warga negara asing).
                    Sistem Syahbandar belum aktif, jadi boleh dikosongkan;
                    tersimpan tersamar (1234XXXX5678XXXX / A1****67). */}
                <div className="mt-3">
                  <div className="flex items-end justify-between gap-2">
                    <label htmlFor={`p-nik-${idx}`} className="block text-xs font-medium text-gray-700">
                      {p.jenis_identitas === 'paspor' ? 'No. Paspor (Opsional)' : 'NIK (Opsional)'}
                    </label>
                    <div className="flex overflow-hidden rounded border border-gray-300 text-[10px] font-bold">
                      {(['ktp', 'paspor'] as const).map((jenis) => (
                        <button
                          key={jenis}
                          type="button"
                          onClick={() => gantiJenisIdentitas(idx, jenis)}
                          aria-pressed={p.jenis_identitas === jenis}
                          className={`px-2 py-0.5 ${
                            p.jenis_identitas === jenis ? 'bg-blue-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'
                          }`}
                        >
                          {jenis === 'ktp' ? 'KTP' : 'Paspor'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input id={`p-nik-${idx}`}
                    type="text"
                    inputMode={p.jenis_identitas === 'paspor' ? 'text' : 'numeric'}
                    autoCapitalize={p.jenis_identitas === 'paspor' ? 'characters' : 'off'}
                    maxLength={p.jenis_identitas === 'paspor' ? 9 : 16}
                    className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500 text-sm"
                    value={p.nik}
                    onChange={(e) => updatePenumpang(idx, 'nik', bersihkanIdentitas(p.jenis_identitas, e.target.value))}
                    placeholder={
                      p.jenis_identitas === 'paspor'
                        ? '6–9 huruf/angka, contoh: A1234567'
                        : '16 digit KTP — boleh dikosongkan'
                    }
                  />
                  <p className="mt-1 text-[11px] text-gray-500">
                    {p.jenis_identitas === 'paspor'
                      ? 'Belum wajib. Paspor untuk warga negara asing: 6–9 karakter huruf/angka.'
                      : 'Belum wajib (Syahbandar belum aktif). Kalau diisi harus 16 digit.'}
                  </p>
                </div>
              </div>
            </div>
          ))}

          <div className="border-t pt-4">
            <label htmlFor="input-nomor-hp" className="block text-sm font-medium text-gray-700">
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