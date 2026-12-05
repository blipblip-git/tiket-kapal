// lib/ktpAi.ts
// Pemanggil jalur AI pembaca KTP dari browser (app/api/ktp/baca).
//
// Kenapa dipisah: komponen Scan KTP harus tetap bisa dipakai walau server
// tidak punya kunci API (atau offline) — semua kegagalan di sini dijawab
// sebagai "tidak aktif" supaya pemanggil otomatis memakai mesin di HP.

import { fetchPublik } from '@/lib/publikFetch'

export type HasilBacaKtpAi = {
  /** false = server tidak punya kunci API / menolak; pemanggil pakai tesseract. */
  aktif: boolean
  nama: string
  nik: string
  /** Nama model yang dipakai server, mis. "gemini-2.5-flash". */
  mesin: string
  /** Alasan bila tidak aktif / gagal (untuk ditampilkan sebagai keterangan). */
  pesan?: string
}

const KOSONG: HasilBacaKtpAi = { aktif: false, nama: '', nik: '', mesin: '' }

export async function bacaKtpDenganAi(gambar: string): Promise<HasilBacaKtpAi> {
  try {
    const res = await fetchPublik('/api/ktp/baca', {
      method: 'POST',
      body: JSON.stringify({ gambar }),
      cache: 'no-store',
      signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(30_000) : undefined,
    })

    const data = (await res.json().catch(() => null)) as
      | { aktif?: unknown; nama?: unknown; nik?: unknown; mesin?: unknown; pesan?: unknown; error?: unknown }
      | null

    if (!res.ok || !data) {
      return { ...KOSONG, pesan: String(data?.error || `Mesin AI menolak (${res.status}).`) }
    }

    return {
      aktif: Boolean(data.aktif),
      nama: String(data.nama || ''),
      nik: String(data.nik || ''),
      mesin: String(data.mesin || ''),
      pesan: data.pesan ? String(data.pesan) : undefined,
    }
  } catch {
    return { ...KOSONG, pesan: 'Mesin AI tidak bisa dihubungi.' }
  }
}
