// app/api/publik/pesan/route.ts
// Pembuatan pesanan ONLINE diproses di server.
// Pengunjung (anon) tidak lagi punya hak INSERT ke tabel pesanan, jadi harga,
// kanal, kode tiket, dan fee ditentukan server (tidak bisa diakali).

import { NextResponse } from 'next/server'
import { buatClientAdmin, pesanServiceKeyKosong } from '@/lib/serverAuth'
import { catatPermintaan, kenaBatasBersama, kunciIp } from '@/lib/rateLimit'
import { asalDiizinkan } from '@/lib/publikGuard'
import { kunciKursi, lepasKunciKursi, lepasKunciKedaluwarsa, nomorKursiTerpakai } from '@/lib/segmen'
import { biayaAdminPenyewa } from '@/lib/payment/biayaAdmin'
import { sudahBerangkat } from '@/lib/hariIni'
import { varianNomorHp } from '@/lib/nomorHp'
import { keJudul } from '@/lib/teks'
import { maskNikLayar } from '@/lib/nik'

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
  nik?: unknown
  jenis_kelamin?: unknown
  /** 'dewasa' (bawaan) atau 'anak' (> 3 th: bayar penuh, kursi & tiket sendiri). */
  kategori?: unknown
  balita?: unknown
}

// NIK disimpan TERSAMAR di kolom pesanan.nik (4 depan & 4 belakang) dan UTUH
// (16 digit) di tabel tertutup public.pesanan_nik — lihat supabase/nik-aman.sql.

const ALFABET_KODE = 'ABCDEFGHIJKLMNPQRSTUVWXYZ0123456789'

const kodeAcak = (awalan: string) => {
  const buf = new Uint8Array(6)
  crypto.getRandomValues(buf)
  return `${awalan}-${Array.from(buf).map((b) => ALFABET_KODE[b % ALFABET_KODE.length]).join('')}`
}

