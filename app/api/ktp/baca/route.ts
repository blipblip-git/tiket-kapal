// app/api/ktp/baca/route.ts
// Pembacaan KTP memakai model AI (Google Gemini) — jalur "kualitas tinggi"
// untuk layar Scan KTP.
//
// ⚠️ 5 Des 2026: Scan KTP DIMATIKAN (lib/fiturKtp: `SCAN_KTP_AKTIF = false`).
// Route ini menjawab `{ aktif: false }` di awal tanpa menghubungi Gemini, jadi
// tidak ada kuota terpakai sekalipun endpoint ditembak langsung. Nama & NIK
// diisi manual di form. Seluruh kode di bawah tetap utuh untuk dihidupkan lagi.
//
// Kenapa ada jalur ini?
//   Mesin di HP (tesseract.js, lib/ocrKtp.ts) gratis dan foto tidak dikirim ke
//   mana pun, TAPI akurasinya jatuh sekali pada foto kamera HP apa adanya:
//   kabur, miring, dan silau. Model AI (Gemini) membaca KTP miring/silau jauh
//   lebih baik, jadi ia dipakai LEBIH DULU bila pemilik mengaktifkannya.
//
// Sifatnya OPSIONAL (opt-in):
//   • Kalau `GEMINI_API_KEY` (atau `GOOGLE_API_KEY`) tidak diisi, route ini
//     menjawab `{ aktif: false }` dan layar Scan KTP tetap memakai tesseract
//     di HP — tidak ada satu byte gambar pun yang keluar dari perangkat.
//   • Kalau diisi, foto KTP (sudah diperkecil) DIKIRIM ke Google. Ini data
//     pribadi orang lain: aktifkan hanya kalau pemilik sudah setuju.
//   • `KTP_AI_MATI=true` mematikan jalur ini tanpa menghapus kunci API.
//
// Yang dikembalikan hanya dua hal: `nama` dan `nik` (16 digit). Gambar tidak
// disimpan di server, tidak ditulis ke log, dan tidak pernah masuk database.

import { NextResponse } from 'next/server'
import { buatClientAdmin } from '@/lib/serverAuth'
import { kenaBatasBersama, kunciIp } from '@/lib/rateLimit'
import { asalDiizinkan } from '@/lib/publikGuard'
import { SCAN_KTP_AKTIF } from '@/lib/fiturKtp'
import { bacaJawaban, teksGemini, type JawabanGemini } from '@/lib/ocrKtp'

/** Maksimal 15 scan per IP per 10 menit & 60 per hari (kuota AI terbatas). */
const BATAS_JENDELA = 15
const JENDELA = 10 * 60 * 1000
const BATAS_HARIAN = 60
const JENDELA_HARIAN = 24 * 60 * 60 * 1000

/** ±3 MB base64 (≈2,2 MB gambar). Foto kamera HP setelah diperkecil ±150 KB. */
const MAKS_BASE64 = 3_000_000

const MODEL_BAWAAN = 'gemini-2.5-flash'

const PERINTAH = `Kamu membaca foto KTP (Kartu Tanda Penduduk) Indonesia.
Ambil HANYA dua data: NAMA dan NIK.
Aturan:
- "nik" HARUS tepat 16 digit angka, tanpa spasi/titik. Kalau angka tidak terbaca jelas, tulis "" (jangan menebak).
- "nama" ditulis sesuai KTP dalam huruf kapital, tanpa gelar tambahan.
- Abaikan teks lain (alamat, agama, pekerjaan, provinsi, masa berlaku).
Jawab hanya JSON: {"nama":"...","nik":"..."}`

