import { connection, NextResponse } from 'next/server'
import { wajibSuperadmin } from '@/lib/serverAuth'
import { buatClientDemoAdmin, pesanError, statusDemo } from '@/lib/demoServer'

/**
 * Daftar penyewa di database DEMO.
 *
 * Dibaca oleh Superadmin REAL lewat server. Demo tidak punya Superadmin dan
 * tidak punya halaman Data Penyewa sendiri. Isi database demo tetap bersih:
 * kalau belum ada penyewa, hasilnya array kosong (bukan data contoh).
 */
export async function GET(request: Request) {
  // WAJIB di luar try/catch. `connection()` bukan fungsi biasa: promise-nya
  // sengaja "not meant to be consumed" (lihat dokumen Next) karena React
  // memakainya sebagai sinyal untuk berhenti memprerender route ini, lalu
  // melanjutkannya saat ada request sungguhan. Versi lama menaruhnya di dalam
  // `try`, sehingga `catch` menelan sinyal itu dan build mencetak
  // "During prerendering, `connection()` rejects when the prerender is complete".
  await connection()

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

    // Kolom `fee_online` / `fee_offline` = fee per penyewa (online menambah
    // harga tiket web, offline memotong penjualan pemilik). Kolom `fee` lama
    // tetap dibaca sebagai cadangan. Database demo yang lebih lama mungkin belum
    // punya kolom ini, jadi kalau gagal daftar tetap tampil tanpa kolom fee.
    const kolomDasar = 'id, nama, email, nomor_hp, nama_perusahaan, aktif, created_at, operator_id'
    const ambilPenyewa = (kolom: string) => demo
      .from('profiles')
      .select(kolom)
      .eq('role', 'admin_utama')
      .order('created_at', { ascending: false })

    let { data, error } = await ambilPenyewa(`${kolomDasar}, fee, fee_online, fee_offline`)
    if (error && /fee_online|fee_offline/i.test(error.message || '')) {
      ;({ data, error } = await ambilPenyewa(`${kolomDasar}, fee`))
    }
    if (error && /\bfee\b/i.test(error.message || '')) {
      ;({ data, error } = await ambilPenyewa(kolomDasar))
    }

    if (error) {
      return NextResponse.json(
        { error: 'Gagal membaca penyewa demo: ' + error.message },
        { status: 500 }
      )
    }

    return NextResponse.json({
      penyewa: data || [],
      demoUrl: String(process.env.NEXT_PUBLIC_DEMO_URL || '').trim() || null
    })
  } catch (error: unknown) {
    console.error('Error daftar penyewa demo:', error)
    return NextResponse.json({ error: 'Server Error: ' + pesanError(error) }, { status: 500 })
  }
}
