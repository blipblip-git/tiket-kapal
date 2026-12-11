import { NextResponse } from 'next/server'
import { uuidValid, wajibSuperadmin } from '@/lib/serverAuth'
import { hapusAkunAuthProfil } from '@/lib/akunAuth'


/**
 * HAPUS TOTAL penyewa (hard delete).
 *
 * Semua data milik penyewa dihapus bersih lewat satu fungsi SQL atomik
 * (public.hapus_penyewa_total): kapal, jadwal, kursi, pesanan, pembayaran,
 * refund, NIK penumpang, template jadwal, master rute & kota miliknya,
 * pengaturan sistem, audit log, kunci kursi (kursi_pakai), tagihan +
 * rinciannya, closing kapal, transfer ke pemilik, kunci API penyewa, seluruh
 * staf/agen, lalu akun penyewa itu sendiri. auth.users juga dihapus di sini.
 *
 * Yang TIDAK dihapus (memang harus tetap ada): akun Superadmin,
 * pengaturan_platform (tarif fee + saklar), pengaturan_teks, master_kota
 * pusat, metode_bayar, dan tabel penyewa_dihapus (catatan penyewa yang
 * dihapus) — jadi sistem tetap utuh untuk penyewa berikutnya.
 *
 * Sebelum menghapus, sistem menyimpan catatan 4 field saja
 * (nama pemilik, nama perusahaan, email, no HP) di tabel penyewa_dihapus.
 *
 * Untuk mematikan sementara (data tetap utuh) pakai /api/superadmin/status-penyewa.
 */
export async function POST(request: Request) {
  try {
    const auth = await wajibSuperadmin(request)
    if (!auth.ok) return auth.response
    const { admin } = auth

    const body = await request.json()
    const { id, konfirmasi } = body

    if (!uuidValid(id)) {
      return NextResponse.json({ error: 'ID Penyewa tidak valid' }, { status: 400 })
    }

    const { data: target, error: errorCari } = await admin
      .from('profiles')
      .select('id, nama, email, nomor_hp, nama_perusahaan, role, operator_id')
      .eq('id', id)
      .maybeSingle()

    if (errorCari) {
      return NextResponse.json({ error: 'Gagal memeriksa penyewa: ' + errorCari.message }, { status: 500 })
    }

    if (!target) {
      return NextResponse.json({ error: 'Penyewa tidak ditemukan' }, { status: 404 })
    }

    const role = (target.role || '').trim().toLowerCase()
    if (role !== 'admin_utama' || target.operator_id) {
      return NextResponse.json({ error: 'Hanya akun Admin Utama (pemilik tenant) yang bisa dihapus di sini' }, { status: 403 })
    }

    const namaTampil = (target.nama_perusahaan || target.nama || '').trim()
    const ketikan = String(konfirmasi || '').trim()
    // Popup "Ya / Batal" cukup mengirim "YA"; mengetik nama tetap diterima.
    const setuju = ketikan.toLowerCase() === 'ya'
    if (!namaTampil || (!setuju && ketikan.toLowerCase() !== namaTampil.toLowerCase())) {
      return NextResponse.json({
        error: 'Konfirmasi tidak diterima. Tekan "Ya" pada popup konfirmasi untuk menghapus permanen.'
      }, { status: 400 })
    }

    // Kumpulkan staf dulu (untuk hapus auth.users setelah profil terhapus).
    const { data: staf } = await admin
      .from('profiles')
      .select('id')
      .eq('operator_id', id)

    const idStaf = (staf || []).map((s) => s.id as string)

    const { data: hasil, error: errorHapus } = await admin.rpc('hapus_penyewa_total', {
      p_id: id,
      p_nama_pemilik: target.nama || null,
      p_nama_perusahaan: target.nama_perusahaan || target.nama || null,
      p_email: target.email || null,
      p_nomor_hp: target.nomor_hp || null,
    })

    if (errorHapus) {
      const pesan = errorHapus.message || ''
      if (/hapus_penyewa_total|schema cache|does not exist|Could not find the function/i.test(pesan)) {
        return NextResponse.json({
          error: 'Fungsi hapus_penyewa_total belum ada di database. Jalankan dulu file supabase/hapus-penyewa.sql di SQL Editor Supabase.'
        }, { status: 503 })
      }
      return NextResponse.json({ error: 'Gagal menghapus penyewa: ' + pesan }, { status: 500 })
    }

    // Hapus auth.users milik penyewa + stafnya (kalau ada).
    // Akun staf dibuat dengan email `staf-<id profil>@akun.tempakul.app`, jadi id
    // auth-nya BUKAN id profil. Helper ini mencari lewat id profil, email staf,
    // dan user_metadata.profil_id — sebelumnya pencocokan hanya lewat id profil
    // sehingga akun staf tertinggal sebagai akun yatim (26 sisa di REAL).
    let authDihapus = 0
    try {
      const hasilAuth = await hapusAkunAuthProfil(admin, [id, ...idStaf])
      authDihapus = hasilAuth.dihapus
      if (hasilAuth.gagal > 0) {
        console.warn(`hapus penyewa: ${hasilAuth.gagal} akun login gagal dihapus`)
      }
    } catch (err: unknown) {
      console.error('Gagal hapus auth user penyewa:', err instanceof Error ? err.message : String(err))
    }

    return NextResponse.json({
      success: true,
      message: `Penyewa ${namaTampil} dihapus permanen. Catatan (nama pemilik, perusahaan, email, no HP) tersimpan.`,
      terhapus: hasil || null,
      auth_terhapus: authDihapus,
    })
  } catch (error: unknown) {
    console.error('Error hapus penyewa:', error)
    const pesan = error instanceof Error ? error.message : 'Terjadi kesalahan'
    return NextResponse.json({ error: 'Server Error: ' + pesan }, { status: 500 })
  }
}