export async function POST(request: Request) {
  const tolakAsal = asalDiizinkan(request)
  if (tolakAsal) return tolakAsal

  // Saklar fitur (5 Des 2026): selama Scan KTP dimatikan, endpoint ini berhenti
  // di sini — TIDAK memanggil Gemini dan tidak memakai kuota, walau ada yang
  // menembaknya langsung. Nama & NIK kini diisi manual di form.
  if (!SCAN_KTP_AKTIF) {
    return NextResponse.json(
      { aktif: false, pesan: 'Scan KTP sedang dimatikan — isi Nama & NIK manual.' },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const kunciApi = String(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim()
  const dimatikan = String(process.env.KTP_AI_MATI || '').toLowerCase() === 'true'
  if (!kunciApi || dimatikan) {
    // Bukan error: layar Scan KTP akan memakai mesin di HP (tesseract).
    return NextResponse.json(
      { aktif: false, pesan: 'Mesin AI belum diaktifkan — memakai pembaca di HP.' },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }

  const admin = buatClientAdmin()
  const kunciPemanggil = kunciIp(request, 'ktp-baca')
  if (await kenaBatasBersama(admin, kunciPemanggil, BATAS_JENDELA, JENDELA)) {
    return NextResponse.json(
      { error: 'Terlalu banyak scan. Tunggu beberapa menit lalu coba lagi.' },
      { status: 429 },
    )
  }
  if (await kenaBatasBersama(admin, kunciPemanggil, BATAS_HARIAN, JENDELA_HARIAN)) {
    return NextResponse.json(
      { error: 'Batas scan harian tercapai. Isi Nama & NIK secara manual.' },
      { status: 429 },
    )
  }

  let body: { gambar?: unknown }
  try {
    body = (await request.json()) as { gambar?: unknown }
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
  }

  const gambar = String(body?.gambar || '')
  const cocok = gambar.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/)
  if (!cocok) {
    return NextResponse.json({ error: 'Gambar KTP tidak valid.' }, { status: 400 })
  }
  const mime = cocok[1] === 'image/jpg' ? 'image/jpeg' : cocok[1]
  const base64 = cocok[2]
  if (base64.length > MAKS_BASE64) {
    return NextResponse.json({ error: 'Gambar terlalu besar. Perkecil lalu ulangi.' }, { status: 413 })
  }

  const model = String(process.env.GEMINI_MODEL || MODEL_BAWAAN).trim() || MODEL_BAWAAN
  // Model 2.5 bisa "berpikir" dulu; untuk membaca KTP tidak perlu (lebih lambat).
  const generationConfig: Record<string, unknown> = {
    temperature: 0,
    responseMimeType: 'application/json',
    responseSchema: {
      type: 'OBJECT',
      properties: { nama: { type: 'STRING' }, nik: { type: 'STRING' } },
      required: ['nama', 'nik'],
    },
  }
  if (model.startsWith('gemini-2.5')) generationConfig.thinkingConfig = { thinkingBudget: 0 }

  let jawaban: Response
  try {
    jawaban = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': kunciApi },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: PERINTAH }, { inline_data: { mime_type: mime, data: base64 } }],
            },
          ],
          generationConfig,
        }),
        signal: AbortSignal.timeout(25_000),
        cache: 'no-store',
      },
    )
  } catch (err) {
    const pesan = err instanceof Error ? err.message : 'tidak diketahui'
    console.error('KTP AI: gagal menghubungi Gemini:', pesan)
    return NextResponse.json(
      { error: 'Mesin AI tidak bisa dihubungi. Pakai pembaca di HP.' },
      { status: 503 },
    )
  }

  if (!jawaban.ok) {
    const teksGalat = await jawaban.text().catch(() => '')
    // Isi gambar tidak pernah ikut dicatat; hanya status & pesan galat.
    console.error('KTP AI: Gemini menolak', jawaban.status, teksGalat.slice(0, 300))
    return NextResponse.json(
      { error: 'Mesin AI menolak foto ini. Pakai pembaca di HP.' },
      { status: 502 },
    )
  }

  const json = (await jawaban.json().catch(() => null)) as JawabanGemini | null
  const hasil = bacaJawaban(teksGemini(json))

  return NextResponse.json(
    { aktif: true, nama: hasil.nama, nik: hasil.nik, mesin: model },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
