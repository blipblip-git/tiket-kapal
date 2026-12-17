// lib/mfaServer.ts
// Penyimpanan 2FA (TOTP) per akun — HANYA SERVER.
//
// Tabel: public.mfa_pengguna (lihat supabase/mfa-totp.sql). RLS aktif tanpa
// policy, jadi hanya service role (admin) yang bisa membaca/menulis.
//
// Rahasia TOTP tidak pernah disimpan apa adanya: dienkripsi AES-256-GCM dengan
// kunci yang diturunkan dari SESI_TOKEN_SECRET (fallback: service role key).
// Kode cadangan hanya disimpan sebagai hash SHA-256.

import crypto from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buatKodeCadangan, buatRahasiaTotp, verifikasiTotp } from './totp'

const TABEL = 'mfa_pengguna'

/** Nilai error khusus: SQL mfa-totp.sql belum dijalankan di database ini. */
export const PESAN_TABEL_MFA = 'tabel_belum_ada'

export type BarisMfa = {
  profil_id: string
  rahasia: string
  cadangan: string[] | null
  aktif: boolean
  terakhir_dipakai?: string | null
}

function kunciEnkripsi(): Buffer | null {
  const dasar = process.env.SESI_TOKEN_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!dasar) return null
  return crypto.createHash('sha256').update(`mfa:${dasar}`).digest()
}

/** Server belum punya kunci untuk mengenkripsi rahasia 2FA. */
export function mfaSiap(): boolean {
  return kunciEnkripsi() !== null
}

export function enkripsiTeks(teks: string): string | null {
  const kunci = kunciEnkripsi()
  if (!kunci) return null

  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', kunci, iv)
  const isi = Buffer.concat([cipher.update(teks, 'utf8'), cipher.final()])
  return [iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), isi.toString('base64url')].join('.')
}

