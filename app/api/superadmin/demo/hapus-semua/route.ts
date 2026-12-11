import { NextResponse } from 'next/server'
import { wajibSuperadmin } from '@/lib/serverAuth'
import { buatClientDemoAdmin, pesanError, statusDemo } from '@/lib/demoServer'

/**
 * HAPUS SEMUA DATA DEMO SEKALIGUS (khusus DEMO, khusus Superadmin).
 *
 * Dipanggil dari Superadmin REAL -> Data Penyewa -> Daftar Penyewa Demo
 * (tombol merah "Hapus Semua Data Demo"). Tombol Hapus per penyewa tetap ada;
 * ini hanya jalan pintas supaya database demo bisa dibersihkan tanpa menghapus
 * satu per satu.
 *
 * Yang dihapus:
 *   1. Setiap penyewa demo (admin_utama) lewat fungsi SQL `hapus_penyewa_total`
 *      yang sama dengan hapus penyewa REAL/demo — kapal, jadwal, kursi,
 *      pesanan, pembayaran, refund, tagihan, closing kapal, transfer pemilik,
 *      kunci API, master kota miliknya, staf, lalu profil pemilik.
 *   2. Akun login (auth.users) semua penyewa + stafnya, termasuk akun yatim
 *      yang tidak punya baris profil lagi.
 *   3. Catatan `penyewa_dihapus` milik penyewa demo tersebut, supaya database
 *      demo tetap bersih (scripts/verify-demo-clean.mjs mewajibkan 0 baris).
 *   4. SELURUH baris `rate_limit` (penghitung percobaan login/API). V-SAMPAH-AUTO
 *      (10 Des 2026): dulu tabel ini ditinggal dan menyisakan kunci kedaluwarsa
 *      berhari-hari; sekarang tombol ini mengosongkannya lewat RPC
 *      `rate_limit_kosongkan` (cadangan: DELETE lewat REST service role).
 *
 * Yang TIDAK dihapus: pengaturan platform demo (fee, saklar tampilan),
 * master kota pusat, dan metode bayar — sama seperti hapus per penyewa.
 */

/** Frasa lama yang masih diterima (klien lama / bookmark). */
const KONFIRMASI = 'HAPUS SEMUA DEMO'

type KlienDemo = NonNullable<ReturnType<typeof buatClientDemoAdmin>>

/**
 * Kosongkan penghitung pembatas percobaan di database demo.
 * Sisa kunci `login|…`, `publik-pesan|…`, `publik-jadwal-hari-ini|…` dari uji
 * sebelumnya bukan data demo dan tidak boleh tertinggal.
 */
async function kosongkanRateLimit(demo: KlienDemo): Promise<number> {
  try {
    const { data, error } = await demo.rpc('rate_limit_kosongkan')
    if (!error && typeof data === 'number') return data
    if (error) {
      console.warn('RPC rate_limit_kosongkan tidak tersedia, memakai DELETE REST:', error.message)
    }
  } catch (err: unknown) {
    console.warn('RPC rate_limit_kosongkan gagal:', pesanError(err))
  }

  // Cadangan: fungsi SQL belum dipasang. Service role melewati RLS, jadi
  // DELETE tanpa filter nilai (semua baris) tetap sah.
  const { count, error } = await demo
    .from('rate_limit')
    .delete({ count: 'exact' })
    .neq('kunci', '')

  if (error) {
    console.error('Gagal mengosongkan rate_limit demo:', error.message)
    return 0
  }
  return count ?? 0
}

type ProfilDemo = {
  id: string
  role: string | null
  operator_id: string | null
  email: string | null
  nama: string | null
  nama_perusahaan: string | null
  nomor_hp: string | null
}

