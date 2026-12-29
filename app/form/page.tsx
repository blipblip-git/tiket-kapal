'use client'

import { useEffect, useMemo, useState, Suspense } from 'react'
import dynamic from 'next/dynamic'
import { useSearchParams, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { fetchPublik } from '@/lib/publikFetch'
import MemuatPenuh from '@/components/MemuatPenuh'
import SpinTombol from '@/components/SpinTombol'
import OnlineDitutup from '@/components/OnlineDitutup'
import { keJudul } from '@/lib/teks'
import { bersihkanIdentitas, bersihkanNik, identitasUtuh, normalisasiJenisIdentitas, type JenisIdentitas } from '@/lib/nik'
import { SCAN_KTP_AKTIF } from '@/lib/fiturKtp'
import { nomorKursiTerpakai } from '@/lib/segmen'
import { pilihKursiAnak } from '@/lib/kursiAnak'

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

/**
 * Satu blok form = satu penumpang DEWASA (pemegang kursi).
 *
 * Bayi & anak diisi DI DALAM blok orang tuanya, tetapi hasilnya berbeda:
 *  - `balita` (bayi < 3 th): gratis, dipangku, TANPA etiket sendiri
 *    (boarding pass-nya menempel di etiket orang tuanya).
 *  - `anak` (> 3 th): bayar penuh, dapat ETIKET SENDIRI berkode ANK-
 *    walau namanya diketik di form orang tuanya.
 * Jadi jumlah etiket = 1 (ortu + bayi) + jumlah anak.
 */
type Penumpang = {
  nama: string
  /** NIK 16 digit (KTP) atau nomor paspor 6–9 karakter, sesuai `jenis_identitas`. */
  nik: string
  /** 'ktp' = WNI (NIK 16 digit), 'paspor' = warga negara asing. */
  jenis_identitas: JenisIdentitas
  jenis_kelamin: string
  balita: string[]
  anak: string[]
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
  // Seluruh kursi jadwal + bentuk denah + nomor kursi yang sudah terpakai:
  // dipakai untuk menampilkan KURSI OTOMATIS anak (sebelah kursi orang tuanya).
  const [semuaKursi, setSemuaKursi] = useState<Kursi[]>([])
  const [layoutKursi, setLayoutKursi] = useState('')
  // null = tabel kursi_pakai belum aktif → status kursi dipakai apa adanya.
  const [terpakaiNomor, setTerpakaiNomor] = useState<string[] | null>(null)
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

  // Popup setelah tiket terbit, mis. "kursi sebelah orang tua sudah terisi,
  // anak dapat kursi terdekat & silakan lapor petugas". `urlLanjut` disimpan
  // supaya pembeli tetap diarahkan ke pembayaran setelah menutup popup.
  const [peringatan, setPeringatan] = useState<string[]>([])
  const [urlLanjut, setUrlLanjut] = useState('')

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
          .select(`*, kapal:kapal_id (nama, layout_kursi)`)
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
        // Satu blok form = satu penumpang DEWASA. Bayi & anak diisi di dalam
        // blok orang tuanya, jadi bentuk awal cukup 1 blok (bukan sebanyak
        // kursi); penumpang dewasa berikutnya ditambah lewat tombol
        // "+ Tambah Penumpang Dewasa" (maksimal sebanyak kursi yang dipilih).
        setPenumpangList([{ nama: '', nik: '', jenis_identitas: 'ktp', jenis_kelamin: '', balita: [], anak: [] }])
        // Urutkan kursi sesuai urutan pilih di halaman /kursi (hasil
        // `.in('id', ...)` tidak dijamin urut). Kursi ke-1 -> dewasa ke-1,
        // kursi berikutnya dipakai anak, jadi urutan ini juga yang dipakai
        // server saat menempelkan kursi ke penumpang.
        const petaKursi = new Map((kData as Kursi[]).map((k) => [String(k.id), k]))
        const kursiUrut = kursiIds
          .map((id) => petaKursi.get(String(id)))
          .filter(Boolean) as Kursi[]
        setKursiList(kursiUrut.length === kData.length ? kursiUrut : kData)

        // === KURSI OTOMATIS ANAK (> 3 th) ===
        // Anak bayar penuh, jadi wajib dapat kursi sendiri. Kursinya dipilih
        // sistem: sebelah kursi orang tuanya (lib/kursiAnak.ts), jadi pembeli
        // TIDAK perlu memilih kursi tambahan. Data di bawah hanya untuk
        // MENAMPILKAN nomor kursi anak; server menghitung ulang saat menyimpan.
        const kapalId = String((jData as any).kapal_id || '')
        if (kapalId) {
          const { data: semua } = await supabase
            .from('kursi')
            .select('id, nomor_kursi, status')
            .eq('jadwal_id', String((jData as any).id))
          setSemuaKursi((semua || []) as Kursi[])

          const { data: kap } = await supabase
            .from('kapal')
            .select('layout_kursi')
            .eq('id', kapalId)
            .maybeSingle()
          setLayoutKursi(String((kap as any)?.layout_kursi || ''))

          const segmenInfo = await nomorKursiTerpakai(supabase, {
            kapal_id: kapalId,
            tanggal: String((jData as any).tanggal || ''),
            jam_berangkat: String((jData as any).jam_berangkat || ''),
            rute_asal: String((jData as any).rute_asal || ''),
            rute_tujuan: String((jData as any).rute_tujuan || ''),
          })
          setTerpakaiNomor(segmenInfo.aktif ? Array.from(segmenInfo.nomor) : null)
        }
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

  /**
   * Ganti jenis identitas penumpang (KTP <-> Paspor). Isian identitas
   * dikosongkan karena formatnya berbeda (NIK 16 digit vs paspor 6–9 karakter),
   * jadi angka/huruf lama tidak boleh tertinggal di kolom yang salah aturan.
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

  /**
   * ANAK (> 3 th): bayar penuh dan MENDAPAT ETIKET SENDIRI (kode ANK-), walau
   * namanya diketik di form orang tuanya. Kotak aqua ini khusus untuk nama
   * anak supaya kolom "Nama Lengkap" di atas tetap milik penumpang dewasa.
   */
  const toggleAnak = (idx: number) => {
    const baru = [...penumpangList]
    baru[idx] = {
      ...baru[idx],
      anak: baru[idx].anak.length > 0 ? [] : ['']
    }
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

  /** Tambah blok penumpang DEWASA — maksimal sebanyak kursi yang dipilih. */
  const tambahPenumpang = () => {
    if (penumpangList.length >= kursiList.length) return
    setPenumpangList([
      ...penumpangList,
      { nama: '', nik: '', jenis_identitas: 'ktp', jenis_kelamin: '', balita: [], anak: [] }
    ])
  }

  /** Buang blok penumpang dewasa (minimal 1 blok harus tetap ada). */
  const hapusPenumpang = (idx: number) => {
    if (penumpangList.length <= 1) return
    setPenumpangList(penumpangList.filter((_, i) => i !== idx))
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
      // Identitas: KTP wajib tepat 16 digit angka; paspor 6–9 karakter
      // huruf/angka (untuk penumpang warga negara asing).
      const jenisIdentitas = normalisasiJenisIdentitas(penumpangList[i].jenis_identitas)
      if (!identitasUtuh(jenisIdentitas, penumpangList[i].nik)) {
        const sebutan = jenisIdentitas === 'paspor' ? 'No. Paspor' : 'NIK'
        const aturan = jenisIdentitas === 'paspor' ? 'harus 6–9 karakter huruf/angka' : 'harus 16 digit'
        const satuan = jenisIdentitas === 'paspor' ? 'karakter' : 'digit'
        setErrorForm(
          `${sebutan} penumpang #${i + 1} ${aturan}, sekarang ${bersihkanIdentitas(jenisIdentitas, penumpangList[i].nik).length} ${satuan}. ` +
            `Isian lain tetap tersimpan - perbaiki ${sebutan}-nya lalu tekan tombol lagi.`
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
      // Nama anak (> 3 th) wajib: namanya yang dicetak di etiket ANK- milik anak.
      const anakKosong = penumpangList[i].anak.findIndex((n) => !n.trim())
      if (anakKosong !== -1) {
        const labelAnak = penumpangList[i].anak.length > 1 ? ` ${anakKosong + 1}` : ''
        setErrorForm(`Nama anak${labelAnak} untuk penumpang #${i + 1} wajib diisi.`)
        fokusKolom(`anak-${i}-${anakKosong}`)
        return
      }
    }

    // Jumlah etiket = penumpang DEWASA + ANAK (> 3 th). Bayi (< 3 th) gratis
    // dan menempel di etiket orang tuanya, jadi tidak menambah etiket.
    // Kursi yang dipilih di halaman sebelumnya dipakai penumpang DEWASA; anak
    // (> 3 th) otomatis mendapat kursi di sebelah kursi orang tuanya, jadi
    // kursi tidak boleh lebih banyak dari jumlah etiket — kalau tidak, ada
    // kursi yang dibayar tanpa penumpang.
    const jumlahTiket = penumpangList.reduce((n, p) => n + 1 + p.anak.length, 0)
    if (jumlahTiket < kursiList.length) {
      setErrorForm(
        `Anda memilih ${kursiList.length} kursi, tetapi baru ada ${jumlahTiket} penumpang (dewasa + anak). ` +
          `Tambahkan penumpang dewasa/anak, atau kembali pilih kursi sesuai jumlah penumpang.`
      )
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
      // Urutan penumpang: DEWASA dulu (masing-masing memakai 1 kursi pilihan
      // pembeli), baru ANAK. `induk` = indeks blok orang tuanya di array ini;
      // server memakainya untuk menempelkan kursi sebelah orang tuanya.
      const penumpangDewasa = penumpangList.map((p) => ({
        nama: p.nama,
        nik: p.nik,
        jenis_identitas: p.jenis_identitas,
        jenis_kelamin: p.jenis_kelamin,
        kategori: 'dewasa',
        balita: p.balita
      }))
      const penumpangAnak = penumpangList.reduce<{ nama: string; kategori: string; induk: number }[]>(
        (daftar, p, idx) =>
          daftar.concat(p.anak.map((nama) => ({ nama, kategori: 'anak', induk: idx }))),
        []
      )

      const payload = {
        jadwal_id: jadwalId,
        kursi_ids: kursiList.map((k) => k.id),
        nomor_hp: noHp,
        penumpang: [...penumpangDewasa, ...penumpangAnak]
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

      const urlPembayaran = `/pembayaran?pesanan=${hasil.ids.join(',')}`

      // Kursi anak dipilih SISTEM. Kalau kursi sebelah orang tuanya ternyata
      // sudah terisi orang lain (direbut pembeli lain tepat sebelum disimpan),
      // server memberi kursi terdekat dan mengirim pesan di sini. Tiket tetap
      // terbit; pembeli diberi tahu supaya bisa lapor petugas menukar kursi.
      const pesanPeringatan: string[] = Array.isArray(hasil.peringatan) ? hasil.peringatan : []
      if (pesanPeringatan.length > 0) {
        setPeringatan(pesanPeringatan)
        setUrlLanjut(urlPembayaran)
        setProses(false)
        return
      }

      // replace (bukan push): halaman form digantikan halaman pembayaran di
      // riwayat browser, jadi swipe-back dari e-tiket tidak balik ke form.
      router.replace(urlPembayaran)

    } catch (err: any) {
      console.error('Error saat insert:', err)
      setErrorForm(err?.message ? String(err.message) : 'Gagal memproses pesanan. Coba lagi.')
      setProses(false)
    }
  }

  /**
   * Kursi otomatis untuk SETIAP anak, dihitung dengan aturan yang sama seperti
   * server (lib/kursiAnak.ts): sebelah kiri/kanan kursi orang tuanya; kalau
   * kedua kursi sebelah sudah terisi, dipakai kursi terdekat yang masih kosong.
   * Kunci peta: `${indeksBlokDewasa}-${indeksAnak}`.
   */
  const kursiAnakOtomatis = useMemo(() => {
    const peta = new Map<
      string,
      { nomor: string; bergeser: boolean; nomorSebelah: string; nomorInduk: string }
    >()
    if (semuaKursi.length === 0 || penumpangList.length === 0) return peta

    // Kursi yang tidak boleh dipakai anak: terisi orang lain + kursi dewasa
    // yang sedang dipilih di halaman ini.
    const terpakai = new Set<string>()
    for (const k of semuaKursi) {
      const dipakai = terpakaiNomor
        ? terpakaiNomor.includes(String(k.nomor_kursi))
        : String(k.status || '') !== 'kosong'
      if (dipakai) terpakai.add(String(k.id))
    }
    penumpangList.forEach((_, idx) => {
      const k = kursiList[idx]
      if (k) terpakai.add(String(k.id))
    })

    // Kursi pilihan tambahan (kalau pembeli memilih kursi lebih banyak dari
    // jumlah blok dewasa) dipakai lebih dulu untuk anak — sama seperti server
    // di /api/publik/pesan (kursiAnakDiminta).
    const ekstra = kursiList.slice(penumpangList.length)
    let urutanAnak = 0

    penumpangList.forEach((p, idx) => {
      p.anak.forEach((_, aIdx) => {
        const diminta = ekstra[urutanAnak]
        urutanAnak++

        if (diminta && !terpakai.has(String(diminta.id))) {
          terpakai.add(String(diminta.id))
          peta.set(`${idx}-${aIdx}`, {
            nomor: String(diminta.nomor_kursi),
            bergeser: false,
            nomorSebelah: '',
            nomorInduk: String(kursiList[idx]?.nomor_kursi || ''),
          })
          return
        }

        const hasil = pilihKursiAnak({
          semuaKursi,
          kursiIndukId: kursiList[idx]?.id || kursiList[0]?.id || null,
          terpakai,
          layout: layoutKursi,
        })
        if (hasil.kursi) terpakai.add(String(hasil.kursi.id))
        peta.set(`${idx}-${aIdx}`, {
          nomor: hasil.kursi ? String(hasil.kursi.nomor_kursi) : '',
          bergeser: hasil.sebelahTerisi,
          nomorSebelah: String(hasil.kursiSebelah?.nomor_kursi || ''),
          nomorInduk: hasil.nomorInduk,
        })
      })
    })

    return peta
  }, [semuaKursi, penumpangList, kursiList, layoutKursi, terpakaiNomor])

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

  // Jumlah etiket = penumpang DEWASA + ANAK (> 3 th). Bayi (< 3 th) gratis dan
  // menempel di etiket orang tuanya, jadi tidak menambah etiket.
  const jumlahDewasa = penumpangList.length
  const jumlahAnak = penumpangList.reduce((n, p) => n + p.anak.length, 0)
  const jumlahBalita = penumpangList.reduce((n, p) => n + p.balita.length, 0)
  const jumlahTiket = jumlahDewasa + jumlahAnak

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4 sm:px-6 lg:px-8 flex flex-col items-center">
      <div className="max-w-md w-full space-y-6 bg-white p-8 rounded-xl shadow-md">
        <div className="text-center">
          <h2 className="text-2xl font-bold text-gray-900">Data Penumpang</h2>
          <p className="mt-1 text-sm text-gray-600">
            {jadwal?.rute_asal} &rarr; {jadwal?.rute_tujuan} | Total {jumlahTiket} tiket
            {jumlahBalita > 0 ? ` + ${jumlahBalita} bayi` : ''}
          </p>
          <p className="mt-1 text-[11px] text-gray-500">
            {jumlahDewasa} dewasa{jumlahAnak > 0 ? ` + ${jumlahAnak} anak` : ''} &middot;{' '}
            {kursiList.length} kursi dipilih
            {jumlahAnak > 0 ? ' + kursi anak otomatis' : ''}
          </p>
        </div>

        <form className="space-y-6" onSubmit={handleSubmit}>
          {penumpangList.map((p, idx) => (
            <div key={idx} className="border-t pt-4 first:border-0 first:pt-0">
              <div className="flex justify-between items-center mb-2 gap-2">
                <p className="font-bold text-gray-900">
                  Penumpang #{idx + 1}
                  <span className="text-sm font-normal text-gray-500 ml-2">
                    (Dewasa{kursiList[idx] ? ` &middot; Kursi ${kursiList[idx].nomor_kursi}` : ''})
                  </span>
                </p>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {penumpangList.length > 1 && (
                    <button
                      type="button"
                      onClick={() => hapusPenumpang(idx)}
                      className="text-[10px] sm:text-xs font-bold text-red-600 border border-red-200 bg-white hover:bg-red-50 px-2 py-1 rounded"
                    >
                      Hapus
                    </button>
                  )}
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
                    <label
                      htmlFor={`nama-${idx}`}
                      className="block text-xs font-medium text-gray-700"
                    >Nama Lengkap</label>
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
                  
                  {/* Jenis kelamin DEWASA tepat di bawah Nama Lengkap, sama
                      dengan urutan form offline (petugas & agen): Nama ->
                      Jenis Kelamin -> bawa anak/balita -> NIK. Sebelumnya
                      kolom ini baru muncul setelah pilihan bayi/anak, jadi
                      pembeli online melihat urutan yang berbeda. */}
                  <div>
                    {/* Judul kelompok tombol (bukan <input>), jadi ditulis
                        <span> supaya tidak dilaporkan sebagai label tanpa field. */}
                    <span className="block text-xs font-medium text-gray-700">
                      Jenis Kelamin <span className="text-red-600">*</span>
                    </span>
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
                    {/* Judul kelompok tombol Bayi / Anak, bukan label input. */}
                    <span className="block text-xs font-medium text-gray-700">
                      Apakah bawa anak / balita ?
                    </span>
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

                      {/* ANAK (> 3 th): BAYAR PENUH dan punya ETIKET SENDIRI
                          (kode ANK-). Nama anaknya diisi di kotak aqua di
                          bawah — kolom "Nama Lengkap" di atas tetap milik
                          penumpang dewasa. */}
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
                          <span className="text-[10px] text-gray-600 leading-tight">
                            &gt; 3 th, bayar penuh
                          </span>
                          {p.anak.length > 0 && (
                            <span className="text-[10px] text-aqua-tua leading-tight">
                              {p.anak.length} anak
                            </span>
                          )}
                        </div>
                      </button>
                    </div>
                    <p className="mt-1 text-[10px] leading-snug text-gray-500">
                      Centang <b>Anak</b> kalau ikut membawa anak &gt; 3 th: isi namanya di kotak aqua.
                      Anak &gt; 3 th bayar penuh dan otomatis mendapat kursi di sebelah kursi Anda.
                      Bayi &lt; 3 th gratis, dipangku bersama penumpang ini.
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

                {/* Kotak ANAK (> 3 th): kolom khusus nama anak. Tiap nama di
                    sini dicetak sebagai ETIKET SENDIRI (kode ANK-) setelah
                    pembayaran, seolah tiketnya terpisah dari orang tuanya. */}
                {p.anak.length > 0 && (
                  <div className="bg-aqua-muda border border-aqua rounded-md p-3 mt-2 space-y-2">
                    <p className="text-[11px] font-bold leading-snug text-aqua-tua">
                      Nama Anak (&gt; 3 th) &mdash; kursi otomatis di sebelah kursi Anda
                    </p>
                    {p.anak.map((namaAnak, aIdx) => {
                      const kursiAnak = kursiAnakOtomatis.get(`${idx}-${aIdx}`)
                      return (
                        <div key={aIdx} className="space-y-1">
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              className="block w-full px-3 py-2 border border-aqua rounded-md shadow-sm text-gray-900 focus:ring-aqua-tua focus:border-aqua-tua text-sm"
                              id={`anak-${idx}-${aIdx}`}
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
                                kursi Anda (No.{kursiAnak.nomorInduk}) — Kursi No.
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

                <div>
                  <div className="flex items-end justify-between gap-2">
                    <label
                      htmlFor={`nik-${idx}`}
                      className="block text-xs font-medium text-gray-700"
                    >{p.jenis_identitas === 'paspor' ? 'No. Paspor' : 'NIK (16 digit)'}</label>
                    {/* Pilihan jenis identitas: KTP untuk WNI (NIK 16 digit),
                        Paspor untuk warga negara asing (6–9 huruf/angka).
                        Permintaan pemilik, 29 Des 2026. */}
                    <div className="flex overflow-hidden rounded-md border border-gray-300 text-[10px] font-bold">
                      {(['ktp', 'paspor'] as const).map((jenis) => (
                        <button
                          key={jenis}
                          type="button"
                          onClick={() => gantiJenisIdentitas(idx, jenis)}
                          aria-pressed={p.jenis_identitas === jenis}
                          className={`px-2 py-0.5 ${
                            p.jenis_identitas === jenis
                              ? 'bg-blue-600 text-white'
                              : 'bg-white text-gray-600 hover:bg-gray-50'
                          }`}
                        >
                          {jenis === 'ktp' ? 'KTP' : 'Paspor'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="text"
                    required
                    maxLength={p.jenis_identitas === 'paspor' ? 9 : 16}
                    className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-md shadow-sm text-gray-900 focus:ring-blue-500 focus:border-blue-500 text-sm"
                    id={`nik-${idx}`}
                    inputMode={p.jenis_identitas === 'paspor' ? 'text' : 'numeric'}
                    autoCapitalize={p.jenis_identitas === 'paspor' ? 'characters' : 'off'}
                    value={p.nik}
                    onChange={(e) => updatePenumpang(idx, 'nik', bersihkanIdentitas(p.jenis_identitas, e.target.value))}
                    placeholder={
                      p.jenis_identitas === 'paspor'
                        ? '6–9 huruf/angka, contoh: A1234567'
                        : 'Pastikan 16 digit angka sesuai KTP anda'
                    }
                  />
                  {p.jenis_identitas === 'paspor' && (
                    <p className="mt-1 text-[10px] leading-snug text-gray-500">
                      Warga negara asing: tulis nomor paspor (6–9 karakter huruf/angka, otomatis huruf besar).
                    </p>
                  )}
                </div>
              </div>
            </div>
          ))}

          {/* Penumpang dewasa berikutnya (mis. 2 kursi untuk 2 orang dewasa).
              Jumlah blok tidak bisa melebihi kursi yang dipilih. */}
          {jumlahDewasa < kursiList.length && (
            <button
              type="button"
              onClick={tambahPenumpang}
              className="w-full border border-dashed border-aqua text-aqua-tua bg-white hover:bg-aqua-muda rounded-md py-2 text-xs sm:text-sm font-bold transition-colors"
            >
              + Tambah Penumpang Dewasa ({kursiList.length - jumlahDewasa} kursi belum terisi)
            </button>
          )}

          <div className="border-t pt-4">
            <label htmlFor="hp" className="block text-sm font-medium text-gray-700">Nomor HP (Aktif)</label>
            <input
              type="tel"
              name="no_hp"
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

      {/* Popup kursi anak: kursi sebelah orang tua sudah terisi orang lain.
          Tiket tetap terbit dengan kursi terdekat; pembeli diarahkan lapor
          petugas untuk menukar kursi, lalu lanjut ke pembayaran. */}
      {peringatan.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl shadow-lg p-4 w-full max-w-sm space-y-3">
            {/* Judul popup ikut berkedip: ini satu-satunya notifikasi bahwa
                kursi anak tidak di sebelah orang tuanya. */}
            <p className="peringatan-kedip rounded-md border-2 px-2 py-1.5 text-center text-sm font-extrabold text-red-700">
              Perhatian..!!! Kursi Anak Tidak di Sebelah Anda
            </p>
            {peringatan.map((pesan, i) => (
              <p key={i} className="text-[12px] text-gray-900 leading-snug">
                {pesan}
              </p>
            ))}
            <p className="text-[11px] text-gray-600 leading-snug">
              Pesanan tetap dilanjutkan. Perlihatkan e-tiket ini ke petugas/pramugara untuk menukar
              kursi bila perlu.
            </p>
            <button
              type="button"
              onClick={() => {
                setPeringatan([])
                // Sama seperti di atas: replace supaya form tidak tertinggal
                // di riwayat browser.
                if (urlLanjut) router.replace(urlLanjut)
              }}
              className="w-full bg-green-600 hover:bg-green-700 text-white py-2 rounded-md text-sm font-bold"
            >
              Lanjut ke Pembayaran
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function FormPage() {
  return (
    <Suspense fallback={<LayarMemuat teks="Menyiapkan form penumpang..." />}>
      {/* Tirai penjualan online: tampil saat saklar "Koneksi Penjualan
          Online" dimatikan di Pusat Kendali Lintasair. */}
      <OnlineDitutup />
      <FormContent />
    </Suspense>
  )
}