export async function POST(request: Request) {
  const tolakAsal = asalDiizinkan(request)
  if (tolakAsal) return tolakAsal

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
  if (kursiIds.length === 0 || penumpang.length === 0 || penumpang.length < kursiIds.length) {
    return NextResponse.json(
      {
        error:
          'Jumlah kursi dan penumpang tidak cocok: kursi tidak boleh lebih banyak dari penumpang.'
      },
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
    nik: string
    nikUtuh: string
    jenis_kelamin: string
    is_anak: boolean
    balita: string[]
  }[]
  try {
    dataPenumpang = penumpang.map((p, i) => {
      const nama = String(p?.nama || '').trim()
      const nik = String(p?.nik || '').replace(/\D/g, '')
      const jenisKelamin = String(p?.jenis_kelamin || '').trim().toUpperCase()
      const balita = Array.isArray(p?.balita)
        ? (p.balita as unknown[]).map((b) => String(b || '').trim()).filter(Boolean)
        : []
      // Kategori umur. Nilai tak dikenal dianggap DEWASA supaya aplikasi
      // lama/mitra yang belum mengirim `kategori` tetap jalan.
      const isAnak = String(p?.kategori || '').trim().toLowerCase() === 'anak'

      if (nama.length < 2 || nama.length > 100) throw new Error(`Nama penumpang #${i + 1} tidak valid.`)
      if (isAnak) {
        // ANAK (> 3 th) diisi dari form orang tuanya: cukup NAMA. NIK dan
        // jenis kelamin boleh kosong (anak kecil belum tentu punya KTP), jadi
        // tidak boleh menahan pembelian tiket anak.
        if (nik && nik.length !== 16) throw new Error(`NIK anak #${i + 1} harus 16 digit.`)
        if (jenisKelamin && jenisKelamin !== 'L' && jenisKelamin !== 'P') {
          throw new Error(`Jenis kelamin anak #${i + 1} harus L atau P.`)
        }
      } else {
        if (nik.length !== 16) throw new Error(`NIK penumpang #${i + 1} harus 16 digit.`)
        if (jenisKelamin !== 'L' && jenisKelamin !== 'P') {
          throw new Error(`Jenis kelamin penumpang #${i + 1} wajib dipilih (L/P).`)
        }
      }
      if (balita.length > 4) throw new Error(`Balita penumpang #${i + 1} terlalu banyak.`)

      return {
        nama: keJudul(nama),
        // NIK kosong (anak) disimpan null supaya layar menampilkan "-".
        nik: nik.length === 16 ? maskNikLayar(nik) : '',
        nikUtuh: nik,
        jenis_kelamin: jenisKelamin,
        is_anak: isAnak,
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

  // Pasangkan kursi ke penumpang: SEMUA DEWASA lebih dulu (tiap dewasa wajib
  // dapat kursi), baru ANAK. Anak yang jumlahnya melebihi kursi yang dipilih
  // tetap dibuatkan etiket (kursi_id null), karena di form orang tuanya anak
  // memang dicatat sebagai tiket tersendiri.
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
  const urutanKursi = [
    ...dataPenumpang.map((p, i) => (p.is_anak ? -1 : i)).filter((i) => i >= 0),
    ...dataPenumpang.map((p, i) => (p.is_anak ? i : -1)).filter((i) => i >= 0),
  ]
  const kursiPerPenumpang = new Map<number, string>()
  urutanKursi.forEach((idxPenumpang, urutan) => {
    const id = kursiIds[urutan]
    if (id) kursiPerPenumpang.set(idxPenumpang, id)
  })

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
    if (!kursiData || kursiData.length !== kursiIds.length) throw new Error('Sebagian kursi tidak ditemukan.')

    // Ketersediaan dicek PER POTONGAN JALAN. Kalau tabel kursi_pakai aktif,
    // kursi yang dipakai penumpang rute lain pada keberangkatan yang sama tetap
    // boleh dijual asal intervalnya tidak beririsan. Constraint DB jadi penjaga akhir.
    const segmen = await nomorKursiTerpakai(admin, {
      kapal_id: String((jadwal as any).kapal_id || ''),
      tanggal: String((jadwal as any).tanggal || ''),
      jam_berangkat: String((jadwal as any).jam_berangkat || ''),
      rute_asal: String((jadwal as any).rute_asal || ''),
      rute_tujuan: String((jadwal as any).rute_tujuan || ''),
    })

    for (const k of kursiData as any[]) {
      if (k.jadwal_id !== jadwalId) throw new Error('Kursi bukan milik jadwal ini.')
      const nomor = String(k.nomor_kursi ?? '')
      const terpakai = segmen.aktif ? segmen.nomor.has(nomor) : Boolean(k.status && k.status !== 'kosong')
      if (terpakai) throw new Error('Kursi sudah terisi, silakan pilih kursi lain.')
    }

    // Nomor kursi (1..N) untuk penguncian per potongan jalan.
    const nomorKursiDari = new Map<string, string>()
    for (const k of kursiData as any[]) nomorKursiDari.set(String(k.id), String(k.nomor_kursi ?? ''))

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
    const rows: any[] = []
    const daftarKunci: { nomor_kursi: string; pesanan_id: string }[] = []
    // NIK utuh disimpan terpisah di tabel tertutup setelah pesanan tersimpan.
    const daftarNik: { pesanan_id: string; nik: string }[] = []

    dataPenumpang.forEach((p, idx) => {
      // null = tidak dapat kursi (anak yang melebihi kursi yang dipilih).
      const kursiId = kursiPerPenumpang.get(idx) || null
      const indukId = crypto.randomUUID()

      if (p.nikUtuh) daftarNik.push({ pesanan_id: indukId, nik: p.nikUtuh })

      rows.push({
        id: indukId,
        jadwal_id: jadwalId,
        kursi_id: kursiId,
        nama_penumpang: p.nama,
        nik: p.nik || null,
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

      // Kursi hanya dikunci kalau penumpang ini memang mendapat kursi.
      const nomorKursi = kursiId ? nomorKursiDari.get(String(kursiId)) || '' : ''
      if (kursiId && nomorKursi) {
        daftarKunci.push({
          nomor_kursi: nomorKursi,
          pesanan_id: indukId,
        })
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

    // Kunci kursi per potongan jalan SEBELUM pesanan disimpan.
    // Online: kursi langsung terkunci walau belum dibayar (expired → dilepas otomatis).
    await lepasKunciKedaluwarsa(admin)
    const hasilKunci = await kunciKursi(admin, {
      jadwal: {
        kapal_id: String((jadwal as any).kapal_id || ''),
        tanggal: String((jadwal as any).tanggal || ''),
        jam_berangkat: String((jadwal as any).jam_berangkat || ''),
        rute_asal: String((jadwal as any).rute_asal || ''),
        rute_tujuan: String((jadwal as any).rute_tujuan || ''),
      },
      kanal: 'online',
      daftar: daftarKunci,
    })

    if (!hasilKunci.ok) {
      return NextResponse.json({ error: hasilKunci.pesan }, { status: 409 })
    }

    const { data: inserted, error: errInsert } = await admin.from('pesanan').insert(rows).select('id')
    if (errInsert) {
      await lepasKunciKursi(admin, daftarKunci.map((d) => d.pesanan_id))
      throw new Error('Gagal menyimpan pesanan: ' + errInsert.message)
    }

    // NIK utuh -> tabel tertutup (hanya service role yang bisa membacanya).
    // Gagal di sini TIDAK membatalkan pesanan: NIK tersamar tetap tersimpan.
    if (daftarNik.length > 0) {
      const { error: errNik } = await admin.from('pesanan_nik').insert(daftarNik)
      if (errNik) console.error('Gagal simpan NIK utuh:', errNik.message)
    }

    catatPermintaan(kunci, JENDELA)

    return NextResponse.json({
      success: true,
      grup_transaksi_id: grupId,
      ids: (inserted || []).map((x: any) => x.id)
    })
  } catch (err: any) {
    if (/tidak valid|harus 16 digit|tidak cocok|tidak ditemukan|sudah terisi|sudah ditutup|bukan milik|terlalu banyak|dobel/i.test(err?.message || '')) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    console.error('API publik pesan:', err)
    return NextResponse.json(
      { error: err?.message || 'Terjadi kesalahan saat memproses pesanan.' },
      { status: 500 }
    )
  }
}