export async function POST(request: Request) {
  try {
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response

    const status = statusDemo()
    if (!status.siap) {
      return NextResponse.json({ error: status.alasan }, { status: 503 })
    }

    const demo = buatClientDemoAdmin()
    if (!demo) {
      return NextResponse.json({ error: 'Klien database demo tidak tersedia.' }, { status: 503 })
    }

    const body = await request.json().catch(() => ({}))
    const konfirmasi = String(body?.konfirmasi || '').trim()
    // Popup "Ya / Batal" cukup mengirim "YA"; frasa lama tetap diterima.
    if (!(konfirmasi.toUpperCase() === 'YA' || konfirmasi.toUpperCase() === KONFIRMASI)) {
      return NextResponse.json({
        error: 'Konfirmasi tidak diterima. Tekan "Ya" pada popup konfirmasi untuk menghapus semua data demo.'
      }, { status: 400 })
    }

    // --- 1) Kumpulkan penyewa demo + stafnya SEBELUM dihapus ----------------
    const { data: profilData, error: errorProfil } = await demo
      .from('profiles')
      .select('id, role, operator_id, email, nama, nama_perusahaan, nomor_hp')

    if (errorProfil) {
      return NextResponse.json({ error: 'Gagal membaca profil demo: ' + errorProfil.message }, { status: 500 })
    }

    const profil = (profilData || []) as ProfilDemo[]
    const penyewa = profil.filter(
      (p) => (p.role || '').trim().toLowerCase() === 'admin_utama' && !p.operator_id
    )

    if (penyewa.length === 0) {
      // Tidak ada penyewa untuk dihapus, tapi sisa penghitung percobaan
      // (rate_limit) tetap sampah dan harus ikut dibuang.
      const rateLimitDibersihkan = await kosongkanRateLimit(demo)
      return NextResponse.json({
        success: true,
        pesan: rateLimitDibersihkan > 0
          ? `Database demo sudah bersih: tidak ada penyewa demo. ${rateLimitDibersihkan} sisa penghitung percobaan (rate_limit) dibuang.`
          : 'Database demo sudah bersih: tidak ada penyewa demo untuk dihapus.',
        penyewa: 0,
        penyewa_terhapus: 0,
        auth_terhapus: 0,
        rate_limit_dibersihkan: rateLimitDibersihkan,
        gagal: []
      })
    }

    // --- 2) Hapus data tiap penyewa lewat fungsi SQL yang sama -------------
    const gagal: { nama: string; error: string }[] = []
    const emailTerhapus: string[] = []
    // Penyewa yang data-datanya SUDAH benar-benar terhapus. Hanya penyewa ini
    // (dan stafnya) yang akun loginnya boleh dihapus; kalau penghapusan data
    // gagal, akun login dibiarkan supaya pemiliknya tidak terkunci dari data
    // yang masih ada.
    const idBerhasil: string[] = []
    let penyewaTerhapus = 0

    for (const p of penyewa) {
      const namaTampil = String(p.nama_perusahaan || p.nama || p.email || p.id).trim()

      const { error: errorHapus } = await demo.rpc('hapus_penyewa_total', {
        p_id: p.id,
        p_nama_pemilik: p.nama || null,
        p_nama_perusahaan: p.nama_perusahaan || p.nama || null,
        p_email: p.email || null,
        p_nomor_hp: p.nomor_hp || null
      })

      if (errorHapus) {
        const pesan = errorHapus.message || ''
        // Fungsi SQL belum ada di DB demo -> hentikan, jangan hapus akun login
        // setengah jalan (data akan yatim).
        if (/hapus_penyewa_total|schema cache|does not exist|Could not find the function/i.test(pesan)) {
          return NextResponse.json({
            error:
              'Fungsi hapus_penyewa_total belum ada di database demo. Jalankan dulu file supabase/hapus-penyewa.sql di SQL Editor Supabase demo.'
          }, { status: 503 })
        }
        gagal.push({ nama: namaTampil, error: pesan })
        continue
      }

      penyewaTerhapus += 1
      idBerhasil.push(p.id)
      if (p.email) emailTerhapus.push(String(p.email).trim().toLowerCase())
    }

    // --- 3) Bersihkan catatan hapus khusus demo ----------------------------
    if (emailTerhapus.length > 0) {
      const { error: errorCatatan } = await demo
        .from('penyewa_dihapus')
        .delete()
        .in('email', emailTerhapus)
      if (errorCatatan) {
        console.error('Gagal membersihkan catatan hapus demo:', errorCatatan.message)
      }
    }

    // --- 4) Hapus akun login demo (penyewa + staf + akun yatim) -----------
    // Akun yatim = ada di auth.users tapi baris profilnya sudah tidak ada
    // (sisa percobaan hapus lama). Semuanya dibersihkan supaya demo benar-benar
    // kosong dan tidak ada login yang bisa masuk tanpa profil.
    const idBerhasilSet = new Set(idBerhasil)
    const idStafBerhasil = profil
      .filter((p) => p.operator_id && idBerhasilSet.has(p.operator_id))
      .map((p) => p.id)
    const kandidatAuth = new Set<string>([...idBerhasil, ...idStafBerhasil])

    const { data: sisaProfil, error: errorSisa } = await demo
      .from('profiles')
      .select('id')
    const idProfilTersisa = new Set(((sisaProfil || []) as { id: string }[]).map((s) => s.id))
    if (errorSisa) {
      console.error('Gagal membaca sisa profil demo:', errorSisa.message)
    }

    let halaman = 1
    for (;;) {
      const { data: daftar, error: errorDaftar } = await demo.auth.admin.listUsers({ page: halaman, perPage: 200 })
      if (errorDaftar) {
        console.error('Gagal membaca daftar akun login demo:', errorDaftar.message)
        break
      }
      const pengguna = daftar?.users || []
      for (const u of pengguna) {
        if (!idProfilTersisa.has(u.id)) kandidatAuth.add(u.id)
      }
      if (pengguna.length < 200) break
      halaman += 1
      if (halaman > 20) break // pagar aman (maks 4000 akun)
    }

    let authTerhapus = 0
    for (const uid of kandidatAuth) {
      const { error } = await demo.auth.admin.deleteUser(uid)
      if (error) {
        if (!/not found|does not exist/i.test(error.message || '')) {
          console.error('Gagal hapus auth demo ' + uid + ':', error.message)
        }
        continue
      }
      authTerhapus += 1
    }

    // --- 5) Buang penghitung pembatas percobaan (rate_limit) ---------------
    // Sisa kunci login/publik dari uji demo bukan data demo; setelah semua
    // penyewa hilang, seluruh barisnya memang sampah.
    const rateLimitDibersihkan = await kosongkanRateLimit(demo)

    const pesan = gagal.length === 0
      ? `Semua data demo dibersihkan: ${penyewaTerhapus} penyewa demo dan ${authTerhapus} akun login dihapus, ${rateLimitDibersihkan} sisa penghitung percobaan (rate_limit) dibuang. Platform demo (fee, saklar, master kota pusat, metode bayar) tetap utuh.`
      : `Sebagian belum terhapus: ${penyewaTerhapus} dari ${penyewa.length} penyewa demo berhasil dihapus, ${gagal.length} gagal (lihat daftar).`

    return NextResponse.json({
      success: gagal.length === 0,
      pesan,
      penyewa: penyewa.length,
      penyewa_terhapus: penyewaTerhapus,
      auth_terhapus: authTerhapus,
      rate_limit_dibersihkan: rateLimitDibersihkan,
      gagal
    })
  } catch (error: unknown) {
    console.error('Error hapus semua data demo:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}
