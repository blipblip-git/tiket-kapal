// app/api/publik/pesan/route.ts
// Pembuatan pesanan ONLINE diproses di server.
// Pengunjung (anon) tidak lagi punya hak INSERT ke tabel pesanan, jadi harga,
// kanal, kode tiket, dan fee ditentukan server (tidak bisa diakali).

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { catatPermintaan, kenaBatasBersama, kunciIp } from '@/lib/rateLimit'
import { asalDiizinkan } from '@/lib/publikGuard'
import { kunciKursi, lepasKunciKursi, lepasKunciKedaluwarsa, nomorKursiTerpakai } from '@/lib/segmen'
import { pilihKursiAnak, pesanKursiAnakBergeser } from '@/lib/kursiAnak'
import { biayaAdminPenyewa } from '@/lib/payment/biayaAdmin'
import { sudahBerangkat } from '@/lib/hariIni'
import { varianNomorHp } from '@/lib/nomorHp'
import { keJudul } from '@/lib/teks'
import { bersihkanIdentitas, identitasTersamar, identitasUtuh, normalisasiJenisIdentitas } from '@/lib/nik'
import { muatSaklarPlatform } from '@/lib/saklarPlatform'

const BATAS = 20
const JENDELA = 10 * 60 * 1000
const MAKS_PENUMPANG = 8

// Batas tiket yang masih `pending` untuk satu nomor HP.
// Kursi online langsung dikunci 15 menit walau belum dibayar; tanpa batas ini
// satu orang bisa memesan berkali-kali dengan nama/NIK apa saja lalu menahan
// hampir semua kursi sampai jadwal berangkat. Hitungan memakai database (bukan
// memori proses) supaya tetap berlaku walau request jatuh ke instance lain.
const BATAS_PENDING_PER_HP = Math.max(1, Number(process.env.BATAS_PENDING_PER_HP) || 10)

type PenumpangMasuk = {
  nama?: unknown
  /** NIK (16 digit) atau nomor paspor, tergantung `jenis_identitas`. */
  nik?: unknown
  /** 'ktp' (bawaan) atau 'paspor' (penumpang warga negara asing). */
  jenis_identitas?: unknown
  jenis_kelamin?: unknown
  /** 'dewasa' (bawaan) atau 'anak' (> 3 th: bayar penuh, kursi & tiket sendiri). */
  kategori?: unknown
  /**
   * Khusus ANAK: indeks blok orang tuanya di array `penumpang` (dewasa dikirim
   * lebih dulu). Dipakai server untuk menempelkan kursi sebelah orang tuanya.
   * Boleh kosong (aplikasi lama) → server memakai kursi dewasa pertama.
   */
  induk?: unknown
  balita?: unknown
}

// Identitas penumpang (NIK 16 digit / nomor paspor 6–9 karakter) disimpan
// TERSAMAR di kolom pesanan.nik dan UTUH di tabel tertutup public.pesanan_nik
// — lihat supabase/nik-aman.sql + supabase/identitas-paspor.sql.

const ALFABET_KODE = 'ABCDEFGHIJKLMNPQRSTUVWXYZ0123456789'

const kodeAcak = (awalan: string) => {
  const buf = new Uint8Array(6)
  crypto.getRandomValues(buf)
  return `${awalan}-${Array.from(buf).map((b) => ALFABET_KODE[b % ALFABET_KODE.length]).join('')}`
}