export function dekripsiTeks(terenkripsi: string): string | null {
  const kunci = kunciEnkripsi()
  if (!kunci) return null

  try {
    const [ivT, tagT, isiT] = String(terenkripsi || '').split('.')
    if (!ivT || !tagT || !isiT) return null

    const decipher = crypto.createDecipheriv('aes-256-gcm', kunci, Buffer.from(ivT, 'base64url'))
    decipher.setAuthTag(Buffer.from(tagT, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(isiT, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    // Kunci berubah / data rusak: anggap tidak ada rahasia (2FA tidak bisa
    // diverifikasi) — pemilik akun harus mendaftar ulang 2FA.
    return null
  }
}

function hashCadangan(kode: string): string {
  const kunci = kunciEnkripsi()
  const dasar = kunci ? kunci.toString('hex') : 'tanpa-kunci'
  // Bentuk dinormalisasi sama dengan yang dipakai saat verifikasi
  // (huruf kecil, tanpa spasi/strip) supaya "ABCDE-FGHIJ" dan "abcdefghij"
  // menghasilkan hash yang sama.
  const bersih = String(kode || '').toLowerCase().replace(/[\s-]/g, '')
  return crypto
    .createHash('sha256')
    .update(`${dasar}:cadangan:${bersih}`)
    .digest('hex')
}

function errorTabel(error: { message?: string; code?: string } | null): boolean {
  const pesan = String(error?.message || '')
  return (
    error?.code === '42P01' ||
    error?.code === 'PGRST205' ||
    /does not exist|schema cache|could not find the table/i.test(pesan)
  )
}

export async function ambilMfa(
  admin: SupabaseClient,
  profilId: string
): Promise<{ data: BarisMfa | null; error: string | null }> {
  const { data, error } = await admin
    .from(TABEL)
    .select('profil_id, rahasia, cadangan, aktif, terakhir_dipakai')
    .eq('profil_id', profilId)
    .maybeSingle()

  if (error) {
    if (errorTabel(error)) return { data: null, error: PESAN_TABEL_MFA }
    return { data: null, error: error.message }
  }

  return { data: (data as BarisMfa | null) || null, error: null }
}

export type HasilMulaiMfa =
  | { ok: true; rahasia: string; cadangan: string[] }
  | { ok: false; error: string }

/**
 * Langkah 1 pendaftaran 2FA: buat rahasia + kode cadangan, simpan dengan
 * aktif=false. 2FA baru berlaku setelah pengguna memasukkan kode 6 digit yang
 * benar (aktifkanMfa).
 */
export async function mulaiMfa(admin: SupabaseClient, profilId: string): Promise<HasilMulaiMfa> {
  if (!mfaSiap()) {
    return { ok: false, error: 'Server belum siap menyimpan 2FA (SESI_TOKEN_SECRET belum diset).' }
  }

  const rahasia = buatRahasiaTotp()
  const cadangan = buatKodeCadangan(8)
  const rahasiaTerenkripsi = enkripsiTeks(rahasia)
  if (!rahasiaTerenkripsi) return { ok: false, error: 'Gagal mengenkripsi rahasia 2FA.' }

  const { error } = await admin
    .from(TABEL)
    .upsert(
      {
        profil_id: profilId,
        rahasia: rahasiaTerenkripsi,
        cadangan: cadangan.map(hashCadangan),
        aktif: false,
        terakhir_dipakai: null
      },
      { onConflict: 'profil_id' }
    )

  if (error) {
    if (errorTabel(error)) {
      return { ok: false, error: 'Tabel 2FA belum ada. Minta Superadmin menjalankan supabase/mfa-totp.sql.' }
    }
    console.error('Gagal menyimpan rahasia 2FA:', error.message)
    return { ok: false, error: 'Gagal menyimpan pengaturan 2FA. Coba lagi.' }
  }

  return { ok: true, rahasia, cadangan }
}

/**
 * Periksa kode 2FA terhadap baris mfa_pengguna: 6 digit TOTP ATAU kode cadangan
 * (sekali pakai — pemanggil wajib menyimpan cadanganBaru setelah berhasil).
 */
export function periksaKodeMfa(
  baris: BarisMfa,
  kode: string
): { jenis: 'totp' | 'cadangan'; cadanganBaru?: string[] } | null {
  const bersih = String(kode || '').replace(/[\s-]/g, '').toLowerCase()
  if (!bersih) return null

  // 1) Kode TOTP 6 digit dari aplikasi authenticator.
  if (/^\d{6}$/.test(bersih)) {
    const rahasia = dekripsiTeks(baris.rahasia)
    if (rahasia && verifikasiTotp(bersih, rahasia)) return { jenis: 'totp' }
  }

  // 2) Kode cadangan sekali pakai (di database hanya tersimpan hash-nya).
  const hash = hashCadangan(bersih)
  const daftar = Array.isArray(baris.cadangan) ? baris.cadangan : []
  const sisa = daftar.filter((h) => h !== hash)
  if (sisa.length < daftar.length) return { jenis: 'cadangan', cadanganBaru: sisa }

  return null
}

/** Tandai 2FA baru saja dipakai (dan buang kode cadangan yang terpakai). */
export async function tandaiMfaDipakai(
  admin: SupabaseClient,
  profilId: string,
  cadanganBaru?: string[]
): Promise<void> {
  const perubahan: Record<string, unknown> = { terakhir_dipakai: new Date().toISOString() }
  if (cadanganBaru) perubahan.cadangan = cadanganBaru

  const { error } = await admin.from(TABEL).update(perubahan).eq('profil_id', profilId)
  if (error) console.error('Gagal memperbarui pemakaian 2FA:', error.message)
}

export type HasilMfa =
  | { ok: true; cadanganBaru?: string[] }
  | { ok: false; error: string; tabelBelumAda?: boolean }

/**
 * Langkah 2 pendaftaran: verifikasi kode dari aplikasi authenticator lalu
 * aktifkan 2FA. Baris harus sudah dibuat oleh mulaiMfa().
 */
export async function aktifkanMfa(admin: SupabaseClient, profilId: string, kode: string): Promise<HasilMfa> {
  const { data, error } = await ambilMfa(admin, profilId)
  if (error === PESAN_TABEL_MFA) {
    return {
      ok: false,
      error: 'Tabel 2FA belum ada. Minta Superadmin menjalankan supabase/mfa-totp.sql.',
      tabelBelumAda: true
    }
  }
  if (error) return { ok: false, error: 'Gagal memeriksa pengaturan 2FA.' }
  if (!data) return { ok: false, error: 'Mulai ulang pendaftaran 2FA (belum ada rahasia tersimpan).' }

  const hasil = periksaKodeMfa(data, kode)
  if (!hasil) return { ok: false, error: 'Kode salah. Pastikan kode 6 digit dari aplikasi authenticator masih berlaku.' }

  const perubahan: Record<string, unknown> = { aktif: true, terakhir_dipakai: new Date().toISOString() }
  if (hasil.cadanganBaru) perubahan.cadangan = hasil.cadanganBaru

  const { error: errorSimpan } = await admin.from(TABEL).update(perubahan).eq('profil_id', profilId)
  if (errorSimpan) {
    console.error('Gagal mengaktifkan 2FA:', errorSimpan.message)
    return { ok: false, error: 'Gagal mengaktifkan 2FA. Coba lagi.' }
  }

  return { ok: true, cadanganBaru: hasil.cadanganBaru }
}

/** Matikan 2FA (hapus rahasia + kode cadangan). Wajib kode 2FA yang sah. */
export async function matikanMfa(admin: SupabaseClient, profilId: string, kode: string): Promise<HasilMfa> {
  const { data, error } = await ambilMfa(admin, profilId)
  if (error === PESAN_TABEL_MFA) return { ok: false, error: 'Tabel 2FA belum ada.' }
  if (error) return { ok: false, error: 'Gagal memeriksa pengaturan 2FA.' }
  if (!data?.aktif) return { ok: false, error: '2FA memang belum aktif di akun ini.' }

  if (!periksaKodeMfa(data, kode)) {
    return { ok: false, error: 'Kode salah. Masukkan kode 6 digit dari aplikasi authenticator atau kode cadangan.' }
  }

  const { error: errorHapus } = await admin.from(TABEL).delete().eq('profil_id', profilId)
  if (errorHapus) {
    console.error('Gagal mematikan 2FA:', errorHapus.message)
    return { ok: false, error: 'Gagal mematikan 2FA. Coba lagi.' }
  }

  return { ok: true }
}

/** Buat kode cadangan baru (setelah 2FA aktif). Mengembalikan daftar polos. */
export async function gantiKodeCadangan(
  admin: SupabaseClient,
  profilId: string
): Promise<{ ok: true; cadangan: string[] } | { ok: false; error: string }> {
  if (!mfaSiap()) return { ok: false, error: 'Server belum siap menyimpan 2FA.' }

  const cadangan = buatKodeCadangan(8)
  const { error } = await admin
    .from(TABEL)
    .update({ cadangan: cadangan.map(hashCadangan) })
    .eq('profil_id', profilId)
    .eq('aktif', true)

  if (error) {
    console.error('Gagal mengganti kode cadangan:', error.message)
    return { ok: false, error: 'Gagal membuat kode cadangan baru.' }
  }

  return { ok: true, cadangan }
}
