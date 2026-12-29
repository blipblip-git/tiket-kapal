// app/api/integrasi/pesan/route.ts
// API integrasi tenant: membuat pesanan tiket dari sistem milik tenant sendiri
// (website/POS tenant). Wajib header x-api-key; jadwal harus milik tenant itu.
//
// Body:
// {
//   "jadwal_id": "uuid",
//   "kursi_ids": ["uuid", ...],
//   "penumpang": [{ "nama": "...", "nik": "16 digit atau nomor paspor",
//                   "jenis_identitas": "ktp|paspor (opsional, bawaan ktp)",
//                   "jenis_kelamin": "L|P (opsional)",
//                   "kategori": "dewasa|anak (opsional)", "balita": ["nama"] }],
//   "nomor_hp": "08...",
//   "sudah_dibayar": true|false   // true kalau tenant sudah menerima uang
// }
//
// Aturan tetap dipegang platform: harga dari database (bukan dari tenant),
// kanal 'online' (kena fee platform), identitas disamarkan, tiket belum bayar
// kedaluwarsa 15 menit.
//
// Identitas penumpang (permintaan pemilik, 29 Des 2026):
//   - jenis_identitas 'ktp'    -> NIK, WAJIB tepat 16 digit angka (aturan lama);
//   - jenis_identitas 'paspor' -> nomor paspor 6–9 karakter huruf/angka
//                                 (ICAO Doc 9303), untuk warga negara asing.
// Klien lama yang tidak mengirim `jenis_identitas` tetap divalidasi sebagai NIK.

import { NextResponse } from 'next/server'
import { wajibApiKey, catatIntegrasi, jadwalMilikTenant } from '@/lib/integrasiAuth'
import { sudahBerangkat } from '@/lib/hariIni'
import { kunciKursi, lepasKunciKursi, lepasKunciKedaluwarsa, nomorKursiTerpakai } from '@/lib/segmen'
import { keJudul } from '@/lib/teks'
import { bersihkanIdentitas, identitasTersamar, identitasUtuh, normalisasiJenisIdentitas } from '@/lib/nik'

const MAKS_PENUMPANG = 8


// Identitas: kolom `pesanan.nik` menyimpan versi TERSAMAR, versi UTUH (NIK 16
// digit / nomor paspor) disimpan di tabel tertutup public.pesanan_nik.

const ALFABET_KODE = 'ABCDEFGHIJKLMNPQRSTUVWXYZ0123456789'

const kodeAcak = (awalan: string) => {
  const buf = new Uint8Array(6)
  crypto.getRandomValues(buf)
  return `${awalan}-${Array.from(buf).map((b) => ALFABET_KODE[b % ALFABET_KODE.length]).join('')}`
}