export async function POST(request: Request) {
  const tolakAsal = asalDiizinkan(request)
  if (tolakAsal) return tolakAsal

  // SAKLAR ONLINE (Pusat Kendali Lintasair). Pemilik boleh memutus penjualan
  // online kapan saja; server adalah penjaga utama, jadi pesanan baru ditolak
  // walau halaman pembeli dilewati (tautan langsung / panggilan API).
  // `true` = selalu baca ulang database, bukan cache, supaya perubahan saklar
  // langsung terasa tanpa menunggu proses server didaur ulang.
  const saklar = await muatSaklarPlatform(true)
  if (!saklar.onlineAktif) {
    return NextResponse.json(
      {
        error:
          'Penjualan tiket online sedang ditutup sementara. Silakan beli tiket di loket pelabuhan atau agen resmi terdekat.',
      },
      { status: 403 }
    )
  }

  const admin = buatClientAdmin()
  if (!admin) return pesanServiceKeyKosong()

  const kunci = kunciIp(request, 'publik-pesan')
  if (await kenaBatasBersama(admin, kunci, BATAS, JENDELA)) {
    return NextResponse.json(
      { error: 'Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.' },
      { status: 429 }
    )
  }

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  const jadwalId = String(body.jadwal_id || '').trim()
  const kursiIds: string[] = Array.isArray(body.kursi_ids) ? body.kursi_ids.map((x: any) => String(x)) : []
  const penumpang: PenumpangMasuk[] = Array.isArray(body.penumpang) ? body.penumpang : []
  const nomorHp = String(body.nomor_hp || '').replace(/\D/g, '')

  if (!/^[0-9a-f-]{36}$/i.test(jadwalId)) {
    return NextResponse.json({ error: 'Jadwal tidak valid.' }, { status: 400 })
  }
  if (kursiIds.length === 0 || penumpang.length === 0) {
    return NextResponse.json(
      { error: 'Pilih minimal 1 kursi dan isi minimal 1 penumpang.' },
      { status: 400 }
    )
  }
  if (kursiIds.length > penumpang.length) {
    return NextResponse.json(
      { error: 'Kursi yang dipilih lebih banyak dari jumlah penumpang.' },
      { status: 400 }
    )
  }
  if (penumpang.length > MAKS_PENUMPANG) {
    return NextResponse.json({ error: `Maksimal ${MAKS_PENUMPANG} penumpang per transaksi.` }, { status: 400 })
  }
  if (nomorHp.length < 8 || nomorHp.length > 20) {
    return NextResponse.json({ error: 'Nomor HP tidak valid.' }, { status: 400 })
  }
  if (new Set(kursiIds).size !== kursiIds.length) {
    return NextResponse.json({ error: 'Kursi yang dipilih tidak boleh dobel.' }, { status: 400 })
  }

  let dataPenumpang: {
    nama: string
    /** Versi TERSAMAR untuk kolom pesanan.nik. */
    nik: string
    /** Versi UTUH (NIK 16 digit / paspor 6–9 karakter) untuk pesanan_nik. */
    nikUtuh: string
    /** 'ktp' (bawaan) atau 'paspor' — penumpang warga negara asing. */
    jenis_identitas: 'ktp' | 'paspor'
    jenis_kelamin: string
    is_anak: boolean
    /** Indeks orang tua (khusus anak) di array ini; undefined = tidak dikirim. */
    induk?: number
    balita: string[]
  }[]
  try {
    dataPenumpang = penumpang.map((p, i) => {
      const nama = String(p?.nama || '').trim()
      // Jenis identitas: 'paspor' hanya kalau dikirim eksplisit. Aplikasi lama
      // yang belum mengirimnya tetap divalidasi sebagai NIK 16 digit.
      const jenisIdentitas = normalisasiJenisIdentitas(p?.jenis_identitas)
      const nik = bersihkanIdentitas(jenisIdentitas, p?.nik)
      const nikSah = Boolean(identitasUtuh(jenisIdentitas, nik))
      const sebutanIdentitas = jenisIdentitas === 'paspor' ? 'No. Paspor' : 'NIK'
      const aturanIdentitas =
        jenisIdentitas === 'paspor' ? 'harus 6–9 karakter huruf/angka' : 'harus 16 digit'
      const jenisKelamin = String(p?.jenis_kelamin || '').trim().toUpperCase()
      const balita = Array.isArray(p?.balita)
        ? (p.balita as unknown[]).map((b) => String(b || '').trim()).filter(Boolean)
        : []
      // Kategori umur. Nilai tak dikenal dianggap DEWASA supaya aplikasi
      // lama/mitra yang belum mengirim `kategori` tetap jalan.
      const isAnak = String(p?.kategori || '').trim().toLowerCase() === 'anak'
      // Indeks orang tua untuk anak (dipakai menempelkan kursi sebelahnya).
      const indukMasuk = Number(p?.induk)
      const induk = isAnak && Number.isInteger(indukMasuk) && indukMasuk >= 0 ? indukMasuk : undefined

      if (nama.length < 2 || nama.length > 100) throw new Error(`Nama penumpang #${i + 1} tidak valid.`)
      if (isAnak) {
        // ANAK (> 3 th) diisi dari form orang tuanya: cukup NAMA. Identitas dan
        // jenis kelamin boleh kosong (anak kecil belum tentu punya KTP), jadi
        // tidak boleh menahan pembelian tiket anak.
        if (nik && !nikSah) throw new Error(`${sebutanIdentitas} anak #${i + 1} ${aturanIdentitas}.`)
        if (jenisKelamin && jenisKelamin !== 'L' && jenisKelamin !== 'P') {
          throw new Error(`Jenis kelamin anak #${i + 1} harus L atau P.`)
        }
      } else {
        if (!nikSah) throw new Error(`${sebutanIdentitas} penumpang #${i + 1} ${aturanIdentitas}.`)
        if (jenisKelamin !== 'L' && jenisKelamin !== 'P') {
          throw new Error(`Jenis kelamin penumpang #${i + 1} wajib dipilih (L/P).`)
        }
      }
      if (balita.length > 4) throw new Error(`Balita penumpang #${i + 1} terlalu banyak.`)

      return {
        nama: keJudul(nama),
        // Identitas kosong (anak) disimpan kosong supaya layar menampilkan "-".
        nik: identitasTersamar(jenisIdentitas, nik) || '',
        nikUtuh: nikSah ? nik : '',
        jenis_identitas: jenisIdentitas,
        jenis_kelamin: jenisKelamin,
        is_anak: isAnak,
        induk: isAnak ? induk : undefined,
        balita,
      }
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 })
  }

  // Bayi dipangku: wajib ada minimal 1 DEWASA yang memangku di transaksi ini.
  // Tanpa aturan ini, penjualan "anak + bayi" bisa lolos tanpa penumpang dewasa.
  const adaDewasa = dataPenumpang.some((p) => !p.is_anak)
  const adaBayi = dataPenumpang.some((p) => p.balita.length > 0)
  if (!adaDewasa) {
    return NextResponse.json(
      {
        error: adaBayi
          ? 'Bayi (< 3 th) harus dipangku minimal 1 penumpang DEWASA. ' +
            'Isi nama & NIK orang tuanya di form penumpang dewasa.'
          : 'Setiap transaksi wajib punya minimal 1 penumpang DEWASA. ' +
            'Nama anak (> 3 th) diisi pada form orang tuanya, bukan sebagai transaksi terpisah.'
      },
      { status: 400 }
    )
  }

  // Kursi dewasa WAJIB cukup: setiap penumpang dewasa memegang 1 kursi yang
  // dipilih sendiri di halaman /kursi. Kursi ANAK tidak dihitung di sini —
  // anak (> 3 th) otomatis mendapat kursi sebelah orang tuanya (lihat
  // lib/kursiAnak.ts), jadi pembeli tidak perlu memilih kursi tambahan.
  const jumlahDewasa = dataPenumpang.filter((p) => !p.is_anak).length
  if (jumlahDewasa > kursiIds.length) {
    return NextResponse.json(
      {
        error:
          `Kursi kurang: ${jumlahDewasa} penumpang dewasa butuh ${jumlahDewasa} kursi, ` +
          `sedangkan kursi yang dipilih ${kursiIds.length}.`
      },
      { status: 400 }
    )
  }
  const indeksDewasa = dataPenumpang.map((p, i) => (p.is_anak ? -1 : i)).filter((i) => i >= 0)
  const indeksAnak = dataPenumpang.map((p, i) => (p.is_anak ? i : -1)).filter((i) => i >= 0)

  try {
    // Batas pesanan pending per nomor HP (anti penguncian kursi).
    // Dicek SEBELUM menyentuh jadwal/kursi supaya permintaan yang melanggar
    // tidak membebani query lain dan tidak pernah sampai mengunci kursi.
    const jumlahTiketBaru = dataPenumpang.reduce((n, p) => n + 1 + p.balita.length, 0)
    const { count: jumlahPending, error: errPending } = await admin
      .from('pesanan')
      .select('id', { count: 'exact', head: true })
      .in('nomor_hp', varianNomorHp(nomorHp))
      .eq('status', 'pending')
      .gt('waktu_expired', new Date().toISOString())

    if (errPending) throw new Error('Gagal memeriksa pesanan yang belum dibayar: ' + errPending.message)

    const pendingSekarang = jumlahPending || 0
    if (pendingSekarang + jumlahTiketBaru > BATAS_PENDING_PER_HP) {
      return NextResponse.json(
        {
          error:
            `Nomor HP ini masih punya ${pendingSekarang} tiket yang belum dibayar. ` +
            `Selesaikan pembayaran atau tunggu 15 menit sampai pesanan kedaluwarsa ` +
            `(maksimal ${BATAS_PENDING_PER_HP} tiket pending per nomor HP).`
        },
        { status: 429 }
      )
    }

    const { data: jadwal, error: errJadwal } = await admin
      .from('jadwal')
      .select('id, harga, tanggal, status, status_jadwal, kapal_id, operator_id, jam_berangkat, rute_asal, rute_tujuan')
      .eq('id', jadwalId)
      .maybeSingle()

    if (errJadwal) throw new Error('Gagal memeriksa jadwal: ' + errJadwal.message)
    if (!jadwal) throw new Error('Jadwal tidak ditemukan.')

    const statusJadwal = String((jadwal as any).status_jadwal || '').toLowerCase()
    const statusUmum = String((jadwal as any).status || '').toLowerCase()
    if (['berangkat', 'batal', 'dibatalkan'].includes(statusJadwal) || ['nonaktif', 'batal'].includes(statusUmum)) {
      throw new Error('Jadwal ini sudah ditutup, silakan pilih jadwal lain.')
    }

    // Keberangkatan yang jamnya sudah lewat tidak boleh dijual, walau status
    // jadwalnya masih 'open' (mis. operator lupa menutup, atau klien memakai
    // id jadwal lama yang disimpan di sistemnya sendiri).
    if (sudahBerangkat(String((jadwal as any).tanggal || ''), String((jadwal as any).jam_berangkat || ''))) {
      throw new Error('Keberangkatan ini sudah lewat, silakan pilih jadwal lain.')
    }

    const { data: kursiData, error: errKursi } = await admin
      .from('kursi')
      .select('id, jadwal_id, status, nomor_kursi')
      .in('id', kursiIds)

    if (errKursi) throw new Error('Gagal memeriksa kursi: ' + errKursi.message)

    const petaKursi = new Map<string, any>()
    for (const k of (kursiData || []) as any[]) petaKursi.set(String(k.id), k)

    // Kursi dewasa = kursi yang dipilih pembeli di halaman /kursi (berurutan
    // sesuai blok form). Kalau pembeli memilih kursi LEBIH BANYAK dari jumlah
    // dewasa, kursi selebihnya dihormati untuk anak — asal masih kosong.
    const kursiDewasa = kursiIds.slice(0, jumlahDewasa)
    const kursiAnakDiminta = kursiIds.slice(jumlahDewasa)
    if (kursiDewasa.some((id) => !petaKursi.has(String(id)))) {
      throw new Error('Sebagian kursi tidak ditemukan.')
    }

    // Ketersediaan dicek PER POTONGAN JALAN. Kalau tabel kursi_pakai aktif,
    // kursi yang dipakai penumpang rute lain pada keberangkatan yang sama tetap
    // boleh dijual asal intervalnya tidak beririsan. Constraint DB jadi penjaga akhir.
    //
    // PENTING — bersihkan kunci kedaluwarsa SEBELUM memeriksa ketersediaan.
    // Dulu urutannya terbalik (pembersihan baru di bawah, sebelum kunciKursi):
    // pembeli yang memilih kursi bekas pesanan kedaluwarsa ditolak "sudah
    // terisi" lebih dulu, sehingga pembersihan tidak pernah tercapai dan kursi
    // itu terkunci terus sampai cron harian 01:30 WITA.
    const segmenJadwal = {
      kapal_id: String((jadwal as any).kapal_id || ''),
      tanggal: String((jadwal as any).tanggal || ''),
      jam_berangkat: String((jadwal as any).jam_berangkat || ''),
      rute_asal: String((jadwal as any).rute_asal || ''),
      rute_tujuan: String((jadwal as any).rute_tujuan || ''),
    }
    await lepasKunciKedaluwarsa(admin)
    const segmen = await nomorKursiTerpakai(admin, segmenJadwal)

    for (const id of kursiDewasa) {
      const k = petaKursi.get(String(id)) as any
      if (k.jadwal_id !== jadwalId) throw new Error('Kursi bukan milik jadwal ini.')
      const nomor = String(k.nomor_kursi ?? '')
      const terpakai = segmen.aktif ? segmen.nomor.has(nomor) : Boolean(k.status && k.status !== 'kosong')
      if (terpakai) throw new Error(`Kursi ${nomor} sudah terisi, silakan pilih kursi lain.`)
    }

    // ---- KURSI OTOMATIS UNTUK ANAK (> 3 th) ----
    // Anak membayar penuh, jadi WAJIB punya kursi sendiri. Kursinya dipilih
    // sistem: sebelah kursi orang tuanya (logika di lib/kursiAnak.ts). Seluruh
    // kursi jadwal dibaca sekali supaya tahu kursi mana yang masih kosong.
    const nomorKursiDari = new Map<string, string>()
    for (const k of (kursiData || []) as any[]) nomorKursiDari.set(String(k.id), String(k.nomor_kursi ?? ''))

    let semuaKursiJadwal: { id: string; nomor_kursi: string; status: string | null }[] = []
    let layoutKursi = ''
    if (indeksAnak.length > 0) {
      const { data: semua, error: errSemua } = await admin
        .from('kursi')
        .select('id, nomor_kursi, status')
        .eq('jadwal_id', jadwalId)
      if (errSemua) throw new Error('Gagal memeriksa kursi jadwal: ' + errSemua.message)
      semuaKursiJadwal = (semua || []) as any
      if (semuaKursiJadwal.length === 0) {
        throw new Error('Kursi jadwal ini belum disiapkan. Muat ulang halaman kursi.')
      }
      for (const k of semuaKursiJadwal) nomorKursiDari.set(String(k.id), String(k.nomor_kursi ?? ''))

      const { data: kap } = await admin
        .from('kapal')
        .select('layout_kursi')
        .eq('id', String((jadwal as any).kapal_id || ''))
        .maybeSingle()
      layoutKursi = String((kap as any)?.layout_kursi || '')
    }

    /** Pesan popup untuk pembeli (kursi anak bergeser & perlu lapor petugas). */
    const daftarPeringatan: string[] = []

    /**
     * Susun kursi semua penumpang: DEWASA memakai kursi pilihannya, ANAK memakai
     * kursi pilihan pembeli (kalau ada & masih kosong) atau kursi sebelah kursi
     * orang tuanya. Pesan yang perlu disampaikan ke pembeli dikumpulkan di
     * `daftarPeringatan` supaya bisa dikirim sebagai popup setelah tiket terbit.
     */
    const susunKursi = (segmenAktif: typeof segmen) => {
      daftarPeringatan.length = 0
      const peta = new Map<number, string>()
      indeksDewasa.forEach((idx, urutan) => peta.set(idx, String(kursiDewasa[urutan])))

      // Kursi yang tidak boleh dipakai anak: terisi orang lain + kursi dewasa
      // yang baru saja dipilih di transaksi ini.
      const terpakai = new Set<string>()
      for (const k of semuaKursiJadwal) {
        const nomor = String(k.nomor_kursi ?? '')
        const dipakai = segmenAktif.aktif
          ? segmenAktif.nomor.has(nomor)
          : Boolean(k.status && k.status !== 'kosong')
        if (dipakai) terpakai.add(String(k.id))
      }
      for (const id of kursiDewasa) terpakai.add(String(id))

      indeksAnak.forEach((idxAnak, urutan) => {
        const anak = dataPenumpang[idxAnak]
        const diminta = kursiAnakDiminta[urutan]
        if (diminta && petaKursi.has(String(diminta)) && !terpakai.has(String(diminta))) {
          peta.set(idxAnak, String(diminta))
          terpakai.add(String(diminta))
          return
        }

        // Kursi orang tua: `induk` yang dikirim form. Aplikasi lama belum
        // mengirimnya, jadi dipakai kursi dewasa pertama.
        const kandidatInduk = anak.induk !== undefined ? dataPenumpang[anak.induk] : undefined
        const indukIdx = kandidatInduk && !kandidatInduk.is_anak ? Number(anak.induk) : indeksDewasa[0]
        const kursiInduk = peta.get(indukIdx) || String(kursiDewasa[0])

        const hasil = pilihKursiAnak({
          semuaKursi: semuaKursiJadwal,
          kursiIndukId: kursiInduk,
          terpakai,
          layout: layoutKursi,
        })

        if (!hasil.kursi) {
          throw new Error(
            `Kursi penuh: tidak ada kursi tersisa untuk anak "${anak.nama}". ` +
              `Pilih jadwal lain atau kurangi penumpang.`
          )
        }

        const nomorDiberi = String(hasil.kursi.nomor_kursi ?? '')
        const nomorDiminta = diminta ? String(nomorKursiDari.get(String(diminta)) || '') : ''
        if (nomorDiminta && nomorDiminta !== nomorDiberi) {
          daftarPeringatan.push(
            `Kursi No.${nomorDiminta} untuk anak Anda ${anak.nama} sudah terisi. ` +
              `Sistem memberi Kursi No.${nomorDiberi}. Silakan lapor petugas untuk menukar kursi.`
          )
        } else if (hasil.sebelahTerisi) {
          daftarPeringatan.push(
            pesanKursiAnakBergeser({
              nama: anak.nama,
              nomorDiberi,
              nomorInduk: hasil.nomorInduk,
              nomorSebelah: String(hasil.kursiSebelah?.nomor_kursi ?? ''),
            })
          )
        }

        peta.set(idxAnak, String(hasil.kursi.id))
        terpakai.add(String(hasil.kursi.id))
      })

      return peta
    }

    // Fee ONLINE diambil dari server: biaya admin penyewa pemilik jadwal kalau
    // sudah diatur, kalau belum pakai tarif global fee_online (bukan fee_offline)
    // supaya pemilik tidak kena 3.000 + 5.000. Lihat lib/payment/biayaAdmin.ts.
    const adminFee = await biayaAdminPenyewa(admin, String((jadwal as any).operator_id || '') || null)
    const feePlatform = adminFee.biaya

    const { error: errFee } = await admin.from('pesanan').select('fee_platform').limit(1)
    const adaKolomFee = !errFee

    // Penanda ANAK (> 3 th) — lihat supabase/kategori-penumpang.sql.
    // Kalau SQL itu belum dijalankan di database, pesanan TETAP bisa masuk
    // (kolomnya tidak dikirim); kode tiket ANK- masih membedakan anak di
    // e-tiket & laporan karena lib/publikPesanan.ts membaca awalan kode.
    const { error: errKolomAnak } = await admin.from('pesanan').select('is_anak').limit(1)
    const adaKolomAnak = !errKolomAnak

    const grupId = crypto.randomUUID()
    const sekarang = new Date()
    const waktuExpired = new Date(sekarang.getTime() + 15 * 60 * 1000).toISOString()

    /**
     * Bangun baris `pesanan` + daftar kunci kursi untuk satu susunan kursi.
     * Dibuat sebagai fungsi supaya bisa diulang: kalau kursi anak yang dipilih
     * otomatis ternyata direbut pembeli lain tepat saat mengunci, kursi anak
     * digeser ke kursi kosong berikutnya lalu barisnya dibangun ulang.
     */
    const bangunBaris = (petaKursiPenumpang: Map<number, string>) => {
      const rows: any[] = []
      const daftarKunci: { nomor_kursi: string; pesanan_id: string }[] = []
      // Identitas utuh disimpan terpisah di tabel tertutup setelah pesanan tersimpan.
      const daftarNik: { pesanan_id: string; nik: string; jenis: 'ktp' | 'paspor' }[] = []

      dataPenumpang.forEach((p, idx) => {
        const kursiId = petaKursiPenumpang.get(idx) || null
        const indukId = crypto.randomUUID()

        if (p.nikUtuh) daftarNik.push({ pesanan_id: indukId, nik: p.nikUtuh, jenis: p.jenis_identitas })

        rows.push({
          id: indukId,
          jadwal_id: jadwalId,
          kursi_id: kursiId,
          nama_penumpang: p.nama,
          nik: p.nik || null,
          jenis_identitas: p.jenis_identitas,
          jenis_kelamin: p.jenis_kelamin || null,
          nomor_hp: nomorHp,
          kanal: 'online',
          status: 'pending',
          kode_tiket: kodeAcak(p.is_anak ? 'ANK' : 'TKT'),
          grup_transaksi_id: grupId,
          waktu_pesan: sekarang.toISOString(),
          waktu_expired: waktuExpired,
          is_balita: false,
          ...(adaKolomAnak ? { is_anak: p.is_anak } : {}),
          induk_id: null,
          ...(adaKolomFee ? { fee_agen: 0, fee_platform: feePlatform } : {})
        })

        // Kursi dikunci kalau penumpang ini memang mendapat kursi.
        const nomorKursi = kursiId ? nomorKursiDari.get(String(kursiId)) || '' : ''
        if (kursiId && nomorKursi) {
          daftarKunci.push({ nomor_kursi: nomorKursi, pesanan_id: indukId })
        }

        p.balita.forEach((namaBalita, bIdx) => {
          rows.push({
            id: crypto.randomUUID(),
            jadwal_id: jadwalId,
            kursi_id: null,
            nama_penumpang: keJudul(namaBalita),
            nik: null,
            jenis_kelamin: null,
            nomor_hp: nomorHp,
            kanal: 'online',
            status: 'pending',
            kode_tiket: `${kodeAcak('BALITA')}-B${bIdx}`,
            grup_transaksi_id: grupId,
            waktu_pesan: sekarang.toISOString(),
            waktu_expired: waktuExpired,
            is_balita: true,
            // is_anak WAJIB ikut dikirim: kolomnya NOT NULL, dan insert batch
            // PostgREST memakai gabungan kolom semua baris — baris yang tidak
            // menyebut kolom ini akan diisi NULL lalu ditolak constraint.
            ...(adaKolomAnak ? { is_anak: false } : {}),
            induk_id: indukId,
            ...(adaKolomFee ? { fee_agen: 0, fee_platform: feePlatform } : {})
          })
        })
      })

      return { rows, daftarKunci, daftarNik }
    }

    // Kunci kursi per potongan jalan SEBELUM pesanan disimpan.
    // Online: kursi langsung terkunci walau belum dibayar (expired → dilepas otomatis).
    let susunan = bangunBaris(susunKursi(segmen))
    let hasilKunci = await kunciKursi(admin, {
      jadwal: segmenJadwal,
      kanal: 'online',
      daftar: susunan.daftarKunci,
    })

    // Kursi anak dipilih sistem, jadi bisa saja kursi itu direbut pembeli lain di
    // sela pengecekan dan penguncian. Ambil kondisi terbaru lalu coba sekali lagi;
    // kursi DEWASA tetap divalidasi ketat di atas sehingga tidak ikut bergeser.
    if (!hasilKunci.ok && indeksAnak.length > 0) {
      susunan = bangunBaris(susunKursi(await nomorKursiTerpakai(admin, segmenJadwal)))
      hasilKunci = await kunciKursi(admin, {
        jadwal: segmenJadwal,
        kanal: 'online',
        daftar: susunan.daftarKunci,
      })
    }

    if (!hasilKunci.ok) {
      return NextResponse.json({ error: hasilKunci.pesan }, { status: 409 })
    }

    const { data: inserted, error: errInsert } = await admin.from('pesanan').insert(susunan.rows).select('id')
    if (errInsert) {
      await lepasKunciKursi(admin, susunan.daftarKunci.map((d) => d.pesanan_id))
      throw new Error('Gagal menyimpan pesanan: ' + errInsert.message)
    }

    // NIK utuh -> tabel tertutup (hanya service role yang bisa membacanya).
    // Gagal di sini TIDAK membatalkan pesanan: NIK tersamar tetap tersimpan.
    if (susunan.daftarNik.length > 0) {
      const { error: errNik } = await admin.from('pesanan_nik').insert(susunan.daftarNik)
      if (errNik) console.error('Gagal simpan NIK utuh:', errNik.message)
    }

    catatPermintaan(kunci, JENDELA)

    return NextResponse.json({
      success: true,
      grup_transaksi_id: grupId,
      ids: (inserted || []).map((x: any) => x.id),
      // Pesan untuk popup pembeli, mis. kursi sebelah orang tua sudah terisi
      // sehingga anak dapat kursi terdekat & perlu lapor petugas.
      peringatan: daftarPeringatan
    })
  } catch (err: any) {
    if (/tidak valid|harus 16 digit|harus 6–9 karakter|tidak cocok|tidak ditemukan|sudah terisi|sudah ditutup|bukan milik|terlalu banyak|dobel|kursi penuh/i.test(err?.message || '')) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    console.error('API publik pesan:', err)
    return NextResponse.json(
      { error: err?.message || 'Terjadi kesalahan saat memproses pesanan.' },
      { status: 500 }
    )
  }
}

