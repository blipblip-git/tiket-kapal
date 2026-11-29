// lib/demoGuard.ts
// Satu-satunya tempat aturan "instalasi DEMO tidak boleh menunjuk database REAL".
//
// Kenapa perlu: kalau di Vercel project demo salah menaruh URL/key project REAL,
// pengunjung demo bisa melihat katalog produksi dan API demo bisa menulis ke
// tabel produksi. Lebih baik aplikasi menolak jalan (gagal terang-terangan)
// daripada bocor diam-diam.
//
// Catatan: hanya berlaku saat DEMO_MODE aktif. Deployment REAL tidak terpengaruh.

export const MODE_DEMO =
  process.env.DEMO_MODE === 'true' || process.env.NEXT_PUBLIC_DEMO_MODE === 'true'

// Project Supabase REAL (produksi). Ref bukan rahasia — yang rahasia adalah key.
const REF_REAL = ['bhbxupwrkyuymzozgvvv']

export function urlMenunjukDatabaseReal(url: string | undefined | null): boolean {
  const bersih = String(url || '').trim().toLowerCase()
  if (!bersih) return false
  return REF_REAL.some((ref) => bersih.includes(ref))
}

/** Lempar error kalau instalasi demo ternyata memakai database produksi. */
export function pastikanBukanDatabaseReal(
  url: string | undefined | null,
  asal: string
): void {
  if (!MODE_DEMO) return
  if (urlMenunjukDatabaseReal(url)) {
    throw new Error(
      `[DEMO] ${asal} menunjuk ke project Supabase REAL. ` +
        'Deployment demo wajib memakai project Supabase demo (DEMO_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_URL demo).'
    )
  }
}