export async function POST(request: Request) {
  const auth = await wajibApiKey(request, 'integrasi-pesan', 40)
  if (!auth.ok) return auth.response

  const { admin, klien } = auth

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  const jadwalId = String(body.jadwal_id || '').trim()
  const kursiIds: string[] = Array.isArray(body.kursi_ids) ? body.kursi_ids.map((x: any) => String(x)) : []
  const penumpang: any[] = Array.isArray(body.penumpang) ? body.penumpang : []
  const nomorHp = String(body.nomor_hp || '').replace(/\D/g, '')
  const sudahDibayar = body.sudah_dibayar === true

  if (!/^[0-9a-f-]{36}$/i.test(jadwalId)) {
    return NextResponse.json({ error: 'Jadwal tidak valid.' }, { status: 400 })
  }
  if (kursiIds.length === 0 || kursiIds.length !== penumpang.length) {
    return NextResponse.json({ error: 'Jumlah kursi dan penumpang tidak cocok.' }, { status: 400 })
  }
  if (penumpang.length > MAKS_PENUMPANG) {
    return NextResponse.json({ error: `Maksimal ${MAKS_PENUMPANG} penumpang per transaksi.` }, { status: 400 })
  }
  if (new Set(kursiIds).size !== kursiIds.length) {
    return NextResponse.json({ error: 'Kursi yang dipilih tidak boleh dobel.' }, { status: 400 })
  }
  if (nomorHp.length < 8 || nomorHp.length > 20) {
    return NextResponse.json({ error: 'Nomor HP tidak valid.' }, { status: 400 })
  }

  let dataPenumpang: {
    nama: string
    /** Versi TERSAMAR untuk kolom pesanan.nik. */
    nik: string
    /** Versi UTUH (NIK 16 digit / paspor 6–9 karakter) untuk pesanan_nik. */
    nikUtuh: string
    jenis_identitas: 'ktp' | 'paspor'
    jenis_kelamin: string | null
    is_anak: boolean
    balita: string[]
  }[]
  try {
    dataPenumpang = penumpang.map((p, i) => {
      const nama = String(p?.nama || '').trim()
      // 'paspor' hanya kalau dikirim eksplisit; klien lama tetap NIK 16 digit.
      const jenisIdentitas = normalisasiJenisIdentitas(p?.jenis_identitas)
      const nik = bersihkanIdentitas(jenisIdentitas, p?.nik)
      const jenisKelamin = String(p?.jenis_kelamin || '').trim().toUpperCase()
      const balita = Array.isArray(p?.balita)
        ? (p.balita as unknown[]).map((b) => String(b || '').trim()).filter(Boolean)
        : []
      // 'kategori' opsional (kompatibel dengan klien lama): 'anak' = > 3 th,
      // bayar penuh 1 tiket dan dapat kode tiket ANK- sendiri.
      const isAnak = String(p?.kategori || '').trim().toLowerCase() === 'anak'

      if (nama.length < 2 || nama.length > 100) throw new Error(`Nama penumpang #${i + 1} tidak valid.`)
      if (!identitasUtuh(jenisIdentitas, nik)) {
        throw new Error(
          jenisIdentitas === 'paspor'
            ? `No. Paspor penumpang #${i + 1} harus 6–9 karakter huruf/angka.`
            : `NIK penumpang #${i + 1} harus 16 digit.`
        )
      }
      if (jenisKelamin && jenisKelamin !== 'L' && jenisKelamin !== 'P') {
        throw new Error(`Jenis kelamin penumpang #${i + 1} harus L atau P.`)
      }
      if (balita.length > 4) throw new Error(`Balita penumpang #${i + 1} terlalu banyak.`)

      return {
        nama: keJudul(nama),
        nik: identitasTersamar(jenisIdentitas, nik) || '',
        nikUtuh: nik,
        jenis_identitas: jenisIdentitas,
        jenis_kelamin: jenisKelamin || null,
        is_anak: isAnak,
        balita,
      }
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 400 })
  }

  // Bayi dipangku harus ada penumpang DEWASA yang memangku.
  if (!dataPenumpang.some((p) => !p.is_anak)) {
    return NextResponse.json(
      {
        error:
          'Setiap transaksi wajib punya minimal 1 penumpang DEWASA. ' +
          'Anak (> 3 th) harus 1 kursi sendiri.'
      },
      { status: 400 }
    )
  }

  try {
    const { jadwal, error: errJadwal } = await jadwalMilikTenant(admin, jadwalId, klien.operator_id)
    if (!jadwal) return NextResponse.json({ error: errJadwal || 'Jadwal tidak ditemukan.' }, { status: 404 })

    const statusJadwal = String(jadwal.status_jadwal || '').toLowerCase()
    const statusUmum = String(jadwal.status || '').toLowerCase()
    if (['berangkat', 'batal', 'dibatalkan'].includes(statusJadwal) || ['nonaktif', 'batal'].includes(statusUmum)) {
      return NextResponse.json({ error: 'Jadwal ini sudah ditutup.' }, { status: 400 })
    }

    // Keberangkatan yang jamnya sudah lewat tidak boleh dijual, walau status
    // jadwalnya masih 'open' (klien bisa menyimpan jadwal_id lama).
    if (sudahBerangkat(String(jadwal.tanggal || ''), String(jadwal.jam_berangkat || ''))) {
      return NextResponse.json({ error: 'Keberangkatan ini sudah lewat.' }, { status: 400 })
    }

    const { data: kursiData, error: errKursi } = await admin
      .from('kursi')
      .select('id, jadwal_id, status, nomor_kursi')
      .in('id', kursiIds)

    if (errKursi) throw new Error('Gagal memeriksa kursi: ' + errKursi.message)
    if (!kursiData || kursiData.length !== kursiIds.length) {
      return NextResponse.json({ error: 'Sebagian kursi tidak ditemukan.' }, { status: 400 })
    }

    // Ketersediaan dicek PER POTONGAN JALAN (transit): kursi yang dipakai rute
    // lain pada keberangkatan sama boleh dijual kalau intervalnya tidak beririsan.
    const segmen = await nomorKursiTerpakai(admin, {
      kapal_id: String(jadwal.kapal_id || ''),
      tanggal: String(jadwal.tanggal || ''),
      jam_berangkat: String(jadwal.jam_berangkat || ''),
      rute_asal: String(jadwal.rute_asal || ''),
      rute_tujuan: String(jadwal.rute_tujuan || '')
    })

    for (const k of kursiData as any[]) {
      if (k.jadwal_id !== jadwalId) {
        return NextResponse.json({ error: 'Kursi bukan milik jadwal ini.' }, { status: 400 })
      }
      const nomor = String(k.nomor_kursi ?? '')
      const terpakai = segmen.aktif ? segmen.nomor.has(nomor) : Boolean(k.status && k.status !== 'kosong')
      if (terpakai) {
        return NextResponse.json({ error: 'Ada kursi yang sudah terisi. Muat ulang daftar kursi.' }, { status: 409 })
      }
    }

    const harga = Math.max(0, Math.round(Number(jadwal.harga || 0)))
    const sekarang = new Date()
    const waktuExpired = new Date(sekarang.getTime() + 15 * 60 * 1000).toISOString()
    const grupId = crypto.randomUUID()
    // Nomor kursi untuk penguncian per potongan jalan.
    const nomorKursiDari = new Map<string, string>()
    for (const k of kursiData as any[]) nomorKursiDari.set(String(k.id), String(k.nomor_kursi ?? ''))
    const daftarKunci: { nomor_kursi: string; pesanan_id: string }[] = []
    const rows: any[] = []
    const ringkas: any[] = []
    const idDewasa: string[] = []
    // Identitas utuh disimpan terpisah di tabel tertutup setelah pesanan tersimpan.
    const daftarNik: { pesanan_id: string; nik: string; jenis: 'ktp' | 'paspor' }[] = []

    // Kolom is_anak baru ada setelah supabase/kategori-penumpang.sql dijalankan.
    // Dicek sekali di awal supaya pesanan tetap bisa masuk di database lama
    // (kode tiket ANK- tetap membedakan anak di etiket & laporan).
    const { error: errKolomAnak } = await admin.from('pesanan').select('is_anak').limit(1)
    const adaKolomAnak = !errKolomAnak

    dataPenumpang.forEach((p, idx) => {
      const kursiId = kursiIds[idx]
      const indukId = crypto.randomUUID()
      const kode = kodeAcak(p.is_anak ? 'ANK' : 'TKT')
      idDewasa.push(indukId)
      if (p.nikUtuh) daftarNik.push({ pesanan_id: indukId, nik: p.nikUtuh, jenis: p.jenis_identitas })

      rows.push({
        id: indukId,
        jadwal_id: jadwalId,
        kursi_id: kursiId,
        nama_penumpang: p.nama,
        nik: p.nik,
        jenis_identitas: p.jenis_identitas,
        jenis_kelamin: p.jenis_kelamin,
        nomor_hp: nomorHp,
        kanal: 'online',
        status: sudahDibayar ? 'paid' : 'pending',
        waktu_bayar: sudahDibayar ? sekarang.toISOString() : null,
        kode_tiket: kode,
        grup_transaksi_id: grupId,
        waktu_pesan: sekarang.toISOString(),
        waktu_expired: waktuExpired,
        is_balita: false,
        ...(adaKolomAnak ? { is_anak: p.is_anak } : {}),
        induk_id: null
      })
      ringkas.push({
        id: indukId,
        kode_tiket: kode,
        nama_penumpang: p.nama,
        kategori: p.is_anak ? 'anak' : 'dewasa',
        is_balita: false,
        is_anak: p.is_anak
      })
      daftarKunci.push({
        nomor_kursi: nomorKursiDari.get(String(kursiId)) || '',
        pesanan_id: indukId
      })

      p.balita.forEach((namaBalita, bIdx) => {
        const idBalita = crypto.randomUUID()
        const kodeBalita = `${kodeAcak('BALITA')}-B${bIdx}`

        rows.push({
          id: idBalita,
          jadwal_id: jadwalId,
          kursi_id: null,
          nama_penumpang: keJudul(namaBalita),
          nik: null,
          jenis_kelamin: null,
          nomor_hp: nomorHp,
          kanal: 'online',
          status: sudahDibayar ? 'paid' : 'pending',
          waktu_bayar: sudahDibayar ? sekarang.toISOString() : null,
          kode_tiket: kodeBalita,
          grup_transaksi_id: grupId,
          waktu_pesan: sekarang.toISOString(),
          waktu_expired: waktuExpired,
          is_balita: true,
          // is_anak NOT NULL: insert batch mengambil gabungan kolom semua baris,
          // jadi baris balita harus menyebut is_anak: false secara eksplisit.
          ...(adaKolomAnak ? { is_anak: false } : {}),
          induk_id: indukId
        })
        ringkas.push({
          id: idBalita,
          kode_tiket: kodeBalita,
          nama_penumpang: keJudul(namaBalita),
          kategori: 'bayi',
          is_balita: true,
          is_anak: false
        })
      })
    })

    // Kunci kursi per potongan jalan SEBELUM pesanan disimpan.
    await lepasKunciKedaluwarsa(admin)
    const kunci = await kunciKursi(admin, {
      jadwal: {
        kapal_id: String(jadwal.kapal_id || ''),
        tanggal: String(jadwal.tanggal || ''),
        jam_berangkat: String(jadwal.jam_berangkat || ''),
        rute_asal: String(jadwal.rute_asal || ''),
        rute_tujuan: String(jadwal.rute_tujuan || '')
      },
      kanal: 'online',
      daftar: daftarKunci
    })

    if (!kunci.ok) {
      return NextResponse.json({ error: kunci.pesan }, { status: 409 })
    }

    const { error: errInsert } = await admin.from('pesanan').insert(rows)
    if (errInsert) {
      await lepasKunciKursi(admin, daftarKunci.map((d) => d.pesanan_id))
      throw new Error('Gagal menyimpan pesanan: ' + errInsert.message)
    }

    // NIK utuh -> tabel tertutup (hanya service role yang bisa membacanya).
    if (daftarNik.length > 0) {
      const { error: errNik } = await admin.from('pesanan_nik').insert(daftarNik)
      if (errNik) console.error('Gagal simpan NIK utuh:', errNik.message)
    }

    if (sudahDibayar) {
      await admin.from('kursi').update({ status: 'terisi', waktu_hold: null }).in('id', kursiIds)

      if (harga > 0) {
        const { error: errBayar } = await admin.from('pembayaran').insert(
          idDewasa.map((pesananId) => ({
            pesanan_id: pesananId,
            metode: 'integrasi_api',
            jumlah: harga,
            status: 'sukses',
            waktu_bayar: sekarang.toISOString()
          }))
        )
        if (errBayar) console.error('API integrasi pembayaran:', errBayar.message)
      }
    }

    catatIntegrasi('integrasi-pesan', klien)

    return NextResponse.json({
      success: true,
      grup_transaksi_id: grupId,
      status: sudahDibayar ? 'paid' : 'pending',
      total_harga: harga * dataPenumpang.length,
      waktu_expired: sudahDibayar ? null : waktuExpired,
      jadwal: {
        id: jadwal.id,
        tanggal: jadwal.tanggal,
        jam_berangkat: jadwal.jam_berangkat,
        rute_asal: jadwal.rute_asal,
        rute_tujuan: jadwal.rute_tujuan,
        harga
      },
      tiket: ringkas
    })
  } catch (err: any) {
    console.error('API integrasi pesan:', err)
    const pesan = String(err?.message || 'Gagal memproses pesanan.')
    const status = /tidak valid|harus 16 digit|harus 6–9 karakter|tidak cocok|tidak ditemukan|sudah terisi|sudah ditutup|bukan milik|terlalu banyak|dobel/i.test(pesan)
      ? 400
      : 500
    return NextResponse.json({ error: pesan }, { status })
  }
}